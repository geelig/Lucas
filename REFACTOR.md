# Lucas 重构记录（REFACTOR）

本文件记录 Lucas.app 的「行为不变」重构：每个阶段的边界、改动映射、判定依据、验证结果与回滚方式。
版本号与用户可见行为在全部阶段保持不变。前端 11 个读取源码文本的测试文件（286 条 expect）在 P1/P2 内不改动；P3 只按已确认决策改写被 CSS 合并牵连的断言，未受牵连的原样保留（见 §7 D1/C1）。

- 仓库：`hamel-independent` 的 git worktree，分支 `codex/comfort-colors`
- 技术栈：Wails v2.17.1 + Go + React 19 + TypeScript + Vite + Vitest

---

## 0. 基线数据（Phase 0，全部实跑）

| 项 | 基线值 |
|---|---|
| Git | `codex/comfort-colors` @ `ee4ca90`；工作区仅一个未跟踪产物 `build/darwin/Info.dev.plist` |
| Go 构建 | `go build ./...` 通过（≈1.2s） |
| Go 静态检查 | `go vet ./...` 0 告警（≈1.4s） |
| Go 测试 | 4 包 / **82** 个 Test / 通过（≈5.0s） |
| 前端测试 | 55 文件 / **398** 用例 / 通过（≈3.5s） |
| 前端构建 | `tsc -b && vite build` 通过（≈3.4s），1685 modules |
| 产物 | dist 964 KB；JS **885.49 KB**（gzip 261.61）；CSS **93.83 KB**（gzip 17.83） |
| CSS 源码 | 17 个文件 / 107,943 B / 1,499 行 / 1,107 规则 / 9 个 `!important` |

前端测试按性质分类：纯逻辑单测为主；11 个文件用 `readFileSync` 断言 CSS/TSX **源码文本**（`appleLayout` 76、`uiLayout` 42、`terminalVimDecoration` 38、`appleDesign` 25、`uiTheme` 22、`statelyUi` 21、`commandDock` 16、`fileContextMenu` 15、`terminalTypography` 14、`terminalDisconnect` 12、`calmUi` 5 条 expect），这是后续阶段的高风险区。

---

## 1. 阶段进度

| 阶段 | 内容 | 状态 |
|---|---|---|
| P0 | 基线验证 + 重构清单 + 风险地图 | 已完成（未改源码） |
| P1 | 前端纯逻辑层提取与等价性判定 | 已完成 |
| P2 | 大组件拆分（受限：冻结被源码断言钉死的四个文件，见 §7 D2） | 已完成 |
| P3 | CSS 补丁层收敛（按 §7 D1/C1 改写受牵连断言 + 声明级等价比对） | 待进行 |
| P4 | Go 侧分层与错误类型统一 | 待进行 |
| P5 | 全量回归 + 构建安装 + 回滚验证 | 待进行 |

---

## 2. Phase 1：文件 → 新文件映射

| 原位置 | 新文件 | 内容 | 说明 |
|---|---|---|---|
| `frontend/src/App.tsx:34` | `frontend/src/appHelpers.ts` | `errorText` | 逐字搬运 |
| `frontend/src/App.tsx:36-43` | `frontend/src/appHelpers.ts` | `readCommands` | 逐字搬运，仍作为 `useState` 的惰性初始化函数 |
| `frontend/src/App.tsx:45-51` | `frontend/src/appHelpers.ts` | `sortedSnapshot` | 逐字搬运（含 `sessions` 原样透传、丢弃 `groupOrder` 的既有行为） |
| `frontend/src/App.tsx:188-196` | `frontend/src/appHelpers.ts` | `collectGroupScope` / `collectGroupTargets` | 从 `detectGroupOperatingSystems` 中抽出的纯判定部分，循环体逐字保留 |
| `frontend/src/App.tsx:488-557` | `frontend/src/imports.ts` | `importSSH` / `importLegacy` / `importData` | 解析与写入逻辑逐字搬运；仅把 React 侧协作件（`notify` / `loadState` / `setSavedCommands`）改为注入的 `ImportContext` |

行数变化：`App.tsx` 814 → 727（-87 行）；新增源码 `appHelpers.ts` 42 行、`imports.ts` 82 行；新增测试 323 行。

未被移动的 App.tsx 结构：全部 `useState` / `useRef` / `useEffect` / `useCallback`、JSX、className、快捷键分发、Wails 事件订阅均原样保留；`detectGroupOperatingSystems` 的 `useCallback` 依赖数组未变。

