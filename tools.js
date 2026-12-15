/**
 * 面向 DSH Agent 的 Epoint 运行工具：epoint_status / epoint_service / epoint_logs。
 *
 * 工具直接调用 Host 里的 runner / debuggerManager 以及面板 /action 用的同一个操作函数，
 * 不经过插件的 HTTP 路由：模型启停的服务与面板看到的是同一个进程、同一份状态。
 *
 * 安全边界：
 * - 只允许操作「调用方会话工作区」里扫描到的工程，不接受任意目录；
 * - 启停类操作在非完全访问模式下通过 tools/pre-execute 请用户确认；
 * - 不提供任意 PID / 端口的终止能力。
 */

const DEFAULT_LOG_LINES = 80
const MAX_LOG_LINES = 300
// 单行日志最长 4096 字符（runner.MAX_LINE_LENGTH）；300 行最坏可到 1.2M 字符。
// 给工具输出再加一道总字符预算，防止一次返回把上下文和聊天渲染器撑爆。
const MAX_LOG_CHARS = 24000
const MAX_RECENT_EVENTS = 5
const DEFAULT_TARGETS = ['backend', 'frontend', 'main']

// 从 runner.status() 结果里挑选对模型有用的字段，避免把整个 runtime（含日志）塞进上下文
const RUNTIME_PICK = [
  'framework', 'status', 'active', 'port', 'url', 'runMode', 'mainRun', 'mainClass',
  'debug', 'debugPort', 'debugSuspend', 'error', 'exitCode', 'hotloadReady', 'hotloadCount',
  'compiling', 'rev',
]

function normDirKey(dirPath) {
  return String(dirPath || '').trim().replace(/[\\/]+$/, '').toLowerCase()
}

function cleanProjectRef(value) {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/^["']|["']$/g, '').trim()
}

function boolArg(value, name) {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(`${name} 必须是布尔值 true / false`)
  return value
}

function portArg(value, name) {
  if (value === undefined) return undefined
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 65535) throw new Error(`${name} 必须是 1-65535 的整数`)
  return number
}

function serviceOf(target, name) {
  if (!target || typeof target !== 'object') return undefined
  if (typeof target.get === 'function') {
    try {
      const found = target.get(name)
      if (found !== undefined) return found
    } catch {
      // ignore service lookup failure and try direct property
    }
  }
  try {
    return target[name]
  } catch {
    return undefined
  }
}

/**
 * 当前工具调用是否处于完全访问（danger-full-access）会话。
 * 与仓库里其它插件一致：完全访问模式不再重复弹确认，其余模式要求确认。
 */
export function isFullAccessExecution(ctx, exec) {
  try {
    const agent = exec?.agent
    const session = agent?.session
    const sandboxPolicy = serviceOf(ctx, 'sandboxPolicy') || serviceOf(agent?.ctx, 'sandboxPolicy')
    if (sandboxPolicy && typeof sandboxPolicy.resolve === 'function') {
      const resolved = sandboxPolicy.resolve(session ? { session } : {})
      if (resolved?.mode === 'danger-full-access') return true
      if (typeof resolved?.mode === 'string' && resolved.mode) return false
    }
    const sessionProjections = serviceOf(ctx, 'sessionProjections') || serviceOf(agent?.ctx, 'sessionProjections')
    if (session && sessionProjections && typeof sessionProjections.stateOf === 'function') {
      const mode = sessionProjections.stateOf(session, 'sandboxMode')
      if (mode === 'danger-full-access') return true
    }
    const header = session?.header
    if (header?.sandboxMode === 'danger-full-access' || header?.sandbox?.mode === 'danger-full-access') return true
    return false
  } catch {
    return false
  }
}

/**
 * tools/pre-execute 拦截：只有会启动/终止本机进程的 epoint_service 需要确认，只读工具放行。
 */
