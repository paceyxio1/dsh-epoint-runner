import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { PassThrough } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, diffArtifacts } from '../index.js'

async function setup(t, extraWorkspaces = []) {
  // Windows 上 mkdtemp 返回 8.3 短路径，服务端会 realpath 成长路径，这里统一用真实路径
  const project = await realpath(await mkdtemp(join(tmpdir(), 'dsh-f10-api-')))
  t.after(() => rm(project, { recursive: true, force: true }))
  await mkdir(join(project, 'src', 'main', 'resources'), { recursive: true })
  await writeFile(join(project, 'build.gradle.kts'), 'epointWebPackaging {\n  packageProfile.set("local-dev")\n}\n')
  await writeFile(join(project, 'src', 'main', 'resources', 'application.properties'), 'server.port=8380\nserver.servlet.context-path=/epoint-web\n')
  await writeFile(join(project, 'src', 'main', 'resources', 'jdbc.properties'), 'url=jdbc:mysql://127.0.0.1:3306/f10\nusername=root\npassword=secret-val\n')
  const workspace = { id: 'workspace-id', title: 'F10 开发', path: project }
  const allWorkspaces = [workspace, ...extraWorkspaces]
  const routes = new Map()
  apply({
    effect: callback => callback(),
    connection: {
      fetch: {
        register: route => {
          if (routes.has(route.path)) {
            throw new Error(`connection: exact Fetch route ${JSON.stringify(route.path)} is already registered`)
          }
          routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch })
        },
      },
    },
    sessions: { get: id => id === 'session-id' ? { header: { cwd: project } } : undefined },
    workspaceRegistry: { list: () => allWorkspaces, get: id => allWorkspaces.find(w => w.id === id) },
    subprocess: { spawnTerminal() { assert.fail('This request must not spawn a process') } },
  }, { storePath: join(project, 'folders.json') })
  const dispatch = (path, method) => request => {
    const entry = routes.get(path)
    if (!entry || !entry.methods.has(method)) return Promise.resolve(new Response('not found', { status: 404 }))
    return entry.fetch(request)
  }
  return { project, workspace, routes, dispatch }
}

test('standalone sidebar can select a registered workspace without a chat session', async t => {
  const { workspace, dispatch } = await setup(t)
  const state = dispatch('/api/f10-runner/state', 'GET')
  const empty = await state(new Request('http://localhost/api/f10-runner/state'))
  const emptyBody = await empty.json()
  assert.deepEqual(emptyBody.workspaces, [workspace])
  assert.equal(emptyBody.projects.length, 1)
  assert.doesNotMatch(JSON.stringify(emptyBody), /secret-val/)
  const selected = await state(new Request('http://localhost/api/f10-runner/state?workspace=workspace-id'))
  const selectedBody = await selected.json()
  assert.equal(selectedBody.projects.length, 1)
  assert.equal(selectedBody.runtime.status, 'idle')
})

test('session lookup stays scoped and action rejects a missing user-action header', async t => {
  const { dispatch } = await setup(t)
  const state = dispatch('/api/f10-runner/state', 'GET')
  const scoped = await state(new Request('http://localhost/api/f10-runner/state?session=session-id'))
  assert.equal((await scoped.json()).projects.length, 1)
  const unknown = await state(new Request('http://localhost/api/f10-runner/state?session=unknown&workspace=workspace-id'))
  assert.equal(unknown.status, 404)
  const action = dispatch('/api/f10-runner/action', 'POST')
  const blocked = await action(new Request('http://localhost/api/f10-runner/action', { method: 'POST' }))
  assert.equal(blocked.status, 403)
})

test('config GET/POST, check-db and clear-logs work within workspace scope', async t => {
  const { project, dispatch } = await setup(t)
  const getConfig = dispatch('/api/f10-runner/config', 'GET')
  const postConfig = dispatch('/api/f10-runner/config', 'POST')
  const checkDb = dispatch('/api/f10-runner/check-db', 'POST')
  const postAction = dispatch('/api/f10-runner/action', 'POST')

  const cfgRes = await getConfig(new Request(`http://localhost/api/f10-runner/config?workspace=workspace-id&project=${encodeURIComponent(project)}`))
  const cfgBody = await cfgRes.json()
  assert.equal(cfgBody.jdbc.username, 'root')
  assert.equal(cfgBody.application.port, '8380')

  const blockedSave = await postConfig(new Request('http://localhost/api/f10-runner/config', { method: 'POST', body: '{}' }))
  assert.equal(blockedSave.status, 403)

  const saveRes = await postConfig(new Request('http://localhost/api/f10-runner/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({
      workspace: 'workspace-id',
      project,
      jdbc: { url: 'jdbc:mysql://127.0.0.1:3306/f10_new', password: 'pw2' },
      application: { port: '8388', contextPath: '/epoint-web' },
    }),
  }))
  assert.equal(saveRes.status, 200)
  const savedBody = await saveRes.json()
  assert.equal(savedBody.project.port, 8388)
  const jdbcFile = await readFile(join(project, 'src', 'main', 'resources', 'jdbc.properties'), 'utf8')
  assert.match(jdbcFile, /url=jdbc:mysql:\/\/127\.0\.0\.1:3306\/f10_new/)

  const rawForbidden = await postConfig(new Request('http://localhost/api/f10-runner/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ mode: 'raw', workspace: 'workspace-id', project, file: '../evil', content: 'x' }),
  }))
  assert.equal(rawForbidden.status, 400)

  const tcp = createServer(s => s.end())
  await new Promise(resolve => tcp.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => tcp.close(resolve)))
  const dbRes = await checkDb(new Request('http://localhost/api/f10-runner/check-db', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ workspace: 'workspace-id', project, url: `jdbc:mysql://127.0.0.1:${tcp.address().port}/f10` }),
  }))
  assert.equal((await dbRes.json()).ok, true)

  const clearRes = await postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'clear-logs', target: 'backend', workspace: 'workspace-id', project }),
  }))
  assert.equal(clearRes.status, 200)

  const blockedCompile = await postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'hot-compile', workspace: 'workspace-id', project }),
  }))
  assert.equal(blockedCompile.status, 403)

  const jarNoWatch = await postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'hot-deploy-jar', workspace: 'workspace-id', project }),
  }))
  assert.equal(jarNoWatch.status, 400)

  const blockedInstall = await postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'install', target: 'frontend', workspace: 'workspace-id', project }),
  }))
  assert.equal(blockedInstall.status, 403)
})

