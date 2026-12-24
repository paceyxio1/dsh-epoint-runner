import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { access, copyFile, cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, win32 } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import { detectJrebelAgent, inspectEffectiveEnvironment } from './settings.js'
import { inspectTomcatHttpPort } from './project.js'
import { javaArchitecture, resolveJrebelJvmOption } from './jrebel.js'

export { resolveJrebelJvmOption } from './jrebel.js'

/**
 * 判断字节是否为合法 UTF-8：用于选择 javac 的 -encoding。
 * 之前无条件「UTF-8 失败就重试 GBK」，会把 UTF-8 文件里的真实语法错误
 * 换成 GBK 的「不可映射字符」噪声，且中文注释行也被误报。
 * @param buf - 源文件原始字节
 * @returns true 表示可以按 UTF-8 编译
 */
function isUtf8Text(buf) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf)
    return true
  } catch {
    return false
  }
}

/** 诊断输出是否属于编码问题（用于决定是否值得换编码重试） */
function hasEncodingIssue(lines) {
  return (lines || []).some(line => /unmappable|不可映射|编码|encoding/i.test(String(line)))
}

/**
 * 按源文件字节解码为文本（补偿编译需要改写源码行）。
 * @param buf - 源文件原始字节
 * @param preferUtf8 - 是否为合法 UTF-8（否则按 GBK 解码）
 * @returns 解码后的源码文本；解码失败时退回 UTF-8
 */
function decodeSourceText(buf, preferUtf8 = true) {
  if (!buf) return ''
  try {
    return new TextDecoder(preferUtf8 ? 'utf-8' : 'gbk').decode(buf)
  } catch {
    try {
      return new TextDecoder('utf-8').decode(buf)
    } catch {
      return ''
    }
  }
}

/**
 * 解析 javac 诊断输出为结构化错误行：`文件:行号: error: 消息`（兼容中文 locale 的错误/警告）。
 * @param lines - javac 原始输出行
 * @param sourceFile - 当前编译的源文件绝对路径（用于过滤其它文件的诊断）
 * @returns 去重后的诊断列表（行号、级别、消息）
 */
function parseJavacDiagnostics(lines, sourceFile = '') {
  const target = String(sourceFile || '').replace(/\\/g, '/').toLowerCase()
  const seen = new Set()
  const diagnostics = []
  for (const raw of lines || []) {
    const match = String(raw).match(/^(.*?\.java):(\d+):\s*(error|warning|错误|警告|致命错误)[:：]\s*(.*)$/i)
    if (!match) continue
    const file = match[1].replace(/\\/g, '/')
    if (target && !file.toLowerCase().endsWith(target.split('/').pop() || '')) continue
    const line = Number(match[2])
    const level = /warn|警告/i.test(match[3]) ? 'warning' : 'error'
    const message = String(match[4] || '').trim()
    const key = `${file}:${line}:${level}:${message}`
    if (seen.has(key)) continue
    seen.add(key)
    diagnostics.push({ file, line, level, message })
  }
  return diagnostics
}

/**
 * 判断 javac 诊断是否属于「语法/解析」错误。
 * javac 的特性是：只要解析阶段出现一条语法错误，就会整体跳过符号与类型检查，
 * 于是同一个文件里其它位置的「找不到符号」等错误全部不再输出；
 * 而 IDEA 用自己的解析器能同时给出多处错误。识别出这类错误后做一次补偿编译。
 * @param message - javac 诊断消息
 * @returns true 表示语法/解析类错误
 */
function isSyntaxErrorMessage(message) {
  const text = String(message || '')
  // 先排除语义类错误：即使中英文措辞里带 expected/缺少 等字样，也不应当命中
  if (/cannot find symbol|找不到符号|程序包.*不存在|package .* does not exist|incompatible types|不兼容的类型|cannot be applied|无法应用|is abstract|abstract|未覆盖|方法.*未定义|has private access|private/i.test(text)) {
    return false
  }
  return /illegal start|illegal character|illegal escape|unclosed|expected|not a statement|reached end of file|invalid method declaration|class, interface, or enum expected|malformed|非法的|未结束|需要|缺少|不是语句|无效的|意外的|应输入|无法解析的?标志/i.test(text)
}

/**
 * 插件临时目录：集中到 %LOCALAPPDATA%\dsh-f10-runner\tmp（可用 DSH_F10_TMP 覆盖）。
 * 集中而不是散落在 %TEMP%，是为了让用户能把这一个路径加进杀毒软件的排除项
 * （Windows Defender 的排除项不支持通配符，`dsh-f10-*` 这类前缀没法直接排除）。
 * @returns 目录绝对路径
 */
function pluginTempDir() {
  const override = String(process.env.DSH_F10_TMP || '').trim()
  if (override) return win32.normalize(override)
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || tmpdir()
  return win32.join(base, 'dsh-f10-runner', 'tmp')
}

/** 确保插件临时目录存在（Maven 的 -Dmdep.outputFile 不会自己建父目录） */
async function ensurePluginTempDir() {
  const dir = pluginTempDir()
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * 预编译检查的临时输出目录：按「工程 + 模块 + 文件」区分，检查结束后由调用方删除，
 * 避免每个检查过的源文件都在临时目录里留下一个带 .class 的目录。
 * @param projectDir - 工程根目录
 * @param moduleName - 模块名（同名相对路径的两个模块不能共用目录）
 * @param relativePath - 相对源码路径
 * @returns 临时目录绝对路径
 */
function javaCheckDirOf(projectDir, moduleName, relativePath) {
  const key = `${projectDir}::${moduleName || ''}::${relativePath}`
  return win32.join(pluginTempDir(), `javacheck-${createHash('sha1').update(key).digest('hex').slice(0, 12)}`)
}

export const LAUNCHER = 'gradle.bat'
export const PNPM_LAUNCHER = 'pnpm.cmd'
export const DEFAULT_DEBUG_PORT = 5005
export const DEFAULT_FRONTEND_PORT = 5173

const execFileAsync = promisify(execFile)

/**
 * 从 `netstat -ano` 输出里找出监听指定端口的 PID。
 * @param output - netstat 原始输出
 * @param port - 端口号
 * @returns 第一个匹配的 PID，未找到返回 0
 */
export function parseNetstatListeningPid(output, port) {
  const wanted = Number(port)
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > 65535) return 0
  for (const raw of String(output || '').split(/\r?\n/)) {
    const cols = raw.trim().split(/\s+/)
    // 典型行：TCP  0.0.0.0:8080  0.0.0.0:0  LISTENING  12345
    if (cols.length < 5) continue
    if (!/^(?:TCP|TCPv6)$/i.test(cols[0])) continue
    if (!/(?:LISTENING|侦听|监听)/i.test(cols[3])) continue
    const local = cols[1]
    const localPort = Number(local.slice(local.lastIndexOf(':') + 1))
    if (localPort !== wanted) continue
    const pid = Number(cols[4])
    if (Number.isInteger(pid) && pid > 0) return pid
  }
  return 0
}

/**
 * 从 `tasklist /FO CSV /NH` 输出里解析进程名。
 * @param output - tasklist 原始输出
 * @returns 进程名（找不到返回空串）
 */
export function parseTasklistName(output) {
  const line = String(output || '').split(/\r?\n/).find(item => item.trim())
  if (!line) return ''
  const match = line.match(/^"([^"]*)"/)
  return match ? match[1] : ''
}

/**
 * 查询端口占用：谁在监听这个端口（Windows 下用 netstat + tasklist）。
 * 只看不杀，便于用户在启动前先确认端口被什么程序占着。
 * @param port - 端口号
 * @param options.exec - 可替换的 execFile 实现（测试注入）
 * @returns { port, inUse, pid, name }
 */
export async function inspectPortUsage(port, { exec = execFileAsync } = {}) {
  const wanted = Number(port)
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > 65535) throw new Error('端口号无效')
  if (process.platform !== 'win32') throw new Error('端口占用查询目前仅支持 Windows')
  const netstat = await exec('netstat.exe', ['-ano'], { timeout: 8000, windowsHide: true }).catch(() => ({ stdout: '' }))
  const pid = parseNetstatListeningPid(netstat?.stdout || '', wanted)
  if (!pid) return { port: wanted, inUse: false, pid: 0, name: '' }
  const list = await exec('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { timeout: 5000, windowsHide: true })
    .catch(() => ({ stdout: '' }))
  return { port: wanted, inUse: true, pid, name: parseTasklistName(list?.stdout || '') }
}

/**
 * 结束占用端口的进程（taskkill /T /F）。
 * @param pid - 目标 PID
 * @param options.exec - 可替换的 execFile 实现（测试注入）
 * @returns { pid, killed }
 */
export async function killPortProcess(pid, { exec = execFileAsync } = {}) {
  const wanted = Number(pid)
  if (!Number.isInteger(wanted) || wanted <= 0) throw new Error('进程号无效')
  // 不杀自己和宿主进程，避免误点把 DSH 一起带走
  if (wanted === process.pid) throw new Error('不能结束 DSH 自身的进程')
  if (process.platform !== 'win32') throw new Error('结束占用进程目前仅支持 Windows')
  const result = await exec('taskkill.exe', ['/PID', String(wanted), '/T', '/F'], { timeout: 8000, windowsHide: true })
    .catch(error => ({ stderr: String(error?.message || error || ''), failed: true }))
  if (result?.failed) throw new Error('结束进程失败：' + String(result.stderr || '').split(/\r?\n/)[0])
  return { pid: wanted, killed: true }
}

const LOG_LIMIT = 2000
const MAX_LINE_LENGTH = 4096
const UTF8_JAVA_TOOL_OPTIONS = '-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8'

function javaUtf8Env() {
  const existing = process.env.JAVA_TOOL_OPTIONS ? process.env.JAVA_TOOL_OPTIONS.trim() + ' ' : ''
  return { JAVA_TOOL_OPTIONS: existing + UTF8_JAVA_TOOL_OPTIONS }
}

function portIsBusy(port) {
  return new Promise((resolve, reject) => {
    const socket = createServer()
    socket.once('error', error => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(true)
      else reject(error)
    })
    socket.listen({ host: '127.0.0.1', port, exclusive: true }, () => socket.close(() => resolve(false)))
  })
}

function applicationIsListening(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port, timeout: 500 })
    const finish = value => {
      socket.destroy()
      resolve(value)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.once('timeout', () => finish(false))
  })
}

async function checkExecutable(command) {
  if (command.includes('\\') || command.includes('/')) {
    await access(command)
    return
  }
  const pathEnv = process.env.PATH || process.env.Path || ''
  for (const dir of pathEnv.split(';').filter(Boolean)) {
    try {
      await access(win32.join(dir, command))
      return
    } catch {
      // continue scanning PATH
    }
  }
  throw new Error('找不到命令 ' + command)
}

function within(promise, ms) {
  let timer
  return Promise.race([
    promise,
    new Promise(resolve => { timer = setTimeout(() => resolve(false), ms) }),
  ]).finally(() => clearTimeout(timer))
}

function message(error) {
  return error instanceof Error ? error.message : String(error)
}

function validPort(value, label) {
  const num = Number(value)
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`${label}必须是 1-65535 之间的整数`)
  }
  return num
}

function cmdPrefix() {
  const windowsDirectory = process.env.SystemRoot || process.env.WINDIR
  const command = windowsDirectory ? win32.join(windowsDirectory, 'System32', 'cmd.exe') : 'cmd.exe'
  const codePage = windowsDirectory ? win32.join(windowsDirectory, 'System32', 'chcp.com') : 'chcp.com'
  // Set UTF-8 code page in the spawned console before starting child processes.
  return [command, '/d', '/v:off', '/c', codePage, '65001', '>nul', '&&']
}

function toGroovyString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

async function ensureBootRunInitScript({ debug = false, debugPort = DEFAULT_DEBUG_PORT, debugSuspend = true, hotloadDirs = [] } = {}) {
  const needCustomDebug = debug && (!debugSuspend || debugPort !== DEFAULT_DEBUG_PORT)
  const needHotload = Array.isArray(hotloadDirs) && hotloadDirs.length > 0
  if (!needCustomDebug && !needHotload) return null

  const lines = [
    'allprojects {',
    '  tasks.matching { it.name == "bootRun" }.configureEach {',
  ]
  if (needCustomDebug) {
    lines.push(`    jvmArgs("-agentlib:jdwp=transport=dt_socket,server=y,suspend=${debugSuspend ? 'y' : 'n'},address=127.0.0.1:${debugPort}")`)
  }
  if (needHotload) {
    lines.push('    jvmArgs("-XX:+EnableDynamicAgentLoading")')
    const listExpr = hotloadDirs.map(dir => `"${toGroovyString(dir)}"`).join(', ')
    lines.push(`    def hotDirs = [${listExpr}].collect { new File(it) }`)
    lines.push('    hotDirs.each { if (!it.exists()) it.mkdirs() }')
    lines.push('    classpath = project.files(hotDirs) + classpath')
  }
  lines.push('  }', '}', '')

  const script = lines.join('\n')
  const hash = createHash('sha1').update(script).digest('hex').slice(0, 12)
  const initPath = join(await ensurePluginTempDir(), `runner-init-${hash}.gradle`)
  await writeFile(initPath, script, 'utf8')
  return initPath
}

export function buildArguments(profile, debug, debugPort = DEFAULT_DEBUG_PORT, initScriptPath = null, debugSuspend = true, launcher = LAUNCHER) {
  const argv = [...cmdPrefix(), launcher, '--console=plain', '--no-daemon', 'bootRun']
  if (profile) argv.push('-PpackageProfile=' + profile)
  if (debug && debugSuspend && debugPort === DEFAULT_DEBUG_PORT) argv.push('--debug-jvm')
  if (initScriptPath) argv.push('--init-script', initScriptPath)
  return argv
}

export function buildCompileArguments(profile = '', tasks = ['classes'], launcher = LAUNCHER) {
  const argv = [...cmdPrefix(), launcher, '--console=plain', ...tasks]
  if (profile) argv.push('-PpackageProfile=' + profile)
  return argv
}

export function buildFrontendArguments(port = DEFAULT_FRONTEND_PORT, launcher = PNPM_LAUNCHER, { script = 'dev', bundler = 'vite' } = {}) {
  const scriptName = script || 'dev'
  const argv = [...cmdPrefix(), launcher, 'run', scriptName]
  if (port && (bundler === 'vite' || bundler === 'vue-cli')) {
    const isNpm = /^npm(?:\.(?:cmd|exe))?$/i.test(basename(launcher))
    if (isNpm) argv.push('--')
    argv.push('--port', String(port))
    if (bundler === 'vite') argv.push('--strictPort')
  }
  return argv
}

export function buildFrontendInstallArguments(launcher = PNPM_LAUNCHER) {
  return [...cmdPrefix(), launcher, 'install']
}

export function buildMavenArguments({
  mavenBin = 'mvn.bat',
  goals = ['tomcat7:run'],
  profile = '',
  settings = '',
  extraArgs = [],
} = {}) {
  const argv = [...cmdPrefix(), mavenBin, '-B']
  if (settings) argv.push('-s', settings)
  if (profile) argv.push('-P' + profile)
  if (Array.isArray(extraArgs) && extraArgs.length) argv.push(...extraArgs)
  argv.push(...goals)
  return argv
}

function jvmArguments(value, javaEnvironment = false) {
  const pattern = javaEnvironment ? /(?:[^\s"']+|"[^"]*"|'[^']*')+/g : /(?:[^\s"]+|"[^"]*")+/g
  return value?.match(pattern) || []
}

function isManagedJvmAgent(argument, configuredAgent, javaEnvironment = false) {
  const option = javaEnvironment
    ? argument.replace(/"([^"]*)"|'([^']*)'/g, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted)
    : argument.replaceAll('"', '')
  if (/^(?:-agentlib:jdwp(?:=|$)|-Xrunjdwp:|-Xdebug$)/i.test(option)) return true
  const path = /^-(?:javaagent|agentpath):([^=]+)/i.exec(option)?.[1]
  if (!path) return false
  const agent = win32.normalize(path).toLowerCase()
  return agent === configuredAgent || /^(?:lib)?jrebel(?:32|64)?\.(?:jar|dll|so|dylib)$/.test(win32.basename(agent))
}

export function buildMavenEnv({
  javaHome = '',
  mavenBin = '',
  debug = false,
  debugPort = DEFAULT_DEBUG_PORT,
  debugSuspend = true,
  jrebelJar = '',
  jrebel = Boolean(jrebelJar),
} = {}) {
  const env = {}
  if (javaHome) {
    env.JAVA_HOME = javaHome
    const javaBin = win32.join(javaHome, 'bin')
    const currentPath = process.env.Path || process.env.PATH || ''
    env.Path = currentPath ? `${javaBin};${currentPath}` : javaBin
    env.PATH = env.Path
  }
  if (mavenBin && /[\\/]bin[\\/]mvn\.(?:bat|cmd)$/i.test(mavenBin)) {
    const mavenHome = win32.dirname(win32.dirname(mavenBin))
    env.M2_HOME = mavenHome
    env.MAVEN_HOME = mavenHome
  }

  const arch32 = javaArchitecture(javaHome) === 'x86'
  const configuredAgent = jrebelJar ? win32.normalize(jrebelJar.trim()).toLowerCase() : ''
  const opts = jvmArguments(process.env.MAVEN_OPTS).filter(argument => !isManagedJvmAgent(argument, configuredAgent))
  const existingOpts = opts.join(' ')
  for (const key of ['JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS']) {
    const inherited = jvmArguments(process.env[key], true)
    const filtered = inherited.filter(argument => !isManagedJvmAgent(argument, configuredAgent, true))
    if (filtered.length !== inherited.length) env[key] = filtered.join(' ')
  }
  if (!/-Dfile\.encoding=/i.test(existingOpts)) opts.push('-Dfile.encoding=UTF-8')
  if (!/-Xmx\d+/i.test(existingOpts)) opts.push('-Xms512m', arch32 ? '-Xmx1024m' : '-Xmx2048m')
  if (debug) {
    opts.push(`-agentlib:jdwp=transport=dt_socket,server=y,suspend=${debugSuspend ? 'y' : 'n'},address=127.0.0.1:${debugPort}`)
  }
  if (jrebel && jrebelJar) opts.push(resolveJrebelJvmOption(jrebelJar, javaHome))
  env.MAVEN_OPTS = opts.join(' ')
  return env
}

export const DEPLOY_READY_PATTERN = /Server startup in \[[^\]]*\]/i

