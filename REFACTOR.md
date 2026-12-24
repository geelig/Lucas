# Lucas 重构记录（REFACTOR）

本文件记录 Lucas.app 的「行为不变」重构：每个阶段的边界、改动映射、判定依据、验证结果与回滚方式。
版本号与用户可见行为在全部阶段保持不变。前端 11 个读取源码文本的测试文件（286 条 expect）在 P1/P2 和 P3 首批均未改动；§7 D1/C1 的受影响断言处理规则仍适用于后续批次。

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
| P3 | CSS 首批保守去冗余及可复用声明级证明 | 已接通运行证据转换；成对页面实测、独立验收和提交待办（见 §2C） |
| P4 | 根 Go 包按域机械分文件，保留错误与 store 别名；修复一处存量测试同步 | 独立代码门禁通过，放行本阶段本地提交（见 §2B.6） |
| P5 | 原生 UI 全流程验收、最终构建及回归、推送与安装 | 无备份安装入口已接线并完成开发自测；正式流程未执行（见 §7.5） |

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

`ResourcePanel.tsx` 保留 `styles` 内联 CSS 模板与全部 JSX，并通过 `export type { ... } from '../resourceFormatters'` / `export { resourceAlerts, usageLevel } from '../resourceFormatters'` 维持对外 API（`ResourceMetrics.test.tsx` 仍从 `./ResourcePanel` 导入）。此处承接的是 §3.1 表中旧位置 `ResourcePanel.tsx:161` 那一份 `formatBytes`，现位置为 `frontend/src/resourceFormatters.ts:101`；**函数体与取整规则逐字不变**，三份仍不合并。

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

`useSessionTabs` 与 `useOsDetection` 不含 effect；`usePaletteDraft` 的单一 effect 仍是 `[preferences]`。App 的 13 个 effect 注册与清理顺序逐位不变。`useSessionTabs` 中 `addSessionTab` / `markClosed` / `split` 的 callback 依赖数组补入了稳定的 state setter（`setPreferences` / `setSnapshot`），这是**语义等价，而非逐字不变**；其余依赖与方法体不变。`detectGroupOperatingSystems` 的依赖数组逐字为 `[osDetection, snapshot.groups, snapshot.profiles, loadState, notify]`；`readCommands` 仍是 `useState(readCommands)` 惰性初始化。

### 2A.7 P2 冻结项核对

P2 范围明确为 `b189cb8..9996433`（含 P1 收尾）；`frontend/src/components/TerminalView.tsx` / `FilePanel.tsx` / `Sidebar.tsx` / `CommandDock.tsx`、`frontend/src/main.tsx` 及全部 CSS 在此区间 diff 为空。P2 拆分提交 `9996433` 本身未新增、未修改测试文件；区间内 `8931959` 仅在 `imports.test.ts` 追加 5 例。

### 2A.8 P2 独立验收（2026-12-15）

独立测试及代码审查放行 P2 代码：Go 4 包 / 82 顶层 Test、前端 57 文件 / 428 例全部通过；`b189cb8` 与 `9996433` 构建所得 CSS 都是 **93,832 字节**，两者 SHA-256 同为 `9390646e36536753118434cc8bd00b619937810880e890aa047730a74ac1ef5f`。P2 原生交互未全验，留到 P5，不能把代码放行写成原生全流程验收。

基线区分：最初基线为 `ee4ca90`；P2 验收区间为 `b189cb8..9996433`；P4 实施基线为 `9996433`。

独立测试在 `b189cb8`、`9996433` 各运行 `go test -race ./... -count=1` 均 exit 1，报告 `internal/session/manager_output_test.go` 中 `TestOutputSequenceTracksRawBytes` 回调写 sequence / 测试读 sequence 的竞争。这是存量测试问题、非 P2 引入。P4 第一部分没有修改该测试或 Manager，也未重复全量 race；第二部分获得明确授权后只修复该测试的共享变量同步，全量 race 的实际通过结果见 §2B.5。生产 Manager 未改，不能据此声称生产不存在任何竞争。

---

## 2B. Phase 4（实现与独立代码门禁通过）

### 2B.1 根 Go 包按域机械搬移

实施基线为 `9996433`，分支 `codex/comfort-colors`。全部文件仍在仓库根、同为 `package main`；只按声明分文件，不跨包、不加包装层、不改导出面。