### 2.1 刻意跳过的部分及原因

| 项 | 原因 |
|---|---|
| `sendActiveCommand` 外提 | 函数体是「取当前会话 → 单行高风险判定 → 调用后端 → 记录历史」，每一步都依赖闭包状态；唯一可提的判定是单行 `preferences.commandGuard && findHighRiskCommand(...)`，外提只增加一层间接、不减少重复，且 `findHighRiskCommand` 已有 `terminalInputGuard.test.ts` 覆盖 |
| `appearance.ts` 拆分 | 该文件已是单一内聚的纯逻辑模块（调色板计算 / 预设数据 / 存储 / DOM 应用 / 终端主题），拆分只产生跨文件 import 改写与再导出层，无行为或测试收益，且被 6 个以上测试与模块引用 |
| `formatBytes` 合并 | 见 §3，三份语义不同，合并即改变可见文本 |
| 时间格式化合并 | 见 §3，三份输出形态与空值处理不同 |

---

## 2A. Phase 2（受限拆分）：文件 → 新文件映射

### 2A.1 `App.tsx` 拆出 hooks 与对话框聚合

| 原位置（P1 后 `App.tsx`） | 新文件 | 内容 | 调用位置 |
|---|---|---|---|
| 44-45、206-339 | `frontend/src/hooks/useSessionTabs.ts` | `tabs` / `activeTabId` / `tabsRef` / `activeTabIdRef` / `openingProfiles`，派生 `activeTab` / `activeSession` / `activeProfile`，以及 `addSessionTab` / `openProfile` / `connectEdited` / `markClosed` / `closeSession` / `closeTab` / `closeOthers` / `closeAll` / `split` | 紧跟 `loadState` 之后调用（无 effect，不影响注册顺序） |
| 62、107-138 | `frontend/src/hooks/useBackendEvents.ts` | `onSessionState` / `onTransfer` / `onPrompt` / `onCwd` 四个订阅 effect | 与原 4 个 effect 同一位置 |
| 374-410 | `frontend/src/hooks/useShortcuts.ts` | 全局 keydown effect（`matchShortcut` 分发） | 原 keydown effect 的位置 |
| 69 + `detectGroupOperatingSystems` | `frontend/src/hooks/useOsDetection.ts` | `osDetection` 状态、`osDetectionCancel` ref、`detectGroupOperatingSystems` | `toggleRecording` 之前，与原 `detectGroupOperatingSystems` 定义处一致 |
| 类型定义 | `frontend/src/appTypes.ts` | `ProfileEditor` / `GroupEditor` / `DeleteRequest` / `OSDetectionState` | 仅类型 |
| 622-723 的对话框 JSX | `frontend/src/components/AppDialogs.tsx` | 13 个 App 级模态（Profile / Group / Confirm / Settings / Appearance / Import / Command / Palette / Prompt / PanelMenu / History / Transfers / OS 检测），逐字搬运并按原顺序排列 | 原对话框所在位置，`<Toasts>` 之前 |

### 2A.2 `ResourcePanel.tsx` 拆出纯格式化

| 原位置 | 新文件 | 内容 |
|---|---|---|
| 10-31、64-166 | `frontend/src/resourceFormatters.ts` | `ProcessInfo` / `ResourceMetrics` / `SessionDetails` 类型，`protocolLabels` / `stateLabels`，`addressOf` / `openedTimestamp` / `processDisplayName` / `formatDuration` / `openedTimeLabel` / `formatPercent` / `isPrivateAddress` / `formatBytes`，`UsageLevel` / `usageLevel` / `resourceAlerts` |

`ResourcePanel.tsx` 保留 `styles` 内联 CSS 模板与全部 JSX，并通过 `export type { ... } from '../resourceFormatters'` / `export { resourceAlerts, usageLevel } from '../resourceFormatters'` 维持对外 API（`ResourceMetrics.test.tsx` 仍从 `./ResourcePanel` 导入）。此处承接的是 §3.1 表中 `ResourcePanel.tsx:161` 那一份 `formatBytes`，**函数体与取整规则逐字不变**，三份仍不合并。

### 2A.3 `SettingsDialog.tsx` 拆分

