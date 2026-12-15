import assert from 'node:assert/strict'
import test from 'node:test'
import { createEpointTools, decideEpointToolApproval, registerEpointTools } from '../tools.js'

const idle = extra => ({ status: 'idle', active: false, port: null, url: '', recentEvents: [], ...extra })

function makeHarness(projects, options = {}) {
  const calls = []
  const serviceRequests = []
  const statusMap = options.status || {}
  const frontendStatusMap = options.frontendStatus || {}
  const mainRunsMap = options.mainRuns || {}
  const logsMap = options.logs || {}
  const frontendLogsMap = options.frontendLogs || {}

  const runner = {
    async start() { calls.push('start') },
    async stop() { calls.push('stop') },
    async restart() { calls.push('restart') },
    async startFrontend() { calls.push('startFrontend') },
    async stopFrontend() { calls.push('stopFrontend') },
    async restartFrontend() { calls.push('restartFrontend') },
    async installFrontendDeps() { calls.push('installFrontendDeps') },
    async startMain() { calls.push('startMain') },
    async stopMain() { calls.push('stopMain') },
    async hotCompile() { calls.push('hotCompile') },
    status(directory, includeLogs = false) {
      const base = idle(statusMap[directory] || {})
      if (!includeLogs) return base
      return { ...base, logs: logsMap[directory] || [] }
    },
    statusFrontend(directory, includeLogs = false) {
      const base = idle(frontendStatusMap[directory] || {})
      if (!includeLogs) return base
      return { ...base, logs: frontendLogsMap[directory] || [] }
    },
    listMainRuns(directory, includeLogs = false) {
      return (mainRunsMap[directory] || []).map(run => {
        const { logs, ...rest } = run
        return includeLogs ? { ...idle(rest), logs: logs || [] } : idle(rest)
      })
    },
  }
  const debuggerManager = {
    async detach(directory) { calls.push('detach:' + directory) },
    summary(directory) {
      return options.summaries?.[directory] || { connected: false, attaching: false, paused: false, breakpointCount: 0, location: null }
    },
  }
  const deps = {
    runner,
    debuggerManager,
    resolveScope: async sessionId => {
      calls.push('scope:' + sessionId)
      return { projects }
    },
    refreshProject: async project => project,
    runServiceAction: async (project, body) => {
      serviceRequests.push({ project: project.directory, body })
      calls.push('runServiceAction')
    },
  }
  const tools = Object.fromEntries(createEpointTools(deps).map(tool => [tool.name, tool]))
  return { tools, calls, serviceRequests, runner, deps }
}

const f10 = {
  name: 'epoint-web', displayName: 'epoint-web', directory: 'C:\\work\\epoint-web', framework: 'f10',
  port: 8380, url: 'http://localhost:8380/epoint-web/', contextPath: '/epoint-web/', defaultProfile: 'local',
  profiles: ['local'],
  frontend: { directory: 'C:\\work\\vue-web', port: 5173, depsInstalled: true },
  maven: null,
}
const f9 = {
  name: 'jingjia_WLMQ.action', displayName: 'jingjia_WLMQ.action', directory: 'C:\\work\\jingjia_WLMQ.action',
  framework: 'f9', port: 8080, url: 'http://localhost:8080/jingjia/', contextPath: '/jingjia/',
  defaultProfile: '', profiles: [], frontend: null,
  maven: { relatedModules: [{ directory: 'C:\\work\\jingjia.bizlogic', hasRebelXml: true }], hasRebelXml: true },
}
const standaloneFe = {
  name: 'vue-web', displayName: 'vue-web', directory: 'C:\\work\\vue-web', framework: 'frontend',
  port: 5173, url: 'http://localhost:5173/', contextPath: '/', defaultProfile: '', profiles: [], frontend: null,
}

test('registers the three tools with read-only status/log tools separated from the mutating service tool', () => {
  const { tools } = makeHarness([f10])
  assert.deepEqual(Object.keys(tools), ['epoint_status', 'epoint_service', 'epoint_logs'])
  assert.deepEqual(tools.epoint_service.parameters.properties.action.enum, ['start', 'stop', 'restart'])
  assert.deepEqual(tools.epoint_service.parameters.properties.target.enum, ['backend', 'frontend', 'main'])
  assert.deepEqual(tools.epoint_service.parameters.required, ['action'])
  assert.equal(tools.epoint_service.parameters.additionalProperties, false)
  assert.equal(tools.epoint_logs.parameters.properties.lines.maximum, 300)
  const rendered = tools.epoint_status.output.render({}, { ok: true })
  assert.equal(rendered[0].type, 'text')
  assert.match(rendered[0].text, /"ok": true/)
})