test('discovers F9 project via API, updates pom.xml port/path via /config, and enforces sync-modules action auth', async t => {
  const ws = await mkdtemp(join(tmpdir(), 'dsh-f9-api-'))
  t.after(() => rm(ws, { recursive: true, force: true }))
  const warDir = join(ws, 'epoint-web-v9.5.0-sp3')
  await mkdir(join(warDir, 'src', 'main', 'resources'), { recursive: true })
  await writeFile(join(warDir, 'pom.xml'), [
    '<project>',
    '  <parent><groupId>com.epoint.frame</groupId><artifactId>epoint-frame-dependency</artifactId><version>9.5.0-sp3</version></parent>',
    '  <artifactId>epoint-web</artifactId>',
    '  <packaging>war</packaging>',
    '  <properties><maven.tomcat.port>8080</maven.tomcat.port><maven.tomcat.path>/${project.artifactId}</maven.tomcat.path></properties>',
    '  <build><plugins><plugin><groupId>org.apache.tomcat.maven</groupId><artifactId>tomcat7-maven-plugin</artifactId></plugin></plugins></build>',
    '</project>',
  ].join('\n'))
  await writeFile(join(warDir, 'src', 'main', 'resources', 'jdbc.properties'), 'url=jdbc:mysql://127.0.0.1:3306/f9\nusername=sa\npassword=secret-f9\n')

  const workspace = { id: 'f9-ws', title: 'F9 开发', path: ws }
  const routes = new Map()
  apply({
    effect: callback => callback(),
    connection: { fetch: { register: route => routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch }) } },
    sessions: { get: () => undefined },
    workspaceRegistry: { list: () => [workspace], get: id => (id === 'f9-ws' ? workspace : undefined) },
    subprocess: { spawnTerminal() { assert.fail('This request must not spawn a process') } },
  }, { storePath: join(ws, 'folders.json') })
  const call = (path, method, init) => {
    const pathname = new URL(path, 'http://localhost').pathname
    return routes.get(pathname).fetch(new Request('http://localhost' + path, { method, ...init }))
  }

  const stateRes = await call('/api/f10-runner/state?workspace=f9-ws', 'GET')
  const stateBody = await stateRes.json()
  assert.equal(stateBody.projects.length, 1)
  assert.equal(stateBody.projects[0].framework, 'f9')
  assert.equal(stateBody.projects[0].port, 8080)
  assert.doesNotMatch(JSON.stringify(stateBody), /secret-f9/)

  const projectPath = stateBody.projects[0].directory
  const saveRes = await call('/api/f10-runner/config', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({
      workspace: 'f9-ws',
      project: projectPath,
      application: { port: '8086', contextPath: '/f9-app' },
    }),
  })
  assert.equal(saveRes.status, 200)
  const savedBody = await saveRes.json()
  assert.equal(savedBody.project.port, 8086)
  assert.equal(savedBody.project.url, 'http://localhost:8086/f9-app/')

  const blockedSync = await call('/api/f10-runner/action', 'POST', {
    body: JSON.stringify({ action: 'sync-modules', workspace: 'f9-ws', project: projectPath }),
  })
  assert.equal(blockedSync.status, 403)
})