| 原位置 | 新文件 | 内容 |
|---|---|---|
| 30 的 `categories` / `Category` / 两个面板级小组件 | `frontend/src/components/SettingsPanels.tsx` | `categories` 元组、`Category` 类型、`PreferenceToggle`、`PanelDockPicker`、`SettingsSection`，以及 `terminal` / `panels` / `connection` / `data` 四类面板 JSX |
| 150-168 的左侧导航 | `frontend/src/components/SettingsCategoryList.tsx` | `aria-label="设置分类"` 的 `<nav>`、`lucas-settings-category` 按钮与 `tone-${id}` 图标 |

`SettingsDialog.tsx` 保留：`SettingsDialogProps`、`category` / `configDir` / `configMessage` / `recording` / `shortcutNotice` 状态、两个 effect（读取配置目录、录制快捷键的 `keydown` 捕获，依赖仍为 `[recording, preferences]`）、`panelActions`、`<Modal>` 外壳，以及**外观面板的 JSX 内联**。

**外观面板为何留在 `SettingsDialog.tsx`**：源码文本测试要求 `components/SettingsDialog.tsx` 内含字体选项字面量 `<option value="ui-monospace, SFMono-Regular, Menlo, monospace">SF Mono</option>`；把它挪进 `SettingsPanels.tsx` 会让该断言失败。这是任务书「SettingsPanels 拆为独立文件」与「该字面量必须保留在 SettingsDialog.tsx」两条约束的冲突点，取舍为：字面量留在原文件，其余四类面板拆出。渲染结果与条件分支顺序不变（`category === 'appearance' ? 外观 : <SettingsPanels/>`，后者内部仍是四个互斥的 `category === ... && ...`）。

### 2A.4 `AppearanceStudio.tsx` 抽出 `usePaletteDraft`

| 原位置 | 新文件 | 内容 |
|---|---|---|
| 112-193 | `frontend/src/hooks/usePaletteDraft.ts` | `appearance` / `hexDrafts` / `draftPreferences` / `message` / `error` / `busy` 状态，`paletteKeyRef`，单一 preference 同步 effect（依赖 `[preferences]` 不变），`setColor` / `setHexDraft` / `commitHexDraft` / `rebaseAppearance` / `setPreference` / `saveAndApply` / `restoreDefaults` / `exportAppearance` |

`AppearanceStudio.tsx` 保留 `colorFields` / `themes` / `studioStyles` 与全部 JSX（预览区、颜色输入、滑杆）。

### 2A.5 行数变化（P1 提交后 → P2）

| 文件 | P1 后 | P2 后 | 变化 |
|---|---|---|---|
| `App.tsx` | 727 | 464 | −263 |
| `components/ResourcePanel.tsx` | 482 | 375 | −107 |
| `components/SettingsDialog.tsx` | 267 | 125 | −142 |
| `components/AppearanceStudio.tsx` | 266 | 188 | −78 |
| 新增 `hooks/useSessionTabs.ts` | — | 171 | +171 |
| 新增 `hooks/usePaletteDraft.ts` | — | 99 | +99 |
| 新增 `hooks/useShortcuts.ts` | — | 73 | +73 |
| 新增 `hooks/useBackendEvents.ts` | — | 47 | +47 |
| 新增 `hooks/useOsDetection.ts` | — | 42 | +42 |
| 新增 `components/AppDialogs.tsx` | — | 166 | +166 |
| 新增 `components/SettingsPanels.tsx` | — | 187 | +187 |
| 新增 `components/SettingsCategoryList.tsx` | — | 24 | +24 |
| 新增 `resourceFormatters.ts` | — | 127 | +127 |
| 新增 `appTypes.ts` | — | 6 | +6 |

### 2A.6 effect 注册顺序核对（13 个，逐位对应）