test('registerEpointTools installs tools and the approval hook as effects, and tolerates a host without tools', () => {
  let effectCalls = 0
  const registered = []
  const hooks = []
  const ctx = {
    tools: { register(tool) { registered.push(tool.name); return () => {} } },
    effect(callback) { effectCalls += 1; callback() },
    on(name, handler) { hooks.push({ name, handler }); return () => {} },
  }
  const { deps } = makeHarness([f10])
  const names = registerEpointTools(ctx, deps)
  assert.deepEqual(names, ['epoint_status', 'epoint_service', 'epoint_logs'])
  assert.deepEqual(registered, names)
  assert.equal(hooks.length, 1)
  assert.equal(hooks[0].name, 'tools/pre-execute')
  assert.equal(effectCalls, 4)
  assert.deepEqual(registerEpointTools({ effect() { assert.fail('must not register without tools') } }, deps), [])
})

test('epoint_status lists only projects from the calling session workspace and reads details', async () => {
  const harness = makeHarness([f10, standaloneFe], {
    status: { [f10.directory]: { status: 'running', active: true, port: 8380, url: f10.url, debug: true, debugPort: 5005, debugSuspend: false, recentEvents: [{ time: 't', level: 'ok', text: 'ready' }] } },
    frontendStatus: { [f10.directory]: { port: 5173 } },
    mainRuns: { [f10.directory]: [{ mainClass: 'com.epoint.Tool', status: 'running', active: true }] },
  })
  const { tools, calls } = harness
  const listed = await tools.epoint_status.execute({}, { agent: { id: 'session-1' } })
  assert.ok(calls.includes('scope:session-1'))
  assert.equal(listed.projects.length, 2)
  assert.equal(listed.projects[0].status, 'running')
  assert.equal(listed.projects[0].mainRuns[0].mainClass, 'com.epoint.Tool')
  assert.equal(listed.projects[1].framework, 'frontend')
  assert.equal(listed.projects[1].mainRuns, undefined)

  const detail = await tools.epoint_status.execute({ project: f10.directory }, { agent: { id: 'session-1' } })
  assert.equal(detail.project.directory, f10.directory)
  assert.equal(detail.backend.status, 'running')
  assert.equal(detail.backend.debugPort, 5005)
  assert.equal(detail.backend.recentEvents[0].text, 'ready')
  assert.equal(detail.frontend.port, 5173)
  assert.equal(detail.mainRuns.length, 1)
  assert.equal(detail.debug.paused, false)
  // 前端 runtime 走 statusFrontend，不会把后端 runtime 当成前端 runtime
  assert.equal(detail.backend.port, 8380)

  await assert.rejects(() => tools.epoint_status.execute({ project: 'C:\\somewhere\\else' }, { agent: { id: 'session-1' } }), /没有找到工程/)
  await assert.rejects(() => tools.epoint_status.execute({}, {}), /只能在 DSH 会话中调用/)
})

test('epoint_status resolves a unique project name but rejects ambiguous names', async () => {
  const exec = { agent: { id: 's' } }
  const duplicateName = makeHarness([loginProject('C:\\a\\login'), loginProject('C:\\b\\login')])
  await assert.rejects(() => duplicateName.tools.epoint_status.execute({ project: 'login' }, exec), /匹配到多个工程/)

  const duplicateDirName = makeHarness([standaloneFe, { ...standaloneFe, directory: 'C:\\work\\other\\vue-web' }])
  const listed = await duplicateDirName.tools.epoint_status.execute({}, exec)
  assert.equal(listed.projects.length, 2)
  // 目录精确匹配仍然可用（即使工程名重复）
  const byDir = await duplicateDirName.tools.epoint_status.execute({ project: standaloneFe.directory }, exec)
  assert.equal(byDir.project.directory, standaloneFe.directory)
  await assert.rejects(() => duplicateDirName.tools.epoint_status.execute({ project: 'vue-web' }, exec), /匹配到多个工程/)

  const unique = makeHarness([{ ...standaloneFe, name: 'solo', displayName: 'solo' }])
  const found = await unique.tools.epoint_status.execute({ project: 'SOLO' }, exec)
  assert.equal(found.project.directory, standaloneFe.directory)
})

function loginProject(directory) {
  return { ...standaloneFe, name: 'login', displayName: 'login', directory, framework: 'f9', frontend: null, maven: { relatedModules: [] } }
}

