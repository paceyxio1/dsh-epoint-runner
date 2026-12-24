# Epoint 运行（DSH F10 / F9 & 前端统一工作台）

面向 Windows 上的 Epoint F10（Gradle `bootRun`）、Epoint F9（Maven + `tomcat7:run`）与配套/独立 Web 前端（Vite / Vue CLI）的 DeepSeek Harness（DSH）原生插件。在 DSH 会话和独立侧栏中提供清晰的文件夹树视图、前后端统一启停与访问、配置编辑、全局运行环境维护以及 IDEA 风格内置 Java 断点调试工作台。

## 主要能力

- **统一文件夹树与全局总览**：侧栏按外层项目文件夹分组包裹 F10、F9 与独立 Web 前端；文件夹默认收起，**只有包含运行中应用的文件夹自动展开**（手动展开/收起优先），支持一键全部折叠/展开；打开面板时若存在运行中的项目，列表默认切到「运行中」筛选；点击文件夹名称可在右侧查看全局总览并按系统依赖顺序逐个启停。
- **前后端一致的操作与访问**：前端与后端作为平等节点在统一界面启停、查日志与编辑配置；自动过滤嵌在 `pom.xml` Maven 模块内作为静态资源打包的子前端；运行中提供 **打开访问 ↗** 按钮并支持自定义入口路径。
- **自主添加与清理**：支持 **+ 添加** 本地目录、按文件夹或单个子应用移出列表（仅从插件列表隐藏，不删除本地磁盘文件，运行中服务禁止移出以防孤儿进程），支持侧栏底栏即时撤销与在「清理」弹窗中随时恢复。
- **F9 多模块拓扑同步与热编译**：自动识别聚合父 POM、同级散装多模块与跨目录 BOM/源码依赖，支持启动前同步、手动 **同步模块**、自动探测 JDK 8 / Maven / `.devflow/local.json`，以及启用 JRebel 后的运行中 **热编译**。同步/热编译/更新打包前会自动清理「源码已删除但 `target/classes` 里还残留」的旧 class（同时清掉 war 输出目录里的镜像，并重新 `install` 受影响模块的 jar），避免已删除的 `@Controller` / `@RequestMapping` 仍被 Spring 组件扫描注册造成 Bean 冲突；判断源码是否存在时会解析同一 `.java` 内的多个顶层类型声明，包级私有伴生类（如 `JingJiaJFrameTool.java` 里的 `JingJiaToolWin`）及其内部类会被正确保留。
- **F9 部署式工程（内嵌直跑 / 外部容器二选一）**：自动识别未内置 `tomcat7-maven-plugin` 的 Epoint war 工程（如竞价 V1.0.40+ 标准版）。**未配置外部容器时默认以内嵌 Tomcat 7 直跑**（`org.apache.tomcat.maven:tomcat7-maven-plugin:2.2:run` 全限定目标，端口与路径取 pom 的 `maven.tomcat.port` / `maven.tomcat.path`，启动方式与内嵌工程一致，支持断点调试与 JRebel 热编译）；在「环境配置 → F9 外部容器」开启开关（默认开启）并填写 Tomcat / TongWeb 目录后，则自动同步模块、`mvn package` 打包 war、清理并部署到容器目录，再以前台方式运行 `catalina.bat run`（TongWeb 用自定义启动脚本），断点调试与 JRebel 通过 `JAVA_OPTS` / `CATALINA_OPTS` 注入；关闭该开关后即使保留已填写的容器目录也改为内嵌 Tomcat 7 直跑（已保存的目录原样保留，随时可重新开启）。
- **F10 热加载 & 配置与数据库连通测试**：支持 F10 ClassFile 热编译与热部署 JAR、前端代理地址一键对齐，以及 `jdbc.properties`（含一键 TCP 连通性测试）、`epointframe.properties`、`pom.xml` 等白名单配置文件安全编辑。
- **IDEA 风格二级源码断点调试**：切换到 **断点调试** 后左侧切换为当前工程的「模块 → 紧凑包 → 类」树形导航（按模块懒加载，支持全工程搜索定位与断点计数提示），顶部收起为极简控制栏，主区全宽展示带 Java 语法高亮与页内 `Ctrl+F` 查找的代码编辑器，底部抽屉支持对照调用栈与局部变量、`print` 表达式求值、`F7/F8/F9` 快捷键、`jstack` 线程快照与「复制现场给 AI」。代码页可直接编辑保存（修改后「保存」亮起），点击行号列打/取消断点，顶部「▶ 调试」以 JRebel + Debug 独立启动该类 main（等同 IDEA Rebel Debug，工作目录为分支根）——**默认直接启动 java 进程，不再打包模块**：类路径 = 各工程 `target/classes`（缺失时才编译一次）+ `dependency:build-classpath` 解析的仓库依赖，JDWP/JRebel 直接注入；勾选「main 完整同步(install)」才回到 install 模块 + `exec:java` 的完整同步路径。**保存即单文件热编译**：调试页保存源码后自动 `javac` 只编译当前 `.java`（依赖 classpath 缓存 30 分钟，UTF-8 失败自动 GBK 重试），输出到所属模块 `target/classes`，挂载 JRebel 即时热更新；「热编译」保留为整模块编译入口。**支持同时调试多个 main 类**（每个主类独立进程与调试端口，头部下拉框可查看/逐个停止，另有「停止所有main」），工程头部与侧栏行都会把 main 调试进程计入「运行中」。
- **界面状态记忆（像侧栏切换一样）**：离开面板再回来时自动恢复上次的工作区、选中的工程、所在 Tab（运行日志 / 断点调试 / 项目配置 / 配置文件）、侧栏文件夹展开与筛选、日志「只看错误 / 跟随滚动」；每个工程还分别记住断点调试的源码树展开、打开中的源码文件、底部抽屉开关与配置文件选择，无需每次重新点击打开。状态仅存于浏览器 localStorage，工程级状态随工程目录隔离。
- **更新打包**：文件夹总览对含依赖模块的 F9 工程提供 **更新打包**，弹窗列出各 war 及其依赖模块并勾选，只对勾选模块执行 `install`（war 工程本身不打包），产物模块 jar 与模块自带 `src/main/webapp` 前台资源复制到工作空间 `_docs/更新文档/yyyy-MM-dd`；「含前台资源」标注按模块实际是否存在 `src/main/webapp` 显示。每个 war 下方还可勾选**工程配置文件**（`ztb.properties`、`EpointSSOClient.properties`，工程内存在才显示，默认不勾选），复制到 `输出目录/<war 工程名>/` 按工程名分文件夹避免重名；只勾配置文件不勾模块时直接复制不执行 Maven。打包过程中弹窗可以关闭（后台继续打包），总览按钮变为 **打包中...**，点击可重新打开打包窗口查看进度；打包完成后按钮变回 **更新打包**，并出现 **打开目录** 按钮直接在资源管理器中打开当天的更新文档目录（弹窗结果区同样提供）。
- **版本自证**：面板侧栏标题旁显示服务端插件版本号（取自 `/state`）。插件的服务端代码在 DSH 应用运行期间驻留内存，**安装新版后需完全退出并重启 DSH 应用**才对服务端生效（客户端无需重启）；版本号未变即说明服务端仍是旧代码。
- **全局环境探测与配置**：点击 **⚙ 环境** 可查看自动探测到的 Gradle、JDK 21、JDK 8、Maven、JRebel 与包管理器状态并按需手动维护，配置持久化保存于 `~/.dsh-f10-runner/settings.json`。
- **AI 可直接操作（DSH 工具，0.2.0 起）**：注册 `epoint_status`（查看当前会话工作区里工程的运行状态）、`epoint_service`（start / stop / restart 后端容器、前端或 main 进程）与 `epoint_logs`（读取近期运行日志）。工具与面板共用同一份 runner 状态与启停实现，只允许操作当前会话工作区里的工程。详见下文「让 AI 操作运行工作台」。

