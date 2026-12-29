# 宿主漂移：观察项与升级检查清单

当前工作树 `dsh-v0.4.1-alpha.1` 相对基线 `0.3.0-rc.1` 的差异记入「观察项」，不改代码、不据此升 devDep；升级按「检查清单」过。

## 观察项

- **平台模块表**：本仓两份副本比宿主 `platform.ts` 少一项 `@deepseek-ai/dsh-client-ui-dockkit`——当前无碍，宿主若把本仓在用的模块移出表则会被打进浏览器包。升宿主时两份一起逐位比对。
- **pi-ai `listModels` 对未解析凭据返回空清单**：`memory.ts` 区分「读失败」与「成功但空」，故未配凭据的自定义提供方记忆被清，口径接受。
- **`Pill` 的形态由 `onClick` 是否存在决定**（无则静态 `span`、有则 `button`；无 `:disabled` 规则）⇒ 卡片「恒定展示行」用「不传 `onClick`」表达不可操作态，置灰走本地 `.dsh-mf-pillLocked`。
- **「经典设置」依赖宿主两件事**：账号包服务缺席则 fiber PENDING、不认领 `settings.launcher`，侧栏底显示外壳自己的回退触发器（本仓复刻的正是它）；以及遮蔽规则（`priority` 升序、最小者渲染；`registrant` = 注册方 fiber 名）。宿主改这两条须复核 `src/client/classic-setting.tsx`。
- **`settings.models.footer` 的 SlotMap 定义在 `dsh-client-ui-settings-models` 而非 ui-settings**——搜 slot 定义时别只搜后者。

## 升级检查清单

### 打包与模块表

- 逐位比对 `BROWSER_HOST_BASELINE`（`eslint.config.ts`）与 `CLIENT_EXTERNALS`（`scripts/build-externals.mjs`）同宿主 `platform.ts`（`0.3.0-rc.1` 仅多 `dockkit`；`0.4.1-alpha.1` 另多 `cordis`）。
- 复核 `lib/index.js` 首行仍是外置 import。

### 类型与符号

- 对所有宿主类型导入跑 typecheck；**值导入的符号漂移 typecheck 抓不到**，须人工比对 `@deepseek-ai/dsh-client-ui-primitives` 用到的全部符号。
- 逐字段比对 `TerminalBlockLabels`。
- 复核 `@deepseek-ai/dsh-session` 包根与 `@deepseek-ai/dsh-api-session-controller/client` 对 `Context.sessions` 的声明合并是否仍冲突（未解则保留 `imports.md` 的四处契约复制）。

### 运行时面

- 复核 `uiWorkspace.openSession` 仍是换 `mainView` 的唯一入口（`UiWorkspaceService.mainReference` 是私有字段）。
- 复核适配器是否仍兑现 `options.signal`（超时两级硬闸靠它传中止）。
- 复核 `ctx.sessions.binding()`（返回 `undefined`）与 `ctx.modelDirectories.directoryFor()`（抛错）的失败契约，互换会让记忆链路 try/catch 失准。

### LLM

- 复核 `classifyPiAiError` 的文案正则（它决定 `TRANSPORT` / `STREAM_CLOSED` 的归一化来源）；码清单见 `literals.md`。

### slots / locale

- 复核五个 slot key、`rowConfigKey` 拼接、`PropsLocale`（`t` 只在声明 `locale:` 时上 props）；另复核 `settings.launcher` 的遮蔽规则与 `registrant` 盖名方式。

### 子智能体注入面

- `agent/request` 仍可 prepend 且种子仍 `deepFreeze`；未打 scope 标签的 ctx 仍全局收事件；`ctx.agents.get()` 仍返回富面 `Agent`；`session.requestHeader()` 仍只反映父已发过的请求；`sessionProjections.stateOf` 的 `modelSelection` 形状与 pending 语义未变。
- 路由固定在 `agent/pre-step` 里经 `agent.model.select()` 切换，`agent/request` 禁改路由（校验 throw、该步失败）；`agent/route` 事件名已移除。
- `sessionProjections.stateOf` 标 `@deprecated`（每 registry 每 key 一次 warn）、`register` 返回 `Promise<ProjectionHandle>`；`modelSelection` 投影注册方由 session-controller 迁至 agent-loop（`stateVersion` 3，本仓只读、形状未变），本仓维持 `stateOf`。

### 档位自调

- `tools.register` definition 形状与 `systemPrompt.section` 形状；`selectModel` 失败仍抛 `RemoteError`；`resolveModelInfo` 返回的 `reasoning` 形状未变。

### 会话状态源分版

- 关联服务键分版见 `client.md`（`0.4.0-alpha.1` 起由 `.` 改为 `:`）。

### 浏览器标题前缀

- 复核 `DocumentTitle` 仍以 `useEffect` 写 `document.title` 且无 title 插槽：`src/client/title-indicator.ts` 的 MutationObserver 以此为前提；宿主改写入方式须重测前缀是否被覆盖 / 回环。

### 功能专属

- 宿主版本读取面检查：Node 半 `pluginPackages.packageOf`（见 `runtime.md`）、浏览器半 `window.__DSH_BOOT__.release.version`；读不到按点号键注入（不空转）。
- 「本地化推理级别」三条：远程方法仍装成可配置访问器；「方法先于依赖方装载」的同步窗口仍在；档位显示名仍由适配器按 id 现算（宿主若自带本地化词条或渲染插槽，本层可撤）。