export function decideEpointToolApproval(ctx, exec, next) {
  if (!exec || exec.name !== 'epoint_service') return next()
  if (isFullAccessExecution(ctx, exec)) return next()
  return Promise.resolve({
    kind: 'ask',
    reason: '启动/停止 Epoint 本地服务会真实启动或终止本机 Java / Node / Tomcat 进程。',
    displayReason: {
      en: 'Allow the AI to start, stop, or restart the local Epoint service (starts or terminates local processes)',
      zh: '允许 AI 启动/停止/重启 Epoint 本地服务（会启动或终止本机进程）',
    },
  })
}

/**
 * 把工具注册到调用方的 ctx（DSH 插件 activate 时的 ctx）。
 * 没有 tools 服务的环境中静默跳过，不影响原有面板功能。
 */
export function registerEpointTools(ctx, deps) {
  const tools = ctx?.tools
  if (!tools || typeof tools.register !== 'function') return []
  const names = []
  for (const tool of createEpointTools(deps)) {
    try {
      ctx.effect(() => tools.register(tool))
      names.push(tool.name)
    } catch (error) {
      // 单个工具与别的插件重名不应该让整个面板插件加载失败
      try {
        ctx.logger?.warn?.(`epoint tools: 注册工具 ${tool.name} 失败：${error?.message || error}`)
      } catch {
        // ignore logger failure
      }
    }
  }
  if (typeof ctx.on === 'function' && typeof ctx.effect === 'function') {
    ctx.effect(() => ctx.on('tools/pre-execute', (exec, next) => decideEpointToolApproval(ctx, exec, next)))
  }
  return names
}