## 让 AI 操作运行工作台

0.2.0 起，插件向 DSH Agent 注册 3 个工具，不需要 `curl` 或模拟点击：

| 工具 | 作用 | 类型 |
| --- | --- | --- |
| `epoint_status` | 不带参数列出当前会话工作区的工程与状态；传 `project` 查看后端、前端、main、调试与最近事件 | 只读 |
| `epoint_service` | `action`：`start` / `stop` / `restart`；`target`：`backend`（默认）/ `frontend` / `main`；可带 `mainClass`、`debug`、`jrebel`、`syncModules`、`debugPort`、`port`、`profile` | 会启动/终止本机进程 |
| `epoint_logs` | 读取 `backend` / `frontend` / `main` 最近日志；默认最后 80 行、最多 300 行、最多约 24000 字符（超出只保留最新日志），`grep` 按普通文本（忽略大小写）过滤 | 只读 |

例如直接对 AI 说「看看当前工作区有哪些工程，启动 xxx，再看下日志有没有报错」，模型会依次调用 `epoint_status` → `epoint_service` → `epoint_logs`。

- 工具只能操作**当前调用会话的工作目录**扫描到的工程（`project` 可传目录或唯一工程名），不能操作工作区之外的任意路径；也不会提供任意 PID 的终止能力。
- 工具与面板共用同一个 runner 进程表：AI 启动的服务在面板里可见并可停止，面板里启动的服务 AI 也能查看状态和日志。
- `epoint_service` 在非「完全访问」权限模式下会先弹出确认；`epoint_status` / `epoint_logs` 不需要确认。
- 启动类操作的默认值尽量与面板「启动」一致：后端 `debug` 默认开启（只监听调试端口、不挂起等待），F9 默认同步关联模块、存在 `rebel.xml` 时默认开启 JRebel；`restart` 未传的参数沿用上次运行设置。
- 日志来自插件内存中的最近运行缓冲（不落盘），插件或 DSH 重启后不会保留；需要保留请让模型读取你本机的日志文件。
- 工具由插件 Host 端注册，随插件安装 / 重载生效（0.2.0 安装后已在运行中的 DSH 里确认可以直接调用）。如果你的环境安装后仍看不到新工具，再完全重启 DSH 应用后重试。