| 基线 `app.go` 行段 / 声明 | 当前文件 | 当前行数 |
|---|---|---|
| 23-69：`Snapshot`、`App`、`NewApp`、`startup`、`shutdown`、`ListState` | `app.go` | 431 → 61 |
| 71-80、302：`SaveProfile`、`DeleteProfile`、`DuplicateProfile`、`SaveGroup`、`DeleteGroup`、`SetGroupOrder`、`ClearCredentials` | `app_profiles.go` | 新增 18 |
| 82-173、199-222、281-295、421-431：`SetVimEnhancedColors`、`hooks`、`OpenSession`、`OpenAdHoc`、`DetectProfileOperatingSystem`、`Write`、`WriteBinary`、`Resize`、`CloseSession`、`AnswerPrompt`、`GetOutput`、`OutputView`、`GetOutputState`、`SetRecording`、`GetSessionMetrics`、`TerminateProcess`（含原注释） | `app_sessions.go` | 新增 163 |
| 224-279：`ListFiles`、`Upload`、`Download`、`Mkdir`、`RenameFile`、`DeleteFile`、`CancelTransfer` | `app_files.go` | 新增 67 |
| 297-301、303-376：`ExportData`、`ImportData`、`ExportDataTo`、`ExportDocumentTo`、`rejectCredentialFields`、`writeExportDocument`、`ImportSSHConfig`（含原注释） | `app_data.go` | 新增 93 |
| 174-198、378-419：`SaveBinaryFile`、`SaveTextFile`、`ListSerialPorts`、`BaudRates`、`PickFile`、`PickFolder`、`PickSavePath`、`ConfigDirectory`、`SetConfigDirectory`、`OpenConfigDirectory`、`RevealInFinder` | `app_system.go` | 新增 81 |

`wruntime` / `appkit` 别名沿用。`main.go`、`connectors.go`、初始化与连接器注册完全不动。`internal/store/store.go` **只有 NewAt 注释修改**：`dir` 是目标 store 目录，`legacyPath` 是旧数据迁移来源（默认 `~/.lucas/profiles.json`），不把旧路径改成当前目录，不改任何迁移代码。

### 2B.2 机械等价证明及兼容边界

`/private/tmp/lucas-refactor/p4-impl/split_verify.py` 从基线 `git show 9996433:app.go` 获取源文；断言所有非空声明/注释行恰好覆盖一次；默认仅校验，首次 `--split` 只有在 HEAD 和 app.go 均等于基线且五个新目标文件不存在时才允许写入。校验读取工作区的六个根 Go 文件（包括未跟踪的新文件），逐条提取完整 type/func 声明，用单声明 `gofmt` 规范化后比较全文，**54 个完整声明全部相等，无重复、无遗漏**。这比仅比较方法名更强：签名、函数体、字面量、字段与 JSON 标签都参与比较；只忽略分文件造成的 gofmt 对齐差异。所有源 import 的集合相等，仅分配到实际使用的文件。

- **45 个 App 导出方法**签名及函数体不变；`App` 的 5 个字段、`Snapshot` 和 `OutputView` 的字段及 JSON 标签不变；`OutputView` 仅搬移一次。
- 不改锁、goroutine、context、回调、Wails 事件或返回顺序。`DuplicateProfile` 仍返回脱敏结果；`OpenAdHoc(save=true)` 仍先保存后连接、失败不回滚；二进制保存仍先选择路径再解码；上传/下载仍先发初始事件再调用文件系统；SSH 导入仍逐条写、失败不回滚。
- `DetectProfileOperatingSystem` 仍是 8 秒 context，defer 实际顺序为先 Close/Wait 后 cancel；metrics/Terminate 仍是 5 秒、信号仍为 `TERM`。
- **不统一错误哨兵**，保留错误类型/身份/文本、`%w` 与原返回顺序；缺失 profile 仍返回 `连接配置不存在或已删除`。
- **保留 store 的五个转发别名**：`Save` / `Delete` / `Duplicate` / `Export` / `Import`。移除会缩小 Go 方法集，可能破坏未枚举的调用方/接口兼容；本轮没有授权删除。
- `frontend/`、CSS、`frontend/wailsjs/`、依赖、版本和真实用户数据目录均不改；P4 仅作本地提交，不启动、不推送、不安装，不创建 tag 或 Release。

### 2B.3 第一部分新增根包测试（第二部分原样保留）

新增 `app_contract_test.go`，两个顶层 Test、七个子用例：

| Test | 子用例 / 验证内容 |
|---|---|
| `TestAppMissingProfileContract` | `OpenSession` / `DetectProfileOperatingSystem` 缺失 profile 文案及零 session 结果 |
| `TestAppProbeCleanupAndErrorContract` | 成功、未知 OS、连接错误、成功后关闭错误、未知 OS 优先于关闭错误；检查错误身份/文本、80×24 参数、无 terminal hooks、8 秒 deadline、Close/Wait 在 cancel 之前、返回时 context 已取消、session 已关闭与 OS 持久化 |

