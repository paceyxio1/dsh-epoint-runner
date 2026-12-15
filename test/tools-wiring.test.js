import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'

async function setup(t) {
  const project = await realpath(await mkdtemp(join(tmpdir(), 'dsh-f10-tools-')))
  t.after(() => rm(project, { recursive: true, force: true }))
  await mkdir(join(project, 'src', 'main', 'resources'), { recursive: true })
  await writeFile(join(project, 'build.gradle.kts'), 'epointWebPackaging {\n  packageProfile.set("local-dev")\n}\n')
  await writeFile(join(project, 'src', 'main', 'resources', 'application.properties'), 'server.port=8380\nserver.servlet.context-path=/epoint-web\n')

  const routes = new Map()
  const tools = new Map()
  const hooks = []
  const ctx = {
    effect: callback => callback(),
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    on(name, handler) { hooks.push({ name, handler }); return () => {} },
    connection: {
      fetch: {
        register: route => {
          routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch })
          return () => {}
        },
      },
    },
    sessions: { get: id => id === 'session-id' ? { header: { cwd: project } } : undefined },
    workspaceRegistry: { list: () => [], get: () => undefined },
    subprocess: { spawnTerminal() { assert.fail('This test must not spawn a process') } },
  }
  apply(ctx, { storePath: join(project, 'folders.json') })
  return { project, tools, hooks, routes }
}

test('apply registers the epoint tools against the real runner and session-scoped projects', async t => {
  const { project, tools, hooks } = await setup(t)
  assert.deepEqual([...tools.keys()].sort(), ['epoint_logs', 'epoint_service', 'epoint_status'])
  assert.equal(hooks.filter(hook => hook.name === 'tools/pre-execute').length, 1)

  const exec = { agent: { id: 'session-id' } }
  const listed = await tools.get('epoint_status').execute({}, exec)
  assert.equal(listed.projects.length, 1)
  assert.equal(listed.projects[0].directory, project)
  assert.equal(listed.projects[0].status, 'idle')

  const detail = await tools.get('epoint_status').execute({ project }, exec)
  assert.equal(detail.project.directory, project)
  assert.equal(detail.backend.status, 'idle')
  assert.equal(detail.backend.active, false)
  assert.equal(detail.mainRuns.length, 0)

  const logs = await tools.get('epoint_logs').execute({ project }, exec)
  assert.equal(logs.total, 0)
  assert.deepEqual(logs.lines, [])
  assert.match(logs.note, /当前没有这一路运行日志/)

  await assert.rejects(() => tools.get('epoint_status').execute({}, {}), /只能在 DSH 会话中调用/)
  await assert.rejects(() => tools.get('epoint_status').execute({}, { agent: { id: 'no-such-session' } }), /工作目录/)
  await assert.rejects(() => tools.get('epoint_logs').execute({ project: 'C:\\not\\in\\scope' }, exec), /没有找到工程/)
})

test('epoint_service stop on an idle project reaches the shared runner path without side effects', async t => {
  const { project, tools } = await setup(t)
  const exec = { agent: { id: 'session-id' } }
  const result = await tools.get('epoint_service').execute({ action: 'stop', project }, exec)
  assert.equal(result.ok, true)
  assert.equal(result.target, 'backend')
  assert.equal(result.backend.status, 'idle')
  assert.equal(result.message, '停止操作已完成。')

  await assert.rejects(() => tools.get('epoint_service').execute({ action: 'pause', project }, exec), /action 只能是/)
  await assert.rejects(() => tools.get('epoint_service').execute({ action: 'start', target: 'main', project }, exec), /必须提供 mainClass/)
})

test('the panel action route still validates through the shared implementation', async t => {
  const { project, routes } = await setup(t)
  const entry = routes.get('/api/f10-runner/action')
  assert.ok(entry)
  const post = body => entry.fetch(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ session: 'session-id', project, ...body }),
  }))

  const badProfile = await post({ action: 'start', profile: 123 })
  assert.equal(badProfile.status, 400)
  assert.equal((await badProfile.json()).error, '依赖配置无效')

  const unknown = await post({ action: 'whatever' })
  assert.equal(unknown.status, 400)
  assert.equal((await unknown.json()).error, '不支持的操作')

  const missingHeader = await entry.fetch(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    body: JSON.stringify({ session: 'session-id', project, action: 'stop' }),
  }))
  assert.equal(missingHeader.status, 403)
})