test('a multi-project workspace requires an explicit project for service and logs actions', async () => {
  const harness = makeHarness([f10, f9])
  const exec = { agent: { id: 's' } }
  await assert.rejects(() => harness.tools.epoint_service.execute({ action: 'start' }, exec), /多个工程.*请传 project/)
  await assert.rejects(() => harness.tools.epoint_logs.execute({}, exec), /多个工程.*请传 project/)
  assert.equal(harness.serviceRequests.length, 0)

  // 只有一个工程时可以省略
  const single = makeHarness([f10])
  await single.tools.epoint_service.execute({ action: 'start', debug: false }, exec)
  assert.equal(single.serviceRequests.length, 1)
  assert.equal(single.serviceRequests[0].project, f10.directory)
})

test('epoint_service start maps to the same body the panel sends, with panel-compatible defaults', async () => {
  const harness = makeHarness([f9])
  const exec = { agent: { id: 's' } }
  await harness.tools.epoint_service.execute({ action: 'start', project: f9.directory }, exec)
  let body = harness.serviceRequests.at(-1).body
  assert.equal(body.action, 'start')
  assert.equal(body.target, 'backend')
  assert.equal(body.profile, '')
  assert.equal(body.debug, true)
  assert.equal(body.debugSuspend, false)
  assert.equal(body.jrebel, true) // F9 且有 rebel.xml
  assert.equal(body.syncModules, true)

  const f10Harness = makeHarness([f10])
  await f10Harness.tools.epoint_service.execute({ action: 'start', project: f10.directory }, exec)
  body = f10Harness.serviceRequests.at(-1).body
  assert.equal(body.debug, true)
  assert.equal(body.jrebel, undefined) // 与面板一致：F10 启动不传 jrebel
  assert.equal(body.syncModules, undefined)

  await f10Harness.tools.epoint_service.execute({
    action: 'start', project: f10.directory, debug: false, debugSuspend: true, debugPort: 5008, jrebel: true, profile: 'prod',
  }, exec)
  body = f10Harness.serviceRequests.at(-1).body
  assert.equal(body.debug, false)
  assert.equal(body.debugSuspend, true)
  assert.equal(body.debugPort, 5008)
  assert.equal(body.jrebel, true)
  assert.equal(body.profile, 'prod')
  assert.equal(body.syncModules, undefined)
})

test('epoint_service stop/restart map cleanly and restart keeps unset options to the previous run', async () => {
  const harness = makeHarness([f10])
  const exec = { agent: { id: 's' } }
  const project = f10.directory
  await harness.tools.epoint_service.execute({ action: 'stop', project }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'stop', target: 'backend' })

  await harness.tools.epoint_service.execute({ action: 'restart', project }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'restart', target: 'backend' })

  await harness.tools.epoint_service.execute({ action: 'restart', project, debug: false, debugPort: 5009, syncModules: false }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'restart', target: 'backend', debug: false, debugPort: 5009, syncModules: false })
})

test('epoint_service supports attached frontend, standalone frontend and main debug processes', async () => {
  const exec = { agent: { id: 's' } }
  const harness = makeHarness([f10])
  await harness.tools.epoint_service.execute({ action: 'start', target: 'frontend', project: f10.directory, port: 5174 }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'start', target: 'frontend', port: 5174 })
  await harness.tools.epoint_service.execute({ action: 'stop', target: 'frontend', project: f10.directory }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'stop', target: 'frontend' })

  const feHarness = makeHarness([standaloneFe])
  await feHarness.tools.epoint_service.execute({ action: 'start', project: standaloneFe.directory, port: 5180 }, exec)
  assert.deepEqual(feHarness.serviceRequests.at(-1).body, { action: 'start', target: 'frontend', port: 5180 })
  await assert.rejects(() => feHarness.tools.epoint_service.execute({ action: 'start', target: 'backend', project: standaloneFe.directory }, exec), /纯前端工程/)

  await harness.tools.epoint_service.execute({ action: 'start', target: 'main', mainClass: 'com.epoint.Tool', project: f10.directory }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'run-main', mainClass: 'com.epoint.Tool' })
  await harness.tools.epoint_service.execute({ action: 'start', target: 'main', mainClass: 'com.epoint.Tool', debug: false, debugSuspend: true, jrebel: false, syncModules: true, project: f10.directory }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'run-main', mainClass: 'com.epoint.Tool', debug: false, debugSuspend: true, jrebel: false, syncModules: true })
  await harness.tools.epoint_service.execute({ action: 'stop', target: 'main', project: f10.directory, mainClass: 'com.epoint.Tool' }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'stop-main', mainClass: 'com.epoint.Tool' })
  await harness.tools.epoint_service.execute({ action: 'stop', target: 'main', project: f10.directory }, exec)
  assert.deepEqual(harness.serviceRequests.at(-1).body, { action: 'stop-main' })
})