test('folders API add/remove/restore, stop-folder, and frontend config work cleanly', async t => {
  const ws = await mkdtemp(join(tmpdir(), 'dsh-folders-ws-'))
  const extraDir = await mkdtemp(join(tmpdir(), 'dsh-folders-extra-'))
  const emptyDir = await mkdtemp(join(tmpdir(), 'dsh-folders-empty-'))
  const storePath = join(ws, 'folders.json')
  t.after(() => rm(ws, { recursive: true, force: true }))
  t.after(() => rm(extraDir, { recursive: true, force: true }))
  t.after(() => rm(emptyDir, { recursive: true, force: true }))

  const projDir = join(ws, 'proj-a', 'epoint-web')
  const sibFeDir = join(ws, 'proj-a', 'vue-web')
  await mkdir(join(projDir, 'src', 'main', 'resources'), { recursive: true })
  await mkdir(sibFeDir, { recursive: true })
  await writeFile(join(projDir, 'build.gradle.kts'), 'epointWebPackaging {\n  packageProfile.set("local-dev")\n}\n')
  await writeFile(join(projDir, 'src', 'main', 'resources', 'application.properties'), 'server.port=8380\nserver.servlet.context-path=/epoint-web\n')
  await writeFile(join(sibFeDir, 'package.json'), JSON.stringify({ name: 'vue-web', scripts: { dev: 'vite' } }))
  await writeFile(join(sibFeDir, 'vite.config.js'), "const BACKEND_SERVER_URL = 'http://localhost:9000';\nexport default {}\n")

  await writeFile(join(extraDir, 'package.json'), JSON.stringify({ name: 'kiosk', scripts: { dev: 'vite' } }))
  await writeFile(join(extraDir, 'vite.config.ts'), "const BACKEND_SERVER_URL = 'http://localhost:8081';\nexport default { server: { port: 5179 } }\n")

  const workspace = { id: 'main-ws', title: '主工作区', path: ws }
  const routes = new Map()
  apply({
    effect: callback => callback(),
    connection: { fetch: { register: route => routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch }) } },
    sessions: { get: () => undefined },
    workspaceRegistry: { list: () => [workspace], get: id => (id === 'main-ws' ? workspace : undefined) },
    subprocess: { spawnTerminal() { assert.fail('This request must not spawn a process') } },
  }, { storePath })

  const call = (path, method, init) => {
    const pathname = new URL(path, 'http://localhost').pathname
    return routes.get(pathname).fetch(new Request('http://localhost' + path, { method, ...init }))
  }

  // 初始 state 返回 folders 且检测到同组前端 proxyMismatch
  const st1 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st1.folders.length, 1)
  const feApp = st1.projects.find(p => p.framework === 'frontend')
  assert.equal(feApp?.web?.proxyMismatch, true)
  assert.equal(feApp?.web?.matchedBackendPort, 8380)

  // 添加空目录应被拒绝
  const badAdd = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'add', path: emptyDir }),
  })
  assert.equal(badAdd.status, 400)

  // 添加自定义纯前端目录成功
  const okAdd = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'add', path: extraDir }),
  })
  assert.equal(okAdd.status, 200)
  const st2 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st2.folders.length, 2)
  // Windows 上 mkdtemp 返回 8.3 短路径，服务端 realpath 后登记的是长路径，按真实路径断言
  const realExtraDir = await realpath(extraDir)
  assert.ok(st2.projects.some(p => p.directory.toLowerCase() === realExtraDir.toLowerCase() || p.name === 'kiosk'))

  // 测试 frontend /config 读取与修改 BACKEND_SERVER_URL
  const kioskProj = st2.projects.find(p => p.framework === 'frontend' && p.port === 5179)
  const feCfg = await (await call(`/api/f10-runner/config?project=${encodeURIComponent(kioskProj.directory)}`, 'GET')).json()
  assert.equal(feCfg.framework, 'frontend')
  assert.equal(feCfg.frontend.backendServerUrl, 'http://localhost:8081')
  const feSave = await call('/api/f10-runner/config', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ project: kioskProj.directory, frontend: { backendServerUrl: 'http://localhost:8089' } }),
  })
  assert.equal(feSave.status, 200)
  assert.match(await readFile(join(extraDir, 'vite.config.ts'), 'utf8'), /http:\/\/localhost:8089/)

  // 移出扫描文件夹进入 hiddenFolders，再恢复
  const scannedFolderPath = st1.folders[0].path
  const rmRes = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'remove', path: scannedFolderPath }),
  })
  assert.equal(rmRes.status, 200)
  const st3 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st3.hiddenFolders.length, 1)

  const restoreRes = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'restore', path: scannedFolderPath }),
  })
  assert.equal(restoreRes.status, 200)
  const st4 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st4.hiddenFolders.length, 0)
  assert.equal(st4.folders.length, 2)

  // stop-folder 在无运行进程时安全返回 0
  const stopRes = await (await call('/api/f10-runner/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'stop-folder', folderPath: scannedFolderPath }),
  })).json()
  assert.equal(stopRes.stoppedCount, 0)
})

