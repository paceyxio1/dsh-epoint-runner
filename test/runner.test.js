import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { buildContainerEnv, buildFrontendArguments, buildMavenEnv, createRunner, inspectPortUsage, killPortProcess, parseNetstatListeningPid, parseTasklistName, patchWarRebelXml, pruneOrphanModuleClasses, resolveDeployContainer, resolveJrebelJvmOption } from '../runner.js'

const f9Toolchain = {
  javaHome: 'D:\\jdk8',
  mavenBin: 'D:\\maven\\bin\\mvn.bat',
  mavenSettings: 'D:\\maven\\conf\\settings.xml',
}

const f9Project = {
  framework: 'f9',
  directory: 'D:\\ws\\epoint-web-v9',
  name: 'epoint-web',
  displayName: 'ws / epoint-web-v9',
  port: 8080,
  url: 'http://localhost:8080/epoint-web/',
  mainClass: 'com.epoint.FrameWebApplication',
  profileMainClasses: {
    normal: 'com.epoint.FrameWebApplication',
    micro: 'com.epoint.FrameWebServiceApplication',
  },
  defaultProfile: 'normal',
  profiles: ['micro', 'normal'],
  maven: {
    hasSpringBoot: true,
    parentAggregator: null,
    relatedModules: [],
    toolchain: f9Toolchain,
  },
}

const project = {
  directory: 'D:\\workspace\\epoint-web',
  port: 8380,
  url: 'http://localhost:8380/epoint-web/',
  mainClass: 'com.epoint.FrameEsfApplication',
  defaultProfile: 'local-dev',
  profiles: ['local-dev', 'online'],
}
const tick = () => new Promise(resolve => setImmediate(resolve))

function fixture(options = {}) {
  const processes = []
  const commands = []
  const runner = createRunner({
    checkLauncher: async () => {},
    portBusy: async () => false,
    listening: async () => true,
    stopGraceMs: 10,
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(exitCode) { output.end(); exit({ exitCode }) },
        async signalForeground(signal) {
          assert.equal(signal, 'SIGINT')
          child.signals++
          if (!options.ignoreInterrupt) child.exit(130)
        },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      return child
    },
    ...options,
  })
  return { runner, commands, processes }
}

test('runs Gradle in the F10 directory and waits for the Spring Boot startup log', async () => {  const { runner, commands, processes } = fixture()
  assert.equal((await runner.start(project)).status, 'starting')
  assert.equal(commands[0].cwd, project.directory)
  const [command, disableAutoRun, disableExpansion, execute, codePage, utf8, redirect, then, ...gradle] = commands[0].argv
  assert.match(command, /\\System32\\cmd\.exe$/i)
  assert.deepEqual([disableAutoRun, disableExpansion, execute], ['/d', '/v:off', '/c'])
  assert.match(codePage, /\\System32\\chcp\.com$/i)
  assert.deepEqual([utf8, redirect, then], ['65001', '>nul', '&&'])
  assert.deepEqual(gradle, ['gradle.bat', '--console=plain', '--no-daemon', 'bootRun'])
  const javaOptions = commands[0].env?.JAVA_TOOL_OPTIONS || ''
  for (const property of ['file.encoding', 'stdout.encoding', 'stderr.encoding']) {
    assert.ok(javaOptions.split(/\s+/).includes('-D' + property + '=UTF-8'), property)
  }
  processes[0].output.write('\x1b[32mStarted FrameEsf')
  processes[0].output.write('Application in 2.4 seconds\x1b[0m\r\n')
  await tick()
  assert.equal(runner.status(project.directory).status, 'running')
  assert.deepEqual(runner.status(project.directory, true).logs.slice(-1), ['Started FrameEsfApplication in 2.4 seconds'])
  assert.equal((await runner.stop(project.directory)).status, 'stopped')
  assert.equal(processes[0].signals, 1)
  assert.equal(processes[0].forced, 0)
})

test('launches debug on the app JVM, and restart preserves the selected dependency profile', async () => {
  const { runner, commands, processes } = fixture()
  await runner.start(project, { profile: 'online', debug: true })
  assert.deepEqual(commands[0].argv.slice(-2), ['-PpackageProfile=online', '--debug-jvm'])
  processes[0].output.write('Listening for transport dt_socket at address: 5005\n')
  assert.equal(runner.status(project.directory).status, 'waiting-debugger')
  assert.equal(runner.status(project.directory).debugAddress, '127.0.0.1:5005')
  await runner.restart(project)
  assert.deepEqual(commands[1].argv, commands[0].argv)
  assert.equal(processes[0].signals, 1)
  await runner.dispose()
  assert.equal(processes[1].signals, 1)
})

test('occupied debug port auto-increments while the app port stays fixed; profile names are allowlisted', async () => {
  const { runner, processes } = fixture({ portBusy: async port => port === 5005 })
  await assert.rejects(runner.start(project, { profile: 'online & other' }), /没有这个依赖配置/)
  await runner.start(project, { debug: true })
  const runtime = runner.status(project.directory, true)
  assert.equal(runtime.debugPort, 5006)
  assert.ok(runtime.logs.some(line => line.includes('调试端口 5005 被占用，已自动改用 5006')))
  await runner.stop(project.directory)
  assert.equal(processes.length, 1)
})

test('debug port scan gives up with an actionable message when the window is fully occupied', async () => {
  const { runner, processes } = fixture({ portBusy: async () => true })
  await assert.rejects(runner.start(project, { debug: true, debugPort: 5005 }), /连续 10 个端口均被占用/)
  await runner.dispose()
  assert.equal(processes.length, 0)
})

test('reserves ports on concurrent start and escalates only for its owned terminal', async () => {
  const { runner, processes } = fixture({ ignoreInterrupt: true })
  const start = runner.start(project)
  await assert.rejects(runner.start(project), /已.*启动任务/)
  await assert.rejects(runner.start({ ...project, directory: project.directory + '-other' }), /正在使用所需端口/)
  await start
  assert.equal((await runner.stop(project.directory)).status, 'stopped')
  assert.equal(processes[0].signals, 1)
  assert.equal(processes[0].forced, 1)
})

test('a failed startup retains the error and permits a new start', async () => {
  const { runner, processes } = fixture()
  await runner.start(project)
  processes[0].output.write('BUILD FAILED\nfailure detail')
  processes[0].exit(1)
  await tick()
  const result = runner.status(project.directory, true)
  assert.equal(result.status, 'failed')
  assert.equal(result.exitCode, 1)
  assert.ok(result.logs.includes('failure detail'))
  await runner.start(project)
  await runner.dispose()
})

test('stopping during preflight cancels startup before any process is created', async () => {
  let continuePreflight
  const { runner, processes } = fixture({
    portBusy: () => new Promise(resolve => { continuePreflight = resolve }),
  })
  const started = runner.start(project)
  await tick()
  const stopped = runner.stop(project.directory)
  continuePreflight(false)
  await started
  assert.equal((await stopped).status, 'stopped')
  assert.equal(processes.length, 0)
})

test('supports custom debugPort via init-script and detects debugger attachment', async () => {
  const { runner, commands, processes } = fixture()
  await runner.start(project, { debug: true, debugPort: 5006 })
  assert.ok(commands[0].argv.includes('--init-script'))
  assert.equal(commands[0].argv.includes('--debug-jvm'), false)
  processes[0].output.write('Listening for transport dt_socket at address: 127.0.0.1:5006\n')
  assert.equal(runner.status(project.directory).status, 'waiting-debugger')
  assert.equal(runner.status(project.directory).debugAddress, '127.0.0.1:5006')
  assert.equal(runner.list().length, 1)
  await runner.dispose()
})

test('manages sibling vue-web frontend lifecycle, port conflicts and log clearing', async () => {
  const fullProject = {
    ...project,
    displayName: '953 / epoint-web',
    frontend: {
      directory: 'D:\\workspace\\vue-web',
      name: 'vue-web',
      port: 5173,
      basePath: '/epoint-web/home/',
      url: 'http://localhost:5173/epoint-web/home/',
    },
  }
  const { runner, commands, processes } = fixture({ checkFrontendLauncher: async () => {} })
  await runner.start(fullProject)
  await runner.startFrontend(fullProject)
  assert.equal(commands[1].cwd, fullProject.frontend.directory)
  assert.deepEqual(commands[1].argv.slice(-4), ['dev', '--port', '5173', '--strictPort'])

  processes[1].output.write('  ➜  Local:   http://localhost:5173/epoint-web/home/\n')
  await tick()
  const feStatus = runner.statusFrontend(fullProject.directory, true)
  assert.equal(feStatus.status, 'running')
  assert.equal(feStatus.url, 'http://localhost:5173/epoint-web/home/')
  assert.ok(feStatus.logs.length >= 2)

  runner.clearLogs(fullProject.directory, 'frontend')
  assert.deepEqual(runner.statusFrontend(fullProject.directory, true).logs, [])

  const activeTargets = runner.list().filter(item => item.active).map(item => item.target).sort()
  assert.deepEqual(activeTargets, ['backend', 'frontend'])

  await assert.rejects(runner.start({
    ...fullProject,
    directory: 'D:\\workspace\\other\\epoint-web',
    port: 5173,
    url: 'http://localhost:5173/',
  }), /正在使用所需端口/)

  await runner.dispose()
  assert.equal(runner.statusFrontend(fullProject.directory).status, 'stopped')
})

test('bootRun injects hotload classpath and EnableDynamicAgentLoading init-script when enabled', async () => {
  const hotProject = {
    ...project,
    hotload: {
      classfileEnabled: true,
      classDirs: ['D:\\workspace\\epoint-web\\build\\classes\\java\\main', 'D:\\workspace\\lib-a\\build\\classes\\java\\main'],
      includedBuilds: [{ name: 'lib-a', directory: 'D:\\workspace\\lib-a', classDirs: ['D:\\workspace\\lib-a\\build\\classes\\java\\main'] }],
    },
  }
  const { runner, commands, processes } = fixture()
  await runner.start(hotProject)
  const idx = commands[0].argv.indexOf('--init-script')
  assert.ok(idx > 0)
  const initScript = await readFile(commands[0].argv[idx + 1], 'utf8')
  assert.match(initScript, /-XX:\+EnableDynamicAgentLoading/)
  assert.match(initScript, /epoint-web\\\\build\\\\classes\\\\java\\\\main/)
  assert.match(initScript, /lib-a\\\\build\\\\classes\\\\java\\\\main/)

  processes[0].output.write('ClassFile 监控服务已启动\n')
  processes[0].output.write('热加载类 FooService 成功\n')
  assert.equal(runner.status(hotProject.directory).hotloadReady, true)
  assert.equal(runner.status(hotProject.directory).hotloadCount, 1)
  await runner.dispose()
})

test('hotCompile builds main and includedBuilds without stopping running backend, and hot-deploys JARs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f10-hot-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const webDir = join(root, 'epoint-web')
  const libDir = join(root, 'lib-a')
  const watchDir = join(root, 'jar-watch')
  await mkdir(join(libDir, 'build', 'libs'), { recursive: true })
  await writeFile(join(libDir, 'build', 'libs', 'lib-a-1.0.jar'), 'jar-bytes')
  await writeFile(join(libDir, 'build', 'libs', 'lib-a-1.0-sources.jar'), 'src-bytes')

  const hotProject = {
    ...project,
    directory: webDir,
    hotload: {
      classfileEnabled: true,
      jarWatchEnabled: true,
      jarWatchPath: watchDir,
      includedBuilds: [{ name: 'lib-a', directory: libDir, classDirs: [] }],
      classDirs: [],
    },
  }

  let autoExitCompile = true
  let compileExitCode = 0
  const { runner, commands, processes } = fixture({
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      if (autoExitCompile && !spec.argv.includes('bootRun')) {
        setImmediate(() => child.exit(compileExitCode))
      }
      return child
    },
  })

  await runner.start(hotProject)
  processes[0].output.write('Started FrameEsfApplication in 1.2 seconds\n')
  await tick()
  assert.equal(runner.status(webDir).status, 'running')

  // 成功热编译主工程 + lib-a
  const okRes = await runner.hotCompile(hotProject, { mode: 'classes' })
  assert.equal(okRes.compileState.status, 'ok')
  assert.equal(commands.length, 3)
  assert.equal(commands[1].cwd, webDir)
  assert.equal(commands[2].cwd, libDir)

  // 编译失败不中断运行中的后端
  compileExitCode = 1
  const failRes = await runner.hotCompile(hotProject, { mode: 'classes' })
  assert.equal(failRes.compileState.status, 'failed')
  assert.equal(failRes.status, 'running')
  assert.equal(failRes.active, true)

  // JAR 热部署原子复制（过滤 -sources.jar）
  compileExitCode = 0
  const jarRes = await runner.hotCompile(hotProject, { mode: 'jar' })
  assert.equal(jarRes.compileState.status, 'ok')
  assert.deepEqual(jarRes.compileState.deployed, ['lib-a-1.0.jar'])
  const copied = await readFile(join(watchDir, 'lib-a-1.0.jar'), 'utf8')
  assert.equal(copied, 'jar-bytes')

  // 防重入测试
  autoExitCompile = false
  const pendingCompile = runner.hotCompile(hotProject, { mode: 'classes' })
  await tick()
  await assert.rejects(runner.hotCompile(hotProject, { mode: 'classes' }), /正在执行热编译/)
  autoExitCompile = true
  processes.at(-1).exit(0)
  await pendingCompile

  await runner.dispose()
})

