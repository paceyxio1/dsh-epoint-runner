import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import {
  getConfigFilesForFramework,
  readConfigFile,
  readStructuredConfig,
  saveStructuredConfig,
  testJdbcConnection,
  writeConfigFile,
} from './config.js'
import { computeFolderGroups, discoverProjects, inspectProject } from './project.js'
import { createRunner, inspectPortUsage, killPortProcess } from './runner.js'
import { createSettingsStore } from './settings.js'
import { registerEpointTools } from './tools.js'
import { createUpdateChecker } from './update.js'
import {
  createDebuggerManager,
  findSourceForLocation,
  listFsDir,
  listRecentFiles,
  listSourceFiles,
  listSourceTree,
  readProjectFile,
  readSourceFile,
  renameProjectPath,
  resolveProjectPath,
  saveProjectFile,
  searchFsEntries,
  writeSourceFile,
} from './debugger.js'

export const name = '@local/dsh-f10-runner'
export const inject = ['connection', 'sessions', 'subprocess', 'workspaceRegistry', 'tools']

const API = '/api/f10-runner'
// 工程扫描缓存：前端轮询时不再每 30 秒递归重扫整个工作区（逐目录 realpath + 读 pom.xml）。
// 显式「刷新」按钮和保存类操作会强制失效，所以这里的 TTL 只是兜底。
const CACHE_TTL_MS = 60_000
// 服务端插件版本：随 /state 下发，客户端面板侧栏显示，便于确认运行中的 server 代码版本
const PLUGIN_VERSION = createRequire(import.meta.url)('./package.json').version

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function normDirKey(dirPath) {
  return String(dirPath || '').trim().replace(/[\\/]+$/, '').toLowerCase()
}

/**
 * 分组用的 scopeRoot：统一成 realpath 长路径。
 * 扫描结果里的工程目录是 realpath 后的长路径，若工作区/自定义目录传入的是 8.3 短路径
 * （例如 Windows 的 `C:\Users\ADMINI~1\...`），relative() 会失败导致容器分组判定为 false。
 */
async function scopeRootOf(dirPath) {
  return realpath(dirPath).catch(() => dirPath)
}

/**
 * 对比两次打包产物：新增 / 大小变化 / 缺失，避免「以为打了但没打进去」。
 * @param previous - 上次产物列表 [{ name, size, kind }]
 * @param current - 本次产物列表
 * @returns { added, changed, removed }
 */
export function diffArtifacts(previous, current) {
  const before = new Map((previous || []).map(item => [item.name, item]))
  const seen = new Set()
  const added = []
  const changed = []
  for (const item of current || []) {
    seen.add(item.name)
    const old = before.get(item.name)
    if (!old) {
      added.push({ name: item.name, size: item.size || 0, kind: item.kind || 'jar' })
    } else if (Number(old.size) !== Number(item.size)) {
      changed.push({ name: item.name, kind: item.kind || 'jar', before: Number(old.size) || 0, after: Number(item.size) || 0 })
    }
  }
  const removed = (previous || [])
    .filter(item => !seen.has(item.name))
    .map(item => ({ name: item.name, size: item.size || 0, kind: item.kind || 'jar' }))
  return { added, changed, removed }
}