function containerJvmOptions({ debug, debugPort, debugSuspend, jrebelJar, jrebel, javaHome }) {
  const arch32 = javaArchitecture(javaHome) === 'x86'
  const configuredAgent = jrebelJar ? win32.normalize(jrebelJar.trim()).toLowerCase() : ''
  const opts = ['-Dfile.encoding=UTF-8', '-Xms512m', arch32 ? '-Xmx1024m' : '-Xmx2048m']
  if (debug) {
    opts.push(`-agentlib:jdwp=transport=dt_socket,server=y,suspend=${debugSuspend ? 'y' : 'n'},address=127.0.0.1:${debugPort}`)
  }
  if (jrebel && jrebelJar) opts.push(resolveJrebelJvmOption(jrebelJar, javaHome))
  const filterManaged = (value, javaEnvironment = false) =>
    jvmArguments(value, javaEnvironment).filter(argument => !isManagedJvmAgent(argument, configuredAgent, javaEnvironment))
  const inheritedJava = filterManaged(process.env.JAVA_OPTS, true)
  const inheritedCatalina = filterManaged(process.env.CATALINA_OPTS, true)
  return {
    javaOpts: [...inheritedJava, ...opts].join(' '),
    catalinaOpts: [...inheritedCatalina, ...opts].join(' '),
  }
}

export function buildContainerEnv({
  type = 'tomcat',
  home = '',
  javaHome = '',
  debug = false,
  debugPort = DEFAULT_DEBUG_PORT,
  debugSuspend = true,
  jrebelJar = '',
  jrebel = Boolean(jrebelJar),
} = {}) {
  const env = {}
  if (javaHome) {
    env.JAVA_HOME = javaHome
    const javaBin = win32.join(javaHome, 'bin')
    const currentPath = process.env.Path || process.env.PATH || ''
    env.Path = currentPath ? `${javaBin};${currentPath}` : javaBin
    env.PATH = env.Path
  }
  if (type === 'tomcat' && home) env.CATALINA_HOME = home
  const { javaOpts, catalinaOpts } = containerJvmOptions({ debug, debugPort, debugSuspend, jrebelJar, jrebel, javaHome })
  env.JAVA_OPTS = javaOpts
  if (type === 'tomcat') env.CATALINA_OPTS = catalinaOpts
  const configuredAgent = configuredAgentSafe(jrebelJar)
  for (const key of ['JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS']) {
    const all = jvmArguments(process.env[key], true)
    const filtered = all.filter(argument => !isManagedJvmAgent(argument, configuredAgent, true))
    if (filtered.length !== all.length) env[key] = filtered.join(' ')
  }
  return env
}

function configuredAgentSafe(jrebelJar) {
  return jrebelJar ? win32.normalize(jrebelJar.trim()).toLowerCase() : ''
}

export function resolveDeployContainer(external = {}, overrides = {}) {
  if (external.enabled === false) {
    throw new Error('外部容器已关闭：请在「环境配置 → F9 外部容器」开启后再使用')
  }
  const pick = (...values) => {
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return ''
  }
  const home = pick(overrides.containerHome, external.containerHome)
  if (!home) {
    throw new Error('部署式工程需要外部容器：请在「环境配置 → F9 外部容器」填写 Tomcat 或 TongWeb 安装目录')
  }
  let type = pick(overrides.containerType, external.containerType).toLowerCase()
  if (type && type !== 'tomcat' && type !== 'tongweb') {
    throw new Error('容器类型只支持 tomcat 或 tongweb：' + type)
  }
  if (!type) type = 'tomcat'
  const startScript = pick(overrides.startScript, external.startScript)
    || (type === 'tomcat' ? win32.join(home, 'bin', 'catalina.bat') : '')
  const deployDir = pick(overrides.deployDir, external.deployDir)
    || (type === 'tomcat' ? win32.join(home, 'webapps') : win32.join(home, 'applications'))
  return { type, home, startScript, deployDir }
}

export async function collectBuiltWars(projectDir) {
  const targetDir = win32.join(projectDir, 'target')
  const entries = await readdir(targetDir, { withFileTypes: true }).catch(() => [])
  const wars = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.war')) continue
    if (/^original-/i.test(entry.name) || /-sources\.war$|-javadoc\.war$/i.test(entry.name)) continue
    const path = win32.join(targetDir, entry.name)
    const info = await stat(path).catch(() => null)
    wars.push({ name: entry.name, path, mtimeMs: info?.mtimeMs ?? 0 })
  }
  return wars.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

const REBEL_XML_PATH = (dir) => win32.join(dir, 'rebel.xml')

function rebelXmlId(warClassesDir) {
  return basename(win32.dirname(warClassesDir)) || 'application'
}

function rebelClasspathDirs(warClassesDir, relatedModules) {
  const wanted = []
  const pushDir = dir => {
    const norm = win32.normalize(dir).replace(/\\/g, '/').replace(/\/+$/, '')
    if (!wanted.some(existing => existing.toLowerCase() === norm.toLowerCase())) wanted.push(norm)
  }
  // 模块目录在前：war 的 target/classes 里可能残留同名旧类（IDEA 历史输出等），
  // JRebel 按 rebel.xml 顺序解析类来源，模块目录优先才能让单文件热编译的新类生效
  for (const mod of (Array.isArray(relatedModules) ? relatedModules : [])) {
    if (!mod || mod.packaging === 'pom' || !mod.directory) continue
    pushDir(win32.join(mod.directory, 'target', 'classes'))
  }
  pushDir(warClassesDir)
  return wanted
}

function rebelDirTags(dirs) {
  return dirs.map(dir => `\t\t<dir name="${dir}"></dir>`).join('\n')
}

/** 重排 rebel.xml 的 classpath dir 顺序：按 wantedOrder 把模块目录移到前面（其余保持相对顺序）；顺序已正确则原样返回 */
function reorderRebelDirs(xml, wantedOrder) {
  const segMatch = /<classpath>([\s\S]*?)<\/classpath>/i.exec(xml)
  if (!segMatch) return xml
  const segment = segMatch[1]
  const tagMatches = segment.match(/<dir\s+name="[^"]+"\s*(?:\/>|>\s*<\/dir\s*>)/gi) || []
  if (tagMatches.length < 2) return xml
  const norm = p => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const wantedKeys = (wantedOrder || []).map(norm)
  const ordered = []
  const rest = []
  for (const tag of tagMatches) {
    const name = /name="([^"]+)"/i.exec(tag)?.[1] || ''
    ;(wantedKeys.includes(norm(name)) ? ordered : rest).push(tag)
  }
  // 按模块声明顺序排模块目录，其余（war 自身等）保持相对顺序
  ordered.sort((a, b) => {
    const ai = wantedKeys.indexOf(norm(/name="([^"]+)"/i.exec(a)?.[1] || ''))
    const bi = wantedKeys.indexOf(norm(/name="([^"]+)"/i.exec(b)?.[1] || ''))
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
  })
  const reorderedTags = [...ordered, ...rest].map(tag => `\t\t${tag.trim()}`)
  const currentTags = tagMatches.map(tag => `\t\t${tag.trim()}`)
  if (currentTags.join('\n') === reorderedTags.join('\n')) return xml
  return xml.replace(segMatch[0], `<classpath>\n${reorderedTags.join('\n')}\n\t</classpath>`)
}

/**
 * 把关联模块的 target/classes 补进 war 的 rebel.xml classpath：
 * JRebel 启动时读取 rebel.xml 一次，模块类若只从无 rebel.xml 的 jar 加载则永远无法热重载；
 * IDEA 生成的 rebel.xml 只含 war 自身目录，这里负责补齐模块目录（幂等，已存在则跳过）。
 * 返回新增的 dir 数量（0 表示无需变更）。
 */
export async function patchWarRebelXml(warClassesDir, relatedModules = []) {
  const wanted = rebelClasspathDirs(warClassesDir, relatedModules)
  const rebelPath = REBEL_XML_PATH(warClassesDir)
  let xml = null
  try {
    xml = await readFile(rebelPath, 'utf8')
  } catch {
    xml = null
  }
  if (!xml || !xml.includes('<')) {
    const webDir = win32.join(win32.dirname(warClassesDir), 'src', 'main', 'webapp').replace(/\\/g, '/')
    const generated = `<?xml version="1.0" encoding="UTF-8"?>\n`
      + `<!-- Generated by dsh-f10-runner：为 war 及关联模块目录启用 JRebel 热加载 -->\n`
      + `<application xmlns="http://www.zeroturnaround.com" xsi:schemaLocation="http://www.zeroturnaround.com http://update.zeroturnaround.com/jrebel/rebel-2_3.xsd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n`
      + `\t<id>${rebelXmlId(warClassesDir)}</id>\n`
      + `\t<classpath>\n${rebelDirTags(wanted)}\n\t</classpath>\n`
      + `\t<web>\n\t\t<link target="/">\n\t\t\t<dir name="${webDir}"></dir>\n\t\t</link>\n\t</web>\n`
      + `</application>\n`
    await writeFile(rebelPath, generated, 'utf8')
    return wanted.length
  }
  const lowerXml = xml.toLowerCase()
  const missing = wanted.filter(dir => !lowerXml.includes(`name="${dir.toLowerCase()}"`))
  let patched = xml
  if (missing.length && xml.includes('</classpath>')) {
    patched = xml.replace('</classpath>', `${rebelDirTags(missing)}\n\t</classpath>`)
  }
  // 重排：模块目录必须排在 war 自身目录之前（war target/classes 可能残留同名旧类）
  patched = reorderRebelDirs(patched, wanted)
  if (patched === xml) return 0
  await writeFile(rebelPath, patched, 'utf8')
  return missing.length || 1
}

export async function syncModuleClassesIntoWarOutput(warOutputDir, relatedModules = []) {
  const modules = (Array.isArray(relatedModules) ? relatedModules : []).filter(mod => mod && mod.packaging !== 'pom' && mod.directory)
  if (!modules.length) return 0
  await mkdir(warOutputDir, { recursive: true })
  let synced = 0
  for (const mod of modules) {
    const srcRoot = win32.join(mod.directory, 'target', 'classes')
    const walk = async dir => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const child = win32.join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(child)
          continue
        }
        if (!entry.name.toLowerCase().endsWith('.class')) continue
        const rel = win32.relative(srcRoot, child)
        const dst = win32.join(warOutputDir, rel)
        const [srcInfo, dstInfo] = await Promise.all([stat(child).catch(() => null), stat(dst).catch(() => null)])
        if (srcInfo && dstInfo && dstInfo.mtimeMs >= srcInfo.mtimeMs) continue
        await mkdir(dirname(dst), { recursive: true })
        await copyFile(child, dst)
        synced++
      }
    }
    await walk(srcRoot)
  }
  return synced
}

/**
 * 提取一个 Java 源文件里声明的所有顶层类型名（含包级私有类）。
 * Java 允许一个 .java 里写多个顶层类（只有 public 类的名字必须等于文件名），
 * 例如 JingJiaJFrameTool.java 里同时声明 `class JingJiaJFrameTool` 和 `class JingJiaToolWin`，
 * 会编译出 JingJiaJFrameTool.class + JingJiaToolWin.class，但不存在 JingJiaToolWin.java。
 * 判断某个 class 是否还有源码时必须把这类同文件伴生类算进去，不能只按同名 .java 判断。
 * @param source - .java 源文件文本
 * @returns 顶层类型名集合
 */
export function collectJavaTopLevelTypeNames(source) {
  const cleaned = String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\r\n]*/g, ' ')
    .replace(/"(?:\\.|[^"\\\r\n])*"/g, '""')
    .replace(/'(?:\\.|[^'\\\r\n])*'/g, "''")
  const names = new Set()
  let depth = 0
  let header = ''
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (ch === '{') {
      if (depth === 0) {
        const re = /\b(?:class|interface|enum)\s+([A-Za-z_$][\w$]*)/g
        let match
        while ((match = re.exec(header)) !== null) names.add(match[1])
        header = ''
      }
      depth++
    } else if (ch === '}') {
      if (depth > 0) depth--
      if (depth === 0) header = ''
    } else if (depth === 0) {
      header += ch
    }
  }
  return names
}

/**
 * 清理源码已删除但 target/classes 里还残留的 class（含内部类/匿名类）。
 * Maven 的增量 compile / install 不会删除失去源码的旧 .class：它们会继续留在模块输出、
 * 被同步进 war 的 target/classes，并被打进本地仓库 jar，导致 Spring 组件扫描仍把已删除的
 * @Controller / @RequestMapping 注册成 Bean（典型现象：删掉个性化同名 Action 后仍报 Bean 冲突）。
 * 注意：同一个 .java 里可以有多个顶层类（包级私有伴生类），它们的 .class 不一定有同名 .java；
 * 这里按「同一包目录下任一 .java 顶层声明了该类型」判断是否还有源码，绝不能只按同名 .java 判断，
 * 否则会误删 JingJiaToolWin 这种定义在 JingJiaJFrameTool.java 里的伴生类。
 * 模块没有 src/main/java 时不做任何事，避免误删非标准布局的输出。
 * @param moduleDir - F9 源码模块目录
 * @param warOutputDir - 可选的 war target/classes：同步删除同名的镜像 class
 * @returns 被清理的 class 相对路径列表
 */
export async function pruneOrphanModuleClasses(moduleDir, warOutputDir = '') {
  const classesRoot = win32.join(moduleDir, 'target', 'classes')
  const mainSourceRoot = win32.join(moduleDir, 'src', 'main', 'java')
  if (!(await stat(mainSourceRoot).catch(() => null))?.isDirectory?.()) return []
  const sourceRoots = [mainSourceRoot]
  const generatedRoot = win32.join(moduleDir, 'target', 'generated-sources')
  for (const entry of await readdir(generatedRoot, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) sourceRoots.push(win32.join(generatedRoot, entry.name))
  }
  const declaredByPackage = new Map()
  const declaredTypesIn = async relDir => {
    const key = String(relDir).toLowerCase()
    if (declaredByPackage.has(key)) return declaredByPackage.get(key)
    const names = new Set()
    for (const root of sourceRoots) {
      const sourceDir = win32.join(root, relDir)
      const entries = await readdir(sourceDir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.java')) continue
        const text = await readFile(win32.join(sourceDir, entry.name), 'utf8').catch(() => '')
        for (const name of collectJavaTopLevelTypeNames(text)) names.add(name)
      }
    }
    declaredByPackage.set(key, names)
    return names
  }
  const removed = []
  const walk = async dir => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const child = win32.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(child)
        continue
      }
      if (!entry.name.toLowerCase().endsWith('.class')) continue
      const baseName = entry.name.slice(0, -'.class'.length)
      if (/^(?:module|package)-info$/.test(baseName)) continue
      const rel = win32.relative(classesRoot, child)
      const relDir = win32.dirname(rel)
      const outer = baseName.split('$')[0]
      const declared = await declaredTypesIn(relDir)
      if (declared.has(outer)) continue
      await rm(child, { force: true })
      removed.push(rel)
      if (warOutputDir) await rm(win32.join(warOutputDir, rel), { force: true })
    }
  }
  await walk(classesRoot)
  return removed
}

function frontendKey(directory) {
  return directory + '::frontend'
}

function mainKey(directory, mainClass = '') {
  // 每个 main 类独立槽位：目录::main::主类全名，支持同时调试多个 main
  return directory + '::main' + (mainClass ? '::' + mainClass : '')
}

async function collectBuiltJars(buildDir) {
  const jars = []
  const candidates = [buildDir]
  const entries = await readdir(buildDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    if (['build', 'target', 'node_modules', 'gradle', 'dist', 'logs'].includes(entry.name)) continue
    candidates.push(join(buildDir, entry.name))
  }
  for (const dir of candidates) {
    const libsDir = join(dir, 'build', 'libs')
    const files = await readdir(libsDir, { withFileTypes: true }).catch(() => [])
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.jar')) continue
      if (/-(?:sources|javadoc|plain)\.jar$/i.test(file.name)) continue
      jars.push(join(libsDir, file.name))
    }
  }
  return jars
}