| 序 | P1 后 `App.tsx` | P2 后位置 | 依赖数组 |
|---|---|---|---|
| 1 | `useEffect(loadState)` | `App.tsx` `useEffect(() => { void loadState(); }, [loadState])` | `[loadState]` |
| 2 | 外观应用 + 订阅 | `App.tsx` 同名 effect | `[preferences.theme, preferences.terminalPalette]` |
| 3 | `onSessionState` | `useBackendEvents` 第 1 个 effect | `[]` |
| 4 | `onTransfer` | `useBackendEvents` 第 2 个 effect | `[]` |
| 5 | `onPrompt` | `useBackendEvents` 第 3 个 effect | `[]` |
| 6 | `onCwd` | `useBackendEvents` 第 4 个 effect | `[]` |
| 7 | preferences 落盘 + `dataset.theme` | `App.tsx` | `[preferences]` |
| 8 | `setVimEnhancedColors` | `App.tsx` | `[preferences.vimEnhancedColors]` |
| 9 | commands 落盘 | `App.tsx` | `[savedCommands]` |
| 10 | 资源指标采样 | `App.tsx` | `[activeSession?.id, activeSession?.state, preferences.resourceMetrics, preferences.metricsInterval, metricsReload]` |
| 11 | 全局 keydown | `useShortcuts` 内唯一 effect | `[activeSession, activeTabId, closeTab, fullscreen, split, tabs, toggleRecording, preferences, revealModule]` |
| 12 | 左侧模块纠正 | `App.tsx` | `[leftPanel, leftModuleKey]` |
| 13 | 右侧模块纠正 | `App.tsx` | `[rightPanel, rightModuleKey]` |

`useSessionTabs` / `useOsDetection` / `usePaletteDraft` 内部无 effect 之外的位置变化：`useSessionTabs` 与 `useOsDetection` 只含 state/ref/`useCallback`，`usePaletteDraft` 的单一 effect 仍是 `[preferences]`；因此整棵树的 effect 顺序、执行时机与清理顺序与 P1 后完全一致。`detectGroupOperatingSystems` 的依赖数组逐字为 `[osDetection, snapshot.groups, snapshot.profiles, loadState, notify]`；`readCommands` 仍是 `useState(readCommands)` 惰性初始化。

### 2A.7 P2 冻结项核对

`TerminalView.tsx` / `FilePanel.tsx` / `Sidebar.tsx` / `CommandDock.tsx` / `main.tsx` 自 `8931959` 起 diff 为空；全部 `*.css` 无改动（CSS 产物仍为 93.83 KB）。P2 未新增、未修改任何测试文件。

---

## 3. 去重判定表（只合并已证明等价的，其余保留）

### 3.1 `formatBytes` —— 三份行为分叉，**不合并**

下表由脚本直接抽取三份源码函数体并执行得到（`/private/tmp/lucas-refactor/check-formatbytes.mjs`，Node 24）：

| 输入 | `utils.ts:31` | `ResourcePanel.tsx:161` | `TransfersDialog.tsx:18` |
|---|---|---|---|
| `0` | `—` | `0 B` | `0 B` |
| `NaN` | `—` | `—` | `0 B` |
| `Infinity` | `Infinity TB` | `—` | `0 B` |
| `-Infinity` | `NaN undefined` | `—` | `0 B` |
| `-5` | `NaN undefined` | `0 B` | `0 B` |
| `1` | `1 B` | `1 B` | `1 B` |
| `999` | `999 B` | `999 B` | `999 B` |
| `1024` | `1.0 KB` | `1.00 KB` | `1.0 KB` |
| `1.5 MB` | `1.5 MB` | `1.50 MB` | `1.5 MB` |
| `5 MB` | `5.0 MB` | `5.00 MB` | `5.0 MB` |
| `12 MB` | `12 MB` | `12.0 MB` | `12 MB` |
| `110 MB` | `110 MB` | `110 MB` | `110 MB` |
| `2 TB` | `2.0 TB` | `2.00 TB` | `2.0 TB` |

规则差异：

| 位置 | 空值/异常守卫 | 取整规则 | 备注 |
|---|---|---|---|
| `utils.ts` | `if (!value) return '—'`（`0`、`NaN` 均命中） | ≥10 或 B 单位取 0 位，否则 1 位 | 负数无守卫，产出 `NaN undefined`（既有缺陷，未修） |
| `ResourcePanel.tsx` | `!Number.isFinite` → `—`；并 `Math.max(0, value)` 钳零 | 单位 0 或 ≥100 取 0 位，≥10 取 1 位，否则 2 位 | 循环除 1024，单位封顶 TB |
| `TransfersDialog.tsx` | `!Number.isFinite \|\| value <= 0` → `'0 B'` | 单位 0 或 ≥10 取 0 位，否则 1 位 | 用 `Math.log` 取单位，封顶 TB |

**结论：三份 `formatBytes` 是行为分叉，不合并。** 它们在 `0`、`NaN`、`Infinity`、负数以及 1.5MB/12MB 等常见值上给出不同文本，合并会改变界面可见内容，属于行为变更。用户已确认保持原样（见 §7）。