export function createEpointTools(deps) {
  const { runner, debuggerManager, resolveScope, refreshProject, runServiceAction } = deps || {}
  if (!runner) throw new Error('createEpointTools 需要 runner')
  if (typeof runServiceAction !== 'function') throw new Error('createEpointTools 需要 runServiceAction')

  function renderJson(_args, value) {
    return [{ type: 'text', text: JSON.stringify(value, null, 1) }]
  }

  function candidatesText(projects, max = 12) {
    const list = projects.slice(0, max).map(project => project?.directory || project?.name || '').filter(Boolean)
    if (projects.length > max) list.push(`…共 ${projects.length} 个工程`)
    return list.join('；')
  }

  async function scopeProjects(exec) {
    const sessionId = exec?.agent?.id ? String(exec.agent.id) : ''
    if (!sessionId) throw new Error('该工具只能在 DSH 会话中调用（无法确定当前会话的工作区）')
    if (typeof resolveScope !== 'function') throw new Error('插件没有提供工作区解析函数')
    const scope = await resolveScope(sessionId)
    if (scope?.error) throw new Error(scope.error)
    return Array.isArray(scope?.projects) ? scope.projects : []
  }

  function selectProject(projects, rawRef) {
    const ref = cleanProjectRef(rawRef)
    if (!ref) {
      if (projects.length === 1) return projects[0]
      if (!projects.length) throw new Error('当前会话的工作区里没有找到 Epoint 工程')
      throw new Error('当前会话的工作区里有多个工程，请传 project（工程目录）：' + candidatesText(projects))
    }
    const key = normDirKey(ref)
    let project = projects.find(item => item?.directory === ref)
      || projects.find(item => normDirKey(item?.directory) === key)
    if (!project) {
      const lower = ref.toLowerCase()
      const matches = projects.filter(item =>
        String(item?.name || '').toLowerCase() === lower
        || String(item?.displayName || '').toLowerCase() === lower)
      if (matches.length === 1) project = matches[0]
      else if (matches.length > 1) {
        throw new Error(`工程名「${ref}」匹配到多个工程，请传完整目录：` + matches.map(item => item.directory).join('；'))
      }
    }
    if (!project) throw new Error(`当前会话的工作区里没有找到工程「${ref}」。可选：` + candidatesText(projects))
    return project
  }

  async function loadFreshProject(project) {
    if (typeof refreshProject !== 'function') return project
    try {
      return (await refreshProject(project)) || project
    } catch {
      return project
    }
  }

  function pickProject(project) {
    return {
      name: project.name || '',
      displayName: project.displayName || project.name || '',
      directory: project.directory || '',
      framework: project.framework || '',
      port: project.port ?? null,
      url: project.url || '',
      contextPath: project.contextPath || '',
      defaultProfile: project.defaultProfile || '',
      profiles: Array.isArray(project.profiles) ? project.profiles : [],
    }
  }

  function compactRuntime(runtime) {
    if (!runtime || typeof runtime !== 'object') return null
    const out = {}
    for (const key of RUNTIME_PICK) {
      if (runtime[key] !== undefined) out[key] = runtime[key]
    }
    if (Array.isArray(runtime.recentEvents)) {
      out.recentEvents = runtime.recentEvents.slice(0, MAX_RECENT_EVENTS).map(event => ({
        time: event?.time || '',
        level: event?.level || '',
        text: event?.text || '',
      }))
    }
    return out
  }

  function compactMainRun(run) {
    return {
      ...compactRuntime(run),
      mainClass: run?.mainClass || '',
    }
  }

  function listProjects(projects) {
    const items = projects.map(project => {
      const isFe = project.framework === 'frontend'
      const runtime = runner.status(project.directory)
      const item = {
        name: project.name || '',
        directory: project.directory || '',
        framework: project.framework || '',
        status: runtime?.status || 'idle',
        active: Boolean(runtime?.active),
        port: runtime?.port ?? project.port ?? null,
        url: runtime?.url || project.url || '',
      }
      if (!isFe) {
        if (project.frontend) {
          const fe = runner.statusFrontend(project.directory)
          item.frontend = { status: fe?.status || 'idle', active: Boolean(fe?.active), port: fe?.port ?? null }
        }
        item.mainRuns = (runner.listMainRuns(project.directory) || []).map(run => ({
          mainClass: run?.mainClass || '',
          status: run?.status || 'idle',
          active: Boolean(run?.active),
        }))
      }
      return item
    })
    return {
      projects: items,
      note: items.length ? '只读概览；传 project 查看详细状态（含最近事件与调试信息）。' : '当前会话的工作区里没有找到 Epoint 工程。',
    }
  }

  function describeProject(project) {
    const isFe = project.framework === 'frontend'
    const backend = isFe ? null : runner.status(project.directory)
    const frontend = isFe
      ? runner.status(project.directory)
      : (project.frontend ? runner.statusFrontend(project.directory) : null)
    const mainRuns = isFe ? [] : (runner.listMainRuns(project.directory) || [])
    const out = {
      project: pickProject(project),
      backend: backend ? compactRuntime(backend) : null,
      frontend: frontend ? compactRuntime(frontend) : null,
      mainRuns: mainRuns.map(compactMainRun),
    }
    if (!isFe && debuggerManager && typeof debuggerManager.summary === 'function') {
      out.debug = debuggerManager.summary(project.directory)
    }
    return out
  }

  /**
   * 把工具参数转换回面板 /action 原来的请求体（字段名与旧路由一致），
   * 让两边最终都走同一个 applyProjectServiceAction。
   */
  function buildServiceRequest(project, args) {
    const action = typeof args?.action === 'string' ? args.action : ''
    if (!['start', 'stop', 'restart'].includes(action)) throw new Error('action 只能是 start、stop 或 restart')

    const isFeApp = project.framework === 'frontend'
    const defaultTarget = isFeApp ? 'frontend' : 'backend'
    const requestedTarget = typeof args?.target === 'string' && args.target ? args.target : defaultTarget
    if (!DEFAULT_TARGETS.includes(requestedTarget)) throw new Error('target 只能是 backend、frontend 或 main')
    if (isFeApp && requestedTarget !== 'frontend') throw new Error('纯前端工程只支持 target=frontend')
    const target = isFeApp ? 'frontend' : requestedTarget

    const debug = boolArg(args?.debug, 'debug')
    const debugSuspend = boolArg(args?.debugSuspend, 'debugSuspend')
    const debugPort = portArg(args?.debugPort, 'debugPort')
    const jrebel = boolArg(args?.jrebel, 'jrebel')
    const syncModules = boolArg(args?.syncModules, 'syncModules')
    const port = portArg(args?.port, 'port')
    const profile = args?.profile === undefined ? undefined : String(args.profile)

    if (target === 'main') {
      if (action === 'restart') throw new Error('main 调试进程不支持 restart，请先 stop 再 start')
      const mainClass = typeof args?.mainClass === 'string' ? args.mainClass.trim() : ''
      if (action === 'start') {
        if (!mainClass) throw new Error('target=main 的 start 必须提供 mainClass')
        if (!/^[\w.$]+$/.test(mainClass)) throw new Error('mainClass 必须是合法的主类全名，例如 com.epoint.xxx.JingJiaTestTool')
        const body = { action: 'run-main', mainClass }
        if (debug !== undefined) body.debug = debug
        if (debugSuspend !== undefined) body.debugSuspend = debugSuspend
        if (jrebel !== undefined) body.jrebel = jrebel
        if (syncModules !== undefined) body.syncModules = syncModules
        return body
      }
      return { action: 'stop-main', ...(mainClass ? { mainClass } : {}) }
    }

    if (target === 'backend') {
      if (action === 'stop') return { action: 'stop', target: 'backend' }
      if (action === 'restart') {
        const body = { action: 'restart', target: 'backend' }
        if (debug !== undefined) body.debug = debug
        if (debugSuspend !== undefined) body.debugSuspend = debugSuspend
        if (debugPort !== undefined) body.debugPort = debugPort
        if (jrebel !== undefined) body.jrebel = jrebel
        if (syncModules !== undefined) body.syncModules = syncModules
        return body
      }
      // start：默认值与面板「启动」按钮一致（debug 开、不挂起；F9 如有 rebel.xml 默认开 JRebel）
      const f9 = project.framework === 'f9'
      const related = Array.isArray(project.maven?.relatedModules) ? project.maven.relatedModules : []
      const hasRebel = Boolean(project.maven?.hasRebelXml || related.some(mod => mod?.hasRebelXml))
      const body = {
        action: 'start',
        target: 'backend',
        profile: profile !== undefined ? profile : '',
        debug: debug !== undefined ? debug : true,
        debugSuspend: debugSuspend !== undefined ? debugSuspend : false,
      }
      if (debugPort !== undefined) body.debugPort = debugPort
      if (f9) {
        body.jrebel = jrebel !== undefined ? jrebel : hasRebel
        body.syncModules = syncModules !== undefined ? syncModules : true
      } else {
        if (jrebel !== undefined) body.jrebel = jrebel
        if (syncModules !== undefined) body.syncModules = syncModules
      }
      return body
    }

    // target === 'frontend'
    if (!isFeApp && !project.frontend) throw new Error('该工程没有检测到可独立启动的前端工程')
    const body = { action, target: 'frontend' }
    if (port !== undefined) body.port = port
    return body
  }

  function readLogs(project, args) {
    const isFe = project.framework === 'frontend'
    const requested = typeof args?.target === 'string' && args.target ? args.target : ''
    const target = requested || (isFe ? 'frontend' : 'backend')
    if (!DEFAULT_TARGETS.includes(target)) throw new Error('target 只能是 backend、frontend 或 main')
    if (isFe && target !== 'frontend') throw new Error('纯前端工程只有 frontend 的日志')

    let logs = []
    let mainClass = ''
    if (target === 'backend') {
      logs = runner.status(project.directory, true)?.logs || []
    } else if (target === 'frontend') {
      if (!isFe && !project.frontend) throw new Error('该工程没有检测到可独立启动的前端工程')
      const runtime = isFe
        ? runner.status(project.directory, true)
        : runner.statusFrontend(project.directory, true)
      logs = runtime?.logs || []
    } else {
      const runs = runner.listMainRuns(project.directory, true) || []
      const wanted = typeof args?.mainClass === 'string' ? args.mainClass.trim() : ''
      let run = null
      if (wanted) {
        run = runs.find(item => String(item?.mainClass || '').trim() === wanted) || null
        if (!run) {
          const available = runs.map(item => item?.mainClass || '(未知)').join('；')
          throw new Error(`没有找到 mainClass=${wanted} 的运行记录。当前 main 进程：${available || '无'}`)
        }
      } else if (runs.length === 1) {
        run = runs[0]
      } else if (runs.length > 1) {
        throw new Error('该工程有多个 main 进程，请用 mainClass 指定：' + runs.map(item => item?.mainClass || '(未知)').join('；'))
      }
      mainClass = run?.mainClass || wanted || ''
      logs = run?.logs || []
    }

    const all = Array.isArray(logs) ? logs.map(line => String(line)) : []
    const needle = typeof args?.grep === 'string' ? args.grep.trim().toLowerCase() : ''
    const matched = needle ? all.filter(line => line.toLowerCase().includes(needle)) : all
    const rawLines = args?.lines === undefined || args?.lines === null ? NaN : Number(args.lines)
    const limit = Number.isFinite(rawLines)
      ? Math.min(Math.max(Math.trunc(rawLines), 1), MAX_LOG_LINES)
      : DEFAULT_LOG_LINES
    const earliest = Math.max(0, matched.length - limit)

    // 从最新一行往前累计，总字符数超过预算就不再收（宁少勿大）
    const chosen = []
    let usedChars = 0
    for (let index = matched.length - 1; index >= earliest; index--) {
      const line = matched[index]
      if (usedChars + line.length + 1 > MAX_LOG_CHARS) break
      chosen.push(line)
      usedChars += line.length + 1
    }
    chosen.reverse()
    let start = matched.length - chosen.length
    let singleLineTruncated = false
    if (!chosen.length && matched.length) {
      // 最新一行本身就超过预算：只保留该行末尾，避免空结果掩盖最近的日志
      const newest = matched[matched.length - 1]
      chosen.push('…' + newest.slice(-(MAX_LOG_CHARS - 1)))
      start = matched.length - 1
      singleLineTruncated = true
    }
    const charLimited = start > earliest

    const result = {
      project: project.directory || '',
      projectName: project.name || '',
      target,
      total: all.length,
      matched: matched.length,
      start,
      returned: chosen.length,
      lines: chosen,
    }
    if (mainClass) result.mainClass = mainClass
    if (charLimited) result.truncatedByChars = true
    if (singleLineTruncated) result.lineTruncated = true
    if (charLimited) {
      result.note = `为控制输出体积，只返回了最后 ${chosen.length} 行（单次最多约 ${MAX_LOG_CHARS} 字符）；可用 grep 缩小范围或减小 lines。`
    } else if (singleLineTruncated) {
      result.note = '最新一行超过单次输出字符上限，只保留了该行的末尾部分。'
    } else if (start > 0) {
      result.note = `只返回了最后 ${chosen.length} 行，还有 ${start} 行更早的日志未返回（可用 lines 调大，最多 ${MAX_LOG_LINES} 行，或用 grep 过滤）。`
    } else if (!all.length) {
      result.note = '当前没有这一路运行日志（可能尚未启动，或 DSH / 插件刚重启，内存日志不保留）。'
    }
    return result
  }

  const statusTool = {
    name: 'epoint_status',
    description: '查看 Epoint F10/F9 本地运行工作台：当前会话工作区里的工程，及后端容器、前端、main 进程、调试和最近事件。只读。project 省略时返回工作区工程概览；传工程目录（或唯一工程名）返回详细状态。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '工程目录（先用省略 project 的调用获取）；当前会话工作区只有一个工程时可省略。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: renderJson },
    async execute(args, exec) {
      const projects = await scopeProjects(exec)
      const ref = cleanProjectRef(args?.project)
      if (!ref) return listProjects(projects)
      return describeProject(selectProject(projects, ref))
    },
  }

  const serviceTool = {
    name: 'epoint_service',
    description: [
      '启动、停止或重启当前会话工作区里某个 Epoint 工程的本地服务（F10 Gradle / F9 Tomcat 容器 / 前端 dev server / main 调试进程）。',
      '与面板启停按钮共用同一套进程与状态，面板里能看到操作结果。会真实启动或终止本机进程，执行前需要用户确认（完全访问模式下除外）。',
      '先用 epoint_status 获取工程目录；启动后状态可能从 starting 变为 running 或 failed，可用 epoint_status / epoint_logs 查看。',
      '默认值：后端 start 的 debug 默认 true（开调试端口但不挂起等待），debugSuspend 默认 false；F9 启动默认同步关联模块，存在 rebel.xml 时默认开启 JRebel；restart 只覆盖显式传入的参数，其余沿用上次运行；target=main 默认 debug + JRebel、不额外同步模块。stop 会同时断开调试器（与面板一致）。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop', 'restart'], description: 'start=启动（未运行才可）；stop=停止；restart=重启（需已在运行）。' },
        project: { type: 'string', description: '工程目录；当前会话工作区只有一个工程时可省略。' },
        target: { type: 'string', enum: ['backend', 'frontend', 'main'], description: '操作对象，默认 backend。target=main 是调试 main 入口进程（需要 mainClass）；纯前端工程固定为 frontend。' },
        mainClass: { type: 'string', description: 'target=main 时的主类全名；start 必填，stop 省略表示停掉该工程全部 main 进程。' },
        debug: { type: 'boolean', description: '开/关 JDWP 调试端口（backend 的 start/restart，或 main）；后端 start 默认 true，restart 省略则沿用上次。' },
        debugSuspend: { type: 'boolean', description: '调试是否挂起等待连接；后端 start 默认 false。' },
        debugPort: { type: 'integer', minimum: 1, maximum: 65535, description: '后端调试端口；省略用环境默认（通常 5005），被占用时自动顺延。main 进程请用工程配置端口。' },
        jrebel: { type: 'boolean', description: 'F9 / main 是否启用 JRebel 热加载；F9 启动省略时有 rebel.xml 即开启，restart 省略则沿用上次。' },
        syncModules: { type: 'boolean', description: '启动前同步关联模块（F9 start 默认 true；main start 默认 false 即直接 java 启动）。' },
        profile: { type: 'string', description: '后端 dependency profile；省略用工程默认 profile。' },
        port: { type: 'integer', minimum: 1, maximum: 65535, description: '前端启动端口；省略用工程配置端口。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: renderJson },
    async execute(args, exec) {
      const projects = await scopeProjects(exec)
      const selected = selectProject(projects, args?.project)
      const project = await loadFreshProject(selected)
      const request = buildServiceRequest(project, args)
      await runServiceAction(project, request)
      const result = describeProject(project)
      const target = project.framework === 'frontend' ? 'frontend' : (args?.target || 'backend')
      const action = args.action
      let message
      if (action === 'stop') message = '停止操作已完成。'
      else if (action === 'restart') message = '重启操作已执行；请用 epoint_status / epoint_logs 确认最终状态。'
      else message = '启动操作已执行、进程已拉起；请用 epoint_status / epoint_logs 确认是否就绪或失败。'
      return { ok: true, action, target, message, ...result }
    },
  }

  const logsTool = {
    name: 'epoint_logs',
    description: '读取当前会话工作区里 Epoint 工程某一路运行的日志（后端 / 前端 / main 进程输出，与面板「运行日志」是同一个内存缓冲）。只读。默认返回最后 80 行、最多 300 行，单次输出最多约 24000 字符（超出时只保留最新日志）；传 grep 只保留包含该文本（忽略大小写，普通文本不是正则）的行。日志不落盘，DSH 或插件重启后会丢失。轮询启动状态时建议间隔 15 秒以上。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '工程目录；当前会话工作区只有一个工程时可省略。' },
        target: { type: 'string', enum: ['backend', 'frontend', 'main'], description: '读取哪一路日志；默认 backend（纯前端工程为 frontend）。' },
        mainClass: { type: 'string', description: 'target=main 时指定主类全名；工程只有一个 main 进程时可省略。' },
        lines: { type: 'integer', minimum: 1, maximum: MAX_LOG_LINES, description: '最多返回最后多少行，默认 80。' },
        grep: { type: 'string', description: '只保留包含该文本的行（忽略大小写，普通文本）。' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object' }, render: renderJson },
    async execute(args, exec) {
      const projects = await scopeProjects(exec)
      const project = selectProject(projects, args?.project)
      return readLogs(project, args)
    },
  }

  return [statusTool, serviceTool, logsTool]
}