test('installFrontendDeps detects missingDeps, runs pnpm install in installDirectory and prevents reentry', async () => {
  const fullProject = {
    ...project,
    frontend: {
      directory: 'D:\\workspace\\vue-web',
      installDirectory: 'D:\\workspace',
      name: 'vue-web',
      port: 5173,
      basePath: '/epoint-web/home/',
      url: 'http://localhost:5173/epoint-web/home/',
    },
  }
  let autoExitInstall = false
  let installCode = 0
  const { runner, commands, processes } = fixture({
    checkFrontendLauncher: async () => {},
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      if (autoExitInstall) setImmediate(() => child.exit(installCode))
      return child
    },
  })

  await runner.startFrontend(fullProject)
  processes[0].output.write("WARN  Local package.json exists, but node_modules missing, did you mean to install?\n")
  processes[0].exit(1)
  await tick()
  assert.equal(runner.statusFrontend(fullProject.directory).missingDeps, true)

  autoExitInstall = true
  installCode = 1
  const failRes = await runner.installFrontendDeps(fullProject)
  assert.equal(failRes.installState.status, 'failed')
  assert.equal(commands[1].cwd, 'D:\\workspace')
  assert.deepEqual(commands[1].argv.slice(-2), ['pnpm.cmd', 'install'])
  assert.equal(failRes.missingDeps, true)

  installCode = 0
  const okRes = await runner.installFrontendDeps(fullProject)
  assert.equal(okRes.installState.status, 'ok')
  assert.equal(okRes.missingDeps, false)

  autoExitInstall = false
  const pending = runner.installFrontendDeps(fullProject)
  await tick()
  await assert.rejects(runner.installFrontendDeps(fullProject), /正在安装前端依赖/)
  processes.at(-1).exit(0)
  await pending

  await runner.dispose()
})

test('runs F9 Maven tomcat7:run with aggregator prebuild (without JDWP/JRebel) and detects debug & ready', async t => {
  const { jdk64Dir, dll64 } = await jrebelFixture(t)
  const aiProject = {
    ...f9Project,
    maven: {
      ...f9Project.maven,
      toolchain: { ...f9Toolchain, javaHome: jdk64Dir, jrebelJar: dll64 },
      parentAggregator: {
        directory: 'D:\\ws\\epoint-aiproject-parent',
        name: 'epoint-aiproject-parent',
        moduleArgs: ['epoint-aiproject-common', 'epoint-aiproject-api'],
      },
      relatedModules: [
        { name: 'epoint-aiproject-common', artifactId: 'epoint-aiproject-common', packaging: 'jar', directory: 'D:\\ws\\epoint-aiproject-parent\\epoint-aiproject-common' },
        { name: 'epoint-aiproject-api', artifactId: 'epoint-aiproject-api', packaging: 'jar', directory: 'D:\\ws\\epoint-aiproject-parent\\epoint-aiproject-api' },
      ],
    },
  }

  const { runner, commands, processes } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      if (spec.argv.includes('install') || spec.argv.includes('compile')) {
        setImmediate(() => child.exit(0))
      }
      return child
    },
  })

  await runner.start(aiProject, { profile: 'micro', debug: true, debugPort: 5007, jrebel: true })
  assert.equal(commands.length, 2)
  assert.equal(commands[0].cwd, 'D:\\ws\\epoint-aiproject-parent')
  assert.ok(commands[0].argv.includes('-pl'))
  assert.ok(commands[0].argv.includes('epoint-aiproject-common,epoint-aiproject-api'))
  assert.doesNotMatch(commands[0].env.MAVEN_OPTS || '', /jdwp|javaagent/)
  assert.equal(commands[0].env.JAVA_TOOL_OPTIONS, undefined)

  assert.equal(commands[1].cwd, aiProject.directory)
  assert.ok(commands[1].argv.includes('-Pmicro'))
  assert.ok(commands[1].argv.includes('tomcat7:run'))
  assert.equal(commands[1].env.JAVA_HOME, jdk64Dir)
  assert.equal(commands[1].env.M2_HOME, 'D:\\maven')
  assert.match(commands[1].env.MAVEN_OPTS, /address=127\.0\.0\.1:5007/)
  assert.ok(commands[1].env.MAVEN_OPTS.includes(`-agentpath:${dll64}`))

  processes[1].output.write('Listening for transport dt_socket at address: 5007\n')
  assert.equal(runner.status(aiProject.directory).status, 'waiting-debugger')
  processes[1].output.write('[INFO] Scanning for projects...\n')
  assert.equal(runner.status(aiProject.directory).status, 'starting')
  processes[1].output.write('JRebel: Directory \'D:\\ws\\classes\' will be monitored for changes.\n')
  processes[1].output.write('Started FrameWebServiceApplication in 5.2 seconds\n')
  await tick()
  assert.equal(runner.status(aiProject.directory).status, 'running')
  assert.equal(runner.status(aiProject.directory).hotloadReady, true)

  // 开启 JRebel 时 hotCompile(classes) 仅执行 compile 而不触发 install
  const compileRes = await runner.hotCompile(aiProject, { mode: 'classes' })
  assert.equal(compileRes.compileState.status, 'ok')
  assert.equal(commands.length, 4)
  assert.ok(commands[2].argv.includes('compile'))
  assert.ok(commands[3].argv.includes('compile'))
  assert.equal(commands[2].argv.includes('install'), false)
  assert.equal(commands[3].argv.includes('install'), false)

  await runner.dispose()
})

test('F9 loose modules build sequentially in order, fail fast on prebuild error, and legacy 9.3.4 reaches running via Tomcat port listening', async t => {
  const { jdk64Dir, dll64 } = await jrebelFixture(t)
  const qhProject = {
    ...f9Project,
    directory: 'D:\\ws\\7.11\\epoint-web-qhzwdt',
    mainClass: null,
    profiles: [],
    defaultProfile: null,
    maven: {
      hasSpringBoot: false,
      parentAggregator: null,
      relatedModules: [
        { name: 'api', artifactId: 'api', packaging: 'jar', directory: 'D:\\ws\\7.11\\api' },
        { name: 'impl', artifactId: 'impl', packaging: 'jar', directory: 'D:\\ws\\7.11\\impl' },
      ],
      toolchain: { ...f9Toolchain, javaHome: jdk64Dir, jrebelJar: dll64 },
    },
  }

  let failFirst = true
  let compileFail = false
  const { runner, commands, processes } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      if (spec.argv.includes('install') || spec.argv.includes('compile')) {
        const shouldFail = spec.argv.includes('install') ? failFirst : compileFail
        setImmediate(() => child.exit(shouldFail ? 1 : 0))
      }
      return child
    },
  })

  const failedStart = await runner.start(qhProject)
  assert.equal(failedStart.status, 'failed')
  assert.match(failedStart.error, /api 构建失败/)
  assert.equal(commands.length, 1)

  failFirst = false
  commands.length = 0
  await runner.start(qhProject)
  assert.equal(commands.length, 3)
  assert.equal(commands[0].cwd, 'D:\\ws\\7.11\\api')
  assert.equal(commands[1].cwd, 'D:\\ws\\7.11\\impl')
  assert.equal(commands[2].cwd, qhProject.directory)

  processes.at(-1).output.write('[INFO] Running war on http://localhost:8070/\n')
  await tick()
  assert.equal(runner.status(qhProject.directory).status, 'running')

  // hotCompile sync mode 成功 & 失败不中断运行中的后端进程
  await runner.hotCompile(qhProject, { mode: 'sync' })
  assert.equal(runner.status(qhProject.directory).compileState.status, 'ok')
  assert.equal(runner.status(qhProject.directory).status, 'running')

  compileFail = true
  const syncFailRes = await runner.hotCompile(qhProject, { mode: 'sync' })
  assert.equal(syncFailRes.compileState.status, 'failed')
  assert.equal(syncFailRes.status, 'running')
  assert.equal(syncFailRes.active, true)

  // restart 支持覆盖新的 jrebel 开关并立即生效
  await runner.restart(qhProject, { jrebel: true })
  assert.ok(commands.at(-1).env.MAVEN_OPTS.includes(`-agentpath:${dll64}`))
  assert.equal(runner.status(qhProject.directory).jrebel, true)

  await runner.dispose()
})

test('manages first-class frontend projects with npm/vue-cli args, direct start/stop/restart, and recentEvents', async () => {
  assert.deepEqual(buildFrontendArguments(5175, 'npm.cmd', { script: 'dev', bundler: 'vite' }).slice(-6), [
    'npm.cmd', 'run', 'dev', '--', '--port', '5175', '--strictPort',
  ].slice(-6))
  assert.deepEqual(buildFrontendArguments(8080, 'npm.cmd', { script: 'serve', bundler: 'vue-cli' }).slice(-6), [
    'npm.cmd', 'run', 'serve', '--', '--port', '8080',
  ])

  const feProject = {
    framework: 'frontend',
    directory: 'D:\\ws\\demo-suite\\h5-vue',
    name: 'h5-vue',
    port: 5175,
    basePath: '/',
    url: 'http://localhost:5175/',
    web: {
      packageManager: 'npm',
      launcher: 'npm.cmd',
      devScript: 'dev',
      bundler: 'vite',
      installDirectory: 'D:\\ws\\demo-suite\\h5-vue',
      depsInstalled: true,
    },
  }

  const launchersChecked = []
  const { runner, commands, processes } = fixture({
    checkFrontendLauncher: async launcher => { launchersChecked.push(launcher) },
  })

  await runner.start(feProject)
  assert.deepEqual(launchersChecked, ['npm.cmd'])
  assert.equal(commands[0].cwd, feProject.directory)
  assert.ok(commands[0].argv.includes('npm.cmd'))
  assert.ok(commands[0].argv.includes('--'))

  processes[0].output.write('  ➜  Local:   http://localhost:5175/\n')
  await tick()
  const st = runner.status(feProject.directory, true)
  assert.equal(st.status, 'running')
  assert.equal(st.framework, 'frontend')
  assert.ok(st.recentEvents.some(ev => ev.level === 'ok'))

  await runner.restart(feProject)
  assert.equal(processes[0].signals, 1)
  assert.equal(commands.length, 2)

  await runner.stop(feProject.directory)
  assert.equal(runner.status(feProject.directory).status, 'stopped')
  await runner.dispose()
})