### 3.2 时间格式化 —— 三份分叉，保持原样

| 位置 | 入参 | 空/非法 | 同一时刻 `2025-12-11T11:11:11Z` | 单位数月份/日期 |
|---|---|---|---|---|
| `FilePanel.formatFileTime` | ISO 字符串 | `—` / `—` | `2025/12/11 19:11:11` | **补零**：`2025/01/05` |
| `HistoryDialog.formatTime` | 毫秒数 | `Invalid Date`（无守卫） | `2025/12/11 19:11:11` | **不补零**：`2025/1/5` |
| `ResourceHistory`（内联） | 毫秒数 | `Invalid Date` | `19:11:11`（仅时间） | 仅时间 |

实测证据（Node 24 + full-icu）：`new Date(0).toLocaleString('zh-CN',{hour12:false})` → `1970/1/1 08:00:00`，而 `FilePanel` 对同一时刻输出 `1970/01/01 08:00:00`。三者入参类型、粒度、空值行为均不同，不可互换。

### 3.3 `appearance.load()` 默认参数

`terminalSemantic.ts:200`、`terminalSyntax.ts:115/129` 以 `load()` 作为默认参数，每次调用读 localStorage；签名改动会波及 3 个测试文件，Phase 1 不动（属内聚/性能问题，非重复代码）。

### 3.4 顺带发现的既有缺陷（**未修复**，待产品决策）

`importLegacy` 的 `port: Number(profile.port || defaultPort(profile.protocol))` 中 `defaultPort` 分支实际不可达：`normalizeProfile` 在缺失端口时已把 `port` 归一化为 `22`，因此 FTP/Telnet 旧配置导入后端口为 22 而非 21/23。修复会改变导入结果（行为变更），本阶段保持原样，仅在此记录。

`importLegacy` 先写分组、再写连接，且无事务/回滚：若某个 `saveProfile` 失败，已写入的分组会保留在库中（部分导入）。P1 加固测试时已实测该行为并用用例固定，未修改实现。

---

## 4. Phase 1 新增测试

| 文件 | 用例数 | 覆盖 |
|---|---|---|
| `frontend/src/appHelpers.test.ts` | 14 | `errorText`（Error / 字符串 / 数字 / null / 对象 / 空消息）；`readCommands`（缺失键、字段过滤、坏 JSON、非数组、存储抛错）；`sortedSnapshot`（order 回退 0、zh-CN 名称排序、入参不被修改、`sessions` 引用透传）；`collectGroupScope`（多层后代、无关分组、不存在的根、父子环）；`collectGroupTargets`（空 groupId 与无 groupId 被排除） |
| `frontend/src/imports.test.ts` | 16 | `importSSH`（多 Host、HostName/User/Port/IdentityFile 共享、引号剥离、通配符 `*`/`?` 跳过、端口非法回退 22、无 Host 报错且不落库）；`importLegacy`（分组 id 重写与 parentId/profile groupId 重映射、裸数组、缺 profile 列表报错；**写入顺序：先全部 group 再全部 profile**；**profile 写入失败时保留已写分组、跳过 reload 与 notify**）；`importData`（空内容、auto 识别 ssh/legacy、显式格式、Lucas 文档走 backend + 本地命令刷新 + 计数文案；Lucas 文档「先后端文档、再本地数据、最后 reload + notify」的顺序） |

其中「写入顺序」与「失败短路」两组共 5 条用例由 P1 收尾提交 `8931959` 追加（11 → 16），仅新增断言，未改动既有断言。

测试通过 mock `./backend` 的写库方法，保留真实 `normalizeProfile` / `normalizeGroup`，因此断言的是真实归一化结果。

---

## 5. 各阶段验证命令与结果

### Phase 0（基线）

```
go build ./...                 # 通过 ≈1.2s
go vet ./...                   # 0 告警 ≈1.4s
go test ./... -count=1         # 4 包 / 82 Test / 通过 ≈5.0s
cd frontend && npx vitest run  # 55 文件 / 398 用例 / 通过 ≈3.5s
cd frontend && npm run build   # 通过 ≈3.4s；1685 modules
```

### Phase 1