function uniquePaths(list) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(list) ? list : []) {
    if (typeof item !== 'string') continue
    const clean = item.trim().replace(/[\\/]+$/, '')
    const key = normDirKey(clean)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

export function apply(ctx, options = {}) {
  const projectCache = new Map()
  // 同一工作区的并发扫描去重：缓存过期后只触发一次扫描，避免轮询并发全量重扫
  const inflightScans = new Map()
  const storeFile = options.storePath || process.env.DSH_F10_RUNNER_STORE || join(homedir(), '.dsh-f10-runner', 'folders.json')
  const settingsFile = options.settingsPath || process.env.DSH_F10_RUNNER_SETTINGS || join(dirname(storeFile), 'settings.json')
  const settingsStore = createSettingsStore({ filePath: settingsFile, env: options.env || process.env })
  const getEnvironment = () => settingsStore.inspect()
  const runner = createRunner({
    spawnTerminal: spec => ctx.subprocess.spawnTerminal(spec),
    getEnvironment,
  })
  const debuggerManager = createDebuggerManager({ getEnvironment })
  const getUpdate = createUpdateChecker({ fetchFn: options.fetchRelease })
  let folderStoreCache = null

  ctx.effect(() => () => {
    void debuggerManager.dispose()
    void runner.dispose()
  })

  async function loadFolderStore() {
    if (folderStoreCache) return folderStoreCache
    try {
      const raw = await readFile(storeFile, 'utf8')
      const parsed = JSON.parse(raw)
      folderStoreCache = {
        customFolders: uniquePaths(parsed?.customFolders),
        hiddenFolders: uniquePaths(parsed?.hiddenFolders),
        hiddenApps: uniquePaths(parsed?.hiddenApps),
      }
    } catch {
      folderStoreCache = { customFolders: [], hiddenFolders: [], hiddenApps: [] }
    }
    return folderStoreCache
  }

  async function saveFolderStore(next) {
    const normalized = {
      customFolders: uniquePaths(next?.customFolders),
      hiddenFolders: uniquePaths(next?.hiddenFolders),
      hiddenApps: uniquePaths(next?.hiddenApps),
    }
    folderStoreCache = normalized
    await mkdir(dirname(storeFile), { recursive: true })
    await writeFile(storeFile, JSON.stringify(normalized, null, 2), 'utf8')
    return normalized
  }

  function invalidateCache(projectDirectory) {
    if (!projectDirectory) {
      projectCache.clear()
      return
    }
    const targetKey = normDirKey(projectDirectory)
    for (const [cwd, entry] of projectCache.entries()) {
      if (normDirKey(cwd) === targetKey || entry.projects.some(item => normDirKey(item.directory) === targetKey)) {
        projectCache.delete(cwd)
      }
    }
  }

  async function inspectProjectWithEnv(directory, opts = {}) {
    const envContext = await settingsStore.inspect()
    return inspectProject(directory, { ...opts, envContext })
  }

  function buildEnvSummary(envContext, projects = []) {
    const res = envContext?.resolved || {}
    const eff = envContext?.effective || {}
    // 外部容器关闭时部署式工程改走内嵌 Tomcat 7，不再把「未配置容器目录」当作缺失项提示
    const externalEnabled = eff.f9?.external?.enabled !== false
    const missingMap = new Map()
    const pushMissing = (key, label, message, appName) => {
      let item = missingMap.get(key)
      if (!item) {
        item = { key, label, message, apps: [] }
        missingMap.set(key, item)
      }
      if (appName && !item.apps.includes(appName)) {
        item.apps.push(appName)
      }
    }

    for (const p of projects) {
      const appLabel = p.displayName || p.name
      if (p.framework === 'f10') {
        if (!res.f10?.gradleLauncher?.valid) {
          pushMissing('f10.gradleLauncher', 'F10 Gradle 启动脚本', res.f10?.gradleLauncher?.message || '未探测到 Gradle 启动脚本', appLabel)
        }
        if (!res.f10?.javaHome?.valid) {
          pushMissing('f10.javaHome', 'F10 JDK 21 (调试用)', res.f10?.javaHome?.message || '未探测到 JDK 21 目录', appLabel)
        }
        if (p.frontend) {
          const pm = p.frontend.packageManager || 'pnpm'
          const pmKey = pm + 'Bin'
          if (!res.frontend?.[pmKey]?.valid) {
            pushMissing(`frontend.${pmKey}`, `前端包管理器 (${pm})`, res.frontend?.[pmKey]?.message || `未探测到 ${pm}`, `${appLabel} (${p.frontend.name || 'vue-web'})`)
          }
        }
      } else if (p.framework === 'f9') {
        if (p.runMode === 'deploy' && externalEnabled && !res.f9?.external?.containerHome?.value) {
          pushMissing('f9.external.containerHome', 'F9 部署容器目录（Tomcat / TongWeb）', res.f9?.external?.containerHome?.message || '未配置外部容器目录', appLabel)
        }
        if (!p.maven?.toolchain?.javaHome) {
          pushMissing('f9.javaHome', 'F9 JDK 8', res.f9?.javaHome?.message || '未探测到 JDK 8 目录', appLabel)
        }
        if (!p.maven?.toolchain?.mavenBin) {
          pushMissing('f9.mavenBin', 'F9 Maven (mvn.bat)', res.f9?.mavenBin?.message || '未探测到 Maven 命令', appLabel)
        }
        if (p.frontend) {
          const pm = p.frontend.packageManager || 'pnpm'
          const pmKey = pm + 'Bin'
          if (!res.frontend?.[pmKey]?.valid) {
            pushMissing(`frontend.${pmKey}`, `前端包管理器 (${pm})`, res.frontend?.[pmKey]?.message || `未探测到 ${pm}`, `${appLabel} (${p.frontend.name || 'vue-web'})`)
          }
        }
      } else if (p.framework === 'frontend') {
        const pm = p.web?.packageManager || 'pnpm'
        const pmKey = pm + 'Bin'
        if (!res.frontend?.[pmKey]?.valid) {
          pushMissing(`frontend.${pmKey}`, `前端包管理器 (${pm})`, res.frontend?.[pmKey]?.message || `未探测到 ${pm}`, appLabel)
        }
      }
    }

    const missingItems = [...missingMap.values()]
    return {
      defaultDebugPort: eff.defaults?.debugPort || 5005,
      f10: {
        gradleOk: Boolean(res.f10?.gradleLauncher?.valid),
        javaOk: Boolean(res.f10?.javaHome?.valid),
        gradleLauncher: eff.f10?.gradleLauncher || '',
        javaHome: eff.f10?.javaHome || '',
      },
      f9: {
        javaOk: Boolean(res.f9?.javaHome?.valid),
        mavenOk: Boolean(res.f9?.mavenBin?.valid),
      },
      frontend: {
        pnpmOk: Boolean(res.frontend?.pnpmBin?.valid),
        npmOk: Boolean(res.frontend?.npmBin?.valid),
        yarnOk: Boolean(res.frontend?.yarnBin?.valid),
      },
      relevantMissingCount: missingItems.length,
      missingItems,
    }
  }

  async function getWorkspaceProjects(cwd, forceRefresh = false, ttlMs = CACHE_TTL_MS) {
    const now = Date.now()
    const cached = projectCache.get(cwd)
    // ttlMs = 0 表示「仅手动刷新」：一直用缓存，直到用户点刷新或保存类操作让它失效
    const expired = ttlMs > 0 && cached && now - cached.scannedAt >= ttlMs
    if (!forceRefresh && cached && !expired) {
      return cached.projects
    }
    let inflight = inflightScans.get(cwd)
    if (!inflight) {
      inflight = (async () => {
        const envContext = await settingsStore.inspect({ forceRefresh })
        const projects = await discoverProjects(cwd, { envContext })
        projectCache.set(cwd, { projects, scannedAt: Date.now() })
        return projects
      })().finally(() => inflightScans.delete(cwd))
      inflightScans.set(cwd, inflight)
    }
    if (!forceRefresh && cached) {
      // 缓存已过期但重扫尚未完成：先返回上次完整结果，避免暴露扫描中间态
      return cached.projects
    }
    return inflight
  }

  function isProjectActive(project) {
    if (runner.status(project.directory).active) return true
    if (project.frontend && runner.statusFrontend(project.directory).active) return true
    return false
  }

  function annotateGroupMetadata(items, scopeRoot, fallbackTitle, folderSource) {
    const { byDir } = computeFolderGroups(items, scopeRoot, fallbackTitle)
    return items.map(item => {
      const meta = byDir.get(item.directory)
      const groupName = meta?.groupName || fallbackTitle || basename(scopeRoot || dirname(item.directory)) || item.name
      const groupPath = meta?.groupPath || scopeRoot || dirname(item.directory)
      return {
        ...item,
        workspaceRoot: item.workspaceRoot || scopeRoot,
        groupName,
        groupPath,
        subPath: meta?.subPath || '',
        folderSource,
      }
    })
  }

  function enrichAndGroupProjects(allItems, { hiddenSet = new Set(), hiddenAppSet = new Set(), respectHidden = true } = {}) {
    const groupMap = new Map()
    for (const item of allItems) {
      const gPath = item.groupPath || item.workspaceRoot || dirname(item.directory)
      const gKey = normDirKey(gPath)
      let group = groupMap.get(gKey)
      if (!group) {
        group = {
          id: gPath,
          name: item.groupName || basename(gPath) || item.name,
          path: gPath,
          source: item.folderSource === 'custom' ? 'custom' : 'scanned',
          apps: [],
        }
        groupMap.set(gKey, group)
      } else if (item.folderSource === 'custom') {
        group.source = 'custom'
      }
      group.apps.push(item)
    }

    const visibleProjects = []
    const folders = []
    const hiddenFolders = []
    const hiddenApps = []

    for (const [gKey, group] of groupMap.entries()) {
      const groupActiveCount = group.apps.filter(isProjectActive).length
      if (respectHidden && hiddenSet.has(gKey) && groupActiveCount === 0) {
        hiddenFolders.push({
          path: group.path,
          name: group.name,
          appCount: group.apps.length,
        })
        continue
      }

      const visibleGroupApps = []
      for (const app of group.apps) {
        if (respectHidden && hiddenAppSet.has(normDirKey(app.directory)) && !isProjectActive(app)) {
          hiddenApps.push({
            path: app.directory,
            name: app.name,
            subPath: app.subPath || '',
            groupName: group.name,
            groupPath: group.path,
            framework: app.framework,
            port: app.port ?? null,
          })
          continue
        }
        visibleGroupApps.push(app)
      }

      if (!visibleGroupApps.length) continue

      // 计算组内前端的代理一致性与匹配后端端口
      const backends = visibleGroupApps.filter(a => a.framework !== 'frontend' && a.port)
      const events = []
      const enrichedApps = visibleGroupApps.map(app => {
        const rt = runner.status(app.directory)
        for (const ev of rt.recentEvents || []) {
          events.push({ ...ev, appDir: app.directory, appName: app.name, framework: app.framework })
        }
        if (app.framework !== 'frontend' || !app.web) return app

        let matchedBackend = null
        if (backends.length === 1) {
          matchedBackend = backends[0]
        } else if (backends.length > 1 && app.web.backendServerUrl) {
          matchedBackend = backends.find(b => app.web.backendServerUrl.includes(':' + b.port))
            || backends.find(b => b.contextPath && b.contextPath !== '/' && app.web.backendServerUrl.includes(b.contextPath.replace(/\/+$/, '')))
            || null
        }
        const matchedPort = matchedBackend?.port || null
        const proxyMismatch = Boolean(
          app.web.backendServerUrl && matchedPort
          && app.web.backendServerUrl.replace(/\/+$/, '') !== 'http://localhost:' + matchedPort,
        )
        return {
          ...app,
          web: {
            ...app.web,
            matchedBackendPort: matchedPort,
            proxyMismatch,
          },
        }
      })

      events.sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
      visibleProjects.push(...enrichedApps)
      folders.push({
        id: group.path,
        name: group.name,
        path: group.path,
        source: group.source,
        appDirs: enrichedApps.map(a => a.directory),
        activeCount: visibleGroupApps.filter(isProjectActive).length,
        events: events.slice(0, 20),
      })
    }

    return { projects: visibleProjects, folders, hiddenFolders, hiddenApps }
  }

  async function resolveScopedProjects(session, workspace, forceRefresh = false, ttlMs = CACHE_TTL_MS) {
    if (typeof session === 'string' && session) {
      // 会话刚创建/首次挂载面板时 header 可能尚未注册：短暂等待重试，避免首屏误报"无工作目录"
      let cwd = ctx.sessions.get(session)?.header?.cwd
      for (let attempt = 0; !cwd && attempt < 5; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 120))
        cwd = ctx.sessions.get(session)?.header?.cwd
      }
      if (!cwd) return { error: '打开一个有本地工作目录的 DSH 会话。', status: 404 }
      const rawProjects = await getWorkspaceProjects(cwd, forceRefresh)
      const annotated = annotateGroupMetadata(
        rawProjects.map(item => ({ ...item, workspaceId: '', workspaceTitle: '' })),
        cwd,
        basename(cwd),
        'scanned',
      )
      const grouped = enrichAndGroupProjects(annotated, { respectHidden: false })
      return { workspaces: [], ...grouped }
    }

    const store = await loadFolderStore()
    const hiddenSet = new Set(store.hiddenFolders.map(normDirKey))
    const hiddenAppSet = new Set(store.hiddenApps.map(normDirKey))
    const workspaces = ctx.workspaceRegistry.list().map(item => ({
      id: item.id, title: item.title, path: item.path,
    }))

    if (typeof workspace === 'string' && workspace) {
      const target = ctx.workspaceRegistry.get(workspace)
      if (!target?.path) return { error: '工作区没有本地目录', status: 404 }
      const rawProjects = await getWorkspaceProjects(target.path, forceRefresh, ttlMs)
      const annotated = annotateGroupMetadata(
        rawProjects.map(item => ({ ...item, workspaceId: target.id, workspaceTitle: target.title })),
        await scopeRootOf(target.path),
        target.title,
        'scanned',
      )
      const grouped = enrichAndGroupProjects(annotated, { hiddenSet, hiddenAppSet, respectHidden: true })
      return { workspaces, ...grouped }
    }

    const wsGroups = await Promise.all(workspaces.map(async item => {
      if (!item.path) return []
      const list = await getWorkspaceProjects(item.path, forceRefresh, ttlMs).catch(() => [])
      return annotateGroupMetadata(
        list.map(project => ({ ...project, workspaceId: item.id, workspaceTitle: item.title })),
        await scopeRootOf(item.path),
        item.title,
        'scanned',
      )
    }))

    const customGroups = await Promise.all(store.customFolders.map(async dir => {
      const list = await getWorkspaceProjects(dir, forceRefresh, ttlMs).catch(() => [])
      return annotateGroupMetadata(
        list.map(project => ({ ...project, workspaceId: '', workspaceTitle: basename(dir) })),
        await scopeRootOf(dir),
        basename(dir),
        'custom',
      )
    }))

    const byDir = new Map()
    for (const list of [...customGroups, ...wsGroups]) {
      for (const project of list) {
        if (!byDir.has(project.directory)) byDir.set(project.directory, project)
      }
    }

    for (const active of runner.list()) {
      if (active.active && !byDir.has(active.directory)) {
        const recovered = await inspectProjectWithEnv(active.directory).catch(() => null)
        if (recovered) {
          const parentPath = dirname(recovered.directory)
          byDir.set(recovered.directory, {
            ...recovered,
            workspaceId: '',
            workspaceTitle: '运行中',
            groupName: basename(parentPath) || recovered.name,
            groupPath: parentPath,
            subPath: '',
            folderSource: 'scanned',
          })
        }
      }
    }

    const grouped = enrichAndGroupProjects([...byDir.values()], { hiddenSet, hiddenAppSet, respectHidden: true })
    return { workspaces, ...grouped }
  }

  // ——— 更新打包后台任务：与请求生命周期解耦，切换视图/关闭弹窗都不会中断构建 ———
  const packageJobs = new Map()
  const PACKAGE_JOB_KEEP = 20
  // 各文件夹上次成功打包的产物清单（用于本次打包完成后做 diff）
  const packageArtifactsHistory = new Map()

  function publicPackageJob(job) {
    return {
      id: job.id,
      status: job.status,
      folderPath: job.folderPath,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      results: job.results,
      error: job.error,
      logTail: job.logTail,
      logFile: job.logFile,
      progress: job.progress,
      diff: job.diff || null,
    }
  }

  /** 同一文件夹下最近一次打包任务（用于弹窗重开后恢复进度/结果） */
  function findLatestPackageJob(folderPath) {
    const key = String(folderPath || '').toLowerCase()
    let latest = null
    for (const job of packageJobs.values()) {
      const same = !key || String(job.folderPath || '').toLowerCase() === key
      if (!same) continue
      if (!latest || job.startedAt >= latest.startedAt) latest = job
    }
    return latest
  }

  function startPackageJob({ folderPath, items }) {
    // 同一文件夹已有任务在跑时复用，避免重复点击并行起多个 Maven 构建（会互相抢本地仓库锁）
    const running = [...packageJobs.values()].find(job => job.status === 'running'
      && String(job.folderPath || '').toLowerCase() === String(folderPath || '').toLowerCase())
    if (running) return running
    const job = {
      id: `pkg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      status: 'running',
      folderPath: folderPath || '',
      startedAt: Date.now(),
      finishedAt: 0,
      results: [],
      error: '',
      logTail: [],
      logFile: '',
      progress: { index: 0, total: items.length, project: '' },
    }
    packageJobs.set(job.id, job)
    // 只保留最近的若干个任务，避免长期运行后无限增长
    if (packageJobs.size > PACKAGE_JOB_KEEP) {
      const oldest = [...packageJobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0]
      if (oldest && oldest.status !== 'running') packageJobs.delete(oldest.id)
    }

    void (async () => {
      const collected = []
      try {
        for (let index = 0; index < items.length; index++) {
          const item = items[index]
          job.progress = { index, total: items.length, project: item.project?.name || '' }
          const result = await runner.updatePackage(item.project, {
            modules: item.modules,
            folderPath,
            configs: item.configs,
          })
          job.results.push({ project: item.project?.name || '', ...result })
          if (Array.isArray(result?.artifacts)) collected.push(...result.artifacts)
          if (result?.ok === false) {
            job.status = 'failed'
            job.error = result.error || '打包失败'
            job.logTail = result.logTail || []
            job.logFile = result.logFile || ''
            break
          }
        }
        if (job.status === 'running') job.status = 'done'
      } catch (error) {
        job.status = 'failed'
        job.error = error?.message || String(error)
      } finally {
        job.finishedAt = Date.now()
        job.progress = { index: job.progress.total, total: job.progress.total, project: '' }
        // 打包成功时对比同文件夹上一次的产物，提示新增/变化/缺失，避免漏打包
        if (job.status === 'done' && collected.length) {
          const key = String(job.folderPath || '').toLowerCase()
          const previous = packageArtifactsHistory.get(key)
          job.diff = {
            ...diffArtifacts(previous?.artifacts || [], collected),
            previousAt: previous?.at || 0,
            total: collected.length,
          }
          packageArtifactsHistory.set(key, { at: job.finishedAt, artifacts: collected })
        }
      }
    })()
    return job
  }

  /**
   * /state 的内容指纹：前端轮询时用它判断「这次和上次是否真的不一样」。
   * 没有它的话每次轮询都会 setData 新对象，导致整个面板（工程树/日志/编辑器）每 1.1 秒全量重渲染。
   * 运行日志体积很大，只保留 run.rev（追加日志/记录事件时自增），不参与指纹计算。
   * @param payload - 即将返回的 /state 响应体
   * @returns 12 位内容指纹
   */
  function stateRevision(payload) {
    const slimRuntime = runtime => {
      if (!runtime) return ''
      const { logs, ...rest } = runtime
      return JSON.stringify(rest)
    }
    const parts = [
      payload.version || '',
      payload.selected || '',
      (payload.projects || []).map(item => [
        item.directory,
        item.framework || '',
        item.port ?? '',
        item.url || '',
        item.mainClass || '',
        slimRuntime(item.runtime),
        slimRuntime(item.frontendRuntime),
      ].join('|')).join(';'),
      (payload.mainRuns || []).map(item => `${item.mainClass || ''}:${item.status}:${item.active ? 1 : 0}:${item.rev || 0}`).join(','),
      slimRuntime(payload.frontendRuntime),
      payload.debugSummary?.state || '',
      String((payload.activeRuns || []).length),
      String(payload.envSummary?.relevantMissingCount ?? ''),
      String((payload.folders || []).length),
      String((payload.hiddenFolders || []).length),
      String((payload.hiddenApps || []).length),
    ]
    return createHash('sha1').update(parts.join('~')).digest('hex').slice(0, 12)
  }

  async function findProjectInScope(session, workspace, projectDir) {
    const scope = await resolveScopedProjects(session, workspace, false)
    if (scope.error) return { error: scope.error, status: scope.status }
    // 先精确匹配，再按归一化路径（大小写/斜杠）兜底匹配
    const project = scope.projects.find(item => item.directory === projectDir)
      || scope.projects.find(item => normDirKey(item.directory) === normDirKey(projectDir))
    if (!project) return { error: '工作区中未找到这个工程：' + projectDir, status: 404 }
    return { project }
  }

  function route(path, methods, fetch) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: API + path,
      methods: Array.isArray(methods) ? methods : [methods],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          return await fetch(request)
        } catch (error) {
          const message = error?.message || String(error) || '未知错误'
          // 业务校验错误回 400（原因可回显）；底层系统异常（ENOENT/权限/超时/spawn 失败等）
          // 回 500，前端据此区分「我传错了」和「插件内部出错了」
          const explicitStatus = Number.isInteger(error?.status) ? error.status : 0
          const systemError = /ENOENT|EPERM|EACCES|EISDIR|ENOTDIR|EBUSY|ECONN|ETIMEDOUT|EPIPE|spawn|Cannot read|is not a function|undefined|null/i.test(message)
          const status = explicitStatus || (systemError ? 500 : 400)
          return json({ error: message }, status)
        }
      },
    }))
  }

  route('/update', 'GET', async () => json({ update: await getUpdate() }))

  route('/settings', ['GET', 'POST'], async request => {
    if (request.method === 'GET') {
      const query = new URL(request.url, 'http://localhost').searchParams
      const forceRefresh = query.get('refresh') === '1'
      const inspected = await settingsStore.inspect({ forceRefresh })
      return json({
        storePath: settingsStore.filePath,
        ...inspected,
      })
    }

    if (request.method === 'POST') {
      if (request.headers.get('X-F10-Action') !== '1') return json({ error: '无效的操作请求' }, 403)
      const body = await request.json()
      await settingsStore.save(body || {}, { validate: true })
      invalidateCache()
      const inspected = await settingsStore.inspect({ forceRefresh: true })
      return json({
        storePath: settingsStore.filePath,
        ...inspected,
      })
    }

    return json({ error: '不支持的请求方法' }, 405)
  })

  route('/state', 'GET', async request => {
    const query = new URL(request.url, 'http://localhost').searchParams
    const session = query.get('session')
    const workspace = query.get('workspace')
    const forceRefresh = query.get('refresh') === '1'
    // 自动扫描间隔由前端传入（毫秒，0 = 仅手动刷新）：面板不被使用时不白白扫盘
    const scanParam = Number(query.get('scan'))
    const scanTtl = Number.isFinite(scanParam) && scanParam >= 0
      ? Math.min(scanParam, 30 * 60 * 1000)
      : CACHE_TTL_MS

    const [scope, envContext] = await Promise.all([
      resolveScopedProjects(session, workspace, forceRefresh, scanTtl),
      settingsStore.inspect({ forceRefresh }),
    ])
    if (scope.error) return json({ error: scope.error }, scope.status)

    const requested = query.get('project')
    const selected = scope.projects.find(project => project.directory === requested) ?? scope.projects[0]
    const selectedIsFe = selected?.framework === 'frontend'
    const payload = {
      version: PLUGIN_VERSION,
      workspaces: scope.workspaces,
      folders: scope.folders,
      hiddenFolders: scope.hiddenFolders,
      hiddenApps: scope.hiddenApps || [],
      projects: scope.projects.map(project => ({
        ...project,
        runtime: runner.status(project.directory),
        mainRuns: runner.listMainRuns(project.directory),
        frontendRuntime: project.framework !== 'frontend' && project.frontend
          ? runner.statusFrontend(project.directory) : null,
      })),
      selected: selected?.directory ?? null,
      runtime: selected ? runner.status(selected.directory, true) : null,
      mainRuns: selected && !selectedIsFe ? runner.listMainRuns(selected.directory, true) : [],
      debugSummary: selected && !selectedIsFe ? debuggerManager.summary(selected.directory) : null,
      frontendRuntime: selected && !selectedIsFe && selected.frontend
        ? runner.statusFrontend(selected.directory, true) : null,
      activeRuns: runner.list().filter(item => item.active),
      envSummary: buildEnvSummary(envContext, scope.projects),
      configFilesMap: {
        f10: getConfigFilesForFramework('f10'),
        f9: getConfigFilesForFramework('f9'),
        frontend: getConfigFilesForFramework('frontend'),
      },
    }
    return json({ ...payload, rev: stateRevision(payload) })
  })

  /**
   * 执行一个工程的启动 / 停止 / 重启等「服务操作」。
   * 面板的 POST /action 与 AI 的 epoint_service 工具共用这一份实现，避免两边行为漂移
   * （例如停止时忘记 detach 调试器、restart 没沿用上次参数）。
   * 成功返回 undefined；校验失败抛出带 status=400 的 Error，由路由 / 工具统一转成错误响应。
   */
  async function applyProjectServiceAction(project, body) {
    const fail = (message, status = 400) => {
      const error = new Error(message)
      error.status = status
      return error
    }
    if (process.platform !== 'win32') throw fail('当前启动脚本适用于 Windows')
    const isFirstClassFrontend = project.framework === 'frontend'
    const target = isFirstClassFrontend ? 'frontend' : (body.target === 'frontend' ? 'frontend' : 'backend')

    if (isFirstClassFrontend) {
      if (body.action === 'start') {
        await runner.start(project, { port: body.port })
      } else if (body.action === 'stop') {
        await runner.stop(project.directory)
      } else if (body.action === 'restart') {
        await runner.restart(project, { port: body.port })
      } else if (body.action === 'install') {
        await runner.installFrontendDeps(project)
        invalidateCache(project.directory)
      } else {
        throw fail('不支持的前端操作')
      }
    } else if (target === 'frontend') {
      if (body.action === 'start') {
        await runner.startFrontend(project, { port: body.port })
      } else if (body.action === 'stop') {
        await runner.stopFrontend(project.directory)
      } else if (body.action === 'restart') {
        await runner.restartFrontend(project)
      } else if (body.action === 'install') {
        await runner.installFrontendDeps(project)
        invalidateCache(project.directory)
      } else {
        throw fail('不支持的前端操作')
      }
    } else if (body.action === 'run-main') {
      if (typeof body.mainClass !== 'string' || !/^[\w.$]+$/.test(body.mainClass.trim())) {
        throw fail('请提供合法的主类全名（如 com.epoint.xxx.JingJiaTestTool）')
      }
      await runner.startMain(project, {
        mainClass: body.mainClass.trim(),
        debug: body.debug !== false,
        debugSuspend: body.debugSuspend,
        jrebel: body.jrebel !== false,
        syncModules: body.syncModules,
        javaHome: body.javaHome,
        mavenBin: body.mavenBin,
        mavenSettings: body.mavenSettings,
        jrebelJar: body.jrebelJar,
        workingDir: body.workingDir,
        programArgs: body.programArgs,
      })
    } else if (body.action === 'stop-main') {
      // main 调试进程独立启停：指定 mainClass 只停该类，不指定则停全部 main 进程；不影响 war 工程
      const mainClass = typeof body.mainClass === 'string' ? body.mainClass.trim() : ''
      await debuggerManager.detach(project.directory)
      await runner.stopMain(project.directory, mainClass)
    } else if (body.action === 'start' || body.action === 'debug') {
      if (typeof body.profile !== 'string') throw fail('依赖配置无效')
      const wantDebug = body.action === 'debug' || Boolean(body.debug)
      const wantSuspend = typeof body.debugSuspend === 'boolean' ? body.debugSuspend : body.action === 'debug'
      await runner.start(project, {
        profile: body.profile,
        debug: wantDebug,
        debugPort: body.debugPort,
        debugSuspend: wantSuspend,
        syncModules: body.syncModules,
        jrebel: Boolean(body.jrebel),
        gradleLauncher: body.gradleLauncher,
        javaHome: body.javaHome,
        mavenBin: body.mavenBin,
        mavenSettings: body.mavenSettings,
        jrebelJar: body.jrebelJar,
        containerType: body.containerType,
        containerHome: body.containerHome,
        startScript: body.startScript,
        deployDir: body.deployDir,
      })
    } else if (body.action === 'stop') {
      await debuggerManager.detach(project.directory)
      await runner.stop(project.directory)
    } else if (body.action === 'restart') {
      const overrides = {}
      if (typeof body.debug === 'boolean') overrides.debug = body.debug
      if (typeof body.debugSuspend === 'boolean') overrides.debugSuspend = body.debugSuspend
      if (typeof body.debugPort === 'number' && Number.isFinite(body.debugPort)) overrides.debugPort = body.debugPort
      if (typeof body.jrebel === 'boolean') overrides.jrebel = body.jrebel
      if (typeof body.syncModules === 'boolean') overrides.syncModules = body.syncModules
      for (const key of ['gradleLauncher', 'javaHome', 'mavenBin', 'mavenSettings', 'jrebelJar', 'containerType', 'containerHome', 'startScript', 'deployDir']) {
        if (typeof body[key] === 'string' && body[key]) overrides[key] = body[key]
      }
      await debuggerManager.detach(project.directory)
      await runner.restart(project, overrides)
    } else if (body.action === 'hot-compile') {
      await runner.hotCompile(project, {
        mode: 'classes',
        gradleLauncher: body.gradleLauncher,
        javaHome: body.javaHome,
        mavenBin: body.mavenBin,
        mavenSettings: body.mavenSettings,
      })
    } else if (body.action === 'sync-modules') {
      await runner.hotCompile(project, {
        mode: 'sync',
        javaHome: body.javaHome,
        mavenBin: body.mavenBin,
        mavenSettings: body.mavenSettings,
      })
    } else if (body.action === 'hot-deploy-jar') {
      await runner.hotCompile(project, { mode: 'jar', gradleLauncher: body.gradleLauncher })
    } else {
      throw fail('不支持的操作')
    }
  }

  route('/action', 'POST', async request => {
    if (request.headers.get('X-F10-Action') !== '1') return json({ error: '无效的操作请求' }, 403)
    const body = await request.json()

    if (body?.action === 'stop-folder') {
      const folderPath = typeof body.folderPath === 'string' ? body.folderPath.trim() : ''
      if (!folderPath) return json({ error: '请提供要停止的文件夹路径' }, 400)
      const scope = await resolveScopedProjects(body?.session, body?.workspace, false)
      if (scope.error) return json({ error: scope.error }, scope.status)
      const folderKey = normDirKey(folderPath)
      const targets = scope.projects.filter(item => normDirKey(item.groupPath) === folderKey)
      let stoppedCount = 0
      for (const item of targets) {
        if (runner.status(item.directory).active) {
          await debuggerManager.detach(item.directory)
          await runner.stop(item.directory)
          stoppedCount++
        }
        if (item.framework !== 'frontend' && runner.listMainRuns(item.directory).some(runItem => runItem?.active)) {
          // 文件夹全停时同样停掉独立的 main 调试进程（stopMain 不带主类 = 停该工程全部 main）
          await debuggerManager.detach(item.directory)
          await runner.stopMain(item.directory)
          stoppedCount++
        }
        if (item.framework !== 'frontend' && item.frontend && runner.statusFrontend(item.directory).active) {
          await runner.stopFrontend(item.directory)
          stoppedCount++
        }
      }
      return json({ stoppedCount })
    }

    if (body?.action === 'open-folder') {
      // 在系统资源管理器中打开本地目录（如更新打包输出的日期目录）；目录级操作，无需选中工程
      const dirPath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : ''
      if (!dirPath) return json({ error: '请提供要打开的目录路径' }, 400)
      const target = await stat(dirPath).catch(() => null)
      if (!target?.isDirectory()) return json({ error: '目录不存在：' + dirPath }, 404)
      const command = process.platform === 'win32'
        ? 'explorer.exe'
        : process.platform === 'darwin' ? 'open' : 'xdg-open'
      spawn(command, [dirPath], { detached: true, stdio: 'ignore' }).unref()
      return json({ opened: dirPath })
    }

    if (body?.action === 'port-usage') {
      // 端口占用排查：什么程序占着 8080/5005（只看不杀）
      const port = Number(body.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) return json({ error: '端口号无效' }, 400)
      return json({ usage: await inspectPortUsage(port) })
    }

    if (body?.action === 'kill-port') {
      // 结束占用进程：必须带上端口，服务端重新查询一次占用者，防止前端传任意 PID 变成「万能杀进程」
      const port = Number(body.port)
      const pid = Number(body.pid)
      if (!Number.isInteger(port) || port < 1 || port > 65535) return json({ error: '端口号无效' }, 400)
      if (!Number.isInteger(pid) || pid <= 0) return json({ error: '进程号无效' }, 400)
      const usage = await inspectPortUsage(port)
      if (!usage.inUse) return json({ error: `端口 ${port} 当前已空闲` }, 409)
      if (usage.pid !== pid) return json({ error: `端口 ${port} 的占用进程已变化（现为 ${usage.pid}），请刷新后重试` }, 409)
      const killed = await killPortProcess(pid)
      return json({ killed, usage })
    }

    if (body?.action === 'update-package') {
      // 更新打包：文件夹级操作，不依赖单一选中工程，必须在前置工程解析之前处理
      // （否则 findProjectInScope(undefined) 直接返回"未找到工程：undefined"）；
      // 只打包勾选的依赖模块（install），war 工程本身不打包；
      // 产物 jar 与模块自带的前台资源复制到工作空间/_docs/更新文档/yyyy-MM-dd
      const items = Array.isArray(body.items) ? body.items : []
      if (!items.length) return json({ error: '请勾选要打包的模块工程' }, 400)
      const folderPath = typeof body.folderPath === 'string' && body.folderPath.trim() ? body.folderPath.trim() : ''
      const resolvedItems = []
      const packageScope = await resolveScopedProjects(body?.session, body?.workspace, false).catch(() => null)
      const allowedRoots = packageScope && !packageScope.error
        ? [...(packageScope.folders || []).map(f => f.path), ...(packageScope.projects || []).map(p => p.directory)].filter(Boolean)
        : []
      for (const item of items) {
        const hasModules = Array.isArray(item.modules) && item.modules.length > 0
        const hasConfigs = Array.isArray(item.configs) && item.configs.length > 0
        if (!hasModules && !hasConfigs) continue
        const found = await findProjectInScope(body?.session, body?.workspace, item.directory)
        let project = found.project
        if (!project && item.name && packageScope && !packageScope.error) {
          // directory 缺失或未登记时，按工程名称在工作区内兜底匹配
          const nameKey = String(item.name).trim().toLowerCase()
          project = packageScope.projects.find(p => String(p.name || '').trim().toLowerCase() === nameKey) || null
        }
        if (!project) {
          // 兜底只能落在「已登记的文件夹 / 已扫描到的工程」之内：
          // 否则请求体里的任意绝对路径都会被执行 mvn 构建（还能顺带写 target/）
          const candidateDir = typeof item.directory === 'string' ? item.directory.trim() : ''
          if (!candidateDir || !isAbsolute(candidateDir)) continue
          const insideRoot = allowedRoots.some(root => {
            const rel = relative(root, candidateDir)
            return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel)
          })
          if (!insideRoot) continue
          const dirInfo = await stat(candidateDir).catch(() => null)
          if (!dirInfo?.isDirectory()) continue
          project = {
            framework: 'f9',
            directory: candidateDir,
            name: item.name || basename(candidateDir),
            maven: {},
          }
        }
        resolvedItems.push({
          project,
          modules: item.modules,
          configs: (Array.isArray(item.configs) ? item.configs : []).filter(c => typeof c === 'string' && c),
        })
      }
      if (!resolvedItems.length) return json({ error: '没有可打包的模块工程' }, 400)
      // 打包放到后台任务执行：返回 jobId 后由前端轮询，切换 Chat/其它标签不会中断构建，
      // 弹窗关掉再打开也能按文件夹找回正在进行的任务进度
      const job = startPackageJob({ folderPath, items: resolvedItems })
      return json({ jobId: job.id, job: publicPackageJob(job) })
    }

    if (body?.action === 'package-status') {
      const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : ''
      const folderPath = typeof body.folderPath === 'string' ? body.folderPath.trim() : ''
      const job = jobId ? packageJobs.get(jobId) : findLatestPackageJob(folderPath)
      return json({ job: job ? publicPackageJob(job) : null })
    }

    const found = await findProjectInScope(body?.session, body?.workspace, body?.project)
    if (found.error) return json({ error: found.error }, found.status)

    const isFirstClassFrontend = found.project.framework === 'frontend'
    const target = isFirstClassFrontend ? 'frontend' : (body.target === 'frontend' ? 'frontend' : 'backend')
    if (body.action === 'clear-logs') {
      runner.clearLogs(found.project.directory, target)
      return json({
        runtime: runner.status(found.project.directory, true),
        frontendRuntime: !isFirstClassFrontend && found.project.frontend
          ? runner.statusFrontend(found.project.directory, true) : null,
      })
    }

    if (process.platform !== 'win32') return json({ error: '当前启动脚本适用于 Windows' }, 400)
    const project = (await inspectProjectWithEnv(found.project.directory, { workspaceRoot: found.project.workspaceRoot })) ?? found.project

    await applyProjectServiceAction(project, body)

    const latestProject = body.action === 'install'
      ? ((await inspectProjectWithEnv(project.directory, { workspaceRoot: found.project.workspaceRoot })) ?? project)
      : project
    return json({
      project: body.action === 'install' ? latestProject : undefined,
      runtime: runner.status(latestProject.directory, true),
      frontendRuntime: !isFirstClassFrontend && latestProject.frontend
        ? runner.statusFrontend(latestProject.directory, true) : null,
    })
  })

  route('/folders', 'POST', async request => {
    if (request.headers.get('X-F10-Action') !== '1') return json({ error: '无效的操作请求' }, 403)
    const body = await request.json()
    const action = body?.action
    const store = await loadFolderStore()

    if (action === 'add') {
      const rawPath = typeof body?.path === 'string' ? body.path.trim() : ''
      if (!rawPath || !isAbsolute(rawPath)) return json({ error: '请输入有效的本地绝对路径' }, 400)
      let realDir
      try {
        const st = await stat(rawPath)
        if (!st.isDirectory()) return json({ error: '指定路径不是文件夹' }, 400)
        realDir = await realpath(rawPath)
      } catch {
        return json({ error: '文件夹不存在或无法访问：' + rawPath }, 400)
      }

      const envContext = await settingsStore.inspect()
      const discovered = await discoverProjects(realDir, { envContext })
      if (!discovered.length) {
        return json({ error: '该目录及子目录未识别到 F10、F9 或 Web 前端工程' }, 400)
      }

      const dirKey = normDirKey(realDir)
      const wasHidden = store.hiddenFolders.some(p => normDirKey(p) === dirKey)
      const nextHidden = store.hiddenFolders.filter(p => normDirKey(p) !== dirKey)
      const discoveredSet = new Set(discovered.map(d => normDirKey(d.directory)))
      const nextHiddenApps = store.hiddenApps.filter(p => !discoveredSet.has(normDirKey(p)))
      const registeredWorkspaces = ctx.workspaceRegistry.list().map(w => normDirKey(w.path))
      const alreadyTracked = registeredWorkspaces.includes(dirKey) || store.customFolders.some(p => normDirKey(p) === dirKey)
      const nextCustom = alreadyTracked || wasHidden ? store.customFolders : [realDir, ...store.customFolders]

      await saveFolderStore({ customFolders: nextCustom, hiddenFolders: nextHidden, hiddenApps: nextHiddenApps })
      invalidateCache()
      return json({
        folderPath: realDir,
        name: basename(realDir),
        appCount: discovered.length,
        restored: wasHidden,
      })
    }

    if (action === 'remove-app') {
      const rawPaths = Array.isArray(body?.paths)
        ? body.paths
        : (typeof body?.path === 'string' ? [body.path] : [])
      const targetPaths = uniquePaths(rawPaths)
      if (!targetPaths.length) return json({ error: '请指定要移出的应用' }, 400)

      const scope = await resolveScopedProjects(body?.session, body?.workspace, false)
      const scopeProjects = scope.error ? [] : scope.projects
      const removed = []
      const nextHiddenApps = store.hiddenApps.slice()

      for (const p of targetPaths) {
        const key = normDirKey(p)
        const app = scopeProjects.find(item => normDirKey(item.directory) === key)
        if (app && isProjectActive(app)) {
          return json({ error: `请先停止「${app.name}」后再移出列表` }, 400)
        }
        if (!nextHiddenApps.some(h => normDirKey(h) === key)) {
          nextHiddenApps.push(app?.directory || p)
        }
        removed.push({
          path: app?.directory || p,
          name: app?.name || basename(p),
          framework: app?.framework || 'f9',
          groupName: app?.groupName || '',
        })
      }

      await saveFolderStore({
        customFolders: store.customFolders,
        hiddenFolders: store.hiddenFolders,
        hiddenApps: nextHiddenApps,
      })
      invalidateCache()
      return json({ removed })
    }

    if (action === 'restore-app') {
      const target = typeof body?.path === 'string' ? body.path.trim() : ''
      if (!target) return json({ error: '请提供要恢复的应用路径' }, 400)
      const key = normDirKey(target)
      await saveFolderStore({
        customFolders: store.customFolders,
        hiddenFolders: store.hiddenFolders,
        hiddenApps: store.hiddenApps.filter(h => normDirKey(h) !== key),
      })
      invalidateCache()
      return json({ restored: true })
    }

    if (action === 'remove') {
      const rawPaths = Array.isArray(body?.paths)
        ? body.paths
        : (typeof body?.path === 'string' ? [body.path] : [])
      const targetPaths = uniquePaths(rawPaths)
      if (!targetPaths.length) return json({ error: '请指定要移出的文件夹' }, 400)

      const scope = await resolveScopedProjects(body?.session, body?.workspace, false)
      const scopeProjects = scope.error ? [] : scope.projects
      const customSet = new Set(store.customFolders.map(normDirKey))

      for (const p of targetPaths) {
        const key = normDirKey(p)
        const appsInFolder = scopeProjects.filter(item => normDirKey(item.groupPath) === key)
        if (appsInFolder.some(isProjectActive)) {
          const label = appsInFolder[0]?.groupName || basename(p)
          return json({ error: `请先停止「${label}」下运行中的服务，再移出列表` }, 400)
        }
      }

      const removed = []
      let nextCustom = store.customFolders.slice()
      let nextHidden = store.hiddenFolders.slice()
      for (const p of targetPaths) {
        const key = normDirKey(p)
        if (customSet.has(key)) {
          nextCustom = nextCustom.filter(c => normDirKey(c) !== key)
          removed.push({ path: p, source: 'custom' })
        } else {
          if (!nextHidden.some(h => normDirKey(h) === key)) nextHidden.push(p)
          removed.push({ path: p, source: 'scanned' })
        }
      }

      await saveFolderStore({
        customFolders: nextCustom,
        hiddenFolders: nextHidden,
        hiddenApps: store.hiddenApps,
      })
      invalidateCache()
      return json({ removed })
    }

    if (action === 'restore') {
      if (body?.all === true) {
        await saveFolderStore({ customFolders: store.customFolders, hiddenFolders: [], hiddenApps: [] })
      } else {
        const target = typeof body?.path === 'string' ? body.path.trim() : ''
        if (!target) return json({ error: '请提供要恢复的文件夹路径' }, 400)
        const key = normDirKey(target)
        await saveFolderStore({
          customFolders: store.customFolders,
          hiddenFolders: store.hiddenFolders.filter(h => normDirKey(h) !== key),
          hiddenApps: store.hiddenApps,
        })
      }
      invalidateCache()
      return json({ restored: true })
    }

    return json({ error: '不支持的文件夹操作' }, 400)
  })

  route('/config', ['GET', 'POST'], async request => {
    if (request.method === 'GET') {
      const query = new URL(request.url, 'http://localhost').searchParams
      const found = await findProjectInScope(query.get('session'), query.get('workspace'), query.get('project'))
      if (found.error) return json({ error: found.error }, found.status)

      const fileId = query.get('file')
      if (fileId) {
        return json(await readConfigFile(found.project, fileId))
      }
      return json(await readStructuredConfig(found.project))
    }

    if (request.method === 'POST') {
      if (request.headers.get('X-F10-Action') !== '1') return json({ error: '无效的操作请求' }, 403)
      const body = await request.json()
      const found = await findProjectInScope(body?.session, body?.workspace, body?.project)
      if (found.error) return json({ error: found.error }, found.status)

      if (body.mode === 'raw') {
        const saved = await writeConfigFile(found.project, body.file, body.content)
        invalidateCache(found.project.directory)
        const updatedProject = (await inspectProjectWithEnv(found.project.directory, { workspaceRoot: found.project.workspaceRoot })) ?? found.project
        return json({ project: updatedProject, file: saved.file, content: saved.content })
      }

      let configPayload = body
      if (body?.syncFrontendProxy === true && !body?.frontendDirectory && !found.project.frontend?.directory) {
        const scope = await resolveScopedProjects(body?.session, body?.workspace, false)
        const gKey = normDirKey(found.project.groupPath)
        const siblingFe = !scope.error
          ? scope.projects.find(p => p.framework === 'frontend' && normDirKey(p.groupPath) === gKey && p.web?.hasBackendUrlVar)
          : null
        if (siblingFe) configPayload = { ...body, frontendDirectory: siblingFe.directory }
      }

      await saveStructuredConfig(found.project, configPayload)
      invalidateCache(found.project.directory)
      const updatedProject = (await inspectProjectWithEnv(found.project.directory, { workspaceRoot: found.project.workspaceRoot })) ?? found.project
      return json({ project: updatedProject, config: await readStructuredConfig(updatedProject) })
    }

    return json({ error: '不支持的请求方法' }, 405)
  })

  route('/check-db', 'POST', async request => {
    if (request.headers.get('X-F10-Action') !== '1') return json({ error: '无效的操作请求' }, 403)
    const body = await request.json()
    const found = await findProjectInScope(body?.session, body?.workspace, body?.project)
    if (found.error) return json({ error: found.error }, found.status)

    let targetUrl = typeof body.url === 'string' ? body.url.trim() : ''
    if (!targetUrl) {
      const structured = await readStructuredConfig(found.project)
      targetUrl = structured.jdbc?.url || ''
    }
    return json(await testJdbcConnection(targetUrl))
  })

  route('/debug/state', 'GET', async request => {
    const query = new URL(request.url, 'http://localhost').searchParams
    const found = await findProjectInScope(query.get('session'), query.get('workspace'), query.get('project'))
    if (found.error) return json({ error: found.error }, found.status)
    return json({
      runtime: runner.status(found.project.directory),
      debug: debuggerManager.state(found.project.directory),
    })
  })

  route('/debug/sources', 'GET', async request => {
    const query = new URL(request.url, 'http://localhost').searchParams
    const found = await findProjectInScope(query.get('session'), query.get('workspace'), query.get('project'))
    if (found.error) return json({ error: found.error }, found.status)
    if (found.project.framework === 'frontend') return json({ error: '纯前端项目不支持 Java 源码浏览' }, 400)

    const fqcn = query.get('fqcn')
    const file = query.get('file')
    const moduleName = query.get('module') || ''
    if (fqcn) {
      const loc = await findSourceForLocation(found.project, fqcn, file || '')
      if (!loc) return json({ notFound: true, fqcn, file: file || '' })
      return json(await readSourceFile(found.project, loc.moduleName, loc.relativePath))
    }
    if (file) {
      return json(await readSourceFile(found.project, moduleName, file))
    }
    if (query.get('mode') === 'tree') {
      return json(await listSourceTree(found.project, moduleName))
    }
    if (query.get('mode') === 'recent') {
      // 「最近修改」入口：按 mtime 倒序列出最近改过的 Java 源文件
      return json({ files: await listRecentFiles(found.project, Number(query.get('limit') || 20)) })
    }
    if (query.get('mode') === 'fs') {
      return json(await listFsDir(found.project, query.get('dir') || ''))
    }
    if (query.get('mode') === 'fssearch') {
      // 目录树搜索：遍历文件系统而不是只看已展开的层级，未点开的目录里的文件也能命中
      return json(await searchFsEntries(found.project, query.get('q') || ''))
    }
    if (query.get('mode') === 'file') {
      return json(await readProjectFile(found.project, query.get('path') || ''))
    }
    return json(await listSourceFiles(found.project, query.get('q') || ''))
  })

  route('/debug/action', 'POST', async request => {
    if (request.headers.get('X-F10-Action') !== '1') return json({ error: '无效的操作请求' }, 403)
    const body = await request.json()
    const found = await findProjectInScope(body?.session, body?.workspace, body?.project)
    if (found.error) return json({ error: found.error }, found.status)
    const project = (await inspectProjectWithEnv(found.project.directory, { workspaceRoot: found.project.workspaceRoot })) ?? found.project
    if (project.framework === 'frontend') return json({ error: '纯前端项目不支持 Java 断点调试' }, 400)

    const envContext = await settingsStore.inspect()
    const defaultDbgPort = envContext.effective?.defaults?.debugPort || 5005
    const runtime = runner.status(project.directory)
    const toolchainOverrides = {}
    if (typeof body?.javaHome === 'string' && body.javaHome) toolchainOverrides.javaHome = body.javaHome
    if (typeof body?.gradleLauncher === 'string' && body.gradleLauncher) toolchainOverrides.gradleLauncher = body.gradleLauncher

    if (body?.action === 'attach') {
      if (!runtime.active) return json({ error: '请先启动后端服务，再连接内置调试器' }, 400)
      if (!runtime.debug) return json({ error: '当前运行未开启断点调试端口，请点击「以调试模式重启」' }, 400)
      const state = await debuggerManager.attach(project, {
        debugPort: body.port || runtime.debugPort || defaultDbgPort,
        toolchainOverrides,
      })
      return json({ debug: state })
    }
    if (body?.action === 'detach') {
      return json({ debug: await debuggerManager.detach(project.directory) })
    }
    if (body?.action === 'set-breakpoint') {
      const state = await debuggerManager.setBreakpoint(project, {
        className: body.className,
        line: body.line,
        relativePath: body.relativePath || '',
        moduleName: body.moduleName || '',
      })
      return json({ debug: state })
    }
    if (body?.action === 'remove-breakpoint') {
      const state = await debuggerManager.removeBreakpoint(project, {
        id: body.id,
        className: body.className,
        line: body.line,
      })
      return json({ debug: state })
    }
    if (body?.action === 'clear-breakpoints') {
      return json({ debug: await debuggerManager.clearBreakpoints(project) })
    }
    if (['cont', 'next', 'step', 'step-up'].includes(body?.action)) {
      return json({ debug: await debuggerManager.step(project.directory, body.action) })
    }
    if (body?.action === 'eval') {
      const res = await debuggerManager.evalExpr(project.directory, body.expr)
      return json({ expr: res.expr, result: res.result, debug: res.state })
    }
    if (body?.action === 'save-source') {
      const saved = await writeSourceFile(project, body.moduleName || '', body.relativePath, body.content)
      return json({ saved, debug: debuggerManager.state(project.directory) })
    }
    if (body?.action === 'save-file') {
      // 目录树打开的非 java 文件（webapp/配置/pom 等）：写回并热部署资源到 target/classes
      const savedFile = await saveProjectFile(project, body.path || '', body.content)
      return json({ savedFile, debug: debuggerManager.state(project.directory) })
    }
    if (body?.action === 'rename-path') {
      // 目录树右键「重命名」：限工程范围内，返回新路径供前端同步选中项与已打开文件
      const renamed = await renameProjectPath(project, body.path || '', body.name || '')
      return json({ renamed, debug: debuggerManager.state(project.directory) })
    }
    if (body?.action === 'reveal-path') {
      // 目录树右键「在资源管理器中打开」：文件在资源管理器中选中，目录直接打开
      const resolved = await resolveProjectPath(project, body.path || '')
      const target = resolved.path
      if (process.platform === 'win32') {
        spawn('explorer.exe', [resolved.isDir ? target : `/select,${target}`], { detached: true, stdio: 'ignore' }).unref()
      } else if (process.platform === 'darwin') {
        spawn('open', resolved.isDir ? [target] : ['-R', target], { detached: true, stdio: 'ignore' }).unref()
      } else {
        spawn('xdg-open', [resolved.isDir ? target : dirname(target)], { detached: true, stdio: 'ignore' }).unref()
      }
      return json({ revealed: target, dir: resolved.isDir })
    }
    if (body?.action === 'compile-file') {
      // 调试页保存后的单文件热编译：javac 只编译当前 .java，输出到所属模块 target/classes
      const compiled = await runner.compileSingleFile(project, {
        moduleName: body.moduleName || '',
        relativePath: body.relativePath || '',
      })
      return json({ compiled, debug: debuggerManager.state(project.directory) })
    }
    if (body?.action === 'check-java') {
      // 预编译检查：javac 语法/符号校验（输出到临时目录），把编译错误作为结构化诊断返回给编辑器
      const check = await runner.checkJavaFile(project, {
        moduleName: body.moduleName || '',
        relativePath: body.relativePath || '',
      })
      return json({ check })
    }
    if (body?.action === 'thread-dump') {
      const res = await debuggerManager.threadDump(project, {
        port: body.port || runtime.debugPort || defaultDbgPort,
        toolchainOverrides,
      })
      return json({ dump: res.dump, debug: res.state })
    }
    if (body?.action === 'clear-console') {
      return json({ debug: debuggerManager.clearConsole(project.directory) })
    }
    return json({ error: '不支持的调试操作' }, 400)
  })

  // 面向 DSH Agent 的运行工具：与面板共用上面的 runner / 调试器状态和 applyProjectServiceAction。
  // 没有 tools 服务的环境（以及只加载了面板的旧宿主）会静默跳过，不影响原有路由。
  registerEpointTools(ctx, {
    runner,
    debuggerManager,
    resolveScope: sessionId => resolveScopedProjects(sessionId),
    refreshProject: project => inspectProjectWithEnv(project.directory, { workspaceRoot: project.workspaceRoot }),
    runServiceAction: (project, body) => applyProjectServiceAction(project, body),
  })
}