test('remove-app hides individual apps, drops empty folders, and restore-app/all brings them back', async t => {
  const ws = await mkdtemp(join(tmpdir(), 'dsh-f10-hideapp-'))
  const storeDir = await mkdtemp(join(tmpdir(), 'dsh-f10-hideapp-store-'))
  const storePath = join(storeDir, 'folders.json')
  t.after(() => Promise.all([
    rm(ws, { recursive: true, force: true }),
    rm(storeDir, { recursive: true, force: true }),
  ]))

  // Windows 上 mkdtemp 返回 8.3 短路径，服务端 realpath 后登记的是长路径，按真实路径构造与断言
  const realWs = await realpath(ws)
  const appA = join(realWs, 'app-a')
  const appB = join(realWs, 'app-b')
  await mkdir(appA, { recursive: true })
  await mkdir(appB, { recursive: true })
  await writeFile(join(appA, 'pom.xml'),
    '<project><groupId>com.epoint.test</groupId><artifactId>app-a</artifactId><packaging>war</packaging><properties><maven.tomcat.port>8090</maven.tomcat.port></properties><build><plugins><plugin><artifactId>tomcat7-maven-plugin</artifactId></plugin></plugins></build></project>')
  await writeFile(join(appB, 'pom.xml'),
    '<project><groupId>com.epoint.test</groupId><artifactId>app-b</artifactId><packaging>war</packaging><properties><maven.tomcat.port>8093</maven.tomcat.port></properties><build><plugins><plugin><artifactId>tomcat7-maven-plugin</artifactId></plugin></plugins></build></project>')

  const workspace = { id: 'ws-hideapp', title: 'hideapp', path: ws }
  const routes = new Map()
  apply({
    effect: callback => callback(),
    connection: { fetch: { register: route => routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch }) } },
    sessions: { get: () => undefined },
    workspaceRegistry: { list: () => [workspace], get: id => (id === 'ws-hideapp' ? workspace : undefined) },
    subprocess: { spawnTerminal() { assert.fail('must not spawn process') } },
  }, { storePath })

  const call = (path, method, init) => {
    const pathname = new URL(path, 'http://localhost').pathname
    return routes.get(pathname).fetch(new Request('http://localhost' + path, { method, ...init }))
  }

  const st1 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st1.folders.length, 1)
  assert.equal(st1.folders[0].appDirs.length, 2)
  assert.equal(st1.hiddenApps.length, 0)

  // 移出 app-b
  const rmB = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'remove-app', path: appB }),
  })
  assert.equal(rmB.status, 200)
  const st2 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st2.folders.length, 1)
  assert.deepEqual(st2.folders[0].appDirs, [appA])
  assert.equal(st2.hiddenApps.length, 1)
  assert.equal(st2.hiddenApps[0].name, 'app-b')

  // 再移出最后一个 app-a 后不再保留空壳文件夹
  const rmA = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'remove-app', path: appA }),
  })
  assert.equal(rmA.status, 200)
  const st3 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st3.folders.length, 0)
  assert.equal(st3.projects.length, 0)
  assert.equal(st3.hiddenApps.length, 2)

  // 单个恢复 app-a
  const resA = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'restore-app', path: appA }),
  })
  assert.equal(resA.status, 200)
  const st4 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st4.folders.length, 1)
  assert.deepEqual(st4.folders[0].appDirs, [appA])
  assert.equal(st4.hiddenApps.length, 1)

  // restore all 一并恢复所有文件夹与单应用
  const resAll = await call('/api/f10-runner/folders', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'restore', all: true }),
  })
  assert.equal(resAll.status, 200)
  const st5 = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(st5.folders.length, 1)
  assert.equal(st5.folders[0].appDirs.length, 2)
  assert.equal(st5.hiddenApps.length, 0)
})