测试复用现有 pipe-backed 假连接器模式（根包无法直接引用 session 包未导出的测试假对象，因此在根包定义最小版本），store 用 `t.TempDir` + 显式 missing legacyPath；无 shell/网络/原生 runtime/真实 store。所有等待有界；显式关闭 pipe，并用 `t.Cleanup` 收尾。普通测试完成后无遗留连接或测试 goroutine。第二部分仍保留根包两个顶层测试、七个子用例；`app_test.go` / `vim_app_test.go` 均零 diff。`internal/session/*` 仅 §2B.5 的指定测试同步修补，其余旧测试及生产实现零 diff。

### 2B.4 第一部分实际门禁（历史自测，未提交）

完整门禁用 `set -e`，Go 根检查后**仅一次前端子 shell**，失败立即停止，日志全部位于 `/private/tmp/lucas-refactor/p4-impl/`：

| 实际命令 / 检查 | 结果 |
|---|---|
| `go build ./...` | exit 0，无输出 |
| `go vet ./...` | exit 0，无输出 |
| `go test ./... -count=1 -json -timeout=120s` | exit 0，4 包 / **84 顶层 Test**（82 → +2）：root 8、internal/app 2、internal/session 63、internal/store 11；零失败 |
| `(cd frontend && npm run test && npm run build)` | exit 0，**57 文件 / 428 例**；含 tsc，1696 modules；JS 889.25 kB / gzip 263.43；CSS 93.83 kB / gzip 17.83 |
| CSS 字节数 / SHA-256 | **93,832** / `9390646e36536753118434cc8bd00b619937810880e890aa047730a74ac1ef5f`，与独立验收基线一致 |
| `go test . -run 'TestApp(MissingProfileContract\|ProbeCleanupAndErrorContract)$' -count=1 -v -timeout=30s` | 2 个顶层、7 个子用例全部通过 |
| `go test -race . -run 'TestApp(MissingProfileContract\|ProbeCleanupAndErrorContract)$' -count=10 -timeout=60s` | exit 0，**仅本次新增根测试**十轮竞态自测通过（3.370s），不代表全量 race 通过 |
| `python3 /private/tmp/lucas-refactor/p4-impl/split_verify.py` | 54 完整声明相等，45 导出方法及字段/标签不变 |
| `git diff --exit-code 9996433 -- frontend main.go connectors.go go.mod go.sum wails.json` | 空，冻结面零改动 |
| `git diff --check` | 无输出 |

第一部分的 `gate-summary.log` / `declaration-proof.log` 保留为历史证据；当时只有普通门禁与新增根测试定向 race 通过，没有全量 race 通过。第二部分实际结果见下节，不能把后续修复结果写成 P2 历史门禁已通过。P3 与 P5 尚未开始，P2 原生交互未全验，原生交互及安装验收仍留到 P5。

### 2B.5 第二部分：指定测试最小同步修补与完整自测（2026-12-15）

**范围只有 `internal/session/manager_output_test.go` 的 `TestOutputSequenceTracksRawBytes` 与本记录。** 上轮未提交的根包拆分、store 注释、两个根测试全部保留，生产 `manager.go` / 伪连接 helper 都未改。

根因是测试局部 `sequence` 由会话读循环回调写入，测试 goroutine 裸读轮询及最终断言；`io.Pipe.Write` 返回只说明数据已被读取，不代表回调已完成。原文实际使用的是 **`Hooks.Sequence`**（生产在同一个读循环里优先调用 Sequence，否则调用 Data），本次沿用 Sequence，不切换 hook。生产输出快照受已有锁保护；本补丁针对已定位的测试共享变量，不推导“生产没有任何竞争”。

最小修法：

- 只添加标准 `sync` import；测试局部添加私有 `sync.Mutex` 与容量 1 完成通道。Sequence 回调锁内写 `sequence`，立即解锁；实际 `value >= 5` 时通过 `select` + `default` 非阻塞通知，不关闭通道、不阻塞读循环。
- 删除忙轮询与 Sleep，改为完成通道 / 原 **2 秒**超时 select。成功及超时诊断都用同一锁复制 `sequence`，解锁后才断言 / Fatalf；快照、Close 不持该测试锁。
- **原两次输入 `abc` / `de` 不变；事件序号仍严格等于 5；`OutputWithSequence` 的序号 5 与数据 `abcde` 联合断言逐字保留。** 没有减少用例、屏蔽 race 或放宽判定。
- 创建假连接后立即 `defer conn.Close()`，覆盖 Open 失败；保留原 `defer m.Close(info.ID)`。LIFO 顺序使 Manager.Close 先关闭 pipe 并等待 readLoop/Wait 结束，再运行兜底连接 Close，复用 helper 既有幂等关闭行为。所有检查有外层时间上限，无真实服务 I/O。

**本轮实际命令及结果**（均在仓库根执行，前端两项在 `frontend`；各项顺序执行，相同 dist 不并行构建；JSON 参数仅用于证据计数）：