test('supports non-blocking debug (debugSuspend: false) for F10 and F9 and toggling debug on restart', async () => {
  const { runner, commands, processes } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
  })

  // F10 开启非阻塞调试（suspend=n）：即便是 5005 默认端口也通过 init-script 注入 suspend=n
  await runner.start(project, { debug: true, debugPort: 5005, debugSuspend: false })
  assert.ok(!commands[0].argv.includes('--debug-jvm'))
  const initIdx = commands[0].argv.indexOf('--init-script')
  assert.ok(initIdx > 0)
  const initScript = await readFile(commands[0].argv[initIdx + 1], 'utf8')
  assert.match(initScript, /suspend=n,address=127\.0\.0\.1:5005/)

  processes[0].output.write('Listening for transport dt_socket at address: 5005\n')
  await tick()
  assert.equal(runner.status(project.directory).status, 'starting')
  processes[0].output.write('Started FrameEsfApplication in 1.2 seconds\n')
  await tick()
  const f10Status = runner.status(project.directory)
  assert.equal(f10Status.status, 'running')
  assert.equal(f10Status.debug, true)
  assert.equal(f10Status.debugSuspend, false)
  assert.equal(f10Status.debugAddress, '127.0.0.1:5005')

  await runner.stop(project.directory)

  // F9 普通启动后可通过 restart({ debug: true, debugSuspend: false }) 一键切入调试模式
  await runner.start(f9Project, { debug: false })
  assert.ok(!commands[1].env.MAVEN_OPTS.includes('jdwp'))
  processes[1].output.write('Started FrameWebApplication in 2.0 seconds\n')
  await tick()

  await runner.restart(f9Project, { debug: true, debugSuspend: false, debugPort: 5009 })
  assert.match(commands[2].env.MAVEN_OPTS, /transport=dt_socket,server=y,suspend=n,address=127\.0\.0\.1:5009/)
  assert.equal(runner.status(f9Project.directory).debug, true)
  assert.equal(runner.status(f9Project.directory).debugSuspend, false)
  assert.equal(runner.status(f9Project.directory).debugPort, 5009)

  await runner.dispose()
})

test('F10 uses configured gradleLauncher without injecting JAVA_HOME and guides when missing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f10-env-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const customLauncher = join(root, 'my-gradle21.cmd')
  await writeFile(customLauncher, '@echo off\r\n')

  const { runner, commands } = fixture({
    getEnvironment: async () => ({
      effective: {
        f10: { gradleLauncher: customLauncher, javaHome: '' },
        f9: {},
        frontend: {},
        defaults: { debugPort: 5005 },
      },
    }),
  })
  // 去掉 fixture 默认写死的空 checkLauncher，验证真实文件检查 + 自定义启动器
  const customRunner = createRunner({
    portBusy: async () => false,
    listening: async () => true,
    stopGraceMs: 10,
    getEnvironment: async () => ({
      effective: {
        f10: { gradleLauncher: customLauncher, javaHome: '' },
        f9: {},
        frontend: { npmBin: 'D:\\custom-node\\npm.cmd' },
        defaults: { debugPort: 5005 },
      },
    }),
    checkFrontendLauncher: async () => {},
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(exitCode) { output.end(); exit({ exitCode }) },
        async signalForeground() { child.exit(130) },
        async terminate() { child.exit(1) },
      }
      commands.push(spec)
      return child
    },
  })

  await customRunner.start(project)
  assert.ok(commands[0].argv.includes(customLauncher))
  assert.equal(commands[0].env?.JAVA_HOME, undefined)
  await customRunner.startFrontend({
    ...project,
    frontend: {
      directory: 'D:\\ws\\vue-web',
      name: 'vue-web',
      port: 5173,
      packageManager: 'npm',
      launcher: 'npm.cmd',
      devScript: 'dev',
      bundler: 'vite',
    },
  })
  assert.ok(commands[1].argv.includes('D:\\custom-node\\npm.cmd'))
  assert.ok(commands[1].argv.includes('--'))
  await customRunner.dispose()

  // 未探测到且未配置时应报错引导去「环境配置」
  const missingRunner = createRunner({
    portBusy: async () => false,
    listening: async () => true,
    stopGraceMs: 10,
    getEnvironment: async () => ({
      effective: { f10: { gradleLauncher: '', javaHome: '' }, f9: {}, frontend: {}, defaults: { debugPort: 5005 } },
    }),
    async spawnTerminal() { assert.fail('must not spawn when launcher missing') },
  })
  const failed = await missingRunner.start(project)
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /环境配置/)
  await runner.dispose()
})

function windowsBinary(machine) {
  const header = Buffer.alloc(70)
  header.write('MZ')
  header.writeUInt32LE(64, 0x3c)
  header.write('PE\0\0', 64)
  header.writeUInt16LE(machine, 68)
  return header
}

async function jrebelFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f10-jrebel-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const jrebelDir = join(root, 'Eclipse (x86)', 'jrebel')
  const libDir = join(jrebelDir, 'lib')
  const jdk64Dir = join(root, 'jdk64')
  const jdk32Dir = join(root, 'jdk32')
  await mkdir(libDir, { recursive: true })
  await mkdir(join(jdk64Dir, 'bin'), { recursive: true })
  await mkdir(join(jdk32Dir, 'bin'), { recursive: true })
  const jarPath = join(jrebelDir, 'jrebel.jar')
  const dll64 = join(libDir, 'jrebel64.dll')
  const dll32 = join(jrebelDir, 'jrebel32.dll')
  await writeFile(jarPath, '')
  await writeFile(dll64, windowsBinary(0x8664))
  await writeFile(dll32, windowsBinary(0x014c))
  await writeFile(join(jdk64Dir, 'bin', 'java.exe'), windowsBinary(0x8664))
  await writeFile(join(jdk32Dir, 'bin', 'java.exe'), windowsBinary(0x014c))
  await writeFile(join(jdk64Dir, 'release'), 'OS_ARCH="amd64"\n')
  await writeFile(join(jdk32Dir, 'release'), 'OS_ARCH="x86"\n')
  return { root, jrebelDir, jdk64Dir, jdk32Dir, jarPath, dll64, dll32 }
}

test('F9 resolves a matching JRebel DLL across candidate directories and rejects incompatible files', async t => {
  const { jdk64Dir, jdk32Dir, jarPath, dll64, dll32 } = await jrebelFixture(t)
  assert.equal(resolveJrebelJvmOption(jarPath, jdk64Dir), `"-agentpath:${dll64}"`)
  assert.equal(resolveJrebelJvmOption(jarPath, jdk32Dir), `"-agentpath:${dll32}"`)
  assert.equal(resolveJrebelJvmOption(dll64, jdk64Dir), `"-agentpath:${dll64}"`)
  assert.throws(() => resolveJrebelJvmOption(dll64, jdk32Dir), /JRebel.*(?:位数|架构)/)
  await rm(dll32)
  assert.throws(() => resolveJrebelJvmOption(jarPath, jdk32Dir), /jrebel32\.dll/)
  await rm(dll64)
  assert.throws(() => resolveJrebelJvmOption(jarPath, jdk64Dir), /jrebel64\.dll/)

  const legacy = join(jdk64Dir, 'legacy', 'jrebel.jar')
  await mkdir(join(jdk64Dir, 'legacy'))
  await writeFile(legacy, '')
  assert.ok(resolveJrebelJvmOption(legacy, jdk64Dir).includes('-javaagent:'))
})

test('F9 strips inherited JRebel and JDWP from Maven builds and starts with only the selected agents', async t => {
  const { jdk64Dir, jdk32Dir, jrebelDir } = await jrebelFixture(t)
  const customAgent = join(jrebelDir, 'custom agent.dll')
  await writeFile(customAgent, windowsBinary(0x8664))
  const inherited = {
    MAVEN_OPTS: '-Xmx768m -Dmaven.repo.local="E:\\Shared Cache\\maven" -javaagent:"E:\\Old Eclipse\\jrebel.jar" -javaagent:E:\\other-agent.jar',
    JAVA_TOOL_OPTIONS: `"-agentpath:E:\\Other Tools\\jrebel64.dll" '-agentpath:${customAgent}' -Dapp.name='local test'`,
    _JAVA_OPTIONS: '-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=6000',
  }
  for (const [key, value] of Object.entries(inherited)) {
    const previous = process.env[key]
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
    process.env[key] = value
  }

  const prebuild = buildMavenEnv({ javaHome: jdk32Dir, jrebelJar: customAgent, jrebel: false })
  assert.doesNotMatch(prebuild.MAVEN_OPTS, /jrebel|jdwp/i)
  assert.match(prebuild.MAVEN_OPTS, /-Xmx768m -Dmaven.repo.local="E:\\Shared Cache\\maven" -javaagent:E:\\other-agent\.jar/)
  assert.equal(prebuild.JAVA_TOOL_OPTIONS, "-Dapp.name='local test'")
  assert.equal(prebuild._JAVA_OPTIONS, '')

  const startup = buildMavenEnv({ javaHome: jdk64Dir, jrebelJar: customAgent, debug: true, debugPort: 5010 })
  assert.ok(startup.MAVEN_OPTS.includes(`"-agentpath:${customAgent}"`))
  assert.equal((startup.MAVEN_OPTS.match(/-agentpath:/gi) || []).length, 1)
  assert.equal(startup.JAVA_TOOL_OPTIONS, "-Dapp.name='local test'")
  assert.match(startup.MAVEN_OPTS, /address=127\.0\.0\.1:5010/)
  assert.equal(startup._JAVA_OPTIONS, '')
  assert.equal(process.env.MAVEN_OPTS, inherited.MAVEN_OPTS)
})

test('F9 hot-compile syncs changed module classes into the war output directory', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f9-hotwar-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const warDir = join(root, 'war-app')
  const modDir = join(root, 'jingjia_HACF.action')
  const modClasses = join(modDir, 'target', 'classes', 'com', 'demo')
  const warClasses = join(warDir, 'target', 'classes', 'com', 'demo')
  await mkdir(join(modDir, 'src', 'main', 'java', 'com', 'demo'), { recursive: true })
  await writeFile(join(modDir, 'src', 'main', 'java', 'com', 'demo', 'OrderAction.java'), 'package com.demo; public class OrderAction {}')
  await mkdir(modClasses, { recursive: true })
  await mkdir(warClasses, { recursive: true })
  await writeFile(join(modClasses, 'OrderAction.class'), 'v2-classes')
  await writeFile(join(modClasses, 'OrderAction$Inner.class'), 'inner-classes')
  // 源码已删除、但 target/classes 里还残留的旧 class（含内部类）；war 输出目录里有上次同步的镜像
  await writeFile(join(modClasses, 'DeletedAction.class'), 'old-action')
  await writeFile(join(modClasses, 'DeletedAction$1.class'), 'old-action-inner')
  await writeFile(join(warClasses, 'DeletedAction.class'), 'old-action')
  await writeFile(join(warClasses, 'DeletedAction$1.class'), 'old-action-inner')

  const app = {
    ...f9Project,
    directory: warDir,
    maven: {
      ...f9Project.maven,
      relatedModules: [
        { name: 'jingjia_HACF.action', artifactId: 'jingjia_HACF.action', packaging: 'jar', directory: modDir },
      ],
      toolchain: { ...f9Toolchain },
    },
  }
  const { runner, commands, processes } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      if (spec.argv.includes('compile') || spec.argv.includes('install')) {
        setImmediate(() => child.exit(0))
      }
      return child
    },
  })

  const res = await runner.hotCompile(app, { mode: 'classes' })
  assert.equal(res.compileState.status, 'ok')
  const synced = await readFile(join(warDir, 'target', 'classes', 'com', 'demo', 'OrderAction.class'), 'utf8')
  assert.equal(synced, 'v2-classes')
  // 有源码的内部类保留并同步；源码已删除的残留 class 必须从模块输出和 war 输出目录一起清掉
  assert.equal(await readFile(join(warClasses, 'OrderAction$Inner.class'), 'utf8'), 'inner-classes')
  assert.equal(await stat(join(modClasses, 'DeletedAction.class')).catch(() => null), null)
  assert.equal(await stat(join(modClasses, 'DeletedAction$1.class')).catch(() => null), null)
  assert.equal(await stat(join(warClasses, 'DeletedAction.class')).catch(() => null), null)
  assert.equal(await stat(join(warClasses, 'DeletedAction$1.class')).catch(() => null), null)
  // 本地仓库的模块 jar 由 install 重新打包，否则旧 class 还会从 jar 里被 Spring 扫描到
  assert.ok(commands.some(c => c.argv.includes('install') && c.cwd === modDir))
  assert.ok(res.recentEvents.some(e => /已清理 2 个已删除源码的残留 class/.test(e.text)))
  // 热编译结束后必须重新补写 rebel.xml（war 的 compile 会触发 jrebel-maven-plugin 重新生成并覆盖模块目录）
  const rebelXml = await readFile(join(warDir, 'target', 'classes', 'rebel.xml'), 'utf8')
  assert.ok(rebelXml.includes('jingjia_HACF.action/target/classes'))
  await runner.dispose()
})