| 命令 | 结果 | 对比基线 |
|---|---|---|
| `cd frontend && npm run build` | 通过（含 `tsc -b` 0 错误，1.27s），1687 modules | 1685 → +2（两个新模块） |
| `cd frontend && npm run test` | **57 文件 / 423 用例全通过**（3.56s） | 55 / 398 → +2 文件 +25 用例，0 用例删除 |
| `npm run build` | 通过（1.27s），1687 modules | 1685 → +2（两个新模块） |
| JS 产物体积 | **885.60 KB**（gzip 261.56） | 885.49 KB（gzip 261.61）：+0.11 KB，来自新增模块边界 |
| CSS 产物体积 | **93.83 KB**（gzip 17.83） | 完全一致（本阶段未触碰 CSS） |
| `go build ./...` | 通过 | — |
| `go vet ./...` | 0 告警 | — |
| `go test ./... -count=1` | 4 包 / **82** 个 Test / 0 失败 | 与基线一致 |
| `git status --short` | 仅 `M frontend/src/App.tsx` + 4 个新增源码/测试文件 + 原有未跟踪 `build/darwin/Info.dev.plist` | 无越界改动 |

### Phase 1 收尾（提交 `8931959`，文档订正 + 测试加固）

| 命令 | 结果 | 对比 Phase 1 |
|---|---|---|
| `go build ./...` | 通过 | — |
| `go vet ./...` | 0 输出 | — |
| `go test ./... -count=1` | 4 包 / **82** 个 Test / 0 失败 | 一致 |
| `cd frontend && npm run test` | **57 文件 / 428 用例全通过** | 423 → +5（仅 `imports.test.ts` 新增） |
| `cd frontend && npm run build` | 通过，1696 modules；JS **885.60 KB**（gzip 261.56） | 885.60 KB 不变；模块数含测试无关模块 |

### Phase 2（提交二）

| 命令 | 结果 | 对比 Phase 1 |
|---|---|---|
| `cd frontend && npx tsc -b` | 0 错误 | — |
| `cd frontend && npm run test` | **57 文件 / 428 用例全通过**（2.76s） | 用例数与文件数不变（P2 未改测试） |
| `cd frontend && npm run build` | 通过，**1696 modules**；JS **889.25 KB**（gzip 263.43） | +3.65 KB，来自新增模块边界与导出再导出；无新依赖 |
| CSS 产物 | **93.83 KB**（gzip 17.83） | 与基线完全一致（未触碰 CSS） |
| `go build ./...` / `go vet ./...` / `go test ./... -count=1` | 通过 / 0 输出 / 4 包 82 Test 全 ok | 与基线一致 |
| 冻结文件 diff | `git diff 8931959 -- TerminalView.tsx FilePanel.tsx Sidebar.tsx CommandDock.tsx main.tsx` 为空 | 0 改动 |
| `git status --short` | 4 个已跟踪文件修改 + 10 个新增源码文件 + 原有未跟踪 `build/darwin/Info.dev.plist` | 未 add 该 plist，未改 `.gitignore` |

### 各阶段统一门禁（P2 起逐提交执行）

```bash
cd "/Volumes/LUCAS/work/黄明亮/CodeX/lucas-comfort-colors"
go build ./...                 # 必须通过
go test ./...                  # 4 包 / 82 Test 全 ok
go vet ./...                   # 必须无输出
cd frontend && npm run test    # ≥423 passed，0 failed（用例数只增不减）
cd frontend && npm run build   # 必须成功；CSS 产物保持 93.83 KB
```

附加核对：`git diff --stat` 无冻结文件与 `*.css` / `main.tsx`；`git diff <上一阶段>..HEAD -- frontend/src/components/{TerminalView,FilePanel,Sidebar,CommandDock}.tsx` 为空。

---

## 6. 后续阶段的红线（来自 Phase 0 源码断言实测）