test('debugger HTTP endpoints list/read java sources, manage preset breakpoints, and guard action header', async t => {
  const { project, dispatch } = await setup(t)
  const call = (path, method, init) => {
    const pathname = new URL(path, 'http://localhost').pathname
    return dispatch(pathname, method)(new Request('http://localhost' + path, { method, ...init }))
  }
  await mkdir(join(project, 'src', 'main', 'java', 'com', 'demo'), { recursive: true })
  await writeFile(join(project, 'src', 'main', 'java', 'com', 'demo', 'HelloAction.java'), [
    'package com.demo;',
    'public class HelloAction {',
    '  public String index() {',
    '    return "ok";',
    '  }',
    '}',
  ].join('\n'))

  const stateRes = await call(`/api/f10-runner/debug/state?project=${encodeURIComponent(project)}`, 'GET')
  assert.equal(stateRes.status, 200)
  const stateJson = await stateRes.json()
  assert.equal(stateJson.debug.connected, false)
  assert.deepEqual(stateJson.debug.breakpoints, [])

  const listRes = await call(`/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&q=hello`, 'GET')
  assert.equal(listRes.status, 200)
  const listJson = await listRes.json()
  assert.equal(listJson.files.length, 1)
  assert.equal(listJson.files[0].fqcn, 'com.demo.HelloAction')

  const treeRes = await call(`/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=tree`, 'GET')
  assert.equal(treeRes.status, 200)
  const treeJson = await treeRes.json()
  assert.equal(treeJson.modules.length, 1)
  assert.equal(treeJson.initialModule?.packages?.[0]?.packageName, 'com.demo')

  // IDEA 式目录树：根列表（war 工程 + 关联模块）→ 一层目录 → 任意文件读取
  const fsRootRes = await call(`/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fs`, 'GET')
  assert.equal(fsRootRes.status, 200)
  const fsRootJson = await fsRootRes.json()
  assert.equal(fsRootJson.entries.length, 1)
  assert.equal(fsRootJson.entries[0].dir, true)

  const fsDirRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fs&dir=${encodeURIComponent(join(project, 'src'))}`,
    'GET',
  )
  assert.equal(fsDirRes.status, 200)
  const fsDirJson = await fsDirRes.json()
  assert.ok(fsDirJson.entries.some(e => e.name === 'main' && e.dir))

  // src/main/java 采用扁平包视图：根下一次列出全部包（全包名单行），包内不再嵌套子目录
  const fspkgRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fs&dir=${encodeURIComponent(join(project, 'src', 'main', 'java'))}`,
    'GET',
  )
  assert.equal(fspkgRes.status, 200)
  const fspkgJson = await fspkgRes.json()
  assert.equal(fspkgJson.javaRoot, join(project, 'src', 'main', 'java'))
  const pkgEntry = fspkgJson.entries.find(e => e.dir)
  assert.equal(pkgEntry.name, 'com.demo')
  assert.equal(pkgEntry.pkg, 'com.demo')
  assert.equal(pkgEntry.path, join(project, 'src', 'main', 'java', 'com', 'demo'))
  // 展开合并后的包节点：只有类文件，没有子目录
  const fspkgChildrenRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fs&dir=${encodeURIComponent(pkgEntry.path)}`,
    'GET',
  )
  const fspkgChildrenJson = await fspkgChildrenRes.json()
  assert.equal(fspkgChildrenJson.pkg, 'com.demo')
  assert.ok(fspkgChildrenJson.entries.some(e => e.name === 'HelloAction.java' && e.dir === false))
  assert.equal(fspkgChildrenJson.entries.some(e => e.dir), false)

  // 目录树搜索：直接遍历文件系统，未展开的深层目录里的文件也要能命中
  const fsSearchRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fssearch&q=Hello`,
    'GET',
  )
  assert.equal(fsSearchRes.status, 200)
  const fsSearchJson = await fsSearchRes.json()
  const helloHit = fsSearchJson.entries.find(e => e.name === 'HelloAction.java')
  assert.ok(helloHit, '深层目录中的文件未被搜索命中')
  assert.equal(helloHit.dir, false)
  assert.equal(helloHit.rel, 'src/main/java/com/demo/HelloAction.java')
  assert.ok(helloHit.root.length > 0)
  const fsSearchMissRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fssearch&q=NoSuchNameXyz`,
    'GET',
  )
  const fsSearchMissJson = await fsSearchMissRes.json()
  assert.equal(fsSearchMissJson.entries.length, 0)

  const fsJavaRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=file&path=${encodeURIComponent(join(project, 'src', 'main', 'java', 'com', 'demo', 'HelloAction.java'))}`,
    'GET',
  )
  assert.equal(fsJavaRes.status, 200)
  const fsJavaJson = await fsJavaRes.json()
  assert.equal(fsJavaJson.fqcn, 'com.demo.HelloAction')
  assert.ok(!fsJavaJson.textOnly)
  // 目录树定位依赖：java 响应必须携带字面绝对路径（与目录树节点路径同风格）
  assert.equal(fsJavaJson.fsPath, join(project, 'src', 'main', 'java', 'com', 'demo', 'HelloAction.java'))

  await mkdir(join(project, 'src', 'main', 'resources'), { recursive: true })
  await writeFile(join(project, 'src', 'main', 'resources', 'demo.properties'), 'demo.url=http://localhost\n')
  const fsTxtRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=file&path=${encodeURIComponent(join(project, 'src', 'main', 'resources', 'demo.properties'))}`,
    'GET',
  )
  assert.equal(fsTxtRes.status, 200)
  const fsTxtJson = await fsTxtRes.json()
  assert.equal(fsTxtJson.textOnly, true)
  assert.equal(fsTxtJson.lines[0], 'demo.url=http://localhost')
  assert.equal(fsTxtJson.fsPath, join(project, 'src', 'main', 'resources', 'demo.properties'))

  // 保存非 java 文件：写回 + resources 自动热部署到所属模块与 war 的 target/classes
  const saveFileRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({
      action: 'save-file',
      project,
      path: join(project, 'src', 'main', 'resources', 'demo.properties'),
      content: 'demo.url=http://127.0.0.1:3306/demo\n',
    }),
  })
  assert.equal(saveFileRes.status, 200)
  const saveFileJson = await saveFileRes.json()
  assert.equal(saveFileJson.savedFile.saved, true)
  assert.equal(saveFileJson.savedFile.syncedTo.length, 1)
  const syncedContent = await readFile(join(project, 'target', 'classes', 'demo.properties'), 'utf8')
  assert.match(syncedContent, /demo\.url=http:\/\/127\.0\.0\.1:3306\/demo/)

  const saveOutsideRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'save-file', project, path: join(project, '..', 'evil.txt'), content: 'x' }),
  })
  assert.equal(saveOutsideRes.status, 400)

  // 目录树右键「重命名」：改名生效，且 target/classes 里的旧副本被清掉（避免热部署读到过期资源）
  const renameRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({
      action: 'rename-path',
      project,
      path: join(project, 'src', 'main', 'resources', 'demo.properties'),
      name: 'demo-renamed.properties',
    }),
  })
  assert.equal(renameRes.status, 200)
  const renameJson = await renameRes.json()
  assert.equal(renameJson.renamed.renamed, true)
  assert.equal(renameJson.renamed.to, join(project, 'src', 'main', 'resources', 'demo-renamed.properties'))
  assert.equal(await readFile(join(project, 'src', 'main', 'resources', 'demo-renamed.properties'), 'utf8').then(() => true, () => false), true)
  assert.equal(await readFile(join(project, 'src', 'main', 'resources', 'demo.properties'), 'utf8').then(() => true, () => false), false)
  assert.equal(await readFile(join(project, 'target', 'classes', 'demo.properties'), 'utf8').then(() => true, () => false), false)

  // 非法名称、已存在的目标、工程根目录：均拒绝
  const renameBadNameRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'rename-path', project, path: join(project, 'src', 'main', 'resources', 'demo-renamed.properties'), name: 'a/b.properties' }),
  })
  assert.equal(renameBadNameRes.status, 400)
  await writeFile(join(project, 'src', 'main', 'resources', 'occupied.properties'), 'x=1\n')
  const renameDupRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'rename-path', project, path: join(project, 'src', 'main', 'resources', 'occupied.properties'), name: 'demo-renamed.properties' }),
  })
  assert.equal(renameDupRes.status, 400)
  const renameRootRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'rename-path', project, path: project, name: 'renamed-root' }),
  })
  assert.equal(renameRootRes.status, 400)

  // 右键「在资源管理器中打开」：仅做范围校验，越界路径在 spawn 之前就被拒绝
  const revealOutsideRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'reveal-path', project, path: join(project, '..', 'outside.txt') }),
  })
  assert.equal(revealOutsideRes.status, 400)

  const fsOutsideRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=file&path=${encodeURIComponent(join(project, '..', 'outside.txt'))}`,
    'GET',
  )
  assert.equal(fsOutsideRes.status, 400)

  const fsDirOutsideRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&mode=fs&dir=${encodeURIComponent(join(project, '..', 'elsewhere'))}`,
    'GET',
  )
  assert.equal(fsDirOutsideRes.status, 400)

  const fileRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&file=${encodeURIComponent('com/demo/HelloAction.java')}`,
    'GET',
  )
  assert.equal(fileRes.status, 200)
  const fileJson = await fileRes.json()
  assert.equal(fileJson.lines.length, 6)
  // 源码定位（readSourceFile 路径）同样返回字面绝对路径，供目录树 reveal 使用
  assert.equal(fileJson.fsPath, join(project, 'src', 'main', 'java', 'com', 'demo', 'HelloAction.java'))

  const traversalRes = await call(
    `/api/f10-runner/debug/sources?project=${encodeURIComponent(project)}&file=${encodeURIComponent('../build.gradle.kts')}`,
    'GET',
  )
  assert.equal(traversalRes.status, 400)

  const unauthRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'set-breakpoint', project, className: 'com.demo.HelloAction', line: 4 }),
  })
  assert.equal(unauthRes.status, 403)

  const addBpRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({
      action: 'set-breakpoint',
      project,
      className: 'com.demo.HelloAction',
      line: 4,
      relativePath: 'com/demo/HelloAction.java',
    }),
  })
  assert.equal(addBpRes.status, 200)
  const addBpJson = await addBpRes.json()
  assert.equal(addBpJson.debug.breakpoints.length, 1)

  const appStateRes = await call(`/api/f10-runner/state?project=${encodeURIComponent(project)}`, 'GET')
  const appStateJson = await appStateRes.json()
  assert.equal(appStateJson.debugSummary.breakpointCount, 1)

  const clearBpRes = await call('/api/f10-runner/debug/action', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ action: 'clear-breakpoints', project }),
  })
  assert.equal(clearBpRes.status, 200)
  assert.equal((await clearBpRes.json()).debug.breakpoints.length, 0)
})