| 实际命令 | 退出码 / 结果 | 日志名（`/private/tmp/lucas-refactor/p4-impl/`） |
|---|---|---|
| `go test -race ./internal/session -run '^TestOutputSequenceTracksRawBytes$' -count=1 -timeout=15s` | **0**；1 个目标 Test，通过；1.619s | `sequence-race-1.log` |
| 上一条改为 `-count=20 -timeout=90s` | **0**；20 轮目标 Test 通过；1.627s | `sequence-race-20.log` |
| `go build ./...` | **0**；无输出 | `part2-go-build.log` |
| `go vet ./...` | **0**；无输出 | `part2-go-vet.log` |
| `go test ./... -count=1 -timeout=120s -json` | **0**；4 包 / **84 顶层 Test**，root 8、internal/app 2、internal/session 63、internal/store 11；零失败 | `part2-go-test.jsonl` |
| `go test -race ./... -count=1 -timeout=180s -json` | **0**；4 包 / **84 顶层 Test**；未报告 DATA RACE；session 包 9.153s | `part2-go-race.jsonl` |
| `npm run test` | **0**；**57 文件 / 428 例**，零失败 | `part2-frontend-test.log` |
| `npm run build` | **0**；含 tsc；1696 modules，1.38s；JS 889.25 kB / gzip 263.43 | `part2-frontend-build.log` |
| CSS 字节数 / SHA-256 | **93,832** / `9390646e36536753118434cc8bd00b619937810880e890aa047730a74ac1ef5f`；与已验 P2 基线一致 | `part2-gate-summary.log` |
| `python3 /private/tmp/lucas-refactor/p4-impl/split_verify.py` | **0**；54 完整声明相等，45 方法 / 5 字段 / JSON 标签不变 | `part2-declaration-proof.log` |
| `python3 /private/tmp/lucas-refactor/p4-impl/check_gates.py --part2` | **0**；校验两组 Go JSON 计数、六项全量门禁退出码、前端数量、CSS、原输入/严格断言及冻结面 | `part2-gate-summary.log` |
| `git diff --check` | **0**；无输出 | 由上条校验脚本执行 |

全量门禁执行脚本为 `run_part2_gates.py`，每项实际命令、cwd、退出码写入 `part2-exit-codes.json`；第一部分旧日志不覆盖。校验脚本 `--part2` 仅豁免这一个指定测试文件，同时确认该文件其他两个测试（除 sync import）、两次原输入和完整快照断言不变；所有共享值读取先加锁。冻结检查为 `git diff --exit-code 9996433 -- frontend main.go connectors.go go.mod go.sum wails.json`，以及 `git diff --exit-code 9996433 -- app_test.go vim_app_test.go internal/session internal/app internal/store/crypto.go internal/store/directory.go internal/store/exchange.go ':(exclude)internal/session/manager_output_test.go'`，均为空。store 五个别名仍保留，store.go 仍只改旧迁移来源注释。

以上为开发自测记录，当时 HEAD 为 `9996433`、分支为 `codex/comfort-colors`，未暂存、未提交。独立代码门禁另见下节。

### 2B.6 独立验收与本阶段提交（2026-12-15）

独立静态审查通过：54/54 个完整 Go 声明机械等价，45 个 App 导出方法、5 个字段及 JSON 标签不变；前端、Wails 绑定和生产 Manager 均无差异。仅修复原 Sequence 测试的共享值同步，输入、断言和超时未弱化；store 仅改 NewAt 迁移来源注释，5 个兼容别名保留。