test('pruneOrphanModuleClasses removes deleted-source classes but keeps sourced, generated and nested classes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f9-orphan-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const modDir = join(root, 'module')
  const warDir = join(root, 'war')
  const classesDir = join(modDir, 'target', 'classes', 'com', 'demo')
  const warClassesDir = join(warDir, 'target', 'classes', 'com', 'demo')
  await mkdir(join(modDir, 'src', 'main', 'java', 'com', 'demo'), { recursive: true })
  await writeFile(join(modDir, 'src', 'main', 'java', 'com', 'demo', 'KeepAction.java'), 'public class KeepAction {}')
  // 同文件伴生顶层类：没有 ToolWin.java，但 ToolWin.class / ToolWin$1.class 是正常产物，绝不能误删
  await writeFile(join(modDir, 'src', 'main', 'java', 'com', 'demo', 'FrameTool.java'),
    'package com.demo;\npublic class FrameTool { Object make() { return new ToolWin(); } }\nclass ToolWin implements Runnable { public void run() {} }\n')
  await mkdir(join(modDir, 'target', 'generated-sources', 'annotations', 'com', 'demo'), { recursive: true })
  await writeFile(join(modDir, 'target', 'generated-sources', 'annotations', 'com', 'demo', 'Gen.java'), 'public class Gen {}')
  await mkdir(classesDir, { recursive: true })
  await mkdir(warClassesDir, { recursive: true })
  for (const name of ['KeepAction.class', 'KeepAction$Inner.class', 'FrameTool.class', 'ToolWin.class', 'ToolWin$1.class', 'Gen.class', 'Deleted.class', 'Deleted$1.class', 'package-info.class']) {
    await writeFile(join(classesDir, name), name)
  }
  for (const name of ['Deleted.class', 'Deleted$1.class', 'Other.class']) {
    await writeFile(join(warClassesDir, name), name)
  }

  const removed = await pruneOrphanModuleClasses(modDir, join(warDir, 'target', 'classes'))
  assert.deepEqual(removed.map(p => p.replace(/\\/g, '/')).sort(), ['com/demo/Deleted$1.class', 'com/demo/Deleted.class'])
  for (const name of ['KeepAction.class', 'KeepAction$Inner.class', 'FrameTool.class', 'ToolWin.class', 'ToolWin$1.class', 'Gen.class', 'package-info.class']) {
    assert.ok(await stat(join(classesDir, name)).catch(() => null), `${name} 应保留`)
  }
  assert.equal(await stat(join(classesDir, 'Deleted.class')).catch(() => null), null)
  assert.equal(await stat(join(warClassesDir, 'Deleted.class')).catch(() => null), null)
  assert.equal(await stat(join(warClassesDir, 'Deleted$1.class')).catch(() => null), null)
  // war 自有 class（模块里从来不存在）不能误删
  assert.ok(await stat(join(warClassesDir, 'Other.class')).catch(() => null), 'war 自有 class 应保留')

  // 没有 src/main/java 的模块（非标准布局/测试夹具）不做任何事
  const noSrc = join(root, 'no-src')
  await mkdir(join(noSrc, 'target', 'classes', 'com', 'demo'), { recursive: true })
  await writeFile(join(noSrc, 'target', 'classes', 'com', 'demo', 'X.class'), 'x')
  assert.deepEqual(await pruneOrphanModuleClasses(noSrc), [])
  assert.ok(await stat(join(noSrc, 'target', 'classes', 'com', 'demo', 'X.class')))
})

test('F9 embedded war start syncs module classes into war output so JRebel can bind them', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f9-startsync-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const warDir = join(root, 'war-app')
  const modDir = join(root, 'jingjia_HACF.action')
  await mkdir(join(modDir, 'target', 'classes', 'com', 'demo'), { recursive: true })
  await writeFile(join(modDir, 'target', 'classes', 'com', 'demo', 'OrderAction.class'), 'v2-classes')

  const app = {
    ...f9Project,
    directory: warDir,
    runMode: 'deploy',
    port: 8089,
    contextPath: '/EpointBid_JingJia/',
    maven: {
      ...f9Project.maven,
      runMode: 'deploy',
      tomcatPortSource: 'property',
      relatedModules: [
        { name: 'jingjia_HACF.action', artifactId: 'jingjia_HACF.action', packaging: 'jar', directory: modDir },
      ],
      toolchain: { ...f9Toolchain },
    },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      if (spec.argv.includes('compile') || spec.argv.includes('install')) {
        setImmediate(() => child.exit(0))
      }
      return child
    },
  })

  await runner.start(app, { debug: true, debugPort: 5007 })

  let syncedContent = null
  for (let i = 0; i < 200 && syncedContent === null; i++) {
    await tick()
    syncedContent = await readFile(join(warDir, 'target', 'classes', 'com', 'demo', 'OrderAction.class'), 'utf8').catch(() => null)
  }
  // 启动流程必须把模块 class 同步进 war 输出目录（WEB-INF/classes），否则 webapp 类加载器
  // 从仓库 jar 加载模块类并永久绑定，热编译同步的新 class 永远不会被 JRebel 重载
  assert.equal(syncedContent, 'v2-classes')
  const rebelXml = await readFile(join(warDir, 'target', 'classes', 'rebel.xml'), 'utf8')
  assert.ok(rebelXml.includes('jingjia_HACF.action/target/classes'))
  assert.ok(commands.some(c => c.argv.includes('org.apache.tomcat.maven:tomcat7-maven-plugin:2.2:run')))
  await runner.dispose()
})

test('F9 rechecks the auto-detected agent when the project uses a different JDK', async t => {
  const { jrebelDir, jdk32Dir, jdk64Dir, dll64, dll32 } = await jrebelFixture(t)
  const oldRebelHome = process.env.JREBEL_HOME
  const oldAgentPath = process.env.JREBEL_JAR
  process.env.JREBEL_HOME = jrebelDir
  delete process.env.JREBEL_JAR
  t.after(() => {
    if (oldRebelHome === undefined) delete process.env.JREBEL_HOME
    else process.env.JREBEL_HOME = oldRebelHome
    if (oldAgentPath !== undefined) process.env.JREBEL_JAR = oldAgentPath
  })

  const app = {
    ...f9Project,
    maven: { ...f9Project.maven, toolchain: { ...f9Toolchain, javaHome: jdk64Dir, jrebelJar: dll64 } },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
  })
  t.after(() => runner.dispose())
  const runtime = await runner.start(app, { jrebel: true, javaHome: jdk32Dir })
  assert.equal(runtime.status, 'starting')
  assert.equal(commands.length, 1)
  assert.ok(commands[0].env.MAVEN_OPTS.includes(`-agentpath:${dll32}`))
  assert.match(commands[0].env.MAVEN_OPTS, /-Xmx1024m/)
})

test('deploy-mode F9 packages the war, deploys it into the container webapps, and runs catalina.bat run', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-f9-deploy-run-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const tomcatHome = join(root, 'apache-tomcat-8.5')
  await mkdir(join(tomcatHome, 'bin'), { recursive: true })
  await mkdir(join(tomcatHome, 'conf'), { recursive: true })
  await mkdir(join(tomcatHome, 'webapps'), { recursive: true })
  await writeFile(join(tomcatHome, 'bin', 'catalina.bat'), '@echo off\r\n')
  await writeFile(join(tomcatHome, 'conf', 'server.xml'),
    '<Server><Service><Connector port="8009" protocol="AJP/1.3"/><Connector port="9090" protocol="HTTP/1.1"/></Service></Server>')
  await writeFile(join(tomcatHome, 'webapps', 'EpointBid_JingJia.war'), 'old-war')

  const warDir = join(root, 'EpointBid_JingJia')
  await mkdir(join(warDir, 'target'), { recursive: true })
  await writeFile(join(warDir, 'target', 'EpointBid_JingJia.war'), 'new-war')

  const deployProject = {
    ...f9Project,
    directory: warDir,
    runMode: 'deploy',
    port: 8089,
    contextPath: '/EpointBid_JingJia/',
    url: 'http://localhost:8089/EpointBid_JingJia/',
    maven: {
      ...f9Project.maven,
      runMode: 'deploy',
      warFinalName: 'EpointBid_JingJia',
      tomcatPortSource: 'property',
      toolchain: { ...f9Toolchain },
    },
  }

  const { runner, commands, processes } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: 'tomcat', containerHome: tomcatHome, startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(code) { output.end(); exit({ exitCode: code }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      processes.push(child)
      if (spec.argv.includes('package')) {
        setImmediate(() => child.exit(0))
      }
      return child
    },
  })

  const runtime = await runner.start(deployProject, { debug: true, debugPort: 5007 })
  assert.equal(runtime.error || '', '', '启动失败原因')
  assert.equal(runtime.status, 'starting')
  assert.equal(runtime.runMode, 'deploy')
  assert.equal(commands.length, 2)

  assert.equal(commands[0].cwd, warDir)
  assert.ok(commands[0].argv.includes('package'))
  assert.ok(commands[0].argv.includes('-DskipTests'))
  assert.doesNotMatch(commands[0].env.MAVEN_OPTS || '', /jdwp|jrebel/i)

  const launchArgv = commands[1].argv
  assert.ok(launchArgv.at(-2).endsWith('catalina.bat'))
  assert.equal(launchArgv.at(-1), 'run')
  assert.equal(commands[1].cwd, warDir)
  assert.equal(commands[1].env.JAVA_HOME, f9Toolchain.javaHome)
  assert.equal(commands[1].env.CATALINA_HOME, tomcatHome)
  assert.match(commands[1].env.CATALINA_OPTS, /address=127\.0\.0\.1:5007/)
  assert.match(commands[1].env.JAVA_OPTS, /-Dfile\.encoding=UTF-8/)

  const deployed = await readFile(join(tomcatHome, 'webapps', 'EpointBid_JingJia.war'), 'utf8')
  assert.equal(deployed, 'new-war')

  assert.equal(runner.status(deployProject.directory).port, 8089)
  // 容器 server.xml 的 9090 与 pom 声明的 8089 不一致时应提示调整容器配置
  assert.ok(runner.status(deployProject.directory, true).recentEvents.some(e => e.text.includes('不一致')))

  processes[1].output.write('Listening for transport dt_socket at address: 5007\n')
  assert.equal(runner.status(deployProject.directory).status, 'waiting-debugger')
  processes[1].output.write('Deploying web application directory has finished\n')
  processes[1].output.write('Server startup in [2418] milliseconds\n')
  await tick()
  const ready = runner.status(deployProject.directory)
  assert.equal(ready.status, 'running')
  assert.equal(ready.url, 'http://localhost:8089/EpointBid_JingJia/')

  await assert.rejects(
    runner.hotCompile(deployProject, { mode: 'classes' }),
    /外部容器部署式工程暂不支持热编译/,
  )

  await runner.dispose()
})

test('deploy-mode F9 falls back to embedded tomcat7:run when no external container is configured', async () => {
  const deployProject = {
    ...f9Project,
    directory: 'D:\\ws\\EpointBid_JingJia',
    runMode: 'deploy',
    port: 8089,
    contextPath: '/EpointBid_JingJia/',
    url: 'http://localhost:8089/EpointBid_JingJia/',
    maven: {
      ...f9Project.maven,
      runMode: 'deploy',
      tomcatPortSource: 'property',
      toolchain: { ...f9Toolchain },
    },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
  })
  const runtime = await runner.start(deployProject, { debug: true, debugPort: 5007 })
  assert.equal(runtime.status, 'starting')
  assert.equal(commands.length, 1)
  const argv = commands[0].argv
  assert.ok(argv.includes('org.apache.tomcat.maven:tomcat7-maven-plugin:2.2:run'))
  assert.ok(argv.includes('-Dmaven.tomcat.port=8089'))
  // context path 必须去掉尾斜杠后传给 Tomcat 7（否则 context 注册异常导致 404）
  assert.ok(argv.includes('-Dmaven.tomcat.path=/EpointBid_JingJia'))
  assert.match(commands[0].env.MAVEN_OPTS, /address=127\.0\.0\.1:5007/)
  assert.ok(runner.status(deployProject.directory).recentEvents.some(e => e.text.includes('以内嵌 Tomcat 7 直跑')))
  await runner.dispose()
})