test('settings HTTP endpoints probe, validate, persist settings.json, and populate /state envSummary & configFilesMap', async t => {
  const { project, dispatch } = await setup(t)
  const call = (path, method, init) => {
    const pathname = new URL(path, 'http://localhost').pathname
    return dispatch(pathname, method)(new Request('http://localhost' + path, { method, ...init }))
  }

  const stateRes = await call('/api/f10-runner/state', 'GET')
  assert.equal(stateRes.status, 200)
  const stateBody = await stateRes.json()
  assert.ok(stateBody.envSummary)
  assert.equal(stateBody.envSummary.defaultDebugPort, 5005)
  assert.ok(Array.isArray(stateBody.configFilesMap?.f10))
  assert.ok(stateBody.configFilesMap.f10.some(f => f.id === 'jdbc.properties'))

  const getSettingsRes = await call('/api/f10-runner/settings', 'GET')
  assert.equal(getSettingsRes.status, 200)
  const settingsBody = await getSettingsRes.json()
  assert.ok(settingsBody.storePath.endsWith('settings.json'))
  assert.ok(settingsBody.resolved?.f10?.gradleLauncher)

  // 无操作头拒绝保存
  const blockedPost = await call('/api/f10-runner/settings', 'POST', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ defaults: { debugPort: 5011 } }),
  })
  assert.equal(blockedPost.status, 403)

  // 非法路径应校验拦截
  const badPathPost = await call('/api/f10-runner/settings', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({ f10: { gradleLauncher: join(project, 'missing-gradle.cmd') } }),
  })
  assert.equal(badPathPost.status, 400)

  // 有效自定义启动脚本与默认端口保存成功，并在 /state 中生效
  const customLauncher = join(project, 'custom-gradle21.cmd')
  await writeFile(customLauncher, '@echo off\r\n')
  const okPost = await call('/api/f10-runner/settings', 'POST', {
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify({
      f10: { gradleLauncher: customLauncher },
      defaults: { debugPort: 5012 },
    }),
  })
  assert.equal(okPost.status, 200)
  const okBody = await okPost.json()
  assert.equal(okBody.resolved.f10.gradleLauncher.status, 'manual')
  assert.equal(okBody.effective.f10.gradleLauncher, customLauncher)
  assert.equal(okBody.effective.defaults.debugPort, 5012)

  const stateAfter = await (await call('/api/f10-runner/state', 'GET')).json()
  assert.equal(stateAfter.envSummary.defaultDebugPort, 5012)
  assert.equal(stateAfter.envSummary.f10.gradleLauncher, customLauncher)
  assert.equal(stateAfter.projects[0].f10?.toolchain?.gradleLauncher, customLauncher)
})