[首次独立验收报告](file:///private/tmp/lucas-refactor/p4-test/P4验收报告.txt)：Go build/vet 通过，指定 Sequence 测试 race 20/20 通过，前端 57 文件 / 428 例及构建通过。产物 CSS 为 **93,832 字节**，SHA-256 `9390646e36536753118434cc8bd00b619937810880e890aa047730a74ac1ef5f`，与 P2 基线一致。该轮严格沙箱阻止 `TestLocalMetricsDarwinBounded` 启动系统 `/usr/bin/top`，普通测试和全量 race 各 **83 通过 / 1 环境失败**；该结果仍成立，不能改记为通过。

[受控本机独立补验报告](file:///private/tmp/lucas-refactor/p4-native-test/P4本机补验报告.txt)：

| 实际命令 | 退出码 / 耗时 | 结果 |
|---|---|---|
| `go test ./... -count=1 -timeout=120s -json` | 0 / 8.85 秒 | 4 包 / 84 顶层 / 10 子例全过，0 失败、0 跳过 |
| `go test -race ./... -count=1 -timeout=180s -json` | 0 / 15.86 秒 | 4 包 / 84 顶层 / 10 子例全过，0 失败、0 跳过，无 `DATA RACE` 报告 |

两轮均运行未修改的系统 `top`，未替换指标。共 8 次已知公网 IP 查询尝试由测试专用 `curl` / `wget` 启动器在请求前阻断，返回失败码且 stdout 为空，未注入值；公网查询成功分支未覆盖。该环境使用临时配置与受控启动器，**不是 OS 级全面隔离**；未知外联与绝对路径访问未全面审计，全量 race 通过也不意味着所有生产并发场景均安全。

补验前后 HEAD、工作区状态及空暂存区均不变；与首次独立验收相同的 227 个文件指纹聚合 SHA-256 为 `1d3989d5537618305b1b0c55adfc0b705cf6a566e584a363c805d853d0f883eb`。补验进程无残留，临时环境和缓存已清理。受控本机结果解除 P4 代码签核阻塞；文档收尾复用有效检查，不重跑测试。本阶段仅收口为一条 `refactor(P4):` 本地提交，P3 CSS 整理及 P5 原生 UI 全流程、最终构建、推送与安装仍未执行。

---

## 2C. P3 首批 CSS 去冗余（待独立验收）

基线 `51aba26`（父 `9996433`），分支 `codex/comfort-colors`。沿用现有视觉，不改 JSX、className、入口样式导入/顺序、已有测试、绑定、依赖或版本。只删除两份 CSS 的 **17 条源码声明**，以及删空的规则；其余未重排。行号均为基线源码行号：

| 批次 | 删除及后置覆盖 | 明确保留 |
|---|---|---|
| A · `refinements.css`，5 条 | L3 `.brand-mark` 的 `width` / `height` 26px → `layout-refine.css:6` 的 24px；L7 侧栏两分支的 `width:100%`，L8 文件/资源两分支的 `width` / `height:100%` → `layout-hardfix.css:2–4` | L7/L8 `flex:1`、L8 `margin:0`、L12 `.file-shell.dock-bottom > .file-panel` 两尺寸及其余规则 |
| B · `modern-ui.css`，12 条 | L4 标题字 12→13px、L15 进程副标题 9→11px → `apple-layout.css:138/144`；L6–14 的标题、指标、网络与进程字号及行最小高度 → `stately.css:48–52,57,59–61`。L8 的中间 16px（`polish.css:73`）和 L15 的中间 10px（`stately.css:62`）不改 | 拖动层、`.resource-peer strong`、终止按钮字号及内边距；286 条源码断言无变动 |

每批顺序执行 `npm run build`，从实际 `dist/index.html` 读取样式链接和原始 CSS 后比对。辅助执行 `node node_modules/vite/bin/vite.js build --minify false --outDir <单独临时目录>`，用于追踪默认构建预先省去的三条指标字号和合并的选择器组，不替代默认构建。辅助产物验证 `apple-design → stately → apple-layout → SettingsDialog` 的实际相对顺序，源码位置映射见 [17 条源声明与覆盖证据](file:///private/tmp/lucas-refactor/p3-impl/final-source-origin-audit.json)。

| 比对 | 默认构建 | 非压缩辅助构建 |
|---|---|---|
| 基线 → A | 5 条被覆盖；0 个未解释差异 | 5 条被覆盖；0 个未解释差异 |
| A → B | 9 项（8 条完整声明 + 1 个合并选择器组分支）；0 个未解释差异 | 12 条被覆盖；0 个未解释差异 |
| 基线 → 最终门禁构建 | 14 项；0 个未解释差异 | A/B 逐批共 17 条 |

默认 CSS 字节数 `93832 → 93763 → 93205`；最终 SHA-256 `b7fdbe71cf02e166f17c9e3b963b8881d2cd7f2986d511cd1c2791af51bed90f`。体积和哈希不是等价依据。

### 2C.1 证明工具与证据格式

在项目根目录用锁文件对应的完整前端开发依赖运行（证明工具从 `frontend` 解析现有 PostCSS，工具本身不安装依赖）：

```sh
node scripts/css-cascade-cases.mjs
node scripts/css-cascade-dump.mjs manifest.json output-dir
node scripts/css-cascade-verify.mjs before.json after.json new-output-dir
# 明确只验构建产物或源码时才加 --symbolic-only
```

自测可用 `CSS_CASCADE_TEST_TMPDIR` 指定已有的临时目录；用例只创建并清理自己的随机子目录。`verify` 要求输出目录的父级已存在，并在读取任何输入清单前独占创建新目录；已存在的路径直接拒绝，不清空、不复用。读取失败可能留下空目录；按本次退出码和新目录的 `comparison.json` 判定，换新目录重试，不把旧报告当成当次输出。

清单为 `version: 1`，`mode: build | source | live`，`styles` 按真实样式表顺序排列。每项含稳定 `id`、零起始 `order`、`source`、`kind`、`media`、`disabled`、`sha256`，以及原文 `text` 或 `file`（二选一）。`file` 必须是相对于清单的非空路径，拒绝绝对路径及盘符限定路径；只接收可信本机清单和样式文件。相对路径检查不是沙箱，不阻止 `..` 或符号链接，提供者须核对解析后的实际文件。构建链接位置用稳定 `id` 对齐，产物文件名可变。

`live` 的 `capture` 记录 `stateId`、三个为 `true` 的标记 `documentStyleOrderRecorded` / `inlineStylesRecorded` / `dynamicLifecycleRecorded`、`rootAttributes`（含 `data-theme`）、`inline[] {element,text,sha256}`（含 `documentElement`）及 `lifecycle[]`。四个已知来源 `ResourcePanel`、`ResourceHistory`、`CommandDock`、`AppearanceStudio` 都必须有实际生命周期记录。每行仅允许 `source`、`lifecycleId`、`status` 和下表所列字段：

| `status` | 必填附加字段 | 与当前样式表的关系 |
| --- | --- | --- |
| `present` | `insertionOrder` | 必须恰有一条当前 `dynamic` 样式，`lifecycleId`、`source`、`insertionOrder` 一致，现时 `text`、`sha256`、`media`、`disabled` 由该样式提供；不允许 `removalOrder` 或卸载内容。 |
| `removed` | `insertionOrder`、`removalOrder`、`text`、`sha256`、`media`、`disabled` | 该实例不在当前样式中。`text` 是实际卸载时的原文，`sha256` 必须匹配其 UTF-8 字节，`media` 为实际字符串，`disabled` 为实际布尔值；两份清单逐项比较，包括原文和元数据。仅确实观测到空样式才用空原文及其哈希，不能用空串或默认值填补缺失观测。 |
| `never-mounted` | 无 | 该来源无当前样式和挂载历史；不能同时有其他挂载实例，不能携带插入、卸载或样式历史字段，即使值为 `null`。 |

`lifecycleId` 在单份清单内唯一；同一来源可以有多个确实挂载过的不同实例。插入、卸载共享非负安全整数的全局事件序号，不能重复；卸载必须晚于插入。序号可有间隔，不代表当前样式表次序，也不要求清单按行排序。`present` 和 `removed` 不能互相替代；独立验收须针对同一实际交互，成对采集打开/在场、切换/关闭后的基线与候选，包含卸载时状态。缺字段或观测时机不明即未完成，不能从当前样式或源码反填。格式完整不等于采集真实，卸载快照也不能证明中间未采样时段一致。

`provenance.jsonl` 保留原文、来源、位置、顺序、分支和条件；`effective.json` 通过有序事件及属性索引表达潜在匹配/交叉与不确定写入（不能安全展开的按通配写入/重置保留）；`proof.json` 列出删除、留存覆盖及未决项。仅证明同一启用、无附加媒体条件样式表内、顶层、非分层、普通重要性的四类长属性常量；仅接受受限简单选择器，要求每个删除分支同优先级且有后置留存覆盖。未知值、变量、回退、简写、特殊条件和复杂分支不作归约。工具不是通用浏览器计算样式引擎；整表换序、未知变化、缺少真实运行输入默认失败。合成夹具只验工具，不计为真实运行证据。

live 清单的普通静态表不能带自有生命周期字段（含空值），四个已知运行时来源不能标为静态；不猜测未知来源。根属性已记录值一律为字符串；根 `style` 可省略重复键，已记录（包括空串）时须与 `documentElement` 行内原文完全相同，并不得与显式属性存在性矛盾。此同侧校验不改变静态消除规则，也不代表运行等价或验收。

### 2C.2 开发自测和验收边界

- 运行输入已按 v1 接线：当前样式采样实际 CSSOM `disabled`，受支持卸载在同步 DOM 删除前采样并由删除记录确认；未知值拒绝转换。保持用户选定的原实测界面。合成转换和成对比较自测不替代真实产品页面验收；成对页面实测、视觉核对和独立签核仍待执行。
- CSS 改动前工具 66 项通过；最后增加原文保守性反例后，17 正例、44 反例、6 契约检查，共 **67 项**，退出 0。默认模式对缺少真实输入的构建清单实际退出 1。
- 本次 live 证明器修复：原 67 项保留，另加 42 项定向检查，共 **109 项**，退出 0；原有独立合成用例 **16 项**，退出 0。CLI 实测新目录正例退出 0；卸载原文变化、输出复用、绝对路径各退出 1。未重跑全量门禁或浏览器；[定向检查与变更指纹](file:///private/tmp/lucas-refactor/p3-proof-fix)。
- `go build ./...`（5.45s）、`go vet ./...`（1.48s）、`go test ./... -count=1 -timeout=120s -json`（5.81s）、`go test -race ./... -count=1 -timeout=180s -json`（16.80s）均退出 0；普通和 race 各 4 包 / 84 顶层 / 10 子例全过，0 跳过，无 `DATA RACE` 报告。
- `npm run test`（4.11s，57 文件 / 428 例）与 `npm run build`（3.50s）均退出 0。冻结文件、测试、入口、原 plist 未改，暂存区为空；没有提交、推送或安装。
- Go 测试使用临时主目录、缓存和离线依赖。两轮实测未改的系统 `top`，8 次已知公网 IP 查询尝试在请求前被拒绝，不替换结果；无本轮后代残留。该环境不提供 OS 级全面禁读禁网，不证明未知外联为零。
- [完整证据目录](file:///private/tmp/lucas-refactor/p3-impl)：包含三个真实默认构建、三个辅助构建、前后声明记录、覆盖证明、完整门禁日志及指纹。`ResourcePanel.tsx:239`、`ResourceHistory.tsx:54`、`CommandDock.tsx:93`、`AppearanceStudio.tsx:137` 的样式模板和 `App.tsx:93/102–103`、`appearance.ts:299–304` 的行内入口本轮只核源码，未捕获页面中的真实文本、次序、装卸及主题/外观值。独立验收需用隔离实例捕获这些输入，并核对品牌、面板停靠/拖动、资源标题/指标/进程等受影响状态以及相关主题切换；不要把 `--symbolic-only` 判定当作运行验收。原生全流程仍归 P5。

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
| 冻结文件 diff | `git diff b189cb8 9996433 -- frontend/src/components/TerminalView.tsx frontend/src/components/FilePanel.tsx frontend/src/components/Sidebar.tsx frontend/src/components/CommandDock.tsx frontend/src/main.tsx ':(glob)frontend/**/*.css'` 为空 | 使用完整路径及明确区间 |
| `git status --short` | 4 个已跟踪文件修改 + 10 个新增源码文件 + 原有未跟踪 `build/darwin/Info.dev.plist` | 未 add 该 plist，未改 `.gitignore` |

### 当前统一门禁（P4 起；P2 的历史 82 Test 结果保留在上文）

```bash
# 整段放在子 shell：任一命令失败即停，不污染调用方当前目录。
(
  set -e
  cd "/Volumes/LUCAS/work/黄明亮/CodeX/lucas-comfort-colors"
  go build ./...
  go vet ./...                 # 必须无输出
  go test ./... -count=1 -timeout=120s        # 4 包；不少于 84 顶层 Test，0 失败
  go test -race ./... -count=1 -timeout=180s  # 同样不少于 84 顶层 Test，0 失败、无 DATA RACE
  (cd frontend && npm run test && npm run build)
  # 前端不少于 57 文件 / 428 例；类型/构建成功，0 失败
)
```

P2 冻结检查：`git diff --exit-code b189cb8 9996433 -- frontend/src/components/TerminalView.tsx frontend/src/components/FilePanel.tsx frontend/src/components/Sidebar.tsx frontend/src/components/CommandDock.tsx frontend/src/main.tsx ':(glob)frontend/**/*.css'` 必须为空。P4 已提交目标检查同一完整路径，基线用 `9996433`、目标用该阶段实际 HEAD；P4 未提交检查用 `git diff --exit-code 9996433 -- frontend/src/components/TerminalView.tsx frontend/src/components/FilePanel.tsx frontend/src/components/Sidebar.tsx frontend/src/components/CommandDock.tsx frontend/src/main.tsx ':(glob)frontend/**/*.css' frontend/wailsjs main.go connectors.go go.mod go.sum wails.json`（包括暂存与工作区），并用 `git status --short` / `git ls-files --others --exclude-standard` 检查新增未跟踪文件是否越界，不能仅靠提交 diff 遗漏新增文件。P4 不改整个前端；P3 CSS 权限仍按 D1/C1，不扩大 P2 冻结到 P3。

CSS 在 P2/P4 应保持 93,832 字节及 §2A.8 SHA-256；体积一致不能代替逐字节比对。P2 历史 race 失败保留记录；P4 第二部分经指定测试同步修补后，全量 race 实际通过见 §2B.5，不以普通 `go test` 通过冒充 race 全绿，也不推导未测试场景的竞争不存在。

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

## 7. 已确认决策（2026-12-11 基线；最新交付决定见 §7.5）

### 7.1 阶段相关

| 编号 | 决策 |
|---|---|
| **D1** | **P3 CSS 断言处理**：把受牵连的断言由「读源码文本」改写为「渲染/结构/计算样式断言」；其余断言原样保留；测试文件数与用例数不得减少；仅允许修改受影响的断言。 |
| **D2** | **P2 拆分范围**：冻结 `TerminalView` / `FilePanel` / `Sidebar` / `CommandDock` 四个文件的 JSX、字符串与 className；只拆 App hooks（`useSessionTabs` / `useBackendEvents` / `useShortcuts` / `useOsDetection` / `AppDialogs`）、ResourcePanel formatters、SettingsDialog、AppearanceStudio。 |
| **D3（历史，备份要求已取代）** | 原要求 P5 把最近 3 份旧 `.app` 备份到 `~/Library/Application Support/LucasBackups/`，与 store 目录隔离，并记录版本 / HEAD SHA / 构建时间。按 §7.5 不再执行该备份方案，也不再要求为此调整备份位置；最终构建产物的签名检查和原生启动验收仍待 P5。 |

### 7.2 追加硬约束

| 编号 | 约束 |
|---|---|
| **C1** | P3 必须做**声明级等价比对**：合并前后分别 dump 每个选择器在最终 cascade 下的有效声明集（含顺序敏感属性），diff 必须为空；改写的测试不得比原断言更弱；286 条断言中未受牵连的原样保留。 |
| **C2（历史，随 D3 取代）** | 原备份目录不得与 store 同目录；现按 §7.5 不备份旧版，保护真实 store 的约束不变。 |
| **C3** | 阶段顺序固定 `P1 → P2（受限）→ P4 → P3 → P5`；commit message 以 `refactor(Pn):` 开头；P5 安装前 `osascript -e 'quit app "Lucas"'` 优雅退出，有界等待 ≤30s，禁止 `kill -9`，存在未保存交互先停下询问用户；不改版本号、不碰配置目录。原全程禁推送已由 §7.5 取代，P4/P3 仍不提前推送。 |

### 7.3 项目经理已定（无需再问）

- `formatBytes` 三份保持原样（合并即改可见文本，属行为变更）。
- 未跟踪的 `build/darwin/Info.dev.plist` 不加 `.gitignore`（避免扩大改动范围），仅在本文记录。
- 不升级依赖、不改版本号、不建 tag、不发 Release；最终推送授权仅按 §7.5 执行。
- 项目无 OSC52，只有 OSC 10/11 颜色查询应答 + 显式剪贴板 API（修正任务书假设）。

### 7.4 提交命名偏差记录

P1 提交信息为 `refactor(phase1): extract pure frontend helpers, keep behavior identical`（`b189cb8`），与 C3 要求的 `refactor(Pn):` 前缀存在偏差（阶段号写成 `phase1` 而非 `P1`）。不改写历史，自 P2 起统一使用 `refactor(Pn):` 形式。

### 7.5 最新交付决定（2026-12-15）

- 用户明确取消旧版应用备份，取代 D3、C2 和原先依赖旧应用副本的安装回滚方案。不为本次交付备份旧 `.app`，也不改变真实 store。
- 最终开发和测试完成后，授权将关联分支常规推送到 `origin` 并安装到本机；P3 首批开发自测不触发推送或安装。P3 的真实运行输入与独立验收未完成；P5 原生 UI 全流程验收、最终构建、推送和安装均未完成。
- 保持版本 `3.4.1`；不创建 tag、不发 Release、不运行 `scripts/upload_github_snapshot.py`；不改 remote 或 Git 配置，不 force push、不 amend、不跳过 hooks。不连接生产，不读取真实凭据，不修改 store 或用户工具配置。
- `scripts/install_macos.sh` 只定位仓库根，并以本机核验的固定绝对 Python 路径执行 `scripts/install_macos.py`（`-I -B`，完整参数原样转发）；换机器或升级解释器须重新核验。安装核心采用经审查的原字节，开发自测 39 项假包夹具通过，帮助与非法参数验证未进入安装。独立临时真实系统主套件为 12/13；`swap-missing` 过强的槽清空断言失败，经原现场复核确认保留可疑候选符合契约。此处不变更清理策略，不代表正式安装放行；最终构建、真实目标条件和原生交互仍待独立验收。

---

## 8. 回滚指引

- 单阶段回滚：`git revert <该阶段 commit>`（仅限尚未推送的本地分支）。本项目流程禁止 `git reset --hard` / `git checkout --` 丢弃工作区。
- Phase 1 回滚等价于恢复 `App.tsx` 并删除 `appHelpers.ts`、`imports.ts` 及对应两个测试文件；无数据格式、无持久化键名、无 wailsjs 绑定变化，因此不需要清理用户数据。
- 安装不保留旧版 `/Applications/Lucas.app` 副本（见 §7.5）；不能假设可用本次备份即时恢复旧版。最终安装及验证结果待 P5 记录。