## GitHub 安装

**DSH 桌面版（Windows）**

1. 在侧栏打开「插件」，点击「添加插件」。
2. 输入 `github:991206772-debug/dsh-epoint-runner`，点击「安装」。
3. 安装完成后点击「立即启用」。如果应用提示重启，重启后在侧栏打开「Epoint 运行」。

更新前先停止插件启动的工程。在「插件 → 已安装」卸载旧版，再用同一个 GitHub 地址安装，也可以从 [GitHub Releases](https://github.com/991206772-debug/dsh-epoint-runner/releases) 下载指定版本的 `.tgz`，在「添加插件」输入文件的完整路径。新版继续从 `~/.dsh-f10-runner/` 读取项目列表和环境配置。

从 0.1.2 起，打开 DSH 后会检查 GitHub 最新正式版本。发现新版时，「Epoint 运行」侧栏图标会出现圆点。打开面板，点击「查看更新与安装」可进入该版本的 GitHub 发布页。「稍后」会推迟该版本的提醒 24 小时。GitHub 请求的结果缓存 6 小时。

**DSH Web 版**

```powershell
dsh plugin --profile web add github:991206772-debug/dsh-epoint-runner
```

重启 `dsh web` 后，在侧栏打开「Epoint 运行」。

首次启动前，在「环境」查看本机工具链。自动探测使用环境变量、PATH 或实际安装位置。缺少工具时，填写自己的 JDK、Maven、Gradle 或包管理器路径。F10 的 Gradle 脚本需能用 JDK 21 运行。

F9 的 JRebel 可填写与实际 JDK 匹配的 DLL，或填写完整发行包中的 `jrebel.jar`。使用 Eclipse 或独立安装时，可以通过 `ECLIPSE_HOME`、`JREBEL_HOME` 或 `JREBEL_JAR` 指向实际安装位置。

## 本地开发与验证

```powershell
# 1. 语法与全部单元测试（Node >= 22）
npm run check
npm test

# 2. 生成本地安装包（可选）
npm pack
```

在 DSH 桌面版的「添加插件」对话框输入生成的 `.tgz` 文件的完整路径，即可从本地安装。

发正式版本时，先更新 `package.json` 的版本，再给已验证的提交发布同版本的 GitHub Release（例如 `v0.1.2`），附上 `npm pack` 生成的安装包。插件内的更新提醒会读取这个 Release。

## 许可证

采用 [MIT License](LICENSE) 开源，Copyright (c) 2026 991206772-debug。