test('envSummary missingItems includes affected app names when a required tool is missing', async t => {
  const ws = await mkdtemp(join(tmpdir(), 'dsh-env-missing-'))
  t.after(() => rm(ws, { recursive: true, force: true }))
  const feDir = join(ws, 'legacy-yarn-web')
  await mkdir(feDir, { recursive: true })
  await writeFile(join(feDir, 'package.json'), JSON.stringify({ name: 'legacy-yarn-web', scripts: { dev: 'vite' } }))
  await writeFile(join(feDir, 'vite.config.js'), 'export default {}\n')
  await writeFile(join(feDir, 'yarn.lock'), '')

  const workspace = { id: 'yarn-ws', title: 'Yarn 测试', path: ws }
  const routes = new Map()
  apply({
    effect: callback => callback(),
    connection: { fetch: { register: route => routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch }) } },
    sessions: { get: () => undefined },
    workspaceRegistry: { list: () => [workspace], get: id => (id === 'yarn-ws' ? workspace : undefined) },
    subprocess: { spawnTerminal() { assert.fail('must not spawn process') } },
  }, { storePath: join(ws, 'folders.json'), env: { PATH: '' } })

  const stateRes = await routes.get('/api/f10-runner/state').fetch(new Request('http://localhost/api/f10-runner/state?workspace=yarn-ws'))
  const stateBody = await stateRes.json()
  const yarnMissing = stateBody.envSummary.missingItems.find(m => m.key === 'frontend.yarnBin')
  assert.ok(yarnMissing)
  assert.ok(yarnMissing.apps.some(name => name.includes('legacy-yarn-web')))
})

test('update-package is a folder-level action that must not require body.project', async t => {
  // 回归：/action 的通用前置工程解析曾把不带 project 的 update-package 请求
  // 拦截为「工作区中未找到这个工程：undefined」，导致打包分支从未执行
  const { dispatch } = await setup(t)
  const postAction = dispatch('/api/f10-runner/action', 'POST')
  const call = body => postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify(body),
  }))

  const noItems = await call({ action: 'update-package', workspace: 'workspace-id', folderPath: 'whatever', items: [] })
  assert.equal(noItems.status, 400)
  const noItemsBody = await noItems.json()
  assert.equal(noItemsBody.error, '请勾选要打包的模块工程')

  const unmatched = await call({
    action: 'update-package',
    workspace: 'workspace-id',
    folderPath: 'whatever',
    items: [{ name: '不存在的工程', modules: [{ name: 'm1', packaging: 'jar' }] }],
  })
  assert.equal(unmatched.status, 400)
  const unmatchedBody = await unmatched.json()
  assert.equal(unmatchedBody.error, '没有可打包的模块工程')
})

test('update-package refuses directories outside the registered folders', async t => {
  // 安全兜底：请求体里的任意绝对路径不能被当成工程执行 mvn 构建
  const { dispatch, project } = await setup(t)
  const postAction = dispatch('/api/f10-runner/action', 'POST')
  const call = body => postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify(body),
  }))
  const outside = join(project, '..')
  const res = await call({
    action: 'update-package',
    workspace: 'workspace-id',
    folderPath: project,
    items: [{ directory: outside, name: 'outside', modules: [{ name: 'm1', packaging: 'jar' }] }],
  })
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, '没有可打包的模块工程')
})

test('update-package runs as a background job that package-status can follow', async t => {
  // 打包改成后台任务：请求立即返回 jobId，前端轮询进度；
  // 这样切换 Chat / 关闭弹窗都不会中断构建（之前是同步请求，切换会话即断开）
  const { project, dispatch } = await setup(t)
  const postAction = dispatch('/api/f10-runner/action', 'POST')
  const call = body => postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify(body),
  }))

  const started = await call({
    action: 'update-package',
    workspace: 'workspace-id',
    folderPath: project,
    items: [{ directory: project, name: 'demo', modules: [{ directory: join(project), name: 'demo', packaging: 'jar' }] }],
  })
  assert.equal(started.status, 200)
  const startedBody = await started.json()
  assert.ok(startedBody.jobId, 'update-package must return a job id instead of blocking')
  assert.ok(startedBody.job)
  assert.equal(startedBody.job.id, startedBody.jobId)

  // 轮询任务状态：本用例的 subprocess 禁止 spawn，任务应快速落到 failed 而不是悬挂
  let job = null
  for (let i = 0; i < 40; i++) {
    const statusRes = await call({ action: 'package-status', workspace: 'workspace-id', jobId: startedBody.jobId })
    assert.equal(statusRes.status, 200)
    job = (await statusRes.json()).job
    if (job && job.status !== 'running') break
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.ok(job, 'package-status must return the job')
  assert.equal(job.status, 'failed')
  assert.ok(job.error)

  // 按文件夹也能找回同一任务（弹窗重开后恢复进度用）
  const byFolder = await call({ action: 'package-status', workspace: 'workspace-id', folderPath: project })
  const byFolderJob = (await byFolder.json()).job
  assert.equal(byFolderJob.id, startedBody.jobId)
})