test('epoint_service rejects invalid arguments and unsupported combinations before touching the runner', async () => {
  const harness = makeHarness([f10])
  const exec = { agent: { id: 's' } }
  const run = args => harness.tools.epoint_service.execute({ project: f10.directory, ...args }, exec)
  assert.equal(harness.serviceRequests.length, 0)
  await assert.rejects(() => run({ action: 'pause' }), /action 只能是/)
  await assert.rejects(() => run({ action: 'start', target: 'main' }), /必须提供 mainClass/)
  await assert.rejects(() => run({ action: 'start', target: 'main', mainClass: 'bad class' }), /合法的主类全名/)
  await assert.rejects(() => run({ action: 'restart', target: 'main', mainClass: 'com.epoint.Tool' }), /不支持 restart/)
  await assert.rejects(() => run({ action: 'start', debug: 'yes' }), /布尔值/)
  await assert.rejects(() => run({ action: 'start', debugPort: 70000 }), /1-65535/)
  await assert.rejects(() => run({ action: 'start', target: 'other' }), /target 只能是/)
  assert.equal(harness.serviceRequests.length, 0)

  const noFe = makeHarness([f9])
  await assert.rejects(() => noFe.tools.epoint_service.execute({ action: 'start', target: 'frontend', project: f9.directory }, exec), /没有检测到/)
  assert.equal(noFe.serviceRequests.length, 0)
  // 合法请求才会真正走到共享操作函数（f10 有独立前端，frontend start 合法）
  await run({ action: 'start', target: 'frontend' })
  assert.equal(harness.serviceRequests.length, 1)
})

test('epoint_logs returns a bounded tail and supports grep, frontend and main targets', async () => {
  const backendLogs = Array.from({ length: 200 }, (_, index) => `backend line ${index}${index % 10 === 0 ? ' ERROR boom' : ''}`)
  const harness = makeHarness([f10, standaloneFe], {
    logs: { [f10.directory]: backendLogs },
    frontendLogs: { [f10.directory]: ['vite listen 5173', 'VITE ready'] },
    mainRuns: {
      [f10.directory]: [
        { mainClass: 'com.epoint.A', status: 'running', active: true, logs: ['A one', 'A two'] },
        { mainClass: 'com.epoint.B', status: 'running', active: true, logs: ['B one'] },
      ],
    },
  })
  const exec = { agent: { id: 's' } }
  const run = args => harness.tools.epoint_logs.execute({ project: f10.directory, ...args }, exec)

  const tail = await run({})
  assert.equal(tail.total, 200)
  assert.equal(tail.returned, 80)
  assert.equal(tail.start, 120)
  assert.equal(tail.lines[0], 'backend line 120 ERROR boom')
  assert.equal(tail.lines.at(-1), 'backend line 199')
  assert.match(tail.note, /还有 120 行/)

  const capped = await run({ lines: 9999 })
  assert.equal(capped.returned, 200) // 只有 200 行，上限 300 不会凭空补行
  assert.equal(capped.start, 0)
  assert.equal(capped.lines[0], 'backend line 0 ERROR boom')
  assert.equal(capped.note, undefined)

  const filtered = await run({ grep: 'error' })
  assert.equal(filtered.total, 200)
  assert.equal(filtered.matched, 20)
  assert.equal(filtered.returned, 20)
  assert.ok(filtered.lines.every(line => /ERROR boom/.test(line)))
  assert.equal(filtered.note, undefined)

  const frontend = await run({ target: 'frontend' })
  assert.deepEqual(frontend.lines, ['vite listen 5173', 'VITE ready'])
  assert.equal(frontend.target, 'frontend')

  await assert.rejects(() => run({ target: 'main' }), /多个 main 进程，请用 mainClass/)
  const mainA = await run({ target: 'main', mainClass: 'com.epoint.A' })
  assert.deepEqual(mainA.lines, ['A one', 'A two'])
  assert.equal(mainA.mainClass, 'com.epoint.A')
  await assert.rejects(() => run({ target: 'main', mainClass: 'com.epoint.Nope' }), /没有找到 mainClass=com.epoint.Nope/)

  const fe = await harness.tools.epoint_logs.execute({ project: standaloneFe.directory }, exec)
  assert.equal(fe.target, 'frontend')
  assert.equal(fe.total, 0)
  assert.match(fe.note, /当前没有这一路运行日志/)
  await assert.rejects(() => harness.tools.epoint_logs.execute({ project: standaloneFe.directory, target: 'backend' }, exec), /纯前端工程/)
})