test('deploy-mode F9 ignores a configured external container when the enable switch is off', async () => {
  const deployProject = {
    ...f9Project,
    directory: 'D:\\ws\\EpointBid_JingJia',
    runMode: 'deploy',
    port: 8089,
    contextPath: '/EpointBid_JingJia/',
    url: 'http://localhost:8089/EpointBid_JingJia/',
    maven: {
      ...f9Project.maven,
      runMode: 'deploy',
      tomcatPortSource: 'property',
      toolchain: { ...f9Toolchain },
    },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: {
            external: {
              enabled: false,
              containerType: 'tomcat',
              containerHome: 'D:\\ws\\apache-tomcat-8.5',
              startScript: '',
              deployDir: '',
            },
          },
          defaults: { debugPort: 5005 },
        },
      }
    },
  })
  const runtime = await runner.start(deployProject, { debug: false })
  assert.equal(runtime.error || '', '', '启动失败原因')
  assert.equal(runtime.status, 'starting')
  // 只起一条 Maven 内嵌 Tomcat 命令；不能去执行外部容器的 catalina.bat
  assert.equal(commands.length, 1)
  const argv = commands[0].argv
  assert.ok(argv.includes('org.apache.tomcat.maven:tomcat7-maven-plugin:2.2:run'))
  assert.ok(!argv.some(arg => /catalina\.bat/i.test(String(arg))))
  assert.ok(argv.includes('-Dmaven.tomcat.port=8089'))
  assert.equal(commands[0].cwd, deployProject.directory)
  assert.ok(runner.status(deployProject.directory, true).recentEvents.some(e => e.text.includes('外部容器已关闭')))
  await runner.dispose()
})

test('startMain runs exec:java on an independent run key with provided-scope classpath, war stays startable', async () => {
  const mainProject = {
    ...f9Project,
    directory: 'D:\\ws\\EpointBid_JingJia',
    runMode: 'deploy',
    port: 8089,
    maven: {
      ...f9Project.maven,
      runMode: 'deploy',
      toolchain: { ...f9Toolchain },
    },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
  })
  const status = await runner.startMain(mainProject, {
    mainClass: 'jingjiatest.action.JingJiaTestTool',
    debug: true,
    debugPort: 5007,
    jrebel: false,
    syncModules: true,
    workingDir: 'D:\\ws\\main work',
  })
  // main 进程无端口监听，markReady 快路径可能立即置为 running
  assert.ok(status.status === 'starting' || status.status === 'running')
  const argv = commands[0].argv
  assert.ok(argv.includes('org.codehaus.mojo:exec-maven-plugin:3.1.0:java'))
  assert.ok(argv.includes('-Dexec.mainClass=jingjiatest.action.JingJiaTestTool'))
  // IDEA 的 Application 启动包含 provided 依赖（servlet-api 等），exec:java 需 classpathScope=compile 对齐
  assert.ok(argv.includes('-Dexec.classpathScope=compile'))
  assert.match(commands[0].env.MAVEN_OPTS, /address=127\.0\.0\.1:5007/)
  // Epoint 的 epoint.root 在非 Web main 里默认落工作目录上一级；把 catalina.base 指到当前工作目录，
  // 让日志落 <cwd>\logs\<模块名>（路径带空格时整体加引号才能正确拼进 MAVEN_OPTS）
  assert.ok(commands[0].env.MAVEN_OPTS.includes('"-Dcatalina.base=D:\\ws\\main work"'))
  // main 进程使用独立 run key（目录::main::主类全名）：war 工程槽位不被占用
  assert.equal(runner.status(mainProject.directory).active, false)
  const mainStatus = runner.listMainRuns(mainProject.directory)[0]
  assert.equal(mainStatus.active, true)
  assert.equal(mainStatus.mainRun, true)
  assert.equal(mainStatus.mainClass, 'jingjiatest.action.JingJiaTestTool')
  // war 仍可同时启动（第二条命令即 war 启动），main 进程不受影响
  await runner.start(mainProject, { debug: false })
  assert.equal(commands.length, 2)
  assert.equal(runner.listMainRuns(mainProject.directory)[0].active, true)
  await runner.dispose()
})

test('startMain debug port auto-increments when occupied', async () => {
  const mainProject = {
    ...f9Project,
    directory: 'D:\\ws\\EpointBid_JingJia',
    runMode: 'deploy',
    port: 8089,
    maven: { ...f9Project.maven, runMode: 'deploy', toolchain: { ...f9Toolchain } },
  }
  const { runner } = fixture({
    portBusy: async port => port === 5005 || port === 5006,
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
  })
  await runner.startMain(mainProject, {
    mainClass: 'jingjiatest.action.JingJiaTestTool',
    debug: true,
    debugPort: 5005,
    jrebel: false,
    syncModules: true,
  })
  const mainStatus = runner.listMainRuns(mainProject.directory, true)[0]
  assert.equal(mainStatus.debugPort, 5007)
  assert.ok(mainStatus.logs.some(line => line.includes('调试端口 5005 被占用，已自动改用 5007')))
  await runner.dispose()
})

test('multiple main classes run concurrently on separate run keys and can be stopped individually', async () => {
  const mainProject = {
    ...f9Project,
    directory: 'D:\\ws\\EpointBid_JingJia',
    runMode: 'deploy',
    port: 8089,
    maven: { ...f9Project.maven, runMode: 'deploy', toolchain: { ...f9Toolchain } },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
  })
  // 第一个 main 占 5005
  await runner.startMain(mainProject, {
    mainClass: 'standard.JingJiaTestTool',
    debug: true,
    debugPort: 5005,
    jrebel: false,
    syncModules: true,
  })
  // 第二个 main：调试端口被同工程其他 main 占用，自动顺延到 5006
  await runner.startMain(mainProject, {
    mainClass: 'standard.ItemBidJingJiaTestTool',
    debug: true,
    debugPort: 5005,
    jrebel: false,
    syncModules: true,
  })
  const mainRuns = runner.listMainRuns(mainProject.directory)
  assert.equal(mainRuns.length, 2)
  assert.deepEqual(mainRuns.map(runItem => runItem.debugPort).sort((a, b) => a - b), [5005, 5006])
  assert.deepEqual(mainRuns.map(runItem => runItem.mainClass).sort(), [
    'standard.ItemBidJingJiaTestTool',
    'standard.JingJiaTestTool',
  ])
  // 按主类单独停止：只停 JingJiaTestTool
  await runner.stopMain(mainProject.directory, 'standard.JingJiaTestTool')
  const afterStop = runner.listMainRuns(mainProject.directory)
  assert.equal(afterStop.find(runItem => runItem.mainClass === 'standard.JingJiaTestTool').active, false)
  assert.equal(afterStop.find(runItem => runItem.mainClass === 'standard.ItemBidJingJiaTestTool').active, true)
  // 不带主类：停掉剩余全部 main
  await runner.stopMain(mainProject.directory)
  assert.equal(runner.listMainRuns(mainProject.directory).every(runItem => !runItem.active), true)
  assert.equal(commands.length, 2)
  await runner.dispose()
})

test('startMain syncs related modules before exec:java so newly added classes resolve', async () => {
  const mainProject = {
    ...f9Project,
    directory: 'D:\\ws\\EpointBid_JingJia',
    runMode: 'deploy',
    port: 8089,
    maven: {
      ...f9Project.maven,
      runMode: 'deploy',
      toolchain: { ...f9Toolchain },
      relatedModules: [
        { name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: 'D:\\ws\\jingjiatest.action' },
      ],
    },
  }
  const { runner, commands } = fixture({
    checkMavenLauncher: async () => {},
    checkJavaHome: async () => {},
    checkFileExists: async () => {},
    async spawnTerminal(spec) {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(exitCode) { output.end(); exit({ exitCode }) },
        async signalForeground() { child.signals++; child.exit(130) },
        async terminate() { child.forced++; child.exit(1) },
      }
      commands.push(spec)
      if (spec.argv.includes('install')) {
        setImmediate(() => child.exit(0))
      }
      return child
    },
    async getEnvironment() {
      return {
        effective: {
          f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
          defaults: { debugPort: 5005 },
        },
      }
    },
  })
  const status = await runner.startMain(mainProject, {
    mainClass: 'standard.JingJiaTestTool',
    debug: false,
    jrebel: false,
    syncModules: true,
  })
  assert.ok(status.status === 'starting' || status.status === 'running')
  // 第一条命令：同步 jingjiatest.action 模块（install 到本地仓库）
  assert.equal(commands.length, 2)
  assert.equal(commands[0].cwd, 'D:\\ws\\jingjiatest.action')
  assert.ok(commands[0].argv.includes('install'))
  assert.doesNotMatch(commands[0].env.MAVEN_OPTS || '', /jdwp|agentpath/)
  assert.doesNotMatch(commands[0].env.MAVEN_OPTS || '', /catalina\.base/)
  // 第二条命令：exec:java 启动 main 类
  assert.ok(commands[1].argv.includes('org.codehaus.mojo:exec-maven-plugin:3.1.0:java'))
  assert.ok(commands[1].argv.includes('-Dexec.mainClass=standard.JingJiaTestTool'))
  assert.ok(commands[1].argv.includes('-Dexec.classpathScope=compile'))
  assert.match(commands[1].env.MAVEN_OPTS, /-Dfile\.encoding=UTF-8/)
  // main 的 epoint 日志根指到当前工作目录（D:\ws），而不是它的上一级
  assert.ok(commands[1].env.MAVEN_OPTS.includes('-Dcatalina.base=D:\\ws'))
  await runner.dispose()
})