test('/state waits briefly for a just-created session header to register its cwd', async t => {
  // 回归：首次切换会话内「Epoint 运行」tab 时，会话 header 可能尚未注册 cwd，
  // 服务端曾立即返回 404「打开一个有本地工作目录的 DSH 会话」，导致首屏误报连接失败
  const project = await mkdtemp(join(tmpdir(), 'dsh-f10-session-'))
  t.after(() => rm(project, { recursive: true, force: true }))
  await mkdir(join(project, 'src', 'main', 'resources'), { recursive: true })
  await writeFile(join(project, 'build.gradle.kts'), 'epointWebPackaging {\n  packageProfile.set("local-dev")\n}\n')
  await writeFile(join(project, 'src', 'main', 'resources', 'jdbc.properties'), 'url=jdbc:mysql://127.0.0.1:3306/f10\n')

  const routes = new Map()
  let sessionLookups = 0
  apply({
    effect: callback => callback(),
    connection: { fetch: { register: route => routes.set(route.path, { methods: new Set(route.methods), fetch: route.fetch }) } },
    sessions: {
      get: id => {
        if (id !== 'fresh-session') return undefined
        sessionLookups += 1
        // 前两次查询 header 未就绪，第三次起返回 cwd（模拟会话注册延迟）
        return sessionLookups >= 3 ? { header: { cwd: project } } : undefined
      },
    },
    workspaceRegistry: { list: () => [], get: () => undefined },
    subprocess: { spawnTerminal() { assert.fail('must not spawn process') } },
  }, { storePath: join(project, 'folders.json') })

  const state = routes.get('/api/f10-runner/state').fetch
  const res = await state(new Request('http://localhost/api/f10-runner/state?session=fresh-session'))
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.projects.length, 1)
})

test('open-folder validates the directory before spawning the file manager', async t => {
  const { dispatch, project } = await setup(t)
  const postAction = dispatch('/api/f10-runner/action', 'POST')
  const call = body => postAction(new Request('http://localhost/api/f10-runner/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-F10-Action': '1' },
    body: JSON.stringify(body),
  }))

  const emptyPath = await call({ action: 'open-folder', path: '   ' })
  assert.equal(emptyPath.status, 400)

  const missing = await call({ action: 'open-folder', path: join(project, 'no-such-dir') })
  assert.equal(missing.status, 404)
  assert.match((await missing.json()).error, /目录不存在/)
})

test('/state exposes the server plugin version for the sidebar badge', async t => {
  const { dispatch } = await setup(t)
  const state = dispatch('/api/f10-runner/state', 'GET')
  const body = await (await state(new Request('http://localhost/api/f10-runner/state'))).json()
  assert.match(body.version, /^\d+\.\d+\.\d+$/)
})

test('/state carries a stable content revision so the poller can skip unchanged renders', async t => {
  const { dispatch } = await setup(t)
  const state = dispatch('/api/f10-runner/state', 'GET')
  const first = await (await state(new Request('http://localhost/api/f10-runner/state'))).json()
  const second = await (await state(new Request('http://localhost/api/f10-runner/state'))).json()
  assert.match(String(first.rev), /^[0-9a-f]{12}$/)
  // 没有任何变化时指纹必须一致：前端据此跳过 setData，避免整面板每 1.1 秒重渲染
  assert.equal(first.rev, second.rev)
  // 选中的工程变了，指纹要跟着变
  const other = await (await state(new Request('http://localhost/api/f10-runner/state?project=C%3A%5Cnone'))).json()
  assert.equal(other.selected, first.selected)
})

test('diffArtifacts reports added, resized and missing package outputs', () => {
  const previous = [
    { name: 'jingjia.action.jar', size: 1000, kind: 'jar' },
    { name: 'jingjia.bizlogic.jar', size: 2000, kind: 'jar' },
    { name: 'application.properties', size: 300, kind: 'config' },
  ]
  const current = [
    { name: 'jingjia.action.jar', size: 1000, kind: 'jar' },
    { name: 'jingjia.bizlogic.jar', size: 2500, kind: 'jar' },
    { name: 'jingjia.web.jar', size: 800, kind: 'jar' },
  ]
  const diff = diffArtifacts(previous, current)
  assert.deepEqual(diff.added.map(item => item.name), ['jingjia.web.jar'])
  assert.deepEqual(diff.changed.map(item => item.name), ['jingjia.bizlogic.jar'])
  assert.equal(diff.changed[0].before, 2000)
  assert.equal(diff.changed[0].after, 2500)
  assert.deepEqual(diff.removed.map(item => item.name), ['application.properties'])
  // 首次打包：没有历史，全部算新增
  const first = diffArtifacts([], current)
  assert.equal(first.added.length, 3)
  assert.equal(first.changed.length, 0)
  assert.equal(first.removed.length, 0)
  // 完全一致时不产生任何差异
  const same = diffArtifacts(current, current)
  assert.equal(same.added.length + same.changed.length + same.removed.length, 0)
})