test('epoint_logs returns an empty result with a note when the process has not started', async () => {
  const harness = makeHarness([f9])
  const result = await harness.tools.epoint_logs.execute({ project: f9.directory, target: 'main' }, { agent: { id: 's' } })
  assert.equal(result.total, 0)
  assert.deepEqual(result.lines, [])
  assert.equal(result.target, 'main')
  assert.match(result.note, /当前没有这一路运行日志/)
})

test('epoint_service asks for approval outside danger-full-access and lets read-only tools through', async () => {
  const next = async () => ({ kind: 'allow' })
  const workspaceWrite = {
    sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
  }
  const ask = await decideEpointToolApproval(workspaceWrite, { name: 'epoint_service' }, next)
  assert.equal(ask.kind, 'ask')
  assert.match(ask.displayReason.zh, /Epoint/)

  assert.deepEqual(await decideEpointToolApproval(workspaceWrite, { name: 'epoint_logs' }, next), { kind: 'allow' })
  assert.deepEqual(await decideEpointToolApproval(workspaceWrite, { name: 'epoint_status' }, next), { kind: 'allow' })
  assert.deepEqual(await decideEpointToolApproval(workspaceWrite, { name: 'pwsh' }, next), { kind: 'allow' })

  const full = { sandboxPolicy: { resolve: () => ({ mode: 'danger-full-access' }) } }
  assert.deepEqual(await decideEpointToolApproval(full, { name: 'epoint_service' }, next), { kind: 'allow' })
})

test('approval falls back to the session header when no sandboxPolicy service is available', async () => {
  const next = async () => ({ kind: 'allow' })
  const restricted = { name: 'epoint_service', agent: { session: { header: { sandboxMode: 'workspace-write' } } } }
  assert.equal((await decideEpointToolApproval({}, restricted, next)).kind, 'ask')
  const full = { name: 'epoint_service', agent: { session: { header: { sandboxMode: 'danger-full-access' } } } }
  assert.deepEqual(await decideEpointToolApproval({}, full, next), { kind: 'allow' })
})

test('epoint_logs caps the total output characters of huge log lines', async () => {
  const exec = { agent: { id: 's' } }
  // runner 的单行上限是 4096 字符；300 行最坏能到 1.2M 字符，必须再受总字符预算约束
  const huge = Array.from({ length: 40 }, (_, index) => `huge ${index} ` + 'x'.repeat(4000))
  const harness = makeHarness([f10], { logs: { [f10.directory]: huge } })
  const result = await harness.tools.epoint_logs.execute({ project: f10.directory, lines: 300 }, exec)
  const totalChars = result.lines.reduce((sum, line) => sum + line.length, 0)
  assert.ok(totalChars <= 24000, `输出应受 24000 字符预算约束，实际 ${totalChars}`)
  assert.ok(result.returned < 40)
  assert.equal(result.start, result.matched - result.returned)
  assert.equal(result.truncatedByChars, true)
  assert.match(result.note, /最多约 24000 字符/)
  assert.ok(result.lines.at(-1).startsWith('huge 39 '), '应保留最新几行而不是最旧的')
  assert.ok(result.lines[0].startsWith('huge '))

  // 最新一行本身就超过预算：仍返回该行末尾，不返回空数组
  const single = makeHarness([f10], { logs: { [f10.directory]: ['prefix ' + 'y'.repeat(50000)] } })
  const one = await single.tools.epoint_logs.execute({ project: f10.directory, lines: 5 }, exec)
  assert.equal(one.returned, 1)
  assert.equal(one.lineTruncated, true)
  assert.ok(one.lines[0].length <= 24000)
  assert.ok(one.lines[0].startsWith('…'))
  assert.match(one.note, /末尾部分/)
})

test('epoint_logs keeps normal-size results unchanged by the character budget', async () => {
  const harness = makeHarness([f10], { logs: { [f10.directory]: ['ok one', 'ok two'] } })
  const result = await harness.tools.epoint_logs.execute({ project: f10.directory }, { agent: { id: 's' } })
  assert.deepEqual(result.lines, ['ok one', 'ok two'])
  assert.equal(result.truncatedByChars, undefined)
  assert.equal(result.lineTruncated, undefined)
  assert.equal(result.note, undefined)
})