test('startMain defaults to a direct java launch without packaging any module', async () => {
  // 默认（不勾选完整同步）：不 install/jar 任何模块，直接 java 启动，
  // 类路径 = war/模块 target/classes + dependency:build-classpath 解析的仓库依赖
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-maindir-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(warDir, 'target', 'classes'), { recursive: true })
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      port: 8089,
      runMode: 'deploy',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const { runner, commands } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.signals++; child.exit(130) },
          async terminate() { child.forced++; child.exit(1) },
        }
        commands.push(spec)
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          // 模拟 build-classpath：把第三方依赖写入输出文件
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar;D:/.m2/repo/netty/netty.jar', 'utf8')
        }
        setImmediate(() => child.exit(0))
        return child
      },
      async getEnvironment() {
        return {
          effective: {
            f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } },
            defaults: { debugPort: 5005 },
          },
        }
      },
    })
    const status = await runner.startMain(mainProject, {
      mainClass: 'standard.JingJiaTestTool',
      debug: true,
      debugPort: 5007,
      jrebel: false,
      workingDir: join(base, 'work dir'),
    })
    assert.ok(status.status === 'starting' || status.status === 'running')
    // 两条命令：build-classpath（解析依赖）+ 直接 java 启动，没有任何 install / jar 打包
    assert.equal(commands.length, 2)
    assert.ok(commands[0].argv.includes('dependency:build-classpath'))
    assert.ok(commands.every(cmd => !cmd.argv.includes('install')))
    assert.doesNotMatch(commands[0].env.MAVEN_OPTS || '', /catalina\.base/)
    // java 进程：类路径 = war classes + 模块 classes + 仓库依赖，走 CLASSPATH 环境变量
    const javaSpec = commands[1]
    assert.ok(/java\.exe$/.test(javaSpec.argv[0]))
    assert.equal(javaSpec.argv[javaSpec.argv.length - 1], 'standard.JingJiaTestTool')
    // argv 是数组（spawnTerminal 负责引用），catalina.base 指向自定义工作目录，路径里的空格不需要手工加引号
    assert.ok(javaSpec.argv.includes(`-Dcatalina.base=${join(base, 'work dir')}`))
    assert.ok(javaSpec.argv.some(arg => /-agentlib:jdwp=transport=dt_socket,server=y,suspend=[yn],address=127\.0\.0\.1:5007/.test(String(arg))))
    assert.ok(javaSpec.env.CLASSPATH.includes(join(warDir, 'target', 'classes')))
    assert.ok(javaSpec.env.CLASSPATH.includes(join(modDir, 'target', 'classes')))
    assert.ok(javaSpec.env.CLASSPATH.includes('frame.jar'))
    assert.ok(!('MAVEN_OPTS' in javaSpec.env) || !/agentpath|jdwp/.test(javaSpec.env.MAVEN_OPTS || ''))
    assert.equal(runner.listMainRuns(warDir)[0].active, true)
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('compileSingleFile runs javac for the edited file only and caches dependency classpath', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-singlefile-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    const classesDir = join(modDir, 'target', 'classes')
    await mkdir(classesDir, { recursive: true })
    const relPath = 'standard/JingJiaTestTool.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'JingJiaTestTool.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class JingJiaTestTool { public static void main(String[] a) {} }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const { runner, commands } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.signals++; child.exit(130) },
          async terminate() { child.forced++; child.exit(1) },
        }
        commands.push(spec)
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
        } else if (spec.argv.some(arg => /javac\.exe$/i.test(String(arg)))) {
          // javac：真实写一个 class 文件到 -d 目录，模拟编译产物
          const dArg = spec.argv.find(arg => String(arg).startsWith('-d') === false && false) || ''
          const outDir = spec.argv[spec.argv.indexOf('-d') + 1]
          if (outDir) await mkdir(join(outDir, 'standard'), { recursive: true })
          if (outDir) await writeFile(join(outDir, 'standard', 'JingJiaTestTool.class'), 'class', 'utf8')
          setImmediate(() => child.exit(0))
        } else {
          setImmediate(() => child.exit(0))
        }
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const result = await runner.compileSingleFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(result.className, 'standard.JingJiaTestTool')
    assert.ok(result.ms >= 0)
    // 两次 spawn：一次 dependency:build-classpath（解析 war 依赖）+ 一次 javac（单文件）
    assert.equal(commands.length, 2)
    assert.ok(commands[0].argv.includes('dependency:build-classpath'))
    const javacSpec = commands[1]
    const javacArg = javacSpec.argv.find(arg => /javac\.exe$/i.test(String(arg)))
    assert.ok(javacArg)
    assert.ok(javacArg === join(f9Toolchain.javaHome, 'bin', 'javac.exe'))
    assert.ok(javacSpec.argv.includes('-encoding'))
    assert.ok(javacSpec.argv.includes(sourceFile))
    // classpath 走 CLASSPATH 环境变量（避免 cmd 8191 命令行长度上限），argv 不再带 -cp
    assert.ok(javacSpec.env.CLASSPATH.includes(join(modDir, 'target', 'classes')))
    assert.ok(javacSpec.env.CLASSPATH.includes('frame.jar'))
    assert.ok(!javacSpec.argv.includes('-cp'))
    // 第二次编译：依赖 classpath 命中缓存，只跑 javac
    const before = commands.length
    await runner.compileSingleFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(commands.length - before, 1)
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile returns parsed javac diagnostics without touching target/classes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Broken.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Broken.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Broken { int x = ; }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    let javacOutputDir = ''
    const { runner, commands } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        commands.push(spec)
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
        } else {
          javacOutputDir = spec.argv[spec.argv.indexOf('-d') + 1] || ''
          setImmediate(() => {
            // 模拟 javac 的真实诊断格式：文件:行号: error: 消息
            output.write(`${sourceFile}:2: error: illegal start of expression\n`)
            output.write('public class Broken { int x = ; }\n')
            output.write('                                 ^\n')
            output.write('1 error\n')
            child.exit(1)
          })
        }
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    assert.equal(check.diagnostics.length, 1)
    assert.equal(check.diagnostics[0].line, 2)
    assert.equal(check.diagnostics[0].level, 'error')
    assert.match(check.diagnostics[0].message, /illegal start of expression/)
    // 预编译检查输出到临时目录，不会污染模块 target/classes（避免 JRebel 误重载半成品）
    assert.notEqual(javacOutputDir, join(modDir, 'target', 'classes'))
    assert.ok(!javacOutputDir.startsWith(join(modDir, 'target')))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile salvages symbol errors that javac skips once a syntax error appears', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-recover-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Partial.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Partial.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, [
      'package standard;',
      'public class Partial {',
      '    void a() { int x = ; }',
      '    void b() { Nope n = null; }',
      '}',
      '',
    ].join('\n'), 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const salvageSources = []
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        const compiled = String(spec.argv[spec.argv.length - 1] || '')
        if (/salvage/i.test(compiled)) {
          // 补偿编译：语法错误那行已被临时跳过，剩下的符号错误应当被报出来
          salvageSources.push(await readFile(compiled, 'utf8'))
          setImmediate(() => {
            output.write(`${compiled}:4: error: cannot find symbol\n`)
            output.write('    void b() { Nope n = null; }\n')
            output.write('               ^\n')
            output.write('1 error\n')
            child.exit(1)
          })
        } else {
          setImmediate(() => {
            output.write(`${compiled}:3: error: illegal start of expression\n`)
            output.write('1 error\n')
            child.exit(1)
          })
        }
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    assert.equal(check.partial, false)
    // 语法错误 + 补偿编译补回来的符号错误，按行号排序后一次全给出
    assert.equal(check.diagnostics.length, 2)
    assert.deepEqual(check.diagnostics.map(item => item.line), [3, 4])
    assert.match(check.diagnostics[0].message, /illegal start of expression/)
    assert.match(check.diagnostics[1].message, /cannot find symbol/)
    assert.equal(check.diagnostics[1].file.replace(/\\/g, '/'), sourceFile.replace(/\\/g, '/'))
    // 补偿编译只改内容不改行数，且只跳过报语法错误的那一行
    assert.equal(salvageSources.length, 1)
    assert.match(salvageSources[0], /^\/\/ dsh-f10 预编译检查已临时跳过该行$/m)
    assert.ok(salvageSources[0].includes('void b() { Nope n = null; }'))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile marks the result partial when the salvage pass still cannot parse', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-partial-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Broken2.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Broken2.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Broken2 {\n    void a() { int x = ; }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        const compiled = String(spec.argv[spec.argv.length - 1] || '')
        setImmediate(() => {
          // 缺右花括号：跳过语法错误行后依然无法解析，只能退回原始诊断
          output.write(`${compiled}:3: error: illegal start of expression\n`)
          output.write(`${compiled}:4: error: reached end of file while parsing\n`)
          child.exit(1)
        })
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    assert.equal(check.partial, true)
    assert.equal(check.diagnostics.length, 2)
    assert.deepEqual(check.diagnostics.map(item => item.line), [3, 4])
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile keeps the real UTF-8 error instead of masking it with a GBK encoding retry', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-enc-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Cn.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Cn.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    // UTF-8 源码 + 中文注释：文件本身是合法 UTF-8，不应退化成 GBK 后报「不可映射字符」
    await writeFile(sourceFile, 'package standard;\n// 中文注释\npublic class Cn { int x = ; }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const javacEncodings = []
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), '', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        const encIndex = spec.argv.indexOf('-encoding')
        const enc = encIndex >= 0 ? spec.argv[encIndex + 1] : ''
        javacEncodings.push(enc)
        setImmediate(() => {
          if (enc === 'GBK') {
            // 按 GBK 读取 UTF-8 中文注释时的典型噪声
            output.write(`${sourceFile}:2: error: unmappable character (0xE4) for encoding GBK\n`)
          } else {
            output.write(`${sourceFile}:3: error: illegal start of expression\n`)
          }
          child.exit(1)
        })
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    assert.equal(check.encoding, 'UTF-8')
    assert.equal(check.diagnostics.length, 1)
    assert.equal(check.diagnostics[0].line, 3)
    assert.match(check.diagnostics[0].message, /illegal start of expression/)
    assert.ok(!check.diagnostics.some(item => /unmappable|不可映射/.test(item.message)))
    assert.ok(javacEncodings.includes('UTF-8'))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile reports every javac error even when the output is long', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-many-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Many.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Many.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Many {}\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), '', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        setImmediate(() => {
          // 14 条错误，每条 4 行（诊断头 + 源码行 + 插入符 + 附属说明）：
          // 总行数远超旧的「末 40 行」截断，前面的错误曾整条丢失
          for (let i = 1; i <= 14; i++) {
            const lineNo = 900 + i
            output.write(`${sourceFile}:${lineNo}: error: cannot find symbol ${i}\n`)
            output.write('    some source line\n')
            output.write('    ^\n')
            output.write('  symbol:   class Missing' + String(i) + '\n')
          }
          child.exit(1)
        })
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    // 14 条错误全部保留，包括最前面的第 901 行
    assert.equal(check.diagnostics.length, 14)
    assert.equal(check.diagnostics[0].line, 901)
    assert.equal(check.diagnostics[13].line, 914)
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('patchWarRebelXml adds related module dirs to the war rebel.xml and is idempotent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-f10-rebel-'))
  try {
    const warClasses = join(dir, 'war-target-classes')
    await mkdir(warClasses, { recursive: true })
    await writeFile(join(warClasses, 'rebel.xml'),
      '<?xml version="1.0" encoding="UTF-8"?>\n<application generated-by="intellij">\n\t<id>war</id>\n\t<classpath>\n\t\t<dir name="G:/ws/EpointBid_JingJia/target/classes"></dir>\n\t</classpath>\n</application>\n',
      'utf8')
    const modDir = join(dir, 'jingjia_HACF.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const added = await patchWarRebelXml(warClasses, [
      { name: 'jingjia_HACF.action', artifactId: 'jingjia_HACF.action', packaging: 'jar', directory: modDir },
    ])
    assert.ok(added >= 1)
    const xml = await readFile(join(warClasses, 'rebel.xml'), 'utf8')
    assert.ok(xml.includes('jingjia_HACF.action/target/classes'))
    assert.ok(xml.includes('generated-by="intellij"'))
    // 模块目录必须排在 war 自身目录之前：war target/classes 里的同名残留旧类不能抢占类加载
    const modPos = xml.indexOf('jingjia_HACF.action/target/classes')
    const warPos = xml.indexOf('G:/ws/EpointBid_JingJia/target/classes')
    assert.ok(modPos !== -1 && warPos !== -1 && modPos < warPos)
    const again = await patchWarRebelXml(warClasses, [
      { name: 'jingjia_HACF.action', artifactId: 'jingjia_HACF.action', packaging: 'jar', directory: modDir },
    ])
    assert.equal(again, 0)
    // 无 rebel.xml 时生成最小配置（war 自身 + web 资源目录）
    const emptyWarClasses = join(dir, 'empty-classes')
    await mkdir(emptyWarClasses, { recursive: true })
    const generated = await patchWarRebelXml(emptyWarClasses, [])
    assert.ok(generated >= 1)
    const generatedXml = await readFile(join(emptyWarClasses, 'rebel.xml'), 'utf8')
    assert.ok(generatedXml.includes('<classpath>'))
    assert.ok(generatedXml.includes('src/main/webapp'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('updatePackage installs selected modules and copies jars plus webapp resources into the dated output dir', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-updpkg-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjia_HACF.action')
    const bizDir = join(base, 'jingjia_HACF.bizlogic')
    await mkdir(join(warDir, 'src'), { recursive: true })
    await mkdir(join(modDir, 'target'), { recursive: true })
    await mkdir(join(modDir, 'src', 'main', 'webapp', 'bidjingjia'), { recursive: true })
    await mkdir(join(bizDir, 'target'), { recursive: true })
    await writeFile(join(modDir, 'target', 'jingjia_HACF.action-1.0.40.2-SNAPSHOT.jar'), 'action-jar', 'utf8')
    await writeFile(join(bizDir, 'target', 'jingjia_HACF.bizlogic-1.0.40.2-SNAPSHOT.jar'), 'biz-jar', 'utf8')
    await writeFile(join(modDir, 'src', 'main', 'webapp', 'bidjingjia', 'index.html'), '<html></html>', 'utf8')
    const pkgProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      port: 8089,
      runMode: 'deploy',
      maven: { toolchain: { ...f9Toolchain }, relatedModules: [] },
    }
    const { runner, commands } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.signals++; child.exit(130) },
          async terminate() { child.forced++; child.exit(1) },
        }
        commands.push(spec)
        if (spec.argv.includes('install')) setImmediate(() => child.exit(0))
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const result = await runner.updatePackage(pkgProject, {
      folderPath: base,
      modules: [
        { directory: bizDir, name: 'jingjia_HACF.bizlogic', packaging: 'jar' },
        { directory: modDir, name: 'jingjia_HACF.action', packaging: 'jar' },
      ],
    })
    // 两个模块各执行一次 install，且没有 war 打包命令
    assert.equal(commands.length, 2)
    assert.ok(commands[0].argv.includes('install'))
    assert.equal(commands[0].cwd, bizDir)
    assert.ok(commands.every(cmd => !cmd.argv.some(arg => String(arg).includes('tomcat7'))))
    // 产物复制到 _docs/更新文档/yyyy-MM-dd
    assert.ok(result.outputDir.includes(join('_docs', '更新文档')))
    assert.equal(result.jars.length, 2)
    assert.ok(result.jars.some(jar => jar.name.includes('jingjia_HACF.action')))
    const jarExists = await readFile(result.jars.find(jar => jar.name.includes('jingjia_HACF.action')).path, 'utf8')
    assert.equal(jarExists, 'action-jar')
    assert.equal(result.webappFiles, 1)
    const html = await readFile(join(result.outputDir, 'webapp', 'bidjingjia', 'index.html'), 'utf8')
    assert.equal(html, '<html></html>')
    // 日志写入该 war 工程的运行日志
    const logs = runner.status(warDir, true).logs.join('\n')
    assert.ok(logs.includes('[更新打包]'))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('updatePackage reports the build output and writes a log file when a module fails', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-updfail-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const bizDir = join(base, 'jingjia_JG.bizlogic')
    await mkdir(join(warDir, 'src'), { recursive: true })
    await mkdir(bizDir, { recursive: true })
    const pkgProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      port: 8089,
      runMode: 'deploy',
      maven: { toolchain: { ...f9Toolchain }, relatedModules: [] },
    }
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal() {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        setImmediate(() => {
          // 模拟 Maven 报错输出后以退出码 1 结束
          output.write('[ERROR] Failed to execute goal on project jingjia_JG.bizlogic: Could not resolve dependencies\n')
          output.write('[ERROR] The following artifacts could not be resolved: com.epoint:ztb-core:jar:1.0.0\n')
          child.exit(1)
        })
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const result = await runner.updatePackage(pkgProject, {
      folderPath: base,
      modules: [{ directory: bizDir, name: 'jingjia_JG.bizlogic', packaging: 'jar' }],
    })
    // 失败不再只抛退出码：返回结构化结果，带构建输出尾部与落盘日志路径
    assert.equal(result.ok, false)
    assert.match(result.error, /jingjia_JG\.bizlogic/)
    assert.ok(result.logTail.some(line => line.includes('Could not resolve dependencies')))
    assert.ok(result.logFile.includes(join('_docs', '更新文档')))
    const logBody = await readFile(result.logFile, 'utf8')
    assert.ok(logBody.includes('Could not resolve dependencies'))
    assert.ok(logBody.includes('jingjia_JG.bizlogic'))
    // 失败也会写进该工程的运行日志，方便在「运行日志」里回看
    assert.ok(runner.status(warDir, true).logs.join('\n').includes('打包失败'))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('updatePackage copies checked project config files into a per-war folder and works with configs only', async () => {  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-updcfg-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    await mkdir(join(warDir, 'src', 'main', 'resources'), { recursive: true })
    await writeFile(join(warDir, 'src', 'main', 'resources', 'ztb.properties'), 'ztb.url=http://ztb.example.com\n', 'utf8')
    await writeFile(join(warDir, 'src', 'main', 'resources', 'EpointSSOClient.properties'), 'sso.appId=demo\n', 'utf8')
    const pkgProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      port: 8089,
      runMode: 'deploy',
      maven: { toolchain: { ...f9Toolchain }, relatedModules: [] },
    }
    const { runner, commands } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.signals++; child.exit(130) },
          async terminate() { child.forced++; child.exit(1) },
        }
        commands.push(spec)
        if (spec.argv.includes('install')) setImmediate(() => child.exit(0))
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    // 只勾配置文件，不打包任何模块：不应执行 maven，也应输出到 <war 名>/ 文件夹
    const result = await runner.updatePackage(pkgProject, {
      folderPath: base,
      modules: [],
      configs: ['ztb.properties', 'EpointSSOClient.properties'],
    })
    assert.equal(commands.length, 0)
    assert.equal(result.jars.length, 0)
    assert.equal(result.configFiles.length, 2)
    const ztb = await readFile(join(result.outputDir, 'EpointBid_JingJia', 'ztb.properties'), 'utf8')
    assert.match(ztb, /ztb\.url=http:\/\/ztb\.example\.com/)
    const sso = await readFile(join(result.outputDir, 'EpointBid_JingJia', 'EpointSSOClient.properties'), 'utf8')
    assert.match(sso, /sso\.appId=demo/)
    // 日志记录配置文件复制
    const logs = runner.status(warDir, true).logs.join('\n')
    assert.ok(logs.includes('工程配置文件 2 个'))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('updatePackage skips a checked config file that does not exist instead of failing', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-updcfg2-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    await mkdir(join(warDir, 'src', 'main', 'resources'), { recursive: true })
    await writeFile(join(warDir, 'src', 'main', 'resources', 'ztb.properties'), 'ztb.url=http://ztb.example.com\n', 'utf8')
    const pkgProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      port: 8089,
      runMode: 'deploy',
      maven: { toolchain: { ...f9Toolchain }, relatedModules: [] },
    }
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal() { throw new Error('must not spawn') },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const result = await runner.updatePackage(pkgProject, {
      folderPath: base,
      modules: [],
      configs: ['ztb.properties', 'missing.properties'],
    })
    assert.equal(result.configFiles.length, 1)
    assert.deepEqual(result.skippedConfigs, ['missing.properties'])
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('resolveDeployContainer falls back by container type and fails with an actionable message when no home is set', () => {  assert.deepEqual(resolveDeployContainer({ containerHome: 'D:\\tomcat' }), {
    type: 'tomcat',
    home: 'D:\\tomcat',
    startScript: 'D:\\tomcat\\bin\\catalina.bat',
    deployDir: 'D:\\tomcat\\webapps',
  })
  assert.equal(resolveDeployContainer(
    { containerHome: 'D:\\tongweb' },
    { containerType: 'tongweb', deployDir: 'D:\\tongweb\\applications' },
  ).deployDir, 'D:\\tongweb\\applications')
  assert.throws(() => resolveDeployContainer({}), /请在「环境配置 → F9 外部容器」填写/)
  assert.throws(() => resolveDeployContainer({ containerHome: 'D:\\c', containerType: 'weblogic' }), /容器类型只支持/)
  // 开关关闭时即使目录已配置也不解析外部容器
  assert.throws(
    () => resolveDeployContainer({ enabled: false, containerHome: 'D:\\tomcat' }),
    /外部容器已关闭/,
  )
})