export function createRunner({
  spawnTerminal,
  getEnvironment = null,
  checkLauncher,
  checkFrontendLauncher = (launcher = PNPM_LAUNCHER) => checkExecutable(launcher),
  checkMavenLauncher = mavenBin => checkExecutable(mavenBin),
  checkJavaHome = javaHome => access(win32.join(javaHome, 'bin', 'java.exe')),
  checkFileExists = filePath => access(filePath),
  portBusy = portIsBusy,
  listening = applicationIsListening,
  stopGraceMs = 5000,
  // 进程被 terminate 之后最多等多久确认退出：不能无限等，否则停止请求会永久挂起
  stopConfirmMs = 0,
}) {
  const hasCustomCheckLauncher = typeof checkLauncher === 'function'
  const verifyLauncherBin = hasCustomCheckLauncher
    ? checkLauncher
    : (launcher => checkExecutable(launcher))
  const runs = new Map()
  // 上一次启动的阶段耗时（按工程目录），用于「本次 vs 上次」的启动瀑布对比
  const phaseHistory = new Map()
  // 单文件编译的第三方依赖 classpath 缓存（按 war 工程目录，30 分钟）
  const depClasspathCache = new Map()
  const DEP_CLASSPATH_TTL_MS = 30 * 60 * 1000
  // 磁盘缓存有效期更长：Maven 解析 classpath 会起一个完整 JVM，重启 DSH 后不该再付一次
  const DEP_CLASSPATH_DISK_TTL_MS = 12 * 60 * 60 * 1000

  /** 依赖 classpath 磁盘缓存文件路径（按工程目录 + maven settings 区分） */
  function depClasspathCachePath(projectDir, mavenSettings = '') {
    const key = createHash('sha1').update(`${String(projectDir).toLowerCase()}::${mavenSettings || ''}`).digest('hex').slice(0, 16)
    return win32.join(pluginTempDir(), `depcp-${key}.json`)
  }

  /**
   * 读取依赖 classpath 磁盘缓存：pom.xml 改动过（mtime 变化）或超期即视为失效，
   * 避免 pom 加了依赖后仍然用旧 classpath 编译。
   */
  async function readDepClasspathDiskCache(projectDir, mavenSettings = '', now = Date.now()) {
    const file = depClasspathCachePath(projectDir, mavenSettings)
    const raw = await readFile(file, 'utf8').catch(() => '')
    if (!raw) return null
    let parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
    if (!parsed?.deps || !(now - Number(parsed.at) < DEP_CLASSPATH_DISK_TTL_MS)) return null
    const pomStat = await stat(win32.join(projectDir, 'pom.xml')).catch(() => null)
    if (!pomStat?.isFile()) return null
    if (Number(parsed.pomMtimeMs) !== Math.round(pomStat.mtimeMs)) return null
    return { deps: String(parsed.deps), at: Number(parsed.at) }
  }

  /** 写入依赖 classpath 磁盘缓存（记录 pom.xml 的 mtime 作为失效条件） */
  async function writeDepClasspathDiskCache(projectDir, deps, at = Date.now(), mavenSettings = '') {
    const pomStat = await stat(win32.join(projectDir, 'pom.xml')).catch(() => null)
    const payload = { deps, at, pomMtimeMs: pomStat?.isFile() ? Math.round(pomStat.mtimeMs) : 0 }
    await writeFile(depClasspathCachePath(projectDir, mavenSettings), JSON.stringify(payload), 'utf8')
  }

  /**
   * 清理历史遗留的临时产物（24 小时前的预编译目录与 classpath 临时文件）。
   * 老版本只创建不删除，升级后这些残留不会自己消失，这里在插件加载时顺手扫一次。
   * 同时兼容旧版本散落在 %TEMP% 的 `dsh-f10-*` 残留。
   */
  async function cleanupStaleTempArtifacts() {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    const roots = []
    const current = pluginTempDir()
    roots.push({ dir: current, pattern: /^(?:javacheck-|depcp-|runner-init-|single-cp-|main-cp-)/ })
    // 旧版本把临时文件放在系统 %TEMP%，迁移后顺手清掉
    roots.push({ dir: tmpdir(), pattern: /^dsh-f10-(?:javacheck-|single-cp-|main-cp-|depcp-|runner-init-)/ })
    for (const { dir, pattern } of roots) {
      try {
        const entries = await readdir(dir, { withFileTypes: true })
        for (const entry of entries) {
          if (!pattern.test(entry.name)) continue
          const full = win32.join(dir, entry.name)
          const info = await stat(full).catch(() => null)
          if (!info || info.mtimeMs > cutoff) continue
          await rm(full, { recursive: true, force: true }).catch(() => {})
        }
      } catch {
        // 清理失败不影响插件运行
      }
    }
  }
  void cleanupStaleTempArtifacts()

  /**
   * 只读地取依赖 classpath：内存缓存（30 分钟）→ 磁盘缓存（12 小时 + pom 未改动）。
   * 返回 null 表示必须重新跑一次 Maven。
   */
  async function readDepClasspathCached(project, toolchain) {
    const now = Date.now()
    const memory = depClasspathCache.get(project.directory)
    if (memory?.deps && now - Number(memory.at) <= DEP_CLASSPATH_TTL_MS) return memory.deps
    const disk = await readDepClasspathDiskCache(project.directory, toolchain.mavenSettings, now).catch(() => null)
    if (disk?.deps) {
      depClasspathCache.set(project.directory, disk)
      return disk.deps
    }
    return null
  }

  /**
   * 解析工程依赖 classpath（缓存优先，必要时起 Maven）。
   * 每次重算都要起一个完整的 Maven JVM，所以单文件编译与调试 main 共用这一条路径。
   */
  async function resolveDepClasspath(project, toolchain) {
    const cached = await readDepClasspathCached(project, toolchain)
    if (cached) return cached
    const now = Date.now()
    const cpFile = win32.join(await ensurePluginTempDir(), `single-cp-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`)
    try {
      const cpHandle = await spawnTerminal({
        argv: buildMavenArguments({
          mavenBin: toolchain.mavenBin,
          goals: ['-q', 'dependency:build-classpath'],
          settings: toolchain.mavenSettings,
          extraArgs: [
            '-f', win32.join(project.directory, 'pom.xml'),
            '-Dmdep.outputFile=' + cpFile,
            '-Dmdep.pathSeparator=;',
          ],
        }),
        cwd: project.directory,
        env: buildMavenEnv({ javaHome: toolchain.javaHome, mavenBin: toolchain.mavenBin, jrebelJar: toolchain.jrebelJar, jrebel: false }),
        rows: 40,
        cols: 220,
        terminalType: 'xterm-256color',
        graceMs: stopGraceMs,
      })
      const cpOutcome = await cpHandle.done
      if ((cpOutcome?.exitCode ?? 1) !== 0) {
        throw new Error('解析依赖 classpath 失败（本地仓库可能缺少依赖 jar），请先执行一次模块同步')
      }
      const deps = (await readFile(cpFile, 'utf8')).replace(/\r?\n/g, '').trim()
      depClasspathCache.set(project.directory, { deps, at: now })
      await writeDepClasspathDiskCache(project.directory, deps, now, toolchain.mavenSettings).catch(() => {})
      return deps
    } finally {
      await rm(cpFile, { force: true }).catch(() => {})
    }
  }
  // 单文件编译互斥：同一文件 javac 进行中时跳过重复请求，避免并发写同一 class
  const singleFileCompiling = new Set()
  // 启动占位：启动链里第一个 await 之前就占位，防止连点/双窗口各起一份进程后互相覆盖 runs 表
  const startingKeys = new Set()
  let closed = false

  function logTag(run) {
    if (run?.target === 'frontend') return '[前端]'
    return run?.framework === 'f9' ? '[F9]' : '[F10]'
  }

  function recordEvent(run, level, text) {
    if (!run || !text) return
    // 运行时版本号：前端据此判断 /state 内容是否真的变化，做浅层去重（避免每 1.1 秒全量重渲染）
    run.rev = (run.rev || 0) + 1
    if (!run.events) run.events = []
    run.events.push({
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
      time: new Date().toISOString(),
      level,
      text: String(text).slice(0, 200),
    })
    if (run.events.length > 20) run.events.shift()
  }

  /**
   * 启动前把关联模块 class 增量同步进 war 输出目录（纯文件拷贝，毫秒级）：
   * JRebel 在类首次加载时才把它绑定到 rebel.xml 监控目录；若启动时 war 输出目录（WEB-INF/classes）没有该类，
   * webapp 类加载器会从仓库 jar 加载并永久绑定（不可热重载），之后热编译同步的新 class 永远不会生效。
   */
  async function syncWarClassesBeforeStart(run, project) {
    const related = (project.maven?.relatedModules || []).filter(mod => mod && mod.packaging !== 'pom' && mod.directory)
    if (!related.length) return
    try {
      const synced = await syncModuleClassesIntoWarOutput(win32.join(project.directory, 'target', 'classes'), related)
      if (synced > 0) {
        recordEvent(run, 'info', `启动前已同步 ${synced} 个模块 class 到 war 输出目录，模块 class 才能被 JRebel 热重载`)
      } else if (run.jrebel) {
        const missing = []
        for (const mod of related) {
          const info = await stat(win32.join(mod.directory, 'target', 'classes')).catch(() => null)
          if (!info) missing.push(mod.artifactId || mod.name || '模块')
        }
        if (missing.length === related.length) {
          recordEvent(run, 'warn', `关联模块尚未编译（${missing.join('、')} 缺少 target/classes），模块类将从仓库 jar 加载且无法热重载；请先点一次「热编译」或勾选「启动前同步模块」`)
        }
      }
    } catch (error) {
      append(run, `${logTag(run)} 模块 class 预同步失败：${message(error)}`, false)
    }
  }

  function append(run, text, isBackendRun = true) {
    const line = stripVTControlCharacters(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trimEnd()
    if (!line) return
    run.logs.push(line.slice(0, MAX_LINE_LENGTH))
    if (run.logs.length > LOG_LIMIT) run.logs.shift()
    // 日志内容变化（新增或裁剪）都会推进版本号，前端轮询据此跳过无变化的渲染
    run.rev = (run.rev || 0) + 1
    if (!isBackendRun || !run.active || run.status === 'stopping') return

    if (run.target === 'frontend') {
      if (/node_modules missing|'(?:vite|vue-cli-service)' (?:is not recognized|不是内部或外部命令)|Cannot find (?:package|module) '(?:vite|vue-cli-service)'/i.test(line)) {
        run.missingDeps = true
      }
      const localMatch = line.match(/\bLocal:\s+(https?:\/\/[^\s]+)/i)
      if (localMatch) {
        run.resolvedUrl = localMatch[1]
        run.startMarker = true
        void markReady(run)
      } else if (/\bready in \d+/i.test(line) || /\bApp running at:/i.test(line)) {
        run.startMarker = true
        void markReady(run)
      }
      return
    }

    if (run.mainRun && run.status === 'starting') {
      run.startMarker = true
      void markReady(run)
    }

    if (run.debug && run.debugPattern.test(line)) {
      if (run.debugSuspend === false) {
        if (!run.debugPortAnnounced) {
          run.debugPortAnnounced = true
          recordEvent(run, 'info', `调试端口已就绪 127.0.0.1:${run.debugPort}`)
        }
      } else {
        if (run.status !== 'waiting-debugger') {
          recordEvent(run, 'warn', `调试端口已监听 127.0.0.1:${run.debugPort}`)
        }
        run.status = 'waiting-debugger'
      }
    }

    const mainClassShort = (run.mainClass || run.project.mainClass || '').split('.').at(-1)
    if (run.framework === 'f9') {
      if (run.status === 'waiting-debugger'
        && (/\bScanning for projects\b/.test(line) || /\bRunning war on\b/i.test(line)
          || (mainClassShort && line.includes('Starting ' + mainClassShort)))) {
        run.status = 'starting'
      }
      if (/\bRunning war on\b/i.test(line)) {
        run.tomcatLoading = true
        void markReady(run)
      }
      if (run.runMode === 'deploy' && DEPLOY_READY_PATTERN.test(line)) {
        run.startMarker = true
        void markReady(run)
      }
      if (/Starting ProtocolHandler|开始协议处理句柄/i.test(line)
        || (mainClassShort && line.includes('Started ' + mainClassShort + ' in '))) {
        run.startMarker = true
        void markReady(run)
      }
      if (/JRebel:\s+(?:Directory|Monitoring)/i.test(line)) {
        run.hotloadReady = true
      }
      if (/JRebel:\s+Reloading class/i.test(line)) {
        run.hotloadCount = (run.hotloadCount || 0) + 1
        run.lastHotloadAt = new Date().toISOString()
      }
      return
    }

    if (run.status === 'waiting-debugger' && mainClassShort && line.includes('Starting ' + mainClassShort)) {
      run.status = 'starting'
    }
    if (mainClassShort && line.includes('Started ' + mainClassShort + ' in ')) {
      run.startMarker = true
      void markReady(run)
    }
    if (/ClassFile\s*监控服务已启动|ClassFile\s*\+\s*静态资源\s*监控服务/.test(line)) {
      run.hotloadReady = true
    }
    if (/(?:热加载|热重载|重新加载).*(?:成功|完成)/.test(line)) {
      run.hotloadCount = (run.hotloadCount || 0) + 1
      run.lastHotloadAt = new Date().toISOString()
    }
  }

  async function markReady(run) {
    if (!run.active || (!run.startMarker && !run.tomcatLoading) || run.status === 'stopping' || run.status === 'running') return
    const reachable = run.mainRun || await listening(run.port)
    if (reachable && run.active && run.status !== 'stopping') {
      run.status = 'running'
      markPhase(run, '应用就绪')
      const readyUrl = run.target === 'frontend' ? (run.resolvedUrl || run.url) : (run.url || run.project.url)
      recordEvent(run, 'ok', `已就绪${readyUrl ? '：' + readyUrl : (run.mainRun ? '（主类进程）' : '')}`)
    }
  }

  function formatStatus(run, includeLogs = false, target = 'backend') {
    if (!run) {
      return target === 'frontend'
        ? { status: 'idle', active: false, port: null, url: null, installing: false, installState: null, missingDeps: false, recentEvents: [], ...(includeLogs ? { logs: [] } : {}) }
        : { status: 'idle', active: false, runMode: null, mainRun: false, mainClass: '', hotloadReady: false, hotloadCount: 0, compiling: false, compileState: null, recentEvents: [], ...(includeLogs ? { logs: [] } : {}) }
    }
    if ((run.startMarker || run.tomcatLoading) && run.status === 'starting') void markReady(run)
    const recentEvents = (run.events || []).slice(-10).reverse()
    const phaseInfo = {
      phases: Array.isArray(run.phases) ? run.phases : [],
      lastPhases: (phaseHistory.get(run.project?.directory || run.cwd) || []).slice(),
      phaseStartAt: run.phaseStartAt || null,
    }
    if (run.target === 'frontend') {
      return {
        framework: 'frontend',
        status: run.status,
        active: run.active,
        port: run.port,
        url: run.resolvedUrl || run.url,
        startedAt: run.startedAt,
        exitCode: run.exitCode,
        error: run.error,
        installing: Boolean(run.installing),
        installState: run.installState || null,
        missingDeps: Boolean(run.missingDeps),
        rev: run.rev || 0,
        recentEvents,
        ...phaseInfo,
        ...(includeLogs ? { logs: run.logs.slice() } : {}),
      }
    }
    return {
      framework: run.framework || 'f10',
      runMode: run.runMode || null,
      mainRun: Boolean(run.mainRun),
      mainClass: run.mainClass || null,
      status: run.status,
      active: run.active,
      port: run.port,
      url: run.url || null,
      debug: run.debug,
      debugPort: run.debug ? run.debugPort : null,
      debugSuspend: run.debug ? run.debugSuspend !== false : null,
      profile: run.effectiveProfile,
      debugAddress: run.active && run.debug ? '127.0.0.1:' + run.debugPort : null,
      startedAt: run.startedAt,
      exitCode: run.exitCode,
      error: run.error,
      hotloadReady: Boolean(run.hotloadReady),
      hotloadCount: run.hotloadCount || 0,
      lastHotloadAt: run.lastHotloadAt || null,
      compiling: Boolean(run.compiling),
      compileState: run.compileState || null,
      jrebel: Boolean(run.jrebel),
      syncModules: run.syncModules !== false,
      rev: run.rev || 0,
      recentEvents,
      ...phaseInfo,
      ...(includeLogs ? { logs: run.logs.slice() } : {}),
    }
  }

  function status(directory, includeLogs = false) {
    const run = runs.get(directory)
    const state = formatStatus(run, includeLogs, run?.target || 'backend')
    // 没有运行记录时也把上次启动的阶段表带出去，前端才能对比「这次 vs 上次」
    if (!run) state.lastPhases = (phaseHistory.get(directory) || []).slice()
    return state
  }

  function statusFrontend(directory, includeLogs = false) {
    const direct = runs.get(directory)
    const run = direct?.target === 'frontend' ? direct : runs.get(frontendKey(directory))
    return formatStatus(run, includeLogs, 'frontend')
  }

  function listMainRuns(directory, includeLogs = false) {
    const prefix = mainKey(directory) + '::'
    return [...runs.entries()]
      .filter(([key, run]) => key.startsWith(prefix) && run && run.target === 'backend')
      .map(([, run]) => formatStatus(run, includeLogs, 'backend'))
  }

  /**
   * 记录启动阶段耗时（启动瀑布用）：每段保存「距本次启动开始的累计毫秒」。
   * 进程退出后把最后一次的阶段表存进 phaseHistory，供下次对比。
   */
  function markPhase(run, name) {
    if (!run) return
    const now = Date.now()
    if (!run.phaseStartAt) run.phaseStartAt = now
    if (!Array.isArray(run.phases)) run.phases = []
    run.phases.push({ name, ms: now - run.phaseStartAt })
    run.rev = (run.rev || 0) + 1
  }

  function savePhaseHistory(run) {
    if (!run?.phases?.length) return
    const key = run.project?.directory || run.cwd
    if (key) phaseHistory.set(key, run.phases.slice())
  }

  function watch(run, handle) {
    let tail = ''
    function flush() {
      if (tail) append(run, tail)
      tail = ''
    }
    handle.output.setEncoding('utf8')
    handle.output.on('data', chunk => {
      const lines = (tail + chunk).split(/\r?\n/)
      tail = lines.pop()
      for (const line of lines) append(run, line)
      if (tail.length > MAX_LINE_LENGTH) flush()
    })
    handle.output.once('end', flush)
    handle.output.on('error', error => append(run, `${logTag(run)} 日志读取失败：` + message(error)))
    const finish = (outcome, error) => {
      flush()
      run.active = false
      run.exitCode = outcome?.exitCode
      const stopped = run.status === 'stopping' || (!error && run.exitCode === 0)
      run.status = stopped ? 'stopped' : 'failed'
      const exitLabel = run.target === 'frontend' ? '前端服务' : (run.framework === 'f9' ? 'Maven / Tomcat' : 'Gradle')
      if (!stopped) run.error = error ? message(error) : `${exitLabel} 已退出，退出码 ` + (run.exitCode ?? '未知')
      savePhaseHistory(run)
      recordEvent(run, stopped ? 'info' : 'error', run.error || `已停止（端口 :${run.port} 已释放）`)
      append(run, `${logTag(run)} ` + (run.error ?? '进程已退出。'))
    }
    run.completion = handle.done.then(
      outcome => finish(outcome),
      error => finish(null, error),
    )
  }

  function assertPortsAvailable(requestedPorts, excludeRun = null) {
    for (const other of runs.values()) {
      if (!other.active || other === excludeRun) continue
      if (other.ports.some(port => requestedPorts.includes(port))) {
        throw new Error('另一个由插件启动的服务正在使用所需端口')
      }
    }
  }

  // 调试端口被占用时自动向后顺延（HTTP 应用端口保持不变），避免多工程同时调试互相顶端口
  async function findFreeDebugPort(startPort, httpPort, tries = 10) {
    let candidate = startPort
    for (let offset = 0; offset < tries; offset++, candidate++) {
      if (candidate > 65535) break
      if (httpPort && candidate === httpPort) continue
      const takenByRun = [...runs.values()].some(other => other.active && (other.ports || []).includes(candidate))
      if (takenByRun) continue
      if (!(await portBusy(candidate))) return candidate
    }
    throw new Error(`调试端口 ${startPort} 起连续 ${tries} 个端口均被占用，请在启动选项中更换起始调试端口`)
  }

  /**
   * 同步/热编译前清理关联源码模块里「源码已删除的残留 class」，同时删除 war 输出目录里的镜像 class。
   * 返回 [{ module, removed }]；有清理时写运行日志提示（后续的 mvn install 会重新打包模块 jar）。
   */
  async function pruneStaleRelatedModuleClasses(run, project) {
    const warOutputDir = win32.join(project.directory, 'target', 'classes')
    const related = (project.maven?.relatedModules || []).filter(mod => mod && mod.directory && mod.packaging !== 'pom')
    const pruned = []
    for (const mod of related) {
      try {
        const removed = await pruneOrphanModuleClasses(mod.directory, warOutputDir)
        if (removed.length) pruned.push({ module: mod, removed })
      } catch (error) {
        append(run, `[F9] 清理残留 class 失败（${mod.artifactId || mod.name || mod.directory}）：${message(error)}`, false)
      }
    }
    if (pruned.length) {
      const count = pruned.reduce((total, item) => total + item.removed.length, 0)
      const detail = pruned.map(item => `${item.module.artifactId || item.module.name || win32.basename(item.module.directory)}(${item.removed.length})`).join('、')
      const text = `检测到源码已删除的残留 class ${count} 个（${detail}），已从模块 target/classes 和 war 输出目录清理；将重新打包模块 jar 后重启生效`
      append(run, `[F9] ${text}`, false)
      recordEvent(run, 'warn', `已清理 ${count} 个已删除源码的残留 class（${detail}）`)
    }
    return pruned
  }

  function buildF9PrebuildSteps(project, settings, mavenBin) {
    const related = project.maven?.relatedModules || []
    if (!related.length) return []
    const agg = project.maven?.parentAggregator
    if (agg && Array.isArray(agg.moduleArgs) && agg.moduleArgs.length) {
      return [{
        cwd: agg.directory,
        label: agg.name,
        argv: buildMavenArguments({
          mavenBin,
          goals: ['install', '-DskipTests'],
          settings,
          extraArgs: ['-pl', agg.moduleArgs.join(',')],
        }),
      }]
    }
    return related.map(mod => ({
      cwd: mod.directory,
      label: mod.artifactId || mod.name,
      argv: buildMavenArguments({
        mavenBin,
        goals: ['install', '-DskipTests'],
        settings,
        extraArgs: mod.packaging === 'pom' ? ['-N'] : [],
      }),
    }))
  }

  async function runMavenPrebuildSteps(run, steps, env) {
    for (const step of steps) {
      if (run.controller.signal.aborted) return false
      const displayStart = Math.max(4, step.argv.indexOf('&&') + 1)
      append(run, `[F9 预构建] (${step.label}) ${step.argv.slice(displayStart).join(' ')}`, false)
      const handle = await spawnTerminal({
        argv: step.argv,
        cwd: step.cwd,
        env,
        rows: 40,
        cols: 220,
        terminalType: 'xterm-256color',
        graceMs: stopGraceMs,
        signal: run.controller.signal,
      })
      run.preBuildHandle = handle

      let tail = ''
      const flush = () => {
        if (tail) append(run, tail, false)
        tail = ''
      }
      handle.output.setEncoding('utf8')
      handle.output.on('data', chunk => {
        const lines = (tail + chunk).split(/\r?\n/)
        tail = lines.pop()
        for (const line of lines) append(run, line, false)
        if (tail.length > MAX_LINE_LENGTH) flush()
      })
      handle.output.once('end', flush)
      handle.output.on('error', error => append(run, '[F9 预构建] 日志读取失败：' + message(error), false))

      const outcome = await handle.done
      flush()
      run.preBuildHandle = null
      if (run.controller.signal.aborted) return false
      const exitCode = outcome?.exitCode ?? 1
      if (exitCode !== 0) {
        throw new Error(`模块 ${step.label} 构建失败（退出码 ${exitCode}）`)
      }
    }
    return true
  }

  async function launch(run, prepareLaunch) {
    try {
      await run.verifyLauncher()
      markPhase(run, '环境校验')
      for (const [port, label] of run.portChecks) {
        if (await portBusy(port)) throw new Error(label + '端口 ' + port + ' 已被占用')
      }
      if (run.controller.signal.aborted) return
      const prepared = await prepareLaunch()
      markPhase(run, '前置构建/依赖同步')
      if (!prepared || run.controller.signal.aborted) return
      const argv = Array.isArray(prepared) ? prepared : prepared.argv
      const env = Array.isArray(prepared)
        ? (run.target === 'backend' ? javaUtf8Env() : undefined)
        : prepared.env
      const displayStart = Math.max(4, argv.indexOf('&&') + 1)
      recordEvent(run, 'info', '开始启动…')
      append(run, `${logTag(run)} 已执行 ` + argv.slice(displayStart).join(' '))
      run.handle = await spawnTerminal({
        argv,
        cwd: run.cwd,
        ...(env ? { env } : {}),
        rows: 40,
        cols: 220,
        terminalType: 'xterm-256color',
        graceMs: stopGraceMs,
        signal: run.controller.signal,
      })
      watch(run, run.handle)
      markPhase(run, '拉起进程')
    } catch (error) {
      if (run.status === 'stopping') return
      run.status = 'failed'
      run.error = message(error)
      recordEvent(run, 'error', run.error)
      append(run, `${logTag(run)} ` + run.error)
    } finally {
      if (!run.handle) {
        run.active = false
        if (run.status === 'stopping') run.status = 'stopped'
      }
    }
  }

  async function readEnvSnapshot() {
    if (typeof getEnvironment === 'function') {
      return getEnvironment()
    }
    if (hasCustomCheckLauncher) return null
    return inspectEffectiveEnvironment({})
  }

  function resolveF10LauncherPath(project, opts = {}, envSnap = null) {
    const explicit = typeof opts.gradleLauncher === 'string' ? opts.gradleLauncher.trim() : ''
    if (explicit) return explicit
    const fromEnv = envSnap?.effective?.f10?.gradleLauncher || ''
    if (fromEnv) return fromEnv
    const fromProj = project?.f10?.toolchain?.gradleLauncher || ''
    if (fromProj) return fromProj
    if (!envSnap && hasCustomCheckLauncher) return LAUNCHER
    return ''
  }

  function resolveF9ToolchainOptions(project, opts = {}, envSnap = null) {
    const detected = project.maven?.toolchain || {}
    const globalF9 = envSnap?.effective?.f9 || {}
    return {
      javaHome: (typeof opts.javaHome === 'string' ? opts.javaHome.trim() : '') || detected.javaHome || globalF9.javaHome || '',
      mavenBin: (typeof opts.mavenBin === 'string' ? opts.mavenBin.trim() : '') || detected.mavenBin || globalF9.mavenBin || '',
      mavenSettings: typeof opts.mavenSettings === 'string' && opts.mavenSettings.trim()
        ? opts.mavenSettings.trim()
        : (detected.mavenSettings || globalF9.mavenSettings || ''),
      jrebelJar: (typeof opts.jrebelJar === 'string' ? opts.jrebelJar.trim() : '') || detected.jrebelJar || globalF9.jrebelJar || '',
    }
  }

  async function verifyF9Toolchain(toolchain, { requireJrebel = false } = {}) {
    if (!toolchain.mavenBin) {
      throw new Error('未找到 Maven（mvn.bat），请在「环境配置」或「项目配置」中指定 Maven 路径')
    }
    await checkMavenLauncher(toolchain.mavenBin).catch(() => {
      throw new Error('找不到 Maven 命令：' + toolchain.mavenBin)
    })
    if (!toolchain.javaHome) {
      throw new Error('未找到 JDK 8（JAVA_HOME），请在「环境配置」或「项目配置」中指定 JDK 8 目录')
    }
    await checkJavaHome(toolchain.javaHome).catch(() => {
      throw new Error('JDK 路径无效（缺少 bin/java.exe）：' + toolchain.javaHome)
    })
    if (toolchain.mavenSettings) {
      await checkFileExists(toolchain.mavenSettings).catch(() => {
        throw new Error('找不到 Maven settings.xml：' + toolchain.mavenSettings)
      })
    }
    if (requireJrebel) {
      if (!toolchain.jrebelJar) {
        throw new Error('已开启 JRebel，请在「环境配置」或「项目配置」选择匹配的 Agent DLL 或发行包中的 jrebel.jar')
      }
      await checkFileExists(toolchain.jrebelJar).catch(() => {
        throw new Error('找不到 JRebel Agent：' + toolchain.jrebelJar)
      })
    }
  }

  function applyFrontendEnvOverride(launcher, packageManager, envSnap) {
    const feEff = envSnap?.effective?.frontend
    if (!feEff) return launcher
    const isBare = !launcher.includes('\\') && !launcher.includes('/')
    if (!isBare) return launcher
    if (packageManager === 'pnpm' && feEff.pnpmBin) return feEff.pnpmBin
    if (packageManager === 'yarn' && feEff.yarnBin) return feEff.yarnBin
    if (packageManager === 'npm' && feEff.npmBin) return feEff.npmBin
    return launcher
  }

  function resolveFrontendSpec(project, envSnap = null) {
    if (project?.framework === 'frontend') {
      const web = project.web || {}
      const pm = web.packageManager || 'pnpm'
      const rawLauncher = web.launcher || (pm === 'yarn' ? 'yarn.cmd' : (pm === 'npm' ? 'npm.cmd' : PNPM_LAUNCHER))
      return {
        key: project.directory,
        directory: project.directory,
        installDirectory: web.installDirectory || project.directory,
        port: project.port || DEFAULT_FRONTEND_PORT,
        basePath: project.basePath || '/',
        url: project.url || null,
        launcher: applyFrontendEnvOverride(rawLauncher, pm, envSnap),
        packageManager: pm,
        devScript: web.devScript || 'dev',
        bundler: web.bundler || 'vite',
        isStandalone: true,
      }
    }
    if (project?.frontend) {
      const fe = project.frontend
      const pm = fe.packageManager || 'pnpm'
      const rawLauncher = fe.launcher || (pm === 'yarn' ? 'yarn.cmd' : (pm === 'npm' ? 'npm.cmd' : PNPM_LAUNCHER))
      return {
        key: frontendKey(project.directory),
        directory: fe.directory,
        installDirectory: fe.installDirectory || fe.directory,
        port: fe.port || DEFAULT_FRONTEND_PORT,
        basePath: fe.basePath || '/',
        url: fe.url || null,
        launcher: applyFrontendEnvOverride(rawLauncher, pm, envSnap),
        packageManager: pm,
        devScript: fe.devScript || 'dev',
        bundler: fe.bundler || 'vite',
        isStandalone: false,
      }
    }
    return null
  }

  async function startFrontendSpec(project, spec, { port } = {}) {
    const prevRun = runs.get(spec.key)
    if (prevRun?.active) throw new Error('前端开发服务器已在运行')
    if (prevRun?.installing) throw new Error('正在安装前端依赖，请稍候')

    const targetPort = validPort(port ?? spec.port ?? DEFAULT_FRONTEND_PORT, '前端端口')
    assertPortsAvailable([targetPort])
    const basePath = spec.basePath || '/'
    const expectedUrl = 'http://localhost:' + targetPort + basePath

    const run = {
      target: 'frontend',
      framework: 'frontend',
      project,
      cwd: spec.directory,
      port: targetPort,
      url: expectedUrl,
      resolvedUrl: null,
      ports: [targetPort],
      portChecks: [[targetPort, '前端']],
      verifyLauncher: () => checkFrontendLauncher(spec.launcher).catch(() => {
        throw new Error(`找不到 ${spec.packageManager} 启动命令：${spec.launcher}，请在「环境配置」中维护路径或检查 PATH`)
      }),
      status: 'starting',
      active: true,
      logs: [],
      events: prevRun?.events ? prevRun.events.slice(-10) : [],
      startedAt: new Date().toISOString(),
      controller: new AbortController(),
      installing: false,
      installState: prevRun?.installState || null,
      missingDeps: false,
      frontendSpec: spec,
    }
    runs.set(spec.key, run)
    run.launch = launch(run, async () => buildFrontendArguments(run.port, spec.launcher, {
      script: spec.devScript,
      bundler: spec.bundler,
    }))
    await run.launch
    return formatStatus(run, true, 'frontend')
  }

  /**
   * 启动入口（带并发占位）。
   * 真正的「已有任务」检查在 startInner 内部、且位于若干 await 之后，
   * 两个并发请求都能通过检查并各自 spawn 一份进程，后写入 runs 的会覆盖前者，
   * 前一份进程因此失去句柄（stop/dispose 都停不掉）。这里在任何 await 之前先占位。
   */
  async function start(project, opts = {}) {
    if (closed) throw new Error('插件正在关闭')
    const isFrontend = project?.framework === 'frontend'
    const guardKey = isFrontend ? '' : String(project?.directory || '')
    if (guardKey) {
      if (startingKeys.has(guardKey)) throw new Error('该项目已有启动任务：正在启动中，请稍候')
      startingKeys.add(guardKey)
    }
    try {
      return await startInner(project, opts)
    } finally {
      if (guardKey) startingKeys.delete(guardKey)
    }
  }

  async function startInner(project, opts = {}) {
    if (closed) throw new Error('插件正在关闭')
    const envSnap = await readEnvSnapshot()
    if (project?.framework === 'frontend') {
      const spec = resolveFrontendSpec(project, envSnap)
      return startFrontendSpec(project, spec, { port: opts.port })
    }

    const {
      profile = '',
      debug = false,
      debugPort = envSnap?.effective?.defaults?.debugPort || DEFAULT_DEBUG_PORT,
      debugSuspend = true,
      syncModules = true,
      jrebel = false,
      gradleLauncher = '',
      javaHome = '',
      mavenBin = '',
      mavenSettings = '',
      jrebelJar = '',
      containerType = '',
      containerHome = '',
      startScript = '',
      deployDir = '',
    } = opts
    if (runs.get(project.directory)?.active) throw new Error('该项目已有启动任务')
    const isF9 = project.framework === 'f9'
    if (!project.port || !project.url) {
      throw new Error(isF9 ? '请先检查 pom.xml 中的 Tomcat 端口和上下文路径' : '请先检查 application.properties 中的应用端口和访问路径')
    }
    if (profile && !project.profiles.includes(profile)) throw new Error('该项目没有这个依赖配置')

    const preferredDebugPort = debug ? validPort(debugPort ?? DEFAULT_DEBUG_PORT, '调试端口') : DEFAULT_DEBUG_PORT
    if (debug && preferredDebugPort === project.port) {
      throw new Error('应用端口和调试端口同为 ' + preferredDebugPort)
    }
    // 调试端口被占用（系统占用或插件其他运行中的服务占用）时自动顺延
    let resolvedDebugPort = preferredDebugPort
    let debugPortShift = null
    if (debug) {
      const freePort = await findFreeDebugPort(preferredDebugPort, project.port)
      if (freePort !== preferredDebugPort) {
        debugPortShift = { from: preferredDebugPort, to: freePort }
        resolvedDebugPort = freePort
      }
    }
    const requestedPorts = [project.port, ...(debug ? [resolvedDebugPort] : [])]
    assertPortsAvailable(requestedPorts)

    const prevRun = runs.get(project.directory)
    const effectiveProfile = profile || project.defaultProfile
    const resolvedMainClass = isF9
      ? (project.profileMainClasses?.[effectiveProfile] || project.mainClass || '')
      : project.mainClass

    const toolchain = isF9
      ? resolveF9ToolchainOptions(project, { javaHome, mavenBin, mavenSettings, jrebelJar }, envSnap)
      : null
    const explicitAgent = (typeof jrebelJar === 'string' && jrebelJar.trim()) || envSnap?.settings?.f9?.jrebelJar
    const f10Launcher = isF9 ? '' : resolveF10LauncherPath(project, { gradleLauncher }, envSnap)
    const isDeploy = isF9 && project.runMode === 'deploy'
    const externalSetting = envSnap?.effective?.f9?.external || {}
    // 全局开关：关闭后即使容器目录已配置也不使用外部容器，部署式工程直接走内嵌 Tomcat 7
    const externalEnabled = externalSetting.enabled !== false
    const containerOverrides = { containerType, containerHome, startScript, deployDir }

    const hotloadDirs = !isF9 && project.hotload?.classfileEnabled ? (project.hotload.classDirs || []) : []
    const run = {
      target: 'backend',
      framework: isF9 ? 'f9' : 'f10',
      project,
      cwd: project.directory,
      runMode: project.runMode || 'embedded',
      url: null,
      container: null,
      port: project.port,
      ports: requestedPorts,
      portChecks: isDeploy ? [] : [[project.port, '应用'], ...(debug ? [[resolvedDebugPort, '调试']] : [])],
      verifyLauncher: isF9
        ? async () => {
            const detected = project.maven?.toolchain
            if (jrebel && !explicitAgent && (toolchain.javaHome !== detected?.javaHome || toolchain.mavenBin !== detected?.mavenBin)) {
              toolchain.jrebelJar = await detectJrebelAgent(toolchain) || toolchain.jrebelJar
            }
            await verifyF9Toolchain(toolchain, { requireJrebel: Boolean(jrebel) })
            if (isDeploy && externalEnabled) {
              // 启用了外部容器才走部署流程；解析失败或未配置时回退为内嵌 Tomcat 7 直跑
              try {
                const container = resolveDeployContainer(externalSetting, containerOverrides)
                await checkFileExists(container.startScript)
                run.container = container
              } catch {
                run.container = null
                run.embeddedFallback = true
              }
            } else if (isDeploy) {
              // 开关关闭：保留已配置的容器参数但不使用，走内嵌 Tomcat 7
              run.container = null
              run.embeddedFallback = true
            }
          }
        : async () => {
            if (!f10Launcher) {
              throw new Error('未探测到 F10 Gradle 启动脚本，请在「环境配置」中维护 gradle21.cmd 或 gradle.bat 路径')
            }
            await verifyLauncherBin(f10Launcher).catch(() => {
              throw new Error('找不到 F10 启动脚本：' + f10Launcher)
            })
          },
      status: 'starting',
      active: true,
      logs: [],
      events: prevRun?.events ? prevRun.events.slice(-10) : [],
      debug,
      debugPort: resolvedDebugPort,
      debugSuspend: debug ? debugSuspend !== false : true,
      debugPortAnnounced: false,
      debugPattern: new RegExp('\\bListening for transport dt_socket at address:\\s*(?:[^\\s:]+:)?' + resolvedDebugPort + '\\b'),
      selectedProfile: profile,
      effectiveProfile,
      mainClass: resolvedMainClass,
      syncModules: syncModules !== false,
      jrebel: Boolean(isF9 && jrebel),
      gradleLauncher: f10Launcher,
      toolchainOverrides: isF9 ? { javaHome, mavenBin, mavenSettings, jrebelJar } : (gradleLauncher ? { gradleLauncher } : null),
      tomcatLoading: false,
      startedAt: new Date().toISOString(),
      controller: new AbortController(),
      preBuildHandle: null,
      hotloadReady: false,
      hotloadCount: 0,
      lastHotloadAt: null,
      compiling: Boolean(prevRun?.compiling),
      compileState: prevRun?.compileState || null,
      compileController: prevRun?.compileController || null,
      compileHandle: prevRun?.compileHandle || null,
    }
    runs.set(project.directory, run)
    if (debugPortShift) {
      recordEvent(run, 'warn', `调试端口 ${debugPortShift.from} 被占用，已自动改用 ${debugPortShift.to}`)
      append(run, `${logTag(run)} 调试端口 ${debugPortShift.from} 被占用，已自动改用 ${debugPortShift.to}（应用端口 ${project.port} 不变）。`)
    }

    if (isDeploy) {
      run.launch = launch(run, async () => {
        const syncPrebuild = async () => {
          if (run.syncModules && (project.maven?.relatedModules?.length > 0)) {
            recordEvent(run, 'info', `正在同步 ${project.maven.relatedModules.length} 个源码模块…`)
            await pruneStaleRelatedModuleClasses(run, project)
            const steps = buildF9PrebuildSteps(project, toolchain.mavenSettings, toolchain.mavenBin)
            const preEnv = buildMavenEnv({
              javaHome: toolchain.javaHome,
              mavenBin: toolchain.mavenBin,
              jrebelJar: toolchain.jrebelJar,
              jrebel: false,
            })
            const synced = await runMavenPrebuildSteps(run, steps, preEnv)
            if (!synced || run.controller.signal.aborted) return false
          }
          return true
        }

        if (run.container) {
          const container = run.container

          // 端口优先级：pom properties 的 maven.tomcat.port（部署式标准版约定）> 容器 server.xml > 工程展示端口
          const pomDeclaresPort = project.maven?.tomcatPortSource === 'property' && project.port
          let containerXmlPort = null
          if (!pomDeclaresPort && container.type === 'tomcat') {
            containerXmlPort = await inspectTomcatHttpPort(container.home).catch(() => null)
          }
          const deployPort = pomDeclaresPort ? project.port : (containerXmlPort || project.port || 8080)
          if (container.type === 'tomcat') {
            const actualXmlPort = containerXmlPort ?? await inspectTomcatHttpPort(container.home).catch(() => null)
            if (actualXmlPort && actualXmlPort !== deployPort) {
              recordEvent(run, 'warn', `容器 server.xml 的 HTTP 端口（${actualXmlPort}）与 pom 声明的 maven.tomcat.port（${deployPort}）不一致，应用将监听 ${deployPort}，请调整容器 conf/server.xml`)
            }
          }
          run.port = deployPort
          run.url = 'http://localhost:' + deployPort + (project.contextPath || '/')
          const deployPorts = [deployPort, ...(run.debug ? [run.debugPort] : [])]
          assertPortsAvailable(deployPorts, run)
          run.ports = deployPorts

          const synced = await syncPrebuild()
          if (!synced || run.controller.signal.aborted) return null

          await syncWarClassesBeforeStart(run, project)

          // 打包前补写 rebel.xml：把关联模块目录写进 classpath，随 war 一起部署，模块 class 才可热重载
          try {
            const addedDirs = await patchWarRebelXml(win32.join(project.directory, 'target', 'classes'), project.maven?.relatedModules)
            if (addedDirs > 0) recordEvent(run, 'info', `已把 ${addedDirs} 个关联模块目录写入 rebel.xml，模块 class 支持热重载`)
          } catch (error) {
            append(run, `${logTag(run)} rebel.xml 补写失败：${message(error)}`, false)
          }

          recordEvent(run, 'info', '正在打包 war（package -DskipTests）…')
          const packageEnv = buildMavenEnv({
            javaHome: toolchain.javaHome,
            mavenBin: toolchain.mavenBin,
            jrebelJar: toolchain.jrebelJar,
            jrebel: false,
          })
          const packageStep = [{
            cwd: project.directory,
            label: project.name,
            argv: buildMavenArguments({
              mavenBin: toolchain.mavenBin,
              goals: ['package', '-DskipTests'],
              profile: run.selectedProfile,
              settings: toolchain.mavenSettings,
            }),
          }]
          const packaged = await runMavenPrebuildSteps(run, packageStep, packageEnv)
          if (!packaged || run.controller.signal.aborted) return null

          const wars = await collectBuiltWars(project.directory)
          if (!wars.length) {
            throw new Error('打包完成，但在 target 目录未找到 war 产物，请检查 pom.xml 的 war 配置')
          }
          const contextName = (project.contextPath || ('/' + project.name)).replace(/^\/+|\/+$/g, '') || project.name
          const deployedWarPath = win32.join(container.deployDir, contextName + '.war')
          const deployedDir = win32.join(container.deployDir, contextName)
          await mkdir(container.deployDir, { recursive: true })
          await rm(deployedWarPath, { force: true, recursive: true })
          await rm(deployedDir, { force: true, recursive: true })
          await copyFile(wars[0].path, deployedWarPath)
          recordEvent(run, 'info', `已部署 war：${wars[0].name} → ${deployedWarPath}`)

          const env = buildContainerEnv({
            type: container.type,
            home: container.home,
            javaHome: toolchain.javaHome,
            debug: run.debug,
            debugPort: run.debugPort,
            debugSuspend: run.debugSuspend,
            jrebelJar: toolchain.jrebelJar,
            jrebel: run.jrebel,
          })
          const argv = [...cmdPrefix(), container.startScript, ...(container.type === 'tomcat' ? ['run'] : [])]
          return { argv, env }
        }

        // 未启用/未配置外部容器：内嵌 Tomcat 7 直跑（tomcat7-maven-plugin 全限定目标，与 1.0.0.0 内嵌模式同款）
        recordEvent(run, 'info', (externalEnabled ? '未配置外部容器' : '外部容器已关闭')
          + '，以内嵌 Tomcat 7 直跑（org.apache.tomcat.maven:tomcat7-maven-plugin:2.2:run）')
        run.port = project.port || 8080
        run.url = 'http://localhost:' + run.port + (project.contextPath || '/')
        const embeddedPorts = [run.port, ...(run.debug ? [run.debugPort] : [])]
        assertPortsAvailable(embeddedPorts, run)
        run.ports = embeddedPorts

        const synced = await syncPrebuild()
        if (!synced || run.controller.signal.aborted) return null

        await syncWarClassesBeforeStart(run, project)

        // JRebel 只在 JVM 启动时读取一次 rebel.xml：补写关联模块目录后，
        // 热编译同步到 war 输出目录（或模块自身 target/classes）的 class 才会被重载
        try {
          const addedDirs = await patchWarRebelXml(win32.join(project.directory, 'target', 'classes'), project.maven?.relatedModules)
          if (addedDirs > 0) recordEvent(run, 'info', `已把 ${addedDirs} 个关联模块目录写入 rebel.xml，模块 class 支持热重载`)
        } catch (error) {
          append(run, `${logTag(run)} rebel.xml 补写失败：${message(error)}`, false)
        }

        const extraArgs = ['-Dmaven.tomcat.port=' + run.port]
        // Tomcat 7 的 context path 不允许以 / 结尾（展示用 contextPath 带尾斜杠，需归一化）
        const tomcatContextPath = (project.contextPath || '').replace(/\/+$/, '') || '/'
        if (tomcatContextPath !== '/') {
          extraArgs.push('-Dmaven.tomcat.path=' + tomcatContextPath)
        } else {
          extraArgs.push('-Dmaven.tomcat.path=/')
        }
        return {
          argv: buildMavenArguments({
            mavenBin: toolchain.mavenBin,
            goals: ['org.apache.tomcat.maven:tomcat7-maven-plugin:2.2:run'],
            profile: run.selectedProfile,
            settings: toolchain.mavenSettings,
            extraArgs,
          }),
          env: buildMavenEnv({
            javaHome: toolchain.javaHome,
            mavenBin: toolchain.mavenBin,
            debug: run.debug,
            debugPort: run.debugPort,
            debugSuspend: run.debugSuspend,
            jrebelJar: toolchain.jrebelJar,
            jrebel: run.jrebel,
          }),
        }
      })
    } else if (isF9) {
      run.launch = launch(run, async () => {
        const startupEnv = buildMavenEnv({
          javaHome: toolchain.javaHome,
          mavenBin: toolchain.mavenBin,
          debug: run.debug,
          debugPort: run.debugPort,
          debugSuspend: run.debugSuspend,
          jrebelJar: toolchain.jrebelJar,
          jrebel: run.jrebel,
        })
        if (run.syncModules && (project.maven?.relatedModules?.length > 0)) {
          recordEvent(run, 'info', `正在同步 ${project.maven.relatedModules.length} 个源码模块…`)
          await pruneStaleRelatedModuleClasses(run, project)
          const steps = buildF9PrebuildSteps(project, toolchain.mavenSettings, toolchain.mavenBin)
          const preEnv = buildMavenEnv({
            javaHome: toolchain.javaHome,
            mavenBin: toolchain.mavenBin,
            jrebelJar: toolchain.jrebelJar,
            jrebel: false,
          })
          const ok = await runMavenPrebuildSteps(run, steps, preEnv)
          if (!ok || run.controller.signal.aborted) return null
        }
        return {
          argv: buildMavenArguments({
            mavenBin: toolchain.mavenBin,
            goals: ['tomcat7:run'],
            profile: run.selectedProfile,
            settings: toolchain.mavenSettings,
          }),
          env: startupEnv,
        }
      })
    } else {
      run.launch = launch(run, async () => {
        const initPath = await ensureBootRunInitScript({
          debug: run.debug,
          debugPort: run.debugPort,
          debugSuspend: run.debugSuspend,
          hotloadDirs,
        })
        return buildArguments(run.selectedProfile, run.debug, run.debugPort, initPath, run.debugSuspend, run.gradleLauncher)
      })
    }

    await run.launch
    return status(project.directory, true)
  }

  async function startFrontend(project, { port } = {}) {
    if (closed) throw new Error('插件正在关闭')
    const envSnap = await readEnvSnapshot()
    const spec = resolveFrontendSpec(project, envSnap)
    if (!spec) throw new Error('该项目未检测到前端工程')
    return startFrontendSpec(project, spec, { port })
  }

  async function dirExists(path) {
    const info = await stat(path).catch(() => null)
    return Boolean(info?.isDirectory())
  }

  /** 调试 main 入口（带并发占位，理由同 start） */
  async function startMain(project, opts = {}) {
    if (closed) throw new Error('插件正在关闭')
    const guardKey = `main::${project?.directory || ''}::${String(opts?.mainClass || '').trim()}`
    if (startingKeys.has(guardKey)) throw new Error('该 main 正在启动，请稍候')
    startingKeys.add(guardKey)
    try {
      return await startMainInner(project, opts)
    } finally {
      startingKeys.delete(guardKey)
    }
  }

  async function startMainInner(project, opts = {}) {
    if (closed) throw new Error('插件正在关闭')
    const envSnap = await readEnvSnapshot()
    const {
      mainClass = '',
      debug = true,
      debugSuspend = false,
      debugPort = envSnap?.effective?.defaults?.debugPort || DEFAULT_DEBUG_PORT,
      jrebel = true,
      // 默认不同步（IDEA 式直接 java 启动，类路径 = 各工程 target/classes + 仓库依赖，不打包）；
      // 勾选「启动前同步模块」时走 exec:java 完整路径（install 模块 jar 到本地仓库）
      syncModules = false,
      javaHome = '',
      mavenBin = '',
      mavenSettings = '',
      jrebelJar = '',
      workingDir = '',
      programArgs = '',
    } = opts
    if (!mainClass || !/^[\w.$]+$/.test(mainClass)) {
      throw new Error('请提供合法的主类全名（如 com.epoint.xxx.JingJiaTestTool）')
    }
    // 每个 main 类独立槽位（目录::main::主类全名）：可同时调试多个 main；war 工程槽位不受影响
    if (runs.get(mainKey(project.directory, mainClass))?.active) {
      throw new Error(`${mainClass} 已在调试运行中，请先停止它或等待其退出`)
    }
    let resolvedDebugPort = debug ? validPort(debugPort ?? DEFAULT_DEBUG_PORT, '调试端口') : DEFAULT_DEBUG_PORT
    let mainDebugPortShift = null
    if (debug) {
      // main 调试进程无 HTTP 端口，仅按调试端口顺延
      const freePort = await findFreeDebugPort(resolvedDebugPort, null)
      if (freePort !== resolvedDebugPort) {
        mainDebugPortShift = { from: resolvedDebugPort, to: freePort }
        resolvedDebugPort = freePort
      }
    }
    const toolchain = resolveF9ToolchainOptions(project, { javaHome, mavenBin, mavenSettings, jrebelJar }, envSnap)
    const explicitAgent = (typeof jrebelJar === 'string' && jrebelJar.trim()) || envSnap?.settings?.f9?.jrebelJar
    const prevRun = runs.get(mainKey(project.directory, mainClass))
    const run = {
      target: 'backend',
      framework: 'f9',
      runMode: 'main',
      mainRun: true,
      project,
      cwd: workingDir || dirname(project.directory),
      url: null,
      port: null,
      ports: debug ? [resolvedDebugPort] : [],
      portChecks: debug ? [[resolvedDebugPort, '调试']] : [],
      verifyLauncher: async () => {
        const detected = project.maven?.toolchain
        if (jrebel && !explicitAgent && (toolchain.javaHome !== detected?.javaHome || toolchain.mavenBin !== detected?.mavenBin)) {
          toolchain.jrebelJar = await detectJrebelAgent(toolchain) || toolchain.jrebelJar
        }
        await verifyF9Toolchain(toolchain, { requireJrebel: Boolean(jrebel) })
      },
      status: 'starting',
      active: true,
      logs: [],
      events: prevRun?.events ? prevRun.events.slice(-10) : [],
      debug: Boolean(debug),
      debugPort: resolvedDebugPort,
      debugSuspend: debug ? Boolean(debugSuspend) : true,
      debugPortAnnounced: false,
      debugPattern: new RegExp('\\bListening for transport dt_socket at address:\\s*(?:[^\\s:]+:)?' + resolvedDebugPort + '\\b'),
      selectedProfile: '',
      effectiveProfile: '',
      mainClass,
      syncModules: Boolean(syncModules),
      jrebel: Boolean(jrebel),
      gradleLauncher: '',
      toolchainOverrides: { javaHome, mavenBin, mavenSettings, jrebelJar },
      tomcatLoading: false,
      startedAt: new Date().toISOString(),
      controller: new AbortController(),
      preBuildHandle: null,
      hotloadReady: false,
      hotloadCount: 0,
      lastHotloadAt: null,
      compiling: Boolean(prevRun?.compiling),
      compileState: prevRun?.compileState || null,
      compileController: prevRun?.compileController || null,
      compileHandle: prevRun?.compileHandle || null,
    }
    runs.set(mainKey(project.directory, mainClass), run)
    if (mainDebugPortShift) {
      recordEvent(run, 'warn', `调试端口 ${mainDebugPortShift.from} 被占用，已自动改用 ${mainDebugPortShift.to}`)
      append(run, `${logTag(run)} 调试端口 ${mainDebugPortShift.from} 被占用，已自动改用 ${mainDebugPortShift.to}。`)
    }

    run.launch = launch(run, async () => {
      if (run.syncModules) {
        // 完整同步：install 模块 jar 到本地仓库后走 exec:java（classpath 从仓库 jar 解析）；
        // 模块里新增/改动的类（如 standard.JingJiaTestTool）需要这一步才能被 exec:java 解析到
        if (project.maven?.relatedModules?.length > 0) {
          recordEvent(run, 'info', `正在同步 ${project.maven.relatedModules.length} 个源码模块（install）…`)
          await pruneStaleRelatedModuleClasses(run, project)
          const steps = buildF9PrebuildSteps(project, toolchain.mavenSettings, toolchain.mavenBin)
          const preEnv = buildMavenEnv({
            javaHome: toolchain.javaHome,
            mavenBin: toolchain.mavenBin,
            jrebelJar: toolchain.jrebelJar,
            jrebel: false,
          })
          const synced = await runMavenPrebuildSteps(run, steps, preEnv)
          if (!synced || run.controller.signal.aborted) return false
          // war 的 target/classes 里可能残留同名旧类且在 exec:java classpath 中优先于仓库 jar：
          // 把模块最新 class 同步进去，避免 exec:java 跑旧代码
          try {
            const syncedFiles = await syncModuleClassesIntoWarOutput(
              win32.join(project.directory, 'target', 'classes'),
              project.maven.relatedModules,
            )
            if (syncedFiles) append(run, `[F9] 已同步 ${syncedFiles} 个模块类文件到 war 的 target/classes`, false)
          } catch {
            // 同步失败不阻塞启动
          }
        }
        // 等同 IDEA Application(Rebel Debug)：mvn -f <war pom> exec:java，
        // 工作目录默认为分支根（war 工程父目录），MAVEN_OPTS 注入 JDWP + JRebel
        const extraArgs = [
          '-f', win32.join(project.directory, 'pom.xml'),
          '-Dexec.mainClass=' + mainClass,
          '-Dexec.cleanupDaemonThreads=false',
          // IDEA 的 Application 启动会把 provided 依赖（如 war 里的 servlet-api）放进 classpath，
          // exec:java 默认只含 compile+runtime，推送/HTTP 工具类会报 NoClassDefFoundError，
          // 这里用 classpathScope=compile（compile+provided+system）对齐 IDEA 行为
          '-Dexec.classpathScope=compile',
        ]
        if (programArgs) extraArgs.push('-Dexec.args=' + programArgs)
        const execEnv = buildMavenEnv({
          javaHome: toolchain.javaHome,
          mavenBin: toolchain.mavenBin,
          debug: run.debug,
          debugPort: run.debugPort,
          debugSuspend: run.debugSuspend,
          jrebelJar: toolchain.jrebelJar,
          jrebel: run.jrebel,
        })
        // exec:java 与 Maven 共用 JVM：把 epoint 日志根切到 main 当前工作目录（见 mainCatalinaBaseOption）
        execEnv.MAVEN_OPTS = `${execEnv.MAVEN_OPTS || ''} ${mainCatalinaBaseOption(run.cwd, true)}`.trim()
        return {
          argv: buildMavenArguments({
            mavenBin: toolchain.mavenBin,
            goals: ['org.codehaus.mojo:exec-maven-plugin:3.1.0:java'],
            settings: toolchain.mavenSettings,
            extraArgs,
          }),
          env: execEnv,
        }
      }
      // 默认：IDEA 式直接启动 java 进程——类路径 = war/各模块 target/classes + 仓库依赖 jar，
      // 只编译缺失的 target/classes，不 jar、不 install，启动一个 main 不再触发模块打包
      return buildMainDirectLaunchArgs(run, project, toolchain, mainClass, programArgs)
    })
    await run.launch
    return listMainRuns(project.directory, true)[0] || formatStatus(null, true, 'backend')
  }

  /**
   * Epoint 的 epoint.root 在非 Web 的 main 进程里由 EpointDeleteAction 默认算成
   * `..\logs\<模块名>`（工作目录的上一级）。main 调试时显式指定 catalina.base = 当前工作目录，
   * 会命中它的第一个分支 `<catalina.base>\logs\<模块名>`，让日志落在「当前目录\logs」而不是上一级。
   * 只改 main 进程的参数：war/容器启动不受影响。forMavenOpts 时按命令行规则给带空格的参数整体加引号。
   * @param cwd - main 进程的工作目录
   * @param forMavenOpts - 是否拼进 MAVEN_OPTS 字符串（否则作为 java argv 的一项）
   */
  function mainCatalinaBaseOption(cwd, forMavenOpts = false) {
    const argument = `-Dcatalina.base=${win32.resolve(String(cwd || ''))}`
    return forMavenOpts && /[\s&()^]/.test(argument) ? `"${argument}"` : argument
  }

  /**
   * main 调试的 IDEA 式直接启动：
   * 1) war 或模块缺 target/classes 时先编译一次（增量，之后启动零编译）；
   * 2) dependency:build-classpath 解析 war 的第三方依赖（与 exec:java classpathScope=compile 同语义）；
   * 3) 直接 spawn java：类路径 = war/classes + 各模块/classes + 仓库依赖 jar，
   *    走 CLASSPATH 环境变量避免 Windows 命令行长度限制，JDWP/JRebel 直接参数注入。
   * 全程不 jar、不 install——启动 main 不再触发模块打包。
   */
  async function buildMainDirectLaunchArgs(run, project, toolchain, mainClass, programArgs) {
    const warClasses = win32.join(project.directory, 'target', 'classes')
    const jarModules = (project.maven?.relatedModules || []).filter(mod => mod?.directory && mod.packaging !== 'pom')
    const pending = []
    if (!(await dirExists(warClasses))) {
      pending.push({ directory: project.directory, label: project.name || win32.basename(project.directory) })
    }
    for (const mod of jarModules) {
      if (!(await dirExists(win32.join(mod.directory, 'target', 'classes')))) {
        pending.push({ directory: mod.directory, label: mod.artifactId || mod.name || win32.basename(mod.directory) })
      }
    }
    if (pending.length) {
      recordEvent(run, 'info', `首次启动：编译 ${pending.length} 个缺少 target/classes 的工程（之后启动零编译）…`)
      const preEnv = buildMavenEnv({
        javaHome: toolchain.javaHome,
        mavenBin: toolchain.mavenBin,
        jrebelJar: toolchain.jrebelJar,
        jrebel: false,
      })
      const compiled = await runMavenPrebuildSteps(run, pending.map(item => ({
        cwd: item.directory,
        label: item.label,
        argv: buildMavenArguments({ mavenBin: toolchain.mavenBin, goals: ['compile'], settings: toolchain.mavenSettings }),
      })), preEnv)
      if (!compiled || run.controller.signal.aborted) return null
    }

    // 确保 rebel.xml 的 classpath 目录顺序为模块优先：war target/classes 里的同名残留旧类
    // 会抢占类加载（JRebel 按 rebel.xml 顺序解析），导致单文件热编译的新代码不生效
    try {
      await patchWarRebelXml(warClasses, project.maven?.relatedModules)
    } catch {
      // rebel.xml 补丁失败不阻塞启动（JRebel 仍可从 CLASSPATH 加载）
    }
    let deps = await readDepClasspathCached(project, toolchain)
    if (deps) {
      append(run, '[F9] 依赖 classpath 命中缓存，跳过 Maven 解析。', false)
    } else {
      append(run, '[F9] 解析 war 依赖 classpath（dependency:build-classpath，不改打包产物）…', false)
      const cpFile = win32.join(await ensurePluginTempDir(), `main-cp-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`)
      try {
        const cpHandle = await spawnTerminal({
          argv: buildMavenArguments({
            mavenBin: toolchain.mavenBin,
            goals: ['-q', 'dependency:build-classpath'],
            settings: toolchain.mavenSettings,
            extraArgs: [
              '-f', win32.join(project.directory, 'pom.xml'),
              '-Dmdep.outputFile=' + cpFile,
              '-Dmdep.pathSeparator=;',
            ],
          }),
          cwd: project.directory,
          env: buildMavenEnv({ javaHome: toolchain.javaHome, mavenBin: toolchain.mavenBin, jrebelJar: toolchain.jrebelJar, jrebel: false }),
          rows: 40,
          cols: 220,
          terminalType: 'xterm-256color',
          graceMs: stopGraceMs,
          signal: run.controller.signal,
        })
        run.preBuildHandle = cpHandle
        let cpTail = ''
        const cpFlush = () => {
          if (cpTail) append(run, cpTail, false)
          cpTail = ''
        }
        cpHandle.output.setEncoding('utf8')
        cpHandle.output.on('data', chunk => {
          const lines = (cpTail + chunk).split(/\r?\n/)
          cpTail = lines.pop()
          for (const line of lines) append(run, line, false)
          if (cpTail.length > MAX_LINE_LENGTH) cpFlush()
        })
        cpHandle.output.once('end', cpFlush)
        const cpOutcome = await cpHandle.done
        cpFlush()
        if (run.controller.signal.aborted) return null
        if ((cpOutcome?.exitCode ?? 1) !== 0) {
          throw new Error('解析 war 依赖 classpath 失败（本地仓库可能缺少依赖 jar）。可勾选「启动前同步模块」执行一次完整同步（install 到本地仓库）后重试。')
        }
        deps = (await readFile(cpFile, 'utf8')).replace(/\r?\n/g, '').trim()
        const at = Date.now()
        depClasspathCache.set(project.directory, { deps, at })
        await writeDepClasspathDiskCache(project.directory, deps, at, toolchain.mavenSettings).catch(() => {})
      } finally {
        run.preBuildHandle = null
        await rm(cpFile, { force: true }).catch(() => {})
      }
    }
    // 类路径顺序：模块 target/classes 优先于 war 自身 target/classes——
    // war 的 target/classes 里可能残留同名旧类，模块类必须能覆盖它
    const classpath = [
      ...jarModules.map(mod => win32.join(mod.directory, 'target', 'classes')),
      warClasses,
      deps,
    ].filter(Boolean).join(';')

    const arch32 = javaArchitecture(toolchain.javaHome) === 'x86'
    const javaArgs = ['-Dfile.encoding=UTF-8', '-Xms512m', arch32 ? '-Xmx1024m' : '-Xmx2048m', mainCatalinaBaseOption(run.cwd)]
    if (run.debug) {
      javaArgs.push(`-agentlib:jdwp=transport=dt_socket,server=y,suspend=${run.debugSuspend ? 'y' : 'n'},address=127.0.0.1:${run.debugPort}`)
    }
    if (run.jrebel && toolchain.jrebelJar) javaArgs.push(resolveJrebelJvmOption(toolchain.jrebelJar, toolchain.javaHome))
    const javaExe = toolchain.javaHome ? win32.join(toolchain.javaHome, 'bin', 'java.exe') : 'java.exe'
    const baseEnv = buildMavenEnv({ javaHome: toolchain.javaHome, mavenBin: toolchain.mavenBin, jrebelJar: toolchain.jrebelJar, jrebel: false })
    return {
      argv: [javaExe, ...javaArgs, mainClass, ...(programArgs ? programArgs.split(/\s+/).filter(Boolean) : [])],
      env: { ...baseEnv, CLASSPATH: classpath },
    }
  }

  async function installFrontendDeps(project) {
    if (closed) throw new Error('插件正在关闭')
    const envSnap = await readEnvSnapshot()
    const spec = resolveFrontendSpec(project, envSnap)
    if (!spec) throw new Error('该项目未检测到前端工程')
    let run = runs.get(spec.key)
    if (run?.active) throw new Error('请先停止前端开发服务器后再安装依赖')
    if (run?.installing) throw new Error('正在安装前端依赖，请稍候')

    await checkFrontendLauncher(spec.launcher).catch(() => {
      throw new Error(`找不到 ${spec.packageManager} 启动命令：${spec.launcher}，请在「环境配置」中维护路径或检查 PATH`)
    })

    const cwd = spec.installDirectory || spec.directory
    if (!run) {
      run = {
        target: 'frontend',
        framework: 'frontend',
        project,
        cwd: spec.directory,
        port: spec.port || DEFAULT_FRONTEND_PORT,
        url: spec.url || null,
        resolvedUrl: null,
        ports: [],
        status: 'idle',
        active: false,
        logs: [],
        events: [],
        installing: false,
        installState: null,
        missingDeps: false,
        frontendSpec: spec,
      }
      runs.set(spec.key, run)
    } else {
      run.project = project
      run.error = undefined
    }

    const startedAtMs = Date.now()
    const controller = new AbortController()
    run.installing = true
    run.installController = controller
    run.installState = {
      status: 'running',
      startedAt: new Date(startedAtMs).toISOString(),
      message: `正在执行 ${spec.packageManager} install…`,
    }
    recordEvent(run, 'info', `开始执行 ${spec.packageManager} install…`)

    try {
      const argv = buildFrontendInstallArguments(spec.launcher)
      const displayStart = Math.max(4, argv.indexOf('&&') + 1)
      append(run, `[前端 依赖] (${cwd}) ${argv.slice(displayStart).join(' ')}`, false)
      const handle = await spawnTerminal({
        argv,
        cwd,
        rows: 40,
        cols: 220,
        terminalType: 'xterm-256color',
        graceMs: stopGraceMs,
        signal: controller.signal,
      })
      run.installHandle = handle

      let tail = ''
      const flush = () => {
        if (tail) append(run, tail, false)
        tail = ''
      }
      handle.output.setEncoding('utf8')
      handle.output.on('data', chunk => {
        const lines = (tail + chunk).split(/\r?\n/)
        tail = lines.pop()
        for (const line of lines) append(run, line, false)
        if (tail.length > MAX_LINE_LENGTH) flush()
      })
      handle.output.once('end', flush)
      handle.output.on('error', error => append(run, '[前端 依赖] 日志读取失败：' + message(error), false))

      const outcome = await handle.done
      flush()
      const exitCode = outcome?.exitCode ?? 1
      const durationMs = Date.now() - startedAtMs
      if (exitCode !== 0) {
        const errMsg = `${spec.packageManager} install 失败（退出码 ${exitCode}）`
        run.installState = { status: 'failed', finishedAt: new Date().toISOString(), durationMs, message: errMsg }
        recordEvent(run, 'error', errMsg)
        append(run, `[前端 依赖] ${errMsg}`, false)
      } else {
        const okMsg = `前端依赖安装完成（耗时 ${(durationMs / 1000).toFixed(1)}s）`
        run.missingDeps = false
        run.installState = { status: 'ok', finishedAt: new Date().toISOString(), durationMs, message: okMsg }
        recordEvent(run, 'ok', okMsg)
        append(run, `[前端 依赖] ${okMsg}`, false)
      }
    } catch (error) {
      const durationMs = Date.now() - startedAtMs
      const errMsg = message(error)
      run.installState = { status: 'failed', finishedAt: new Date().toISOString(), durationMs, message: errMsg }
      recordEvent(run, 'error', errMsg)
      append(run, `[前端 依赖] ${errMsg}`, false)
    } finally {
      run.installing = false
      run.installHandle = null
      run.installController = null
    }
    return formatStatus(run, true, 'frontend')
  }

  async function runCompileStep(run, cwd, argv, label, env = javaUtf8Env(), logPrefix = '[F10 热编译]') {
    const controller = new AbortController()
    run.compileController = controller
    const displayStart = Math.max(4, argv.indexOf('&&') + 1)
    append(run, `${logPrefix} (${label}) ${argv.slice(displayStart).join(' ')}`, false)
    const handle = await spawnTerminal({
      argv,
      cwd,
      env,
      rows: 40,
      cols: 220,
      terminalType: 'xterm-256color',
      graceMs: stopGraceMs,
      signal: controller.signal,
    })
    run.compileHandle = handle

    let tail = ''
    const flush = () => {
      if (tail) append(run, tail, false)
      tail = ''
    }
    handle.output.setEncoding('utf8')
    handle.output.on('data', chunk => {
      const lines = (tail + chunk).split(/\r?\n/)
      tail = lines.pop()
      for (const line of lines) append(run, line, false)
      if (tail.length > MAX_LINE_LENGTH) flush()
    })
    handle.output.once('end', flush)
    handle.output.on('error', error => append(run, `${logPrefix} 日志读取失败：` + message(error), false))

    const outcome = await handle.done
    flush()
    run.compileHandle = null
    run.compileController = null
    return outcome?.exitCode ?? 1
  }

  async function hotCompile(project, { mode = 'classes', gradleLauncher = '', javaHome = '', mavenBin = '', mavenSettings = '' } = {}) {
    if (closed) throw new Error('插件正在关闭')
    const envSnap = await readEnvSnapshot()
    const isF9 = project.framework === 'f9'
    let run = runs.get(project.directory)
    if (!run) {
      run = {
        target: 'backend',
        framework: isF9 ? 'f9' : 'f10',
        project,
        cwd: project.directory,
        port: project.port,
        ports: [],
        status: 'idle',
        active: false,
        logs: [],
        debug: false,
        debugPort: DEFAULT_DEBUG_PORT,
        selectedProfile: '',
        effectiveProfile: project.defaultProfile,
        mainClass: project.mainClass || '',
        jrebel: false,
        syncModules: true,
        hotloadReady: false,
        hotloadCount: 0,
        lastHotloadAt: null,
        compiling: false,
        compileState: null,
      }
      runs.set(project.directory, run)
    } else {
      run.project = project
    }

    if (run.compiling) throw new Error('正在执行热编译，请稍候')

    if (isF9 && project.runMode === 'deploy' && run.container) {
      throw new Error('外部容器部署式工程暂不支持热编译，请重新启动（启动时会自动同步模块并打包部署）')
    }

    if (isF9) {
      const toolchain = resolveF9ToolchainOptions(project, {
        javaHome: javaHome || run.toolchainOverrides?.javaHome || '',
        mavenBin: mavenBin || run.toolchainOverrides?.mavenBin || '',
        mavenSettings: mavenSettings || run.toolchainOverrides?.mavenSettings || '',
        jrebelJar: run.toolchainOverrides?.jrebelJar || '',
      }, envSnap)
      await verifyF9Toolchain(toolchain, { requireJrebel: false })

      const isSyncMode = mode === 'sync' || (!run.jrebel && (project.maven?.relatedModules?.length > 0))
      const logPrefix = isSyncMode ? '[F9 同步]' : '[F9 编译]'
      const startedAtMs = Date.now()
      run.compiling = true
      run.compileState = {
        status: 'running',
        mode: isSyncMode ? 'sync' : 'classes',
        startedAt: new Date(startedAtMs).toISOString(),
        message: isSyncMode ? '正在同步关联源码模块…' : '正在增量编译 class…',
      }

      try {
        const env = buildMavenEnv({
          javaHome: toolchain.javaHome,
          mavenBin: toolchain.mavenBin,
          jrebelJar: toolchain.jrebelJar,
          jrebel: false,
        })
        const related = project.maven?.relatedModules || []
        const agg = project.maven?.parentAggregator
        // 先清理「源码已删除但 target/classes 还残留」的旧 class（含 war 输出目录里的镜像），
        // 否则 Maven 增量 compile 不会删它们，Spring 扫描仍会注册已删除的 Bean。
        const prunedModules = await pruneStaleRelatedModuleClasses(run, project)
        const steps = []

        if (isSyncMode) {
          steps.push(...buildF9PrebuildSteps(project, toolchain.mavenSettings, toolchain.mavenBin))
        } else if (related.length > 0) {
          if (agg && Array.isArray(agg.moduleArgs) && agg.moduleArgs.length) {
            steps.push({
              cwd: agg.directory,
              label: agg.name,
              argv: buildMavenArguments({
                mavenBin: toolchain.mavenBin,
                goals: ['compile'],
                settings: toolchain.mavenSettings,
                extraArgs: ['-pl', agg.moduleArgs.join(',')],
              }),
            })
          } else {
            for (const mod of related) {
              if (mod.packaging === 'pom') continue
              steps.push({
                cwd: mod.directory,
                label: mod.artifactId || mod.name,
                argv: buildMavenArguments({
                  mavenBin: toolchain.mavenBin,
                  goals: ['compile'],
                  settings: toolchain.mavenSettings,
                }),
              })
            }
          }
        }

        steps.push({
          cwd: project.directory,
          label: project.name,
          argv: buildMavenArguments({
            mavenBin: toolchain.mavenBin,
            goals: ['compile'],
            profile: run.selectedProfile || '',
            settings: toolchain.mavenSettings,
          }),
        })

        if (!isSyncMode && prunedModules.length) {
          // 清理了残留 class 的模块必须重新 install：否则本地仓库里的模块 jar 还带着已删除的旧 class，
          // 运行时仍会从 jar 里扫出旧 Bean。isSyncMode 下 buildF9PrebuildSteps 本来就是 install，无需重复。
          for (const { module: mod } of prunedModules) {
            steps.push({
              cwd: mod.directory,
              label: mod.artifactId || mod.name,
              argv: buildMavenArguments({
                mavenBin: toolchain.mavenBin,
                goals: ['install', '-DskipTests'],
                settings: toolchain.mavenSettings,
              }),
            })
          }
        }

        for (const step of steps) {
          const exitCode = await runCompileStep(run, step.cwd, step.argv, step.label, env, logPrefix)
          if (exitCode !== 0) {
            throw new Error(`${step.label} ${isSyncMode ? '同步' : '编译'}失败（退出码 ${exitCode}）`)
          }
        }

        // 内嵌运行时依赖模块的类从本地仓库 jar 加载（JVM 读不到模块 target/classes）；
        // 把模块编译产物的变更 class 同步到 war 工程 target/classes（WEB-INF/classes 优先于 lib jar，
        // 且该目录被 rebel.xml 监控）后 JRebel 才会重载
        try {
          const syncedCount = await syncModuleClassesIntoWarOutput(
            win32.join(project.directory, 'target', 'classes'),
            project.maven?.relatedModules,
          )
          if (syncedCount > 0) {
            const syncMsg = `已同步 ${syncedCount} 个模块 class 到 war 输出目录，等待 JRebel 重载`
            append(run, `${logPrefix} ${syncMsg}`, false)
            recordEvent(run, 'info', syncMsg)
          }
        } catch (error) {
          append(run, `${logPrefix} 模块 class 同步失败：${message(error)}`, false)
        }

        // war 的 compile 生命周期会执行 jrebel-maven-plugin:generate，重新生成只含 war 自身目录的
        // rebel.xml，覆盖掉启动时补写的关联模块目录——热编译结束后重新补写一次
        try {
          const restoredDirs = await patchWarRebelXml(win32.join(project.directory, 'target', 'classes'), project.maven?.relatedModules)
          if (restoredDirs > 0) {
            recordEvent(run, 'info', '已恢复 rebel.xml 中的关联模块目录（编译时被 jrebel-maven-plugin 重新生成覆盖）')
          }
        } catch (error) {
          append(run, `${logPrefix} rebel.xml 恢复失败：${message(error)}`, false)
        }

        const durationMs = Date.now() - startedAtMs
        const sec = (durationMs / 1000).toFixed(1)
        let summary
        if (isSyncMode) {
          summary = run.active && !run.jrebel
            ? `模块同步完成（耗时 ${sec}s），重启后端后生效`
            : `模块同步完成（耗时 ${sec}s）`
        } else {
          summary = run.jrebel
            ? `已热编译 class（耗时 ${sec}s），下次访问对应功能时 JRebel 自动重载`
            : `编译完成（耗时 ${sec}s）`
        }
        run.compileState = {
          status: 'ok',
          mode: isSyncMode ? 'sync' : 'classes',
          finishedAt: new Date().toISOString(),
          durationMs,
          targets: steps.map(s => s.label),
          message: summary,
        }
        recordEvent(run, 'ok', summary)
        append(run, `${logPrefix} ${summary}`, false)
      } catch (error) {
        const durationMs = Date.now() - startedAtMs
        const errMsg = message(error)
        run.compileState = {
          status: 'failed',
          mode: isSyncMode ? 'sync' : 'classes',
          finishedAt: new Date().toISOString(),
          durationMs,
          message: errMsg,
        }
        recordEvent(run, 'error', errMsg)
        append(run, `${logPrefix} ${errMsg}`, false)
      } finally {
        run.compiling = false
        run.compileHandle = null
        run.compileController = null
      }
      return status(project.directory, true)
    }

    const includedBuilds = project.hotload?.includedBuilds || []
    if (mode === 'jar') {
      if (!project.hotload?.jarWatchEnabled || !project.hotload?.jarWatchPath) {
        throw new Error('请先在项目配置中开启 JAR 自动监听并填写监听目录')
      }
      if (!includedBuilds.length) {
        throw new Error('未检测到通过 includeBuilds 引入的同级源码工程')
      }
    }

    const f10Launcher = resolveF10LauncherPath(project, {
      gradleLauncher: gradleLauncher || run.gradleLauncher || run.toolchainOverrides?.gradleLauncher || '',
    }, envSnap)
    if (!f10Launcher) {
      throw new Error('未探测到 F10 Gradle 启动脚本，请在「环境配置」中维护 gradle21.cmd 或 gradle.bat 路径')
    }
    await verifyLauncherBin(f10Launcher).catch(() => {
      throw new Error('找不到 F10 启动脚本：' + f10Launcher)
    })

    const startedAtMs = Date.now()
    run.compiling = true
    run.compileState = {
      status: 'running',
      mode,
      startedAt: new Date(startedAtMs).toISOString(),
      message: mode === 'jar' ? '正在打包并部署 JAR…' : '正在增量编译…',
    }

    try {
      if (mode === 'jar') {
        const watchDir = project.hotload.jarWatchPath
        await mkdir(watchDir, { recursive: true })
        const deployed = []
        for (const build of includedBuilds) {
          const exitCode = await runCompileStep(run, build.directory, buildCompileArguments('', ['jar', '-x', 'test'], f10Launcher), build.name)
          if (exitCode !== 0) {
            throw new Error(`${build.name} 打包失败（退出码 ${exitCode}）`)
          }
          const jars = await collectBuiltJars(build.directory)
          for (const jarPath of jars) {
            const name = basename(jarPath)
            const targetPath = join(watchDir, name)
            const tempPath = targetPath + '.tmp-' + Date.now()
            await copyFile(jarPath, tempPath)
            await rename(tempPath, targetPath)
            deployed.push(name)
          }
        }
        const durationMs = Date.now() - startedAtMs
        const summary = deployed.length
          ? `已部署 ${deployed.length} 个 JAR 到监听目录（${deployed.join(', ')}，耗时 ${(durationMs / 1000).toFixed(1)}s）`
          : `打包完成，但未在 build/libs 找到 JAR（耗时 ${(durationMs / 1000).toFixed(1)}s）`
        run.compileState = {
          status: 'ok',
          mode,
          finishedAt: new Date().toISOString(),
          durationMs,
          targets: includedBuilds.map(b => b.name),
          deployed,
          message: summary,
        }
        recordEvent(run, 'ok', summary)
        append(run, `[F10 热编译] ${summary}`, false)
      } else {
        const targets = [
          { name: project.name, directory: project.directory, profile: run.selectedProfile || '' },
          ...includedBuilds.map(item => ({ name: item.name, directory: item.directory, profile: '' })),
        ]
        for (const target of targets) {
          const exitCode = await runCompileStep(run, target.directory, buildCompileArguments(target.profile, ['classes'], f10Launcher), target.name)
          if (exitCode !== 0) {
            throw new Error(`${target.name} 编译失败（退出码 ${exitCode}）`)
          }
        }
        const durationMs = Date.now() - startedAtMs
        const summary = `热编译完成（${targets.length} 个工程，耗时 ${(durationMs / 1000).toFixed(1)}s）`
        run.compileState = {
          status: 'ok',
          mode,
          finishedAt: new Date().toISOString(),
          durationMs,
          targets: targets.map(t => t.name),
          message: summary,
        }
        recordEvent(run, 'ok', summary)
        append(run, `[F10 热编译] ${summary}`, false)
      }
    } catch (error) {
      const durationMs = Date.now() - startedAtMs
      const errMsg = message(error)
      run.compileState = {
        status: 'failed',
        mode,
        finishedAt: new Date().toISOString(),
        durationMs,
        message: errMsg,
      }
      recordEvent(run, 'error', errMsg)
      append(run, `[F10 热编译] ${errMsg}`, false)
    } finally {
      run.compiling = false
      run.compileHandle = null
      run.compileController = null
    }
    return status(project.directory, true)
  }

  function shanghaiDateString() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  }

  /** 日志文件名用的时间戳：yyyyMMdd-HHmmss（上海时区），避免同目录多次打包互相覆盖 */
  function shanghaiTimeString() {
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    }).formatToParts(new Date())
    const pick = type => parts.find(part => part.type === type)?.value || '00'
    return `${pick('year')}${pick('month')}${pick('day')}-${pick('hour')}${pick('minute')}${pick('second')}`
  }

  async function copyWebappCounted(srcDir, destDir) {
    let count = 0
    await mkdir(destDir, { recursive: true })
    const entries = await readdir(srcDir, { withFileTypes: true })
    for (const entry of entries) {
      const src = win32.join(srcDir, entry.name)
      const dest = win32.join(destDir, entry.name)
      if (entry.isDirectory()) {
        count += await copyWebappCounted(src, dest)
      } else if (entry.isFile()) {
        await copyFile(src, dest)
        count++
      }
    }
    return count
  }

  async function findNewestModuleJar(targetDir) {
    const entries = await readdir(targetDir, { withFileTypes: true }).catch(() => [])
    const jars = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.jar')) continue
      if (/^original-/i.test(entry.name) || /-sources\.jar$|-javadoc\.jar$/i.test(entry.name)) continue
      const path = win32.join(targetDir, entry.name)
      const info = await stat(path).catch(() => null)
      jars.push({ name: entry.name, path, mtimeMs: info?.mtimeMs ?? 0 })
    }
    return jars.sort((a, b) => b.mtimeMs - a.mtimeMs)[0] || null
  }

  /**
   * 更新打包：对勾选的依赖模块执行 mvn install -DskipTests，把产物 jar 与
   * 模块自带的 src/main/webapp 前台资源复制到「工作空间/_docs/更新文档/yyyy-MM-dd」。
   * 可选复制勾选的工程配置文件（ztb.properties 等）到「输出目录/<war 工程名>/」，
   * 按工程名建文件夹避免多个 war 的同名配置互相覆盖。war 工程本身不打包。
   * 日志写入该 war 工程的运行日志。
   */
  async function updatePackage(project, { modules = [], folderPath = '', configs = [] } = {}) {
    if (closed) throw new Error('插件正在关闭')
    const picked = (Array.isArray(modules) ? modules : []).filter(mod => mod && mod.directory && mod.packaging !== 'pom')
    const wantedConfigs = (Array.isArray(configs) ? configs : []).filter(id => typeof id === 'string' && id)
    if (!picked.length && !wantedConfigs.length) throw new Error('请先勾选要打包的模块工程或配置文件')
    const envSnap = await readEnvSnapshot()
    const toolchain = resolveF9ToolchainOptions(project, {}, envSnap)
    await verifyF9Toolchain(toolchain, { requireJrebel: false })

    let run = runs.get(project.directory)
    if (!run) {
      run = {
        target: 'backend',
        framework: project.framework === 'f9' ? 'f9' : 'f10',
        project,
        cwd: project.directory,
        port: project.port,
        ports: [],
        status: 'idle',
        active: false,
        logs: [],
        debug: false,
        debugPort: DEFAULT_DEBUG_PORT,
        selectedProfile: '',
        effectiveProfile: project.defaultProfile,
        mainClass: project.mainClass || '',
        jrebel: false,
        syncModules: true,
        hotloadReady: false,
        hotloadCount: 0,
        lastHotloadAt: null,
        compiling: false,
        compileState: null,
      }
      runs.set(project.directory, run)
    } else {
      run.project = project
    }
    if (run.compiling) throw new Error('正在执行热编译，请稍候')
    run.compiling = true
    const logPrefix = '[更新打包]'
    const logStart = run.logs.length
    append(run, `${logPrefix} 开始更新打包（${picked.length} 个模块${wantedConfigs.length ? `，${wantedConfigs.length} 个配置文件` : ''}），war 工程本身不打包。`)
    try {
      const env = buildMavenEnv({
        javaHome: toolchain.javaHome,
        mavenBin: toolchain.mavenBin,
        jrebelJar: toolchain.jrebelJar,
        jrebel: false,
      })
      // 打包前同样清掉已删除源码的残留 class，避免 install 出来的模块 jar 里还带着旧 Bean
      await pruneStaleRelatedModuleClasses(run, project)
      for (const mod of picked) {
        const label = mod.name || mod.artifactId || win32.basename(mod.directory)
        append(run, `${logPrefix} 正在打包模块 ${label}（install -DskipTests）…`)
        const exitCode = await runCompileStep(run, mod.directory, buildMavenArguments({
          mavenBin: toolchain.mavenBin,
          goals: ['install', '-DskipTests'],
          settings: toolchain.mavenSettings,
        }), label, env, logPrefix)
        if (exitCode !== 0) {
          throw new Error(`模块 ${label} 打包失败（退出码 ${exitCode}）`)
        }
      }

      const baseDir = folderPath || project.groupPath || win32.dirname(project.directory)
      const outputDir = win32.join(baseDir, '_docs', '更新文档', shanghaiDateString())
      await mkdir(outputDir, { recursive: true })
      const jars = []
      const artifacts = []
      let webappFiles = 0
      const webappModules = []
      for (const mod of picked) {
        const jar = await findNewestModuleJar(win32.join(mod.directory, 'target'))
        if (!jar) throw new Error(`模块 ${mod.name || mod.directory} 打包完成，但 target 目录未找到 jar 产物`)
        const dest = win32.join(outputDir, jar.name)
        await copyFile(jar.path, dest)
        jars.push({ name: jar.name, path: dest })
        const jarStat = await stat(dest).catch(() => null)
        artifacts.push({ name: jar.name, size: jarStat?.size || 0, kind: 'jar' })
        const webappDir = win32.join(mod.directory, 'src', 'main', 'webapp')
        const webappStat = await stat(webappDir).catch(() => null)
        if (webappStat?.isDirectory()) {
          webappFiles += await copyWebappCounted(webappDir, win32.join(outputDir, 'webapp'))
          webappModules.push(mod.name || mod.artifactId || win32.basename(mod.directory))
        }
      }
      // 可选：复制勾选的工程配置文件到 输出目录/<war 工程名>/（按工程名分文件夹避免重名覆盖）
      const configFiles = []
      const skippedConfigs = []
      if (wantedConfigs.length) {
        const warConfigDirName = project.name || win32.basename(project.directory)
        const destConfigDir = win32.join(outputDir, warConfigDirName)
        for (const configId of wantedConfigs) {
          // 与配置编辑器同源（src/main/resources/<id>），兼容少数放在 config/ 子目录的工程
          const candidates = [
            win32.join(project.directory, 'src', 'main', 'resources', configId),
            win32.join(project.directory, 'src', 'main', 'resources', 'config', configId),
          ]
          let found = null
          for (const candidate of candidates) {
            const info = await stat(candidate).catch(() => null)
            if (info?.isFile()) { found = candidate; break }
          }
          if (!found) {
            skippedConfigs.push(configId)
            append(run, `${logPrefix} 未找到工程配置文件 ${configId}（${warConfigDirName}），已跳过。`)
            continue
          }
          await mkdir(destConfigDir, { recursive: true })
          const configDest = win32.join(destConfigDir, configId)
          await copyFile(found, configDest)
          configFiles.push({ name: configId, path: configDest })
          const configStat = await stat(configDest).catch(() => null)
          artifacts.push({ name: configId, size: configStat?.size || 0, kind: 'config' })
        }
        if (configFiles.length) {
          append(run, `${logPrefix} 已复制工程配置文件 ${configFiles.length} 个到 ${win32.join(outputDir, warConfigDirName)}`)
        }
      }
      const summary = `更新打包完成（${jars.length} 个 jar${webappFiles ? `，前台资源 ${webappFiles} 个文件` : ''}${configFiles.length ? `，工程配置 ${configFiles.length} 个` : ''}）→ ${outputDir}`
      recordEvent(run, 'ok', summary)
      append(run, `${logPrefix} ${summary}`)
      return { ok: true, outputDir, jars, webappFiles, webappModules, configFiles, skippedConfigs, artifacts }
    } catch (error) {
      // 打包失败：把本次 Maven 输出尾部带回前端（弹窗可直接展开看），并落盘一份完整日志
      const tail = run.logs.slice(logStart).slice(-240)
      let logFile = ''
      try {
        const baseDir = folderPath || project.groupPath || win32.dirname(project.directory)
        const logDir = win32.join(baseDir, '_docs', '更新文档', shanghaiDateString())
        await mkdir(logDir, { recursive: true })
        logFile = win32.join(logDir, `打包日志-${shanghaiTimeString()}.log`)
        const body = [
          `工程：${project.name || project.directory}`,
          `时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
          `模块：${picked.map(item => item.name || item.artifactId || win32.basename(item.directory)).join(', ') || '(仅配置文件)'}`,
          `错误：${error.message}`,
          '',
          '———— 构建输出 ————',
          ...run.logs.slice(logStart),
          '',
        ].join('\n')
        await writeFile(logFile, body, 'utf8')
      } catch {
        // 日志落盘失败不影响把尾部输出返回给前端
        logFile = ''
      }
      recordEvent(run, 'error', error.message)
      append(run, `${logPrefix} 打包失败：${error.message}（完整输出见「运行日志」${logFile ? `，或 ${logFile}` : ''}）`)
      return { ok: false, error: error.message, logTail: tail, logFile }
    } finally {
      run.compiling = false
    }
  }

  /**
   * 调试页保存后的单文件热编译：javac 只编译当前 .java 文件输出到所属模块 target/classes，
   * 不触发模块 jar/install。第三方依赖 classpath 按 war 解析并缓存（30 分钟），
   * 编码先 UTF-8 失败自动 GBK 重试一次。JRebel 监听 target/classes 目录即热更新。
   */
  async function compileSingleFile(project, { moduleName = '', relativePath = '', check = false } = {}) {
    // 互斥包装：同一文件 javac 进行中时跳过重复触发（预编译检查与保存编译分开计数）
    const compileKey = `${project.directory}::${moduleName}::${relativePath}${check ? '::check' : ''}`
    if (singleFileCompiling.has(compileKey)) return { skipped: true, className: relativePath }
    singleFileCompiling.add(compileKey)
    try {
      return await compileSingleFileInner(project, { moduleName, relativePath, check })
    } finally {
      singleFileCompiling.delete(compileKey)
      // 预编译检查的产物只在本次检查中有意义：结束即删除临时目录（含 salvage 备份），
      // 否则每个检查过的文件都会在 %TEMP% 留下一个目录
      if (check) {
        await rm(javaCheckDirOf(project.directory, moduleName, relativePath), { recursive: true, force: true }).catch(() => {})
      }
    }
  }

  /** 预编译检查：只做 javac 语法/符号校验（输出到临时目录），返回结构化诊断而不抛错 */
  async function checkJavaFile(project, { moduleName = '', relativePath = '' } = {}) {
    const result = await compileSingleFile(project, { moduleName, relativePath, check: true })
    if (result?.skipped) return { ok: true, skipped: true, diagnostics: [] }
    return result
  }

  // —— 预编译结果落盘缓存：按源文件 mtime+size 命中，重新打开同一文件不再起 javac ——
  const JAVA_CHECK_CACHE_TTL_MS = 24 * 60 * 60 * 1000

  /** 预编译诊断缓存文件路径（按工程 + 模块 + 文件） */
  function javaCheckCachePath(projectDir, moduleName, relativePath) {
    const key = createHash('sha1').update(`${projectDir}::${moduleName || ''}::${relativePath}`).digest('hex').slice(0, 16)
    return win32.join(pluginTempDir(), 'javacheck-cache', `${key}.json`)
  }

  /**
   * 读取预编译诊断缓存：文件没改过（mtime+size 一致）且未超期才复用。
   * @returns 缓存命中的检查结果（带 cached 标记），未命中返回 null
   */
  async function readJavaCheckCache(projectDir, moduleName, relativePath, sourceFile) {
    const raw = await readFile(javaCheckCachePath(projectDir, moduleName, relativePath), 'utf8').catch(() => '')
    if (!raw) return null
    let parsed = null
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
    if (!parsed?.result || Date.now() - Number(parsed.at || 0) > JAVA_CHECK_CACHE_TTL_MS) return null
    const info = await stat(sourceFile).catch(() => null)
    if (!info?.isFile()) return null
    if (Number(parsed.size) !== info.size || Math.round(Number(parsed.mtimeMs)) !== Math.round(info.mtimeMs)) return null
    return { ...parsed.result, cached: true, cachedAt: new Date(Number(parsed.at)).toISOString() }
  }

  /** 写入预编译诊断缓存（只存结果，不存临时 class 目录） */
  async function writeJavaCheckCache(projectDir, moduleName, relativePath, sourceFile, result) {
    const info = await stat(sourceFile).catch(() => null)
    if (!info?.isFile()) return
    const file = javaCheckCachePath(projectDir, moduleName, relativePath)
    const payload = {
      at: Date.now(),
      size: info.size,
      mtimeMs: Math.round(info.mtimeMs),
      result: {
        ok: result.ok !== false,
        encoding: result.encoding || '',
        diagnostics: Array.isArray(result.diagnostics) ? result.diagnostics : [],
        partial: result.partial === true,
      },
    }
    await mkdir(win32.dirname(file), { recursive: true }).catch(() => {})
    await writeFile(file, JSON.stringify(payload), 'utf8').catch(() => {})
  }

  async function compileSingleFileInner(project, { moduleName = '', relativePath = '', check = false } = {}) {
    if (closed) throw new Error('插件正在关闭')
    if (!relativePath || !/\.java$/i.test(relativePath)) throw new Error('仅支持编译 .java 源文件')
    const envSnap = await readEnvSnapshot()
    const toolchain = resolveF9ToolchainOptions(project, {}, envSnap)

    const wanted = String(moduleName || '').trim()
    const warName = project.name || win32.basename(project.directory)
    const mod = wanted && wanted !== warName
      ? (project.maven?.relatedModules || []).find(m => m?.directory
        && (m.name === wanted || m.artifactId === wanted
          || String(m.name || '').toLowerCase() === wanted.toLowerCase()))
      : { directory: project.directory, name: warName }
    if (!mod?.directory) throw new Error(`未找到模块 ${moduleName} 的源码根目录`)

    const sourceFile = win32.join(mod.directory, 'src', 'main', 'java', ...String(relativePath).split(/[\\/]/))
    const sourceStat = await stat(sourceFile).catch(() => null)
    if (!sourceStat?.isFile()) throw new Error('源文件不存在：' + sourceFile)
    // 预编译检查：文件没改过就直接复用上次诊断（重新打开同一文件秒出，不再起 javac）
    if (check) {
      const cached = await readJavaCheckCache(project.directory, moduleName, relativePath, sourceFile)
      if (cached) return cached
    }
    // check 模式（保存前/打开时的预编译检查）输出到临时目录，不污染 target/classes 也不触发 JRebel 重载
    const classesDir = check
      ? javaCheckDirOf(project.directory, moduleName, relativePath)
      : win32.join(mod.directory, 'target', 'classes')
    // 热编译（非 check）：先编到临时目录，成功后再整体覆盖 target/classes。
    // 直接编进 target/classes 时，语法/符号错误会让 javac 留下半成品 class，
    // JRebel 加载到半新半旧的类就会处于不一致状态；改成「成功才替换」，失败时旧 class 原样保留。
    const stagingDir = check
      ? classesDir
      : win32.join(pluginTempDir(), `compile-${createHash('sha1').update(`${project.directory}::${moduleName || ''}::${relativePath}`).digest('hex').slice(0, 12)}`)
    await mkdir(stagingDir, { recursive: true })
    await mkdir(classesDir, { recursive: true })
    // 上一次异常退出可能留下半成品，编译前先清空（只清插件自己的临时目录）
    if (!check) await rm(stagingDir, { recursive: true, force: true }).then(() => mkdir(stagingDir, { recursive: true })).catch(() => {})

    // 第三方依赖 classpath：按 war 解析并缓存，避免每次保存都跑 maven。
    // 内存缓存之外再做磁盘缓存：dependency:build-classpath 会起一个完整的 Maven JVM（很吃 CPU），
    // 只靠内存缓存的话每次重启 DSH 或隔 30 分钟都会重跑一次。
    // 第三方依赖 classpath：内存缓存 → 磁盘缓存（12h/pom 未改）→ Maven，
    // 与调试 main 共用同一条解析路径，避免重复起 Maven JVM
    const deps = await resolveDepClasspath(project, toolchain)

    const classpath = [
      win32.join(project.directory, 'target', 'classes'),
      ...(project.maven?.relatedModules || []).filter(m => m?.directory).map(m => win32.join(m.directory, 'target', 'classes')),
      deps,
    ].filter(Boolean).join(';')
    const javacExe = toolchain.javaHome ? win32.join(toolchain.javaHome, 'bin', 'javac.exe') : 'javac.exe'
    // classpath 走 CLASSPATH 环境变量：Epoint 依赖 jar 多，-cp 命令行会超出 cmd 8191 字符上限
    const env = {
      ...(toolchain.javaHome ? { JAVA_HOME: toolchain.javaHome } : {}),
      CLASSPATH: classpath,
    }
    const startedAt = Date.now()

    // javac 是短命 JVM：关掉 C2 分层编译并改用串行 GC，能明显降低启动阶段的 CPU 峰值，
    // 预编译检查只追求「快出错」，不需要长跑优化
    const javacJvmFlags = ['-J-XX:TieredStopAtLevel=1', '-J-XX:+UseSerialGC', '-J-Xmx512m']
    const runOnce = async (encoding, file = sourceFile, outDir = stagingDir) => {
      const handle = await spawnTerminal({
        argv: [javacExe, ...javacJvmFlags, '-encoding', encoding, '-d', outDir, file],
        cwd: mod.directory,
        env,
        rows: 40,
        cols: 220,
        terminalType: 'xterm-256color',
        graceMs: stopGraceMs,
      })
      let tail = ''
      const lines = []
      const flush = () => {
        if (tail) lines.push(tail)
        tail = ''
      }
      handle.output.setEncoding('utf8')
      handle.output.on('data', chunk => {
        const parts = (tail + chunk).split(/\r?\n/)
        tail = parts.pop()
        for (const line of parts) if (line.trim()) lines.push(line)
        if (tail.length > MAX_LINE_LENGTH) flush()
      })
      handle.output.once('end', flush)
      const outcome = await handle.done
      flush()
      // 保留完整输出用于诊断解析（每条错误含源码行+插入符+symbol 说明，截断会把前面的错误整条丢掉），
      // 另给调用方一个尾部切片用于展示
      return { exitCode: outcome?.exitCode ?? 1, lines, tail: lines.slice(-40) }
    }

    // 编码按文件实际字节决定：合法 UTF-8 就只用 UTF-8，避免被 GBK 重试的编码噪声覆盖真实语法错误
    const sourceBytes = await readFile(sourceFile).catch(() => null)
    const sourceIsUtf8 = sourceBytes ? isUtf8Text(sourceBytes) : true
    const primaryEncoding = sourceIsUtf8 ? 'UTF-8' : 'GBK'
    let attempt = await runOnce(primaryEncoding)
    let encoding = primaryEncoding
    // 只在输出确实抱怨编码时才换编码重试：每次重试都是一整个 javac 进程（很吃 CPU），
    // 语法错误导致的失败重试一次毫无意义，纯粹浪费一次 JVM 启动。
    if (attempt.exitCode !== 0 && hasEncodingIssue(attempt.lines)) {
      const fallbackEncoding = primaryEncoding === 'UTF-8' ? 'GBK' : 'UTF-8'
      const second = await runOnce(fallbackEncoding)
      if (second.exitCode === 0 || !hasEncodingIssue(second.lines)) {
        attempt = second
        encoding = fallbackEncoding
      }
    }
    /**
     * 补偿编译：javac 一旦有语法错误就整体跳过符号/类型检查，导致同一文件里其它位置的
     * 「找不到符号 / 类型不匹配」完全不输出，用户只能看到一处错误。
     * 这里把报语法错误的行临时置空（只改内容不改行数）后再编译一次：
     * 只要补偿编译能通过解析，就把它的语义错误合并回原始行号，一次列出全部出错位置。
     * 解析仍失败时继续跳过新冒出的语法行（最多 3 轮），避免第一条错误遮住后面所有错误。
     */
    const salvageDiagnostics = async (syntaxDiagnostics, original) => {
      const text = sourceBytes ? decodeSourceText(sourceBytes, sourceIsUtf8) : ''
      if (!text) return null
      const allLines = text.split(/\r?\n/)
      const patched = allLines.slice()
      const skipped = new Set()
      const writeSalvage = async () => {
        const salvageFile = win32.join(classesDir, 'salvage', basename(sourceFile))
        await mkdir(win32.dirname(salvageFile), { recursive: true })
        // 回写固定 UTF-8，因此补偿编译也固定按 UTF-8 读，避免二次编码噪声
        await writeFile(salvageFile, patched.join('\n'), 'utf8')
        const salvageOut = win32.join(classesDir, 'salvage-classes')
        await mkdir(salvageOut, { recursive: true })
        const result = await runOnce('UTF-8', salvageFile, salvageOut)
        return { parsed: parseJavacDiagnostics(result.lines, salvageFile), salvageFile }
      }
      // 第一轮只跳过最早的一条语法错误：后面的解析错误多半是它带出来的级联
      let current = syntaxDiagnostics.slice().sort((left, right) => left.line - right.line).slice(0, 1)
      for (let round = 0; round < 3 && current.length; round++) {
        for (const item of current) {
          const num = item.line
          if (!Number.isInteger(num) || num < 1 || num > patched.length || skipped.has(num)) continue
          skipped.add(num)
          patched[num - 1] = '// dsh-f10 预编译检查已临时跳过该行'
        }
        if (!skipped.size) return null
        const { parsed } = await writeSalvage()
        const broken = parsed.filter(item => item.level === 'error' && isSyntaxErrorMessage(item.message))
        if (broken.length) {
          current = broken
          continue
        }
        const seen = new Set(original.map(item => `${item.line}:${item.message}`))
        const merged = original.slice()
        for (const item of parsed) {
          if (item.level !== 'error' || skipped.has(item.line)) continue
          const key = `${item.line}:${item.message}`
          if (seen.has(key)) continue
          seen.add(key)
          merged.push({ ...item, file: sourceFile })
        }
        merged.sort((left, right) => left.line - right.line)
        return merged
      }
      return null
    }

    if (attempt.exitCode !== 0) {
      let diagnostics = parseJavacDiagnostics(attempt.lines, sourceFile)
      // 编译失败：丢弃临时产物，target/classes 里上一版 class 原样保留（避免 JRebel 加载半成品）
      if (!check) await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
      // 展示用尾部：把「含诊断头的行」优先保留，避免展示片段里一条错误都看不到
      const tail = attempt.lines.filter(line => /\.java:\d+:\s*(?:error|warning|错误|警告)/i.test(line)).slice(-40)
      const tailLines = tail.length ? tail : attempt.lines.slice(-40)
      if (check) {
        // 语法错误会让 javac 跳过符号检查：补偿编译把其它位置的语义错误补回来
        const syntaxDiagnostics = diagnostics.filter(item => item.level === 'error' && isSyntaxErrorMessage(item.message))
        let partial = false
        if (syntaxDiagnostics.length) {
          const merged = await salvageDiagnostics(syntaxDiagnostics, diagnostics).catch(() => null)
          if (merged) diagnostics = merged
          else partial = true
        }
        const results = { ok: false, encoding, diagnostics, partial, lines: tailLines, sourceFile }
        await writeJavaCheckCache(project.directory, moduleName, relativePath, sourceFile, results).catch(() => {})
        return results
      }
      if (!attempt.lines.length) {
        throw new Error('javac 编译失败：进程无输出（请检查「环境配置」中 F9 的 JDK 路径是否正确，javac.exe 是否存在）')
      }
      const detail = tailLines.join('；')
      const failure = new Error(`javac 编译失败：${detail.slice(0, 600)}`)
      failure.diagnostics = diagnostics
      failure.lines = tailLines
      throw failure
    }

    const relativeSlash = String(relativePath).replace(/\\/g, '/')
    const className = `${relativeSlash.slice(0, -'.java'.length).replace(/\//g, '.')}`
    const ms = Date.now() - startedAt
    if (check) {
      const okResult = { ok: true, encoding, ms, className, diagnostics: [] }
      await writeJavaCheckCache(project.directory, moduleName, relativePath, sourceFile, okResult).catch(() => {})
      return okResult
    }
    // 编译成功：把临时产物整体覆盖进 target/classes（一次替换，JRebel 不会读到半新半旧的类）
    await cp(stagingDir, classesDir, { recursive: true, force: true })
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    // 编译结果写入该工程活跃的 main 调试运行日志（存在时），便于在调试页查看
    for (const [, runItem] of runs.entries()) {
      if (runItem?.mainRun && runItem.active && runItem.project?.directory === project.directory) {
        append(runItem, `[单文件编译] ${className}（${encoding}，${ms}ms）→ ${classesDir}`, false)
        recordEvent(runItem, 'ok', `单文件编译完成：${className}`)
      }
    }
    return { className, encoding, ms }
  }
  async function terminateActiveHandle(handle) {
    if (!handle) return
    const signalled = await within(handle.signalForeground('SIGINT').then(() => true, () => false), stopGraceMs)
    if (signalled && await within(handle.done.then(() => true), stopGraceMs)) return
    await handle.terminate()
    await within(handle.done.then(() => true), stopGraceMs)
  }

  async function stopKey(key, target = 'backend') {
    const run = runs.get(key)
    if (!run?.active) return formatStatus(run, true, target)
    if (run.stop) {
      // 并发的第二个 stop：等前一个跑完再返回状态，避免拿到 undefined
      await run.stop
      return formatStatus(run, true, target)
    }
    run.status = 'stopping'
    run.error = undefined
    run.controller.abort()
    run.stop = (async () => {
      try {
        if (run.preBuildHandle) {
          append(run, `${logTag(run)} 正在取消预构建进程。`)
          await terminateActiveHandle(run.preBuildHandle)
        }
        await run.launch
        if (!run.handle || !run.active) return
        append(run, `${logTag(run)} 正在停止本次启动的进程。`)
        const signalled = await within(run.handle.signalForeground('SIGINT').then(() => true, () => false), stopGraceMs)
        if (signalled && await within(run.completion.then(() => true), stopGraceMs)) return
        await run.handle.terminate()
        // 不能无条件 await run.completion：进程不退出时整个停止请求会永久挂起（dispose 也会一起挂）
        const finished = await within(run.completion.then(() => true, () => false), stopConfirmMs || Math.max(stopGraceMs * 4, 8000))
        if (!finished) {
          run.status = 'failed'
          run.error = '停止超时：进程可能仍在运行，请检查是否有残留的 java/node 进程'
          append(run, `${logTag(run)} ` + run.error)
        }
      } catch (error) {
        run.status = 'failed'
        run.error = '停止失败：' + message(error)
        append(run, `${logTag(run)} ` + run.error)
      }
    })()
    try { await run.stop } finally { run.stop = null }
    return formatStatus(run, true, target)
  }

  function stop(directory) {
    const run = runs.get(directory)
    return stopKey(directory, run?.target || 'backend')
  }

  async function stopMain(directory, mainClass = '') {
    // 指定主类：只停该 main 进程；不指定：停掉该工程全部 main 调试进程
    if (mainClass) return stopKey(mainKey(directory, mainClass), 'backend')
    const prefix = mainKey(directory) + '::'
    const keys = [...runs.keys()].filter(key => key.startsWith(prefix) && runs.get(key)?.active)
    for (const key of keys) await stopKey(key, 'backend')
    return keys.length
  }

  function stopFrontend(directory) {
    const direct = runs.get(directory)
    if (direct?.target === 'frontend') return stopKey(directory, 'frontend')
    return stopKey(frontendKey(directory), 'frontend')
  }

  async function restart(project, overrides = {}) {
    const run = runs.get(project.directory)
    if (!run?.active || run.status === 'stopping') throw new Error('请先启动项目')
    if (project?.framework === 'frontend' || run.target === 'frontend') {
      await stop(project.directory)
      return start(project, { port: overrides.port ?? run.port })
    }
    const toolchainOverrides = { ...(run.toolchainOverrides || {}) }
    for (const key of ['gradleLauncher', 'javaHome', 'mavenBin', 'mavenSettings', 'jrebelJar']) {
      if (typeof overrides[key] === 'string' && overrides[key]) toolchainOverrides[key] = overrides[key]
    }
    const opts = {
      profile: run.selectedProfile,
      debug: typeof overrides.debug === 'boolean' ? overrides.debug : run.debug,
      debugPort: typeof overrides.debugPort === 'number' ? overrides.debugPort : run.debugPort,
      debugSuspend: typeof overrides.debugSuspend === 'boolean' ? overrides.debugSuspend : run.debugSuspend,
      syncModules: typeof overrides.syncModules === 'boolean' ? overrides.syncModules : run.syncModules,
      jrebel: typeof overrides.jrebel === 'boolean' ? overrides.jrebel : run.jrebel,
      ...toolchainOverrides,
    }
    await stop(project.directory)
    return start(project, opts)
  }

  async function restartFrontend(project) {
    const envSnap = await readEnvSnapshot()
    const spec = resolveFrontendSpec(project, envSnap)
    const key = spec?.key || frontendKey(project.directory)
    const run = runs.get(key)
    if (!run?.active || run.status === 'stopping') throw new Error('请先启动前端')
    await stopKey(key, 'frontend')
    return spec?.isStandalone ? start(project, { port: run.port }) : startFrontend(project, { port: run.port })
  }

  function clearLogs(directory, target = 'backend') {
    const direct = runs.get(directory)
    const useDirect = target !== 'frontend' || direct?.target === 'frontend'
    const key = useDirect ? directory : frontendKey(directory)
    const run = runs.get(key)
    if (run) run.logs = []
    return formatStatus(run, true, run?.target || target)
  }

  function list() {
    const items = []
    for (const run of runs.values()) {
      items.push({
        directory: run.project.directory,
        framework: run.framework || run.project.framework || 'f10',
        target: run.target,
        runMode: run.runMode || null,
        mainRun: Boolean(run.mainRun),
        mainClass: run.mainClass || '',
        name: run.project.name,
        displayName: run.project.displayName || run.project.name,
        status: run.status,
        active: run.active,
        port: run.port,
        url: run.target === 'frontend' ? (run.resolvedUrl || run.url) : run.project.url,
        debug: Boolean(run.debug),
        debugPort: run.debug ? run.debugPort : null,
        debugAddress: run.active && run.debug ? '127.0.0.1:' + run.debugPort : null,
        profile: run.target === 'backend' ? run.effectiveProfile : null,
        startedAt: run.startedAt,
        exitCode: run.exitCode,
        error: run.error,
        compiling: Boolean(run.compiling),
        hotloadReady: Boolean(run.hotloadReady),
        recentEvents: (run.events || []).slice(-10).reverse(),
      })
    }
    return items
  }

  return {
    status,
    statusFrontend,
    listMainRuns,
    start,
    startMain,
    stopMain,
    startFrontend,
    updatePackage,
    installFrontendDeps,
    stop,
    stopFrontend,
    restart,
    restartFrontend,
    hotCompile,
    compileSingleFile,
    checkJavaFile,
    clearLogs,
    list,
    async dispose() {
      closed = true
      await Promise.all([...runs.entries()].map(async ([key, run]) => {
        if (run.compileController) run.compileController.abort()
        if (run.compileHandle) {
          await within(run.compileHandle.terminate().catch(() => {}), stopGraceMs)
        }
        if (run.installController) run.installController.abort()
        if (run.installHandle) {
          await within(run.installHandle.terminate().catch(() => {}), stopGraceMs)
        }
        return stopKey(key, run.target)
      }))
    },
  }
}
