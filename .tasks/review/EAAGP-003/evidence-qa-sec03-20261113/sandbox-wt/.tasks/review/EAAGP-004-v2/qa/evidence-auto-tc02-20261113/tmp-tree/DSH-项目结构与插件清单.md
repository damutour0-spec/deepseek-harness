# DeepSeek Harness（DSH）项目结构与标准插件清单

> 整理依据：本机安装的 `@deepseek-ai/dsh@0.1.0-rc.7`（npx 缓存目录
> `...\_npx\1e7f6d9597241db0\node_modules\@deepseek-ai\`）中的各包
> `package.json`、`cordis.patch.yml` 组合文件及 `config/agent-presets`。
> 上游仓库：[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/DeepSeek-Harness)

---

## 一、项目总览

DeepSeek Harness 是一个"一切皆插件"（Cordis DI 框架）的 Agent 运行时。它由一个
**启动器（launcher，`dsh` CLI）+ 多个插件组合包（bundle）按顺序叠加成 profile**
组成，profile 之上再叠加用户自己的 `cordis.patch.yml` 覆盖层。

- 入口命令：`dsh --profile <name>` / `dsh web`（= `--profile web`）/ `dsh --profile headless "任务"` / `dsh plugin`
- 配置树：空根 → `dsh.profile.bundles` 各 bundle patch → profile `cordis.patch.yml` → `$DSH_HOME/cordis.patch.yml` → `--patch` 覆盖
- 标准 bundle：`@deepseek-ai/dsh-base`（核心）+ `@deepseek-ai/dsh-web-app`（浏览器界面）或 `@deepseek-ai/dsh-headless`（一次性任务）
- 每个 session 的 Agent 能力由 **agent preset（标准预设：`standard`）** 决定

---

## 二、项目目录结构（Monorepo）

```
deepseek-harness/
├── apps/                        # 应用入口
│   ├── cli/                     #   @deepseek-ai/dsh —— dsh 启动器（bin: lib/bin.js）
│   │   └── config/agent-presets/#     自带 agent 预设（standard/code/cordis/minimal）
│   └── web/                     #   @deepseek-ai/dsh-web-frontend —— 浏览器前端（vite 构建，dist 由 cli 的 dsh web 提供）
│
├── packages/                    # 全部插件包，按领域分子目录（约 150 个）
│   ├── api/                     #   网关与远程调用（gateway/remotes）
│   ├── attachment/              #   不可变附件存储（attachment / attachment-local）
│   ├── boot/                    #   启动胶水（app-boot / cmdline）
│   ├── bundle/                  #   组合包（base / web-app / headless）
│   ├── client/                  #   浏览器端运行时代理 + UI 插件（ui-*，约 30 个）
│   ├── code-runtime/            #   代码执行接缝（worker-thread 实现）
│   ├── compaction/              #   会话压缩（basic / tool-result-pruner / command-compact）
│   ├── context/                 #   上下文加载（agent-instructions / session-reference / time-context / tmux-context）
│   ├── core/                    #   Agent 核心（agent / agent-loop / session / tools / system-prompt / scope）
│   ├── credentials/             #   凭据接缝（credentials / credentials-local）
│   ├── extensions/              #   cordis 动态插件扩展（host-runner / client-runner / tool-cordis）
│   ├── feedback/                #   消息反馈（message-feedback / command-feedback）
│   ├── fs/                      #   文件系统接缝 + 工具（fs / fs-local / fs-sandbox / fs-observation-policy / tool-fs / tool-fs-search / tool-str-replace-editor）
│   ├── goal/                    #   目标（goal / goal-round-driver / command-goal / tool-goal）
│   ├── guard/                   #   守卫（repeat-tool-reminder / timeout-policy）
│   ├── host/                    #   Host 面服务（webserver / frontend-static / apiproxy / directory-picker / plugin-inventory）
│   ├── identity/                #   匿名用户 ID
│   ├── interaction/             #   交互（commands / user-approval / user-questions / tool-ask-user / permission-presets）
│   ├── jobs/                    #   后台任务（jobs / jobs-local / tool-jobs）
│   ├── llm/                     #   LLM 服务（llm / llm-deepseek / llm-pi-ai / llm-retry / token-meter）
│   ├── mcp/                     #   MCP 客户端桥
│   ├── plan/                    #   规划模式（plan-mode）
│   ├── preset/                  #   agent 预设与人格（agent-presets / persona）
│   ├── runtime-diagnostics/     #   不变量注册（invariants）
│   ├── sandbox/                 #   进程沙箱（sandbox / sandbox-local / sandbox-policy / sandbox-windows-acl）
│   ├── schedule/                #   定时提醒
│   ├── session/                 #   会话持久化/投影/标题/遥测
│   ├── session-query/           #   会话查询（query / query-sqlite / log-export）
│   ├── settings/                #   用户设置（settings / settings-file）
│   ├── shell/                   #   Shell 执行（shell / bash-sandbox / pwsh-sandbox / tool-bash / tool-pwsh / shell-env / tool-bash-persistent）
│   ├── skill/                   #   技能（skill / skill-filesystem / skill-badge / tool-skill）
│   ├── spill/                   #   溢出存储（spill / spill-local / spill-policy）
│   ├── storage/                 #   存储枢纽（storage / storage-json / storage-domain）
│   ├── subagent/                #   子代理（subagent / spawn / fork / tool-subagent / tool-subagent-control / tool-subagent-report）
│   ├── subprocess/              #   子进程接缝（subprocess / subprocess-local）
│   ├── terminal/                #   持久 PTY 终端（terminal / terminal-bash）
│   ├── todo/                    #   todo 工具
│   ├── typert/                  #   反射/类型元数据（protocol / registry / loader）
│   ├── util/                    #   工具库（brand / home-paths / timeout / atomic-write / launch-environment / native-command / output-retention）
│   ├── web/                     #   网页检索接缝（web / web-search-deepseek / tool-web）
│   ├── workflow/                #   工作流（workflow / workflow-worker-thread / tool-workflow / tool-ralph）
│   └── workspace/               #   工作区实体注册
│
├── vendor/                      # 上游 vendored 框架（Cordis 生态）
│   ├── cordis/                  #   Cordis DI 框架本体
│   ├── loader/  group/  include/  timer/  hmr/   #   Cordis 插件
│   ├── cosmokit/                #   通用工具
│   └── schemastery/             #   类型驱动 schema 校验
│
├── native/                      # 原生二进制
│   └── landlock-run/            #   Linux Landlock 沙箱启动器（npm 分发预编译静态二进制）
│
├── docs/                        # 文档（architecture.md 等）
└── config/                      # 部署配置（agent-presets 等）
```

---

## 三、标准插件清单（三层组合）

### 3.1 基础层 `dsh-base`（每个 profile 的第一层，`cordis.patch.yml` 中全部 insert 行）

| 分组 | 插件（row id / 包名） | 功能 |
|---|---|---|
| 框架 | `timer` / `@deepseek-ai/cordis-plugin-timer` | Cordis 定时器服务 |
| 框架 | `hmr` / `@deepseek-ai/cordis-plugin-hmr` | 配置热重载（web/headless 下被禁用） |
| LLM | `llm` / `@deepseek-ai/dsh-llm` | LLM 服务抽象接缝 |
| LLM | `llm-deepseek` / `@deepseek-ai/dsh-llm-deepseek` | DeepSeek 官方 chat-completions 适配器 |
| LLM | `llm-pi-ai` / `@deepseek-ai/dsh-llm-pi-ai` | pi-ai 多提供商适配器（休眠，配置后启用） |
| LLM | `llm-retry` / `@deepseek-ai/dsh-llm-retry` | 按提供商路由的请求重试策略 |
| LLM | `token-meter` / `@deepseek-ai/dsh-token-meter` | 重放感知的 token 计量服务 |
| 会话 | `session` / `@deepseek-ai/dsh-session` | 事件溯源会话存储 |
| 会话 | `session-persistence-jsonl` / `@deepseek-ai/dsh-session-persistence-jsonl` | JSONL 持久化后端（$DSH_HOME/sessions） |
| 会话 | `session-query-sqlite` / `@deepseek-ai/dsh-session-query-sqlite` | SQLite FTS5 全文搜索（默认 `openAt: never` 关闭） |
| 会话 | `session-title` + `session-title-llm` / `dsh-session-title` + `dsh-session-title-first-prompt-llm` | 会话标题生成（首条消息 LLM 摘要） |
| 会话 | `session-projection` / `@deepseek-ai/dsh-session-projection` | 会话投影注册表（子代理目录、统计等） |
| 会话 | `session-telemetry-otel` / `@deepseek-ai/dsh-session-telemetry-otel` | OpenTelemetry 遥测上报（默认 DISABLED，DSH_TELEMETRY_MODE 开启） |
| 会话 | `session-checkpoint-policy` / `@deepseek-ai/dsh-session-checkpoint-policy` | 模型请求/工具副作用前的语义持久化检查点 |
| 附件 | `attachment-local` / `@deepseek-ai/dsh-attachment-local` | 内容寻址图片附件存储 |
| 核心 | `agent` / `@deepseek-ai/dsh-agent` | Agent 接口、注册表、事件词汇 |
| 核心 | `agent-loop` / `@deepseek-ai/dsh-agent-loop` | 具体 Agent 循环（agents: []，由上层创建） |
| 核心 | `agent-default-model` / `@deepseek-ai/dsh-agent-default-model` | 默认模型选择（deepseek-v4-flash） |
| 核心 | `system-prompt` / `@deepseek-ai/dsh-system-prompt` | 系统提示组装（persona 由部署决定） |
| 核心 | `tools` / `@deepseek-ai/dsh-tools` | 工具注册表与执行管线 |
| 核心 | `typert` 系列 / `dsh-typert-registry` `dsh-typert-loader` `dsh-api-gateway` | 反射注册表、加载器、Remote 网关 |
| 设置 | `settings` / `@deepseek-ai/dsh-settings-file` | 用户设置（$DSH_HOME/settings.yaml，热重载） |
| 凭据 | `credentials` / `@deepseek-ai/dsh-credentials-local` | 文件凭据提供器（.credentials.yaml / .env） |
| 文件 | `fs-sandbox` / `@deepseek-ai/dsh-fs-sandbox` | 沙箱化文件系统提供器（workspace 根 = cwd） |
| 文件 | `fs-observation-policy` / `@deepseek-ai/dsh-fs-observation-policy` | 读前观察、写前必读、版本守卫策略 |
| 文件 | `tool-fs` / `@deepseek-ai/dsh-tool-fs` | 面向模型的 read/write/edit 工具 |
| 文件 | `tool-fs-search` / `@deepseek-ai/dsh-tool-fs-search` | glob/grep 发现工具（内置 ripgrep） |
| 文件 | `tool-str-replace-editor` / `@deepseek-ai/dsh-tool-str-replace-editor` | 字符串替换式编辑工具（view/create/replace/insert） |
| Shell | `shell-env` / `@deepseek-ai/dsh-shell-env` | 托管 DSH_* 环境变量注册表 |
| Shell | `bash-sandbox` / `@deepseek-ai/dsh-bash-sandbox` | bash 执行（非 Windows，经沙箱） |
| Shell | `pwsh-sandbox` / `@deepseek-ai/dsh-pwsh-sandbox` | PowerShell 执行（Windows，经沙箱） |
| Shell | `tool-bash` / `@deepseek-ai/dsh-tool-bash` | bash 工具（非 Windows） |
| Shell | `tool-pwsh` / `@deepseek-ai/dsh-tool-pwsh` | pwsh 工具（Windows） |
| 沙箱 | `sandbox` / `@deepseek-ai/dsh-sandbox-local` | 进程沙箱后端（bwrap/landlock/Seatbelt/Windows ACL） |
| 沙箱 | `sandbox-policy` / `@deepseek-ai/dsh-sandbox-policy` | 每次调用的沙箱模式解析（默认 workspace-write） |
| 审批 | `approval` / `@deepseek-ai/dsh-user-approval` | 用户审批接缝（默认 ask，fail-closed） |
| 权限 | `permission` / `@deepseek-ai/dsh-permission-presets` | 权限预设（read-only / workspace-write / danger-full-access） |
| 任务 | `jobs` / `@deepseek-ai/dsh-jobs-local` | 后台任务注册表（进程本地） |
| 任务 | `tool-jobs` / `@deepseek-ai/dsh-tool-jobs` | job_output / job_list / job_kill 控制工具 |
| 技能 | `skill` / `@deepseek-ai/dsh-skill` | 技能提供器注册表 |
| 技能 | `skill-filesystem` / `@deepseek-ai/dsh-skill-filesystem` | 本地文件系统技能发现 |
| 技能 | `skill-badge` / `@deepseek-ai/dsh-skill-badge` | 内置 badge 技能（默认禁用） |
| 技能 | `tool-skill` / `@deepseek-ai/dsh-tool-skill` | 技能加载工具 |
| 目标 | `goal` / `@deepseek-ai/dsh-goal` | 事件溯源同会话目标状态 |
| 目标 | `goal-round-driver` / `@deepseek-ai/dsh-goal-round-driver` | 竞态围栏目标轮次驱动 |
| 目标 | `command-goal` / `@deepseek-ai/dsh-command-goal` | `/goal` 斜杠命令 |
| 目标 | `tool-goal` / `@deepseek-ai/dsh-tool-goal` | create_goal/get_goal/update_goal 工具 |
| 规划 | `plan-mode` / `@deepseek-ai/dsh-plan-mode` | 规划模式（含 exit_plan_mode 评审退出） |
| 压缩 | `compaction-basic` / `@deepseek-ai/dsh-compaction-basic` | token 计量驱动的自动压缩 |
| 压缩 | `command-compact` / `@deepseek-ai/dsh-command-compact` | 手动 `/compact` 命令 |
| 压缩 | `tool-result-pruner` / `@deepseek-ai/dsh-compaction-tool-result-pruner` | 超长工具结果头/中/尾裁剪（8KB 阈值） |
| 溢出 | `spill-local` + `spill-policy` / `@deepseek-ai/dsh-spill-local` `dsh-spill-policy` | 超大工具文本转存文件 + 保留预览 |
| 子代理 | `subagent` / `@deepseek-ai/dsh-subagent` | 子代理接缝注册表 |
| 子代理 | `subagent-spawn-in-process` / `@deepseek-ai/dsh-subagent-spawn-in-process` | 全新子代理后端（provider: spawn） |
| 子代理 | `subagent-fork-in-process` / `@deepseek-ai/dsh-subagent-fork-in-process` | 继承历史的 fork 子代理后端（provider: fork） |
| 子代理 | `tool-subagent-control` / `@deepseek-ai/dsh-tool-subagent-control` | send_message / interrupt_agent / list_agents |
| 子代理 | `tool-subagent-list-agents` / `.../list-agents` | list_agents 工具 |
| 子代理 | `tool-subagent` / `@deepseek-ai/dsh-tool-subagent` | subagent / subagent_fork 委派工具 |
| 子代理 | `tool-subagent-report` / `@deepseek-ai/dsh-tool-subagent-report` | 子代理 report 返回通道 |
| 工作流 | `workflow-worker-thread` / `@deepseek-ai/dsh-workflow-worker-thread` | worker 线程工作流引擎 |
| 工作流 | `tool-workflow` / `@deepseek-ai/dsh-tool-workflow` | workflow 工具（JS 编排脚本） |
| 工作流 | `tool-ralph` / `@deepseek-ai/dsh-tool-ralph` | 全新 Agent Ralph 循环（上限 64 轮） |
| 网页 | `web` / `@deepseek-ai/dsh-web` | 网页检索能力接缝（provider: deepseek-official） |
| 网页 | `web-search-deepseek` / `@deepseek-ai/dsh-web-search-deepseek` | DeepSeek 搜索提供商（DEEPSEEK_API_KEY） |
| 网页 | `tool-web` / `@deepseek-ai/dsh-tool-web` | web_search 工具（fetch 默认关闭，60s 超时） |
| 交互 | `tool-ask-user` / `@deepseek-ai/dsh-tool-ask-user` | ask_user_question 工具 |
| 交互 | `tool-todo` / `@deepseek-ai/dsh-tool-todo` | todo_write 任务清单工具 |
| 交互 | `commands` / `@deepseek-ai/dsh-commands` | 插件命令注册表 |
| 交互 | `command-feedback` / `@deepseek-ai/dsh-command-feedback` | 反馈命令（仅日志） |
| 上下文 | `agent-instructions` / `@deepseek-ai/dsh-agent-instructions` | AGENTS.md/CLAUDE.md 指令加载（64KB 上限） |
| 守卫 | `timeout-policy` / `@deepseek-ai/dsh-tool-call-timeout-policy` | 工具调用超时策略（TOOL_TIMEOUT） |
| 守卫 | `repeat-tool-reminder` / `@deepseek-ai/dsh-repeat-tool-reminder` | 重复工具调用提醒（3/5/8 次） |
| 子进程 | `subprocess` / `@deepseek-ai/dsh-subprocess-local` | 托管进程组、溢出输出、升级式终止 |

### 3.2 浏览器界面层 `dsh-web-app`（`--profile web` 追加，并覆盖 base 的 agent 行）

| 分组 | 插件（row id / 包名） | 功能 |
|---|---|---|
| 运行时 | `web-startup` / `@deepseek-ai/dsh-web-app/startup` | 解析 web flags（--port 等）为服务 |
| 运行时 | `webserver` / `@deepseek-ai/dsh-host-webserver` | HTTP/升级路由注册（默认 127.0.0.1:3080） |
| 运行时 | `web-runtime` / `@deepseek-ai/dsh-web-app` | 前端 dist 服务、信任域、URL 行、prompt 段落 |
| 运行时 | `code-runtime` / `@deepseek-ai/dsh-code-runtime-worker-thread` | worker 线程代码执行接缝 |
| 运行时 | `client-hmr` / `@deepseek-ai/dsh-client-hmr` | 开发态前端热重载（dev:web watcher 生效） |
| 存储 | `storage` / `dsh-storage` `dsh-storage-json` `dsh-storage-domain` | 命名后端存储枢纽 + JSON KV + 域数据表单 |
| 会话 | `session-projection-cache` / `@deepseek-ai/dsh-session-projection-cache` | 投影持久化缓存（写回合并） |
| 会话 | `session-stats` / `@deepseek-ai/dsh-session-stats` | 全日志轮次/步骤统计 |
| 会话 | `session-log-download` / `@deepseek-ai/dsh-session-log-export` | `/export` 会话日志导出 |
| 工作区 | `workspace` / `@deepseek-ai/dsh-workspace` | 工作区实体注册（会话挂载校验） |
| 反馈 | `message-feedback` / `@deepseek-ai/dsh-message-feedback` | 每条消息赞/踩 + 备注 |
| 目录选择 | `directory-picker` / `@deepseek-ai/dsh-host-directory-picker-auto` | 自适应原生/浏览式目录选择 |
| 插件清单 | `plugin-inventory` / `@deepseek-ai/dsh-host-plugin-inventory` | 只读 Loader 插件状态投影 |
| 网关 | `api-gateway` / `@deepseek-ai/dsh-host-apiproxy` | Host 侧 API 网关（/api 绑定） |
| 扩展 | `cordis-host-runner` / `@deepseek-ai/dsh-cordis-host-runner` | 动态插件宿主半区（模型挂载插件） |
| 客户端 | `modules` `connection` `api-remotes` `client-runtime` `cordis-client-runner` | 浏览器模块系统、HTTP/SSE 传输、Remote 组装、会话运行时、客户端插件半区 |
| UI 基础 | `ui-theme` `locale` `ui-layout` `ui-sidebar` | 主题、中英 locale、三栏布局、侧边栏会话树 |
| UI 设置 | `ui-settings` `ui-settings-general` `ui-settings-models` `ui-settings-plugins` `ui-settings-plugin-inventory` | 设置域、General/模型/插件配置、Loader 清单页 |
| UI 会话 | `ui-conversation` `ui-tool` `ui-cordis` `ui-deliverables` `ui-trajectory` | 聊天流、工具调用树、cordis 定义卡、产物文件尾、轨迹时间线 |
| UI 输入 | `ui-input-trigger` `ui-commands` `ui-skill` `ui-subagent` | '/' 与 '@' 触发管线、命令面板、技能/子代理引用源 |
| UI 功能 | `ui-jobs` `ui-goal` `ui-message-feedback` `ui-model-selection` `ui-permission` `ui-plan` `ui-user-questions` `ui-workflow-run` `ui-workspace` `ui-agent-preset` | 任务列表、目标栏、消息反馈、模型选择、权限预设、规划控件、提问 UI、工作流节点、工作区选择、预设选择 |
| 预设 | `agent-presets` / `@deepseek-ai/dsh-agent-presets` | 按 preset 组合每会话 Agent（默认 `standard`） |

> 覆盖说明：web 层把 base 的 `tool-bash/tool-pwsh/tool-fs/tool-fs-search/tool-jobs/tool-skill/tool-goal/plan-mode/compaction*/subagent*/workflow*/tool-web/agent-instructions/tool-todo` 等 **agent 面**行全部 `disabled`，改由每会话挂载的 agent preset 提供；`shell-env`、`skill` 注册表、`goal` 服务、`token-meter`、`subagents` 注册表等保留在 **host 面**。

### 3.3 一次性任务层 `dsh-headless`（`--profile headless "任务"`）

| 插件（row id / 包名） | 功能 |
|---|---|
| `headless-startup` / `@deepseek-ai/dsh-headless/startup` | 解析任务字符串与 --help |
| `headless-runner` / `@deepseek-ai/dsh-headless` | 直接创建 Agent 运行任务并打印持久化结果 |
| `code-runtime` / `@deepseek-ai/dsh-code-runtime-worker-thread` | worker 线程代码执行 |

> 无 Host、无 HTTP、无浏览器层，其余沿用 dsh-base 全量核心。

### 3.4 标准 Agent 预设 `standard`（`config/agent-presets/standard/agent.cordis.yml`）

| 分组 | 插件 | 功能 |
|---|---|---|
| 身份 | `persona` / `@deepseek-ai/dsh-persona` | Agent 人格（{{model}} / {{cwd}} 注入） |
| 身份 | `agent-instructions` / `@deepseek-ai/dsh-agent-instructions` | AGENTS.md 指令加载 |
| Shell | `tool-bash`（非 Win）/ `tool-pwsh`（Win） | Shell 工具（执行器在 host 面） |
| 文件 | `tool-fs` `tool-fs-search` | 读写编辑 + glob/grep |
| 任务 | `tool-jobs` | 后台任务控制 |
| 技能 | `skill-filesystem` `tool-skill` | 本地技能发现 + 加载 |
| 目标 | `tool-goal` | 目标工具（服务在 host 面） |
| 规划 | `plan-mode`（entry-local realm） | 规划模式 |
| 压缩 | `compaction-basic` `command-compact` `tool-result-pruner`（同一 realm） | 自动压缩 + /compact + 结果裁剪 |
| 委派 | `tool-subagent-control` `list-agents` `tool-subagent`(spawn) `tool-subagent-fork`(fork) | 子代理委派（continuable） |
| 工作流 | `workflow-worker-thread` `tool-workflow` `tool-ralph`（同一 realm） | 工作流引擎 + 工具 + Ralph 循环 |
| 交互 | `tool-ask-user` `tool-todo` | 提问 + 任务清单 |
| 网页 | `tool-web`（fetch 关闭，60s） | web_search |

> 另有 `minimal`（最小集）、`code`（代码模式）、`cordis`（插件开发模式）预设；
> 可选 `subagent_codex` / `subagent_claude_code` 行默认 `disabled`。

---

## 四、完整包 → 目录映射（附录，约 150 包）

| 包名 | 仓库目录 | 一句话功能 |
|---|---|---|
| dsh | apps/cli | dsh 启动器（profile 启动/插件管理/web 别名） |
| dsh-web-frontend | apps/web | 浏览器前端构建 |
| dsh-base | packages/bundle/base | 每个 profile 的第一层核心组合包 |
| dsh-web-app | packages/bundle/web-app | 浏览器界面组合包 |
| dsh-headless | packages/bundle/headless | 一次性任务组合包 |
| dsh-api-gateway | packages/api/gateway | Typert Remote 调度 + Client API 端点 |
| dsh-api-remotes | packages/api/remotes | 远端 BFF 组装与 Host 查找策略 |
| dsh-attachment / -local | packages/attachment/* | 不可变附件存储接缝 / 本地实现 |
| dsh-app-boot | packages/boot/app-boot | 应用 bin 共享启动胶水 |
| dsh-cmdline | packages/boot/cmdline | 启动器 → 应用插件的不变命令行交接 |
| dsh-client-connection | packages/client/connection | HTTP-up/WebSocket-down 传输客户端 |
| dsh-client-hmr | packages/client/hmr | 开发态前端热重载驱动 |
| dsh-client-locale | packages/client/locale | 中/英 locale 快照与字典 |
| dsh-client-modules | packages/client/modules | 双面客户端模块系统（__DSH_BOOT__） |
| dsh-client-runtime | packages/client/runtime | SlotRegistry / SessionRuntime |
| dsh-client-schema-form | packages/client/schema-form | 设置编辑器 schema/草稿模型层 |
| dsh-client-ui-*（约 30 个） | packages/client/ui-* | 浏览器 UI 插件（见 3.2） |
| dsh-client-web | packages/client/web | Web shell 内核 bootWebShell |
| dsh-client-web-react | packages/client/web-react | Shell 侧 React 胶水 |
| dsh-code-runtime / -worker-thread | packages/code-runtime/* | 代码执行接缝 / worker 实现 |
| dsh-compaction / -basic / -tool-result-pruner / command-compact | packages/compaction/* | 压缩服务 / 自动策略 / 结果裁剪 / 命令 |
| dsh-context 系列（agent-instructions / session-reference / time-context / tmux-context） | packages/context/* | 工作区指令 / 跨会话引用 / 时间 / tmux 上下文 |
| dsh-agent / -loop / -default-model / -tool-presentation / -scope / -session / -system-prompt / -tools | packages/core/* | Agent 核心域 |
| dsh-credentials / -local | packages/credentials/* | 凭据接缝 / 文件实现 |
| dsh-cordis-host-runner / -client-runner / tool-cordis / ui-cordis | packages/extensions/* | 模型可挂载动态插件 |
| dsh-message-feedback / command-feedback | packages/feedback/* | 消息反馈 + 命令 |
| dsh-fs / -local / -sandbox / -observation-policy / tool-fs / tool-fs-search / tool-str-replace-editor | packages/fs/* | 文件系统能力族 |
| dsh-goal / -round-driver / command-goal / tool-goal | packages/goal/* | 目标能力族 |
| dsh-repeat-tool-reminder / tool-call-timeout-policy | packages/guard/* | 工具链守卫 |
| dsh-host-*（webserver / frontend-static / apiproxy / directory-picker / plugin-inventory） | packages/host/* | Host 面服务族 |
| dsh-anonymous-user-id | packages/identity/ | 遥测匿名身份 |
| dsh-commands / user-approval / user-questions / tool-ask-user / permission-presets | packages/interaction/* | 交互能力族 |
| dsh-jobs / -local / tool-jobs | packages/jobs/* | 后台任务能力族 |
| dsh-llm / -deepseek / -pi-ai / -retry / token-meter | packages/llm/* | LLM 能力族 |
| dsh-mcp-client | packages/mcp/ | MCP 服务器桥接 |
| dsh-plan-mode | packages/plan/ | 规划模式 |
| dsh-agent-presets / persona | packages/preset/* | 预设组合 / 人格段落 |
| dsh-invariants | packages/runtime-diagnostics/ | 运行时不变量注册 |
| dsh-sandbox / -local / -policy / -windows-acl | packages/sandbox/* | 沙箱能力族 |
| dsh-schedule | packages/schedule/ | 会话事件日志上的定时提醒 |
| dsh-session-*（checkpoint-policy / persistence / persistence-jsonl / projection / projection-cache / stats / telemetry / telemetry-otel / title / title-first-prompt-llm / title-llm） | packages/session/* | 会话持久能力族 |
| dsh-session-query / -sqlite / log-export | packages/session-query/* | 会话查询 / SQLite FTS5 / 导出 |
| dsh-settings / -file | packages/settings/* | 设置接缝 / 文件实现 |
| dsh-shell / bash-local / bash-sandbox / pwsh-local / pwsh-sandbox / shell-env / tool-bash / tool-bash-persistent / tool-pwsh | packages/shell/* | Shell 执行能力族 |
| dsh-skill / -filesystem / -badge / tool-skill | packages/skill/* | 技能能力族 |
| dsh-spill / -local / -policy | packages/spill/* | 溢出存储能力族 |
| dsh-storage / -json / -domain | packages/storage/* | 存储枢纽 |
| dsh-subagent 系列（subagent / spawn / fork / in-process-driver / tool-subagent / -control / -report） | packages/subagent/* | 子代理能力族 |
| dsh-subprocess / -local | packages/subprocess/* | 子进程接缝 |
| dsh-terminal / -bash | packages/terminal/* | 持久 PTY 会话 |
| dsh-tool-todo | packages/todo/ | todo 工具 |
| dsh-typert-protocol / -registry / -loader | packages/typert/* | 反射元数据协议族 |
| dsh-util 系列（atomic-write / brand / home-paths / launch-environment / native-command / output-retention / timeout） | packages/util/* | 零依赖工具库 |
| dsh-web / -search-deepseek / tool-web | packages/web/* | 网页检索能力族 |
| dsh-workflow / -worker-thread / tool-workflow / tool-ralph | packages/workflow/* | 工作流能力族 |
| dsh-workspace | packages/workspace/ | 工作区实体注册 |
| cordis / cosmokit / schemastery / cordis-plugin-* | vendor/* | 上游框架 |
| node-addon-landlock-run | native/landlock-run/ | Linux 沙箱启动器 |

---

*生成时间：本会话。如需针对某个插件深入（源码位置、配置项、事件），可继续追问。*