test('buildContainerEnv injects JDWP/JRebel into JAVA_OPTS and CATALINA_OPTS and preserves unrelated inherited options', async t => {
  const { jdk64Dir, dll64 } = await jrebelFixture(t)
  const oldJavaOpts = process.env.JAVA_OPTS
  const oldCatalinaOpts = process.env.CATALINA_OPTS
  const oldToolOptions = process.env.JAVA_TOOL_OPTIONS
  process.env.JAVA_OPTS = '-Xms256m -javaagent:D:\\old\\jrebel.jar'
  process.env.CATALINA_OPTS = '-Dcustom=1 -agentlib:jdwp=transport=dt_socket,server=y,address=9999'
  process.env.JAVA_TOOL_OPTIONS = '-Dinherit.keep=1 -javaagent:D:\\legacy\\jrebel.jar'
  try {
    const env = buildContainerEnv({
      type: 'tomcat',
      home: 'D:\\tomcat',
      javaHome: jdk64Dir,
      debug: true,
      debugPort: 5005,
      jrebelJar: dll64,
      jrebel: true,
    })
    assert.equal(env.CATALINA_HOME, 'D:\\tomcat')
    assert.match(env.JAVA_OPTS, /-Xms256m/)
    assert.ok(env.JAVA_OPTS.includes(`-agentpath:${dll64}`))
    assert.doesNotMatch(env.JAVA_OPTS, /old-jrebel/)
    assert.match(env.JAVA_OPTS, /address=127\.0\.0\.1:5005/)
    assert.match(env.CATALINA_OPTS, /-Dcustom=1/)
    assert.ok(env.CATALINA_OPTS.includes(`-agentpath:${dll64}`))
    assert.doesNotMatch(env.CATALINA_OPTS, /address=9999/)
    assert.equal(env.JAVA_TOOL_OPTIONS, '-Dinherit.keep=1')
    assert.equal(env.JAVA_HOME, jdk64Dir)
  } finally {
    if (oldJavaOpts === undefined) delete process.env.JAVA_OPTS
    else process.env.JAVA_OPTS = oldJavaOpts
    if (oldCatalinaOpts === undefined) delete process.env.CATALINA_OPTS
    else process.env.CATALINA_OPTS = oldCatalinaOpts
    if (oldToolOptions === undefined) delete process.env.JAVA_TOOL_OPTIONS
    else process.env.JAVA_TOOL_OPTIONS = oldToolOptions
  }
})

test('checkJavaFile keeps salvaging until the file parses so later errors are not hidden', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-rounds-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Multi.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Multi.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, [
      'package standard;',
      'public class Multi {',
      '    void a() { int x = ; }',
      '    void b() { Nope n = null; }',
      '    void c() { int y = ; }',
      '}',
      '',
    ].join('\n'), 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const salvageSources = []
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        const compiled = String(spec.argv[spec.argv.length - 1] || '')
        if (/salvage/i.test(compiled)) {
          salvageSources.push(await readFile(compiled, 'utf8'))
          setImmediate(() => {
            if (salvageSources.length === 1) {
              // 第一轮只跳过第 3 行：第 5 行是独立的第二条语法错误，仍然无法解析
              output.write(`${compiled}:5: error: illegal start of expression\n`)
            } else {
              // 第二轮把第 5 行也跳过：此时才能做符号检查，第 4 行的符号错误浮出水面
              output.write(`${compiled}:4: error: cannot find symbol\n`)
            }
            child.exit(1)
          })
        } else {
          setImmediate(() => {
            output.write(`${compiled}:3: error: illegal start of expression\n`)
            output.write(`${compiled}:5: error: illegal start of expression\n`)
            child.exit(1)
          })
        }
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    assert.equal(check.partial, false)
    assert.deepEqual(check.diagnostics.map(item => item.line), [3, 4, 5])
    assert.match(check.diagnostics[1].message, /cannot find symbol/)
    // 逐轮追加跳过：第一轮跳过第 3 行，第二轮再跳过第 5 行
    assert.equal(salvageSources.length, 2)
    assert.match(salvageSources[1], /^\/\/ dsh-f10 预编译检查已临时跳过该行$/m)
    assert.ok(salvageSources[1].includes('void c() { int y = ; }') === false)
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile does not start a second javac just to retry encodings', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-encskip-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Enc.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Enc.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Enc {\n    void a() { int x = ; }\n}\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const encodings = []
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        const encIndex = spec.argv.indexOf('-encoding')
        if (encIndex >= 0) encodings.push(String(spec.argv[encIndex + 1]))
        const compiled = String(spec.argv[spec.argv.length - 1] || '')
        setImmediate(() => {
          output.write(`${compiled}:3: error: illegal start of expression\n`)
          child.exit(1)
        })
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, false)
    // 语法错误不是编码问题：不该再跑一次 GBK 的 javac（那会白白多起一个 JVM）
    assert.ok(encodings.length >= 1)
    assert.ok(encodings.every(item => item === 'UTF-8'), encodings.join(','))
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile reuses the on-disk dependency classpath cache after a restart', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-depcp-disk-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    await mkdir(warDir, { recursive: true })
    await writeFile(join(warDir, 'pom.xml'), '<project></project>', 'utf8')
    const relPath = 'standard/Disk.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Disk.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Disk { }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const makeSpawn = commands => async spec => {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(exitCode) { output.end(); exit({ exitCode }) },
        async signalForeground() { child.exit(130) },
        async terminate() { child.exit(1) },
      }
      commands.push(spec)
      const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
      if (cpArg) {
        await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
        setImmediate(() => child.exit(0))
        return child
      }
      setImmediate(() => child.exit(0))
      return child
    }
    const options = spawnTerminal => ({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      spawnTerminal,
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const firstCommands = []
    const first = fixture(options(makeSpawn(firstCommands)))
    await first.runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.ok(firstCommands.some(spec => spec.argv.includes('dependency:build-classpath')))
    await first.runner.dispose()

    // 模拟 DSH 重启：新 runner 没有内存缓存，但磁盘缓存应当命中，不再起 Maven
    // （改一下源文件 mtime 让「预编译诊断缓存」失效，否则连 javac 都不会跑）
    await writeFile(sourceFile, 'package standard;\npublic class Disk { int a = 1; }\n', 'utf8')
    const secondCommands = []
    const second = fixture(options(makeSpawn(secondCommands)))
    await second.runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.ok(!secondCommands.some(spec => spec.argv.includes('dependency:build-classpath')))
    assert.ok(secondCommands.some(spec => spec.argv.some(arg => /javac\.exe$/i.test(String(arg)))))
    await second.runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile reuses an aged on-disk classpath cache instead of rerunning Maven', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-depcp-aged-'))
  let cacheFile = ''
  const prevTmp = process.env.DSH_F10_TMP
  try {
    // 插件的临时目录集中到 DSH_F10_TMP，方便用户整目录加杀毒排除项
    process.env.DSH_F10_TMP = join(base, 'plugintmp')
    await mkdir(process.env.DSH_F10_TMP, { recursive: true })
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    await mkdir(warDir, { recursive: true })
    const pomFile = join(warDir, 'pom.xml')
    await writeFile(pomFile, '<project></project>', 'utf8')
    const relPath = 'standard/Aged.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Aged.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Aged { }\n', 'utf8')
    // 预置一条「45 分钟前」的磁盘缓存：超出内存 TTL(30 分钟)，但仍在磁盘 TTL(12 小时) 内且 pom 未改
    const pomStat = await stat(pomFile)
    const key = createHash('sha1').update(`${warDir.toLowerCase()}::${f9Toolchain.mavenSettings}`).digest('hex').slice(0, 16)
    cacheFile = join(process.env.DSH_F10_TMP, `depcp-${key}.json`)
    await writeFile(cacheFile, JSON.stringify({
      deps: 'D:/.m2/repo/com/epoint/aged.jar',
      at: Date.now() - 45 * 60 * 1000,
      pomMtimeMs: Math.round(pomStat.mtimeMs),
    }), 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const commands = []
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        commands.push(spec)
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        setImmediate(() => child.exit(0))
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.ok(!commands.some(spec => spec.argv.includes('dependency:build-classpath')))
    const javacSpec = commands.find(spec => spec.argv.some(arg => /javac\.exe$/i.test(String(arg))))
    assert.ok(javacSpec)
    assert.match(javacSpec.env.CLASSPATH, /aged\.jar/)
    await runner.dispose()
  } finally {
    if (prevTmp === undefined) delete process.env.DSH_F10_TMP
    else process.env.DSH_F10_TMP = prevTmp
    if (cacheFile) await rm(cacheFile, { force: true }).catch(() => {})
    await rm(base, { recursive: true, force: true })
  }
})