1. **不要改** `TerminalView.tsx` 中的 `classList.toggle('alternate-screen', screenGuard.isActive)`、`lineHeight: preferences.terminalLineHeight,`、`className="terminal-disconnected"`、`session.state === 'closed' ? '会话已关闭' : '连接已中断'`、`onClick={onReconnect}`、`<Power size={14} />`、`data-state={session.state}`。
2. **不要改** `FilePanel.tsx` 中的 `onContextMenu={(event) => showMenu(event, entry)}`、`backend.pickFile('选择要上传的文件')`、`<HorizontalScrollbar target={fileTable}`。
3. **不要改** `Sidebar.tsx` 中 `8 + depth * 20`、`size={16}`；`Sidebar.test.tsx` 断言 `class="group-row "`（含行尾空格）与 `style="padding-left:28px"`。
4. **不要改** `CommandDock.tsx` / `ResourcePanel.tsx` 的内联 CSS 字符串位置（`commandDock.test`、`fileContextMenu.test` 直接在其中取块）。
5. **不要改** `main.tsx` 的 import 顺序：`apple-design.css → stately.css → apple-layout.css` 必须保持为最后三条。
6. **CSS 合并只在 P3 做，且必须按 §7 D1/C1 执行**：改名、合并选择器、重排属性都会打破现有断言；P3 需先做声明级等价比对，再仅改写受牵连的断言，未受牵连的 286 条断言原样保留。
7. `uiLayout.test.ts:59` 对 `App.tsx` 只有两条**负向**断言（不得含 `status-session`、`ConnectionAddress`），本次改动已确认不触发。

---

## 7. 已确认决策（用户拍板，2026-12-11，后续阶段不得自行推翻）

### 7.1 阶段相关

| 编号 | 决策 |
|---|---|
| **D1** | **P3 CSS 断言处理**：把受牵连的断言由「读源码文本」改写为「渲染/结构/计算样式断言」；其余断言原样保留；测试文件数与用例数不得减少；仅允许修改受影响的断言。 |
| **D2** | **P2 拆分范围**：冻结 `TerminalView` / `FilePanel` / `Sidebar` / `CommandDock` 四个文件的 JSX、字符串与 className；只拆 App hooks（`useSessionTabs` / `useBackendEvents` / `useShortcuts` / `useOsDetection` / `AppDialogs`）、ResourcePanel formatters、SettingsDialog、AppearanceStudio。 |
| **D3** | **P5 旧版备份**：目录 `~/Library/Application Support/LucasBackups/`，**必须与 store 目录 `~/Library/Application Support/Lucas`（`credentials.json` / `credentials.key` / `profiles.json`，mode 700）隔离**；保留最近 3 份 `.app`，每份记录版本 / HEAD sha / 构建时间；替换前 `codesign --verify` 通过且能实际启动。现有 `scripts/install_macos.sh:15` 备份到 `/private/tmp`，P5 必须改。 |

### 7.2 追加硬约束

| 编号 | 约束 |
|---|---|
| **C1** | P3 必须做**声明级等价比对**：合并前后分别 dump 每个选择器在最终 cascade 下的有效声明集（含顺序敏感属性），diff 必须为空；改写的测试不得比原断言更弱；286 条断言中未受牵连的原样保留。 |
| **C2** | 备份目录不得与 store 同目录（细节同 D3）。 |
| **C3** | 阶段顺序固定 `P1 → P2（受限）→ P4 → P3 → P5`；commit message 以 `refactor(Pn):` 开头；P5 安装前 `osascript -e 'quit app "Lucas"'` 优雅退出，有界等待 ≤30s，禁止 `kill -9`，存在未保存交互先停下询问用户；全程不 push、不改版本号、不碰配置目录。 |

### 7.3 项目经理已定（无需再问）

- `formatBytes` 三份保持原样（合并即改可见文本，属行为变更）。
- 未跟踪的 `build/darwin/Info.dev.plist` 不加 `.gitignore`（避免扩大改动范围），仅在本文记录。
- 不升级依赖、不改版本号、不 push、不建 tag、不发 Release。
- 项目无 OSC52，只有 OSC 10/11 颜色查询应答 + 显式剪贴板 API（修正任务书假设）。

### 7.4 提交命名偏差记录

P1 提交信息为 `refactor(phase1): extract pure frontend helpers, keep behavior identical`（`b189cb8`），与 C3 要求的 `refactor(Pn):` 前缀存在偏差（阶段号写成 `phase1` 而非 `P1`）。不改写历史，自 P2 起统一使用 `refactor(P2):` 形式。

---

## 8. 回滚指引

- 单阶段回滚：`git revert <该阶段 commit>`（仅限尚未推送的本地分支）。本项目流程禁止 `git reset --hard` / `git checkout --` 丢弃工作区。
- Phase 1 回滚等价于恢复 `App.tsx` 并删除 `appHelpers.ts`、`imports.ts` 及对应两个测试文件；无数据格式、无持久化键名、无 wailsjs 绑定变化，因此不需要清理用户数据。
- 安装包回滚见 Phase 5 记录（备份旧的 `/Applications/Lucas.app` 后替换）。