test('checkJavaFile deletes its temporary compile directory after the check', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-cleanup-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Clean.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Clean.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Clean { }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    let outDir = ''
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        outDir = spec.argv[spec.argv.indexOf('-d') + 1] || ''
        setImmediate(() => child.exit(0))
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const check = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(check.ok, true)
    assert.ok(outDir.includes('javacheck-'))
    // 检查结束即删除临时目录，避免每个检查过的文件都在 %TEMP% 留一份 .class
    await assert.rejects(stat(outDir), error => error.code === 'ENOENT')
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('stop reports a timeout instead of hanging when the process never exits', async () => {
  const { runner, processes } = fixture({
    stopConfirmMs: 30,
    async spawnTerminal() {
      const output = new PassThrough()
      let exit
      const done = new Promise(resolve => { exit = resolve })
      const child = {
        output, done, signals: 0, forced: 0,
        exit(exitCode) { output.end(); exit({ exitCode }) },
        // 收到 SIGINT 与 terminate 都不退出：模拟卡住的子进程
        async signalForeground() { child.signals++ },
        async terminate() { child.forced++ },
      }
      processes.push(child)
      return child
    },
  })
  const started = runner.start(project)
  await tick()
  const startedStatus = runner.status(project.directory)
  assert.equal(startedStatus.status, 'starting')
  const stopped = await runner.stop(project.directory)
  assert.equal(stopped.status, 'failed')
  assert.match(stopped.error, /停止超时/)
  assert.equal(processes[0].forced, 1)
  void started
  await runner.dispose()
})

test('status exposes an incrementing rev so the poller can skip unchanged renders', async () => {
  const { runner, processes } = fixture()
  await runner.start(project)
  const before = runner.status(project.directory)
  assert.equal(typeof before.rev, 'number')
  processes[0].output.write('一行新的运行日志\n')
  await tick()
  const after = runner.status(project.directory)
  assert.ok(after.rev > before.rev, `${after.rev} 应大于 ${before.rev}`)
  assert.ok(after.logs?.length === undefined)
  // 日志内容变化必须推进版本号（用户清空日志时也一样，否则前端会一直显示旧内容）
  await runner.dispose()
})

test('parseNetstatListeningPid / parseTasklistName pick the listening owner', () => {
  const netstat = [
    '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1044',
    '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       4321',
    '  TCP    127.0.0.1:8080         0.0.0.0:0              LISTENING       4321',
    '  TCP    0.0.0.0:8080           0.0.0.0:0              ESTABLISHED     9999',
    '  TCP    [::]:8080              [::]:0                 LISTENING       4321',
  ].join('\r\n')
  assert.equal(parseNetstatListeningPid(netstat, 8080), 4321)
  assert.equal(parseNetstatListeningPid(netstat, 8081), 0)
  assert.equal(parseNetstatListeningPid(netstat, 0), 0)
  assert.equal(parseNetstatListeningPid('', 8080), 0)
  assert.equal(parseTasklistName('"java.exe","4321","Console","1","120,000 K"\r\n'), 'java.exe')
  assert.equal(parseTasklistName('信息: 没有运行的任务匹配指定标准。\r\n'), '')
})

test('inspectPortUsage and killPortProcess use netstat/tasklist/taskkill without touching real processes', async t => {
  if (process.platform !== 'win32') {
    t.skip('仅 Windows')
    return
  }
  const calls = []
  const fakeExec = async (cmd, args) => {
    calls.push([cmd, ...args])
    if (cmd === 'netstat.exe') {
      return { stdout: '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       4321\r\n' }
    }
    if (cmd === 'tasklist.exe') {
      return { stdout: '"java.exe","4321","Console","1","120,000 K"\r\n' }
    }
    return { stdout: '' }
  }
  const busy = await inspectPortUsage(8080, { exec: fakeExec })
  assert.deepEqual(busy, { port: 8080, inUse: true, pid: 4321, name: 'java.exe' })

  const idle = await inspectPortUsage(9090, { exec: fakeExec })
  assert.deepEqual(idle, { port: 9090, inUse: false, pid: 0, name: '' })

  await assert.rejects(() => inspectPortUsage(0, { exec: fakeExec }), /端口号无效/)
  await assert.rejects(() => killPortProcess(process.pid, { exec: fakeExec }), /不能结束 DSH 自身/)

  calls.length = 0
  const killed = await killPortProcess(4321, { exec: fakeExec })
  assert.deepEqual(killed, { pid: 4321, killed: true })
  assert.ok(calls.some(([cmd, ...args]) => cmd === 'taskkill.exe' && args.includes('4321')))
})

test('precompile diagnostics are cached on disk and reused while the file is unchanged', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-javacheck-cache-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    await mkdir(join(modDir, 'target', 'classes'), { recursive: true })
    const relPath = 'standard/Cached.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Cached.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Cached { int a = 1; }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    let javacRuns = 0
    const { runner } = fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        if (spec.argv.some(arg => /javac\.exe$/i.test(String(arg)))) javacRuns += 1
        setImmediate(() => child.exit(0))
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })
    const first = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(first.ok, true)
    assert.equal(first.cached, undefined)
    assert.equal(javacRuns, 1)

    // 文件没改：直接命中磁盘缓存，不再起 javac
    const second = await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(second.ok, true)
    assert.equal(second.cached, true)
    assert.equal(javacRuns, 1)

    // 文件改过（mtime/size 变化）：缓存失效，重新编译
    await writeFile(sourceFile, 'package standard;\npublic class Cached { int a = 2; }\n', 'utf8')
    await runner.checkJavaFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    assert.equal(javacRuns, 2)
    await runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('single-file compile stages output and only replaces target/classes on success', async () => {
  const base = await mkdtemp(join(tmpdir(), 'dsh-f10-compile-stage-'))
  try {
    const warDir = join(base, 'EpointBid_JingJia')
    const modDir = join(base, 'jingjiatest.action')
    const classesDir = join(modDir, 'target', 'classes')
    await mkdir(join(classesDir, 'standard'), { recursive: true })
    // 旧版本产物：失败时必须原样保留
    await writeFile(join(classesDir, 'standard', 'Old.class'), 'old', 'utf8')
    const relPath = 'standard/Staged.java'
    const sourceFile = join(modDir, 'src', 'main', 'java', 'standard', 'Staged.java')
    await mkdir(join(modDir, 'src', 'main', 'java', 'standard'), { recursive: true })
    await writeFile(sourceFile, 'package standard;\npublic class Staged { }\n', 'utf8')
    const mainProject = {
      framework: 'f9',
      directory: warDir,
      name: 'EpointBid_JingJia',
      maven: {
        toolchain: { ...f9Toolchain },
        relatedModules: [{ name: 'jingjiatest.action', artifactId: 'jingjiatest.action', packaging: 'jar', directory: modDir }],
      },
    }
    const makeRunner = failCompile => fixture({
      checkMavenLauncher: async () => {},
      checkJavaHome: async () => {},
      checkFileExists: async () => {},
      async spawnTerminal(spec) {
        const output = new PassThrough()
        let exit
        const done = new Promise(resolve => { exit = resolve })
        const child = {
          output, done, signals: 0, forced: 0,
          exit(exitCode) { output.end(); exit({ exitCode }) },
          async signalForeground() { child.exit(130) },
          async terminate() { child.exit(1) },
        }
        const cpArg = spec.argv.find(arg => String(arg).startsWith('-Dmdep.outputFile='))
        if (cpArg) {
          await writeFile(cpArg.slice('-Dmdep.outputFile='.length), 'D:/.m2/repo/com/epoint/frame.jar', 'utf8')
          setImmediate(() => child.exit(0))
          return child
        }
        const outDir = spec.argv[spec.argv.indexOf('-d') + 1] || ''
        await mkdir(join(outDir, 'standard'), { recursive: true })
        // 模拟 javac 先写出 class 再报错：直接编进 target/classes 时这种半成品会留在里面
        await writeFile(join(outDir, 'standard', 'Staged.class'), 'compiled', 'utf8')
        setImmediate(() => {
          if (failCompile) output.write(`${sourceFile}:3: error: cannot find symbol\n`)
          child.exit(failCompile ? 1 : 0)
        })
        return child
      },
      async getEnvironment() {
        return { effective: { f9: { external: { containerType: '', containerHome: '', startScript: '', deployDir: '' } }, defaults: { debugPort: 5005 } } }
      },
    })

    const failed = makeRunner(true)
    await assert.rejects(
      () => failed.runner.compileSingleFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath }),
      /javac 编译失败/,
    )
    // 失败：新的半成品不能进 target/classes，旧 class 必须还在
    await assert.rejects(() => stat(join(classesDir, 'standard', 'Staged.class')), /ENOENT/)
    assert.equal(await readFile(join(classesDir, 'standard', 'Old.class'), 'utf8'), 'old')
    await failed.runner.dispose()

    const ok = makeRunner(false)
    await ok.runner.compileSingleFile(mainProject, { moduleName: 'jingjiatest.action', relativePath: relPath })
    // 成功：产物一次性覆盖进去，旧 class 也不受影响
    assert.equal(await readFile(join(classesDir, 'standard', 'Staged.class'), 'utf8'), 'compiled')
    assert.equal(await readFile(join(classesDir, 'standard', 'Old.class'), 'utf8'), 'old')
    await ok.runner.dispose()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('start records phase timings for the startup waterfall', async () => {
  const { runner } = fixture()
  await runner.start(project)
  const status = runner.status(project.directory)
  assert.ok(Array.isArray(status.phases), JSON.stringify(status.phases))
  assert.ok(status.phases.some(phase => phase.name === '环境校验'))
  assert.ok(status.phases.some(phase => phase.name === '拉起进程'))
  assert.ok(status.phases.every(phase => Number.isFinite(phase.ms)))
  // 阶段耗时必须是递增的累计值
  const ms = status.phases.map(phase => phase.ms)
  for (let index = 1; index < ms.length; index++) assert.ok(ms[index] >= ms[index - 1])
  await runner.dispose()
})
