# Lucas 重构记录（REFACTOR）

本文件记录 Lucas.app 的「行为不变」重构：每个阶段的边界、改动映射、判定依据、验证结果与回滚方式。
版本号与用户可见行为在全部阶段保持不变；前端测试中读取源码文本的断言（共 11 个文件 / 286 条 expect）不改动。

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
| P2 | 大组件拆分（受限：冻结被源码断言钉死的文件） | 待进行 |
| P3 | CSS 补丁层收敛（依赖用户对「断言型测试」的决策） | 待进行 |
| P4 | Go 侧分层与错误类型统一 | 待进行 |
| P5 | 全量回归 + 构建安装 + 回滚验证 | 待进行 |

---

## 2. Phase 1：文件 → 新文件映射

| 原位置 | 新文件 | 内容 | 说明 |
|---|---|---|---|
| `frontend/src/App.tsx:34` | `frontend/src/appHelpers.ts` | `errorText` | 逐字搬运 |
| `frontend/src/App.tsx:36-43` | `frontend/src/appHelpers.ts` | `readCommands` | 逐字搬运，仍作为 `useState` 的惰性初始化函数 |
| `frontend/src/App.tsx:45-51` | `frontend/src/appHelpers.ts` | `sortedSnapshot` | 逐字搬运（含 `sessions` 原样透传、丢弃 `groupOrder` 的既有行为） |
| `frontend/src/App.tsx:186-196` | `frontend/src/appHelpers.ts` | `collectGroupScope` / `collectGroupTargets` | 从 `detectGroupOperatingSystems` 中抽出的纯判定部分，循环体逐字保留 |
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

## 3. 去重判定表（只合并已证明等价的，其余保留）

### 3.1 `formatBytes` —— 三份分叉，保持原样

| 位置 | 输入 0 | 5 MB | 110 MB | 非有限数 | 小数位规则 |
|---|---|---|---|---|---|
| `utils.ts:31` | `—` | `5.0 MB` | `110 MB` | 走 `Math.log` 原样计算 | ≥10 或 B 单位取 0 位，否则 1 位 |
| `ResourcePanel.tsx:161` | `—` | `5.00 MB` | `110.0 MB` | `—` | <10 取 2 位，<100 取 1 位，否则 0 位 |
| `TransfersDialog.tsx:18` | `0 B` | `5.0 MB` | `110 MB` | 未特殊处理 | ≥10 取 0 位，否则 1 位 |

结论：同一数字在三处渲染出不同文本，合并属于**行为变更**，Phase 1 不动。若后续要统一，需用户指定以哪一份为准并接受界面文本变化。

### 3.2 时间格式化 —— 三份分叉，保持原样

| 位置 | 入参 | 空/非法 | 同一时刻 `2025-12-11T11:11:11Z` | 单位数月份/日期 |
|---|---|---|---|---|
| `FilePanel.formatFileTime` | ISO 字符串 | `—` / `—` | `2025/12/11 19:11:11` | **补零**：`2025/01/05` |
| `HistoryDialog.formatTime` | 毫秒数 | `Invalid Date`（无守卫） | `2025/12/11 19:11:11` | **不补零**：`2025/1/5` |
| `ResourceHistory`（内联） | 毫秒数 | `Invalid Date` | `19:11:11`（仅时间） | 仅时间 |

实测证据（Node 24 + full-icu）：`new Date(0).toLocaleString('zh-CN',{hour12:false})` → `1970/1/1 08:00:00`，而 `FilePanel` 对同一时刻输出 `1970/01/01 08:00:00`。三者入参类型、粒度、空值行为均不同，不可互换。

### 3.3 `appearance.load()` 默认参数

`terminalSemantic.ts:200`、`terminalSyntax.ts:115/129` 以 `load()` 作为默认参数，每次调用读 localStorage；签名改动会波及 3 个测试文件，Phase 1 不动（属内聚/性能问题，非重复代码）。

### 3.4 顺带发现的既有缺陷（**未修复**，需产品决策）

`importLegacy` 的 `port: Number(profile.port || defaultPort(profile.protocol))` 中 `defaultPort` 分支实际不可达：`normalizeProfile` 在缺失端口时已把 `port` 归一化为 `22`，因此 FTP/Telnet 旧配置导入后端口为 22 而非 21/23。修复会改变导入结果（行为变更），本阶段保持原样，仅在此记录。

---

## 4. Phase 1 新增测试

| 文件 | 用例数 | 覆盖 |
|---|---|---|
| `frontend/src/appHelpers.test.ts` | 14 | `errorText`（Error / 字符串 / 数字 / null / 对象 / 空消息）；`readCommands`（缺失键、字段过滤、坏 JSON、非数组、存储抛错）；`sortedSnapshot`（order 回退 0、zh-CN 名称排序、入参不被修改、`sessions` 引用透传）；`collectGroupScope`（多层后代、无关分组、不存在的根、父子环）；`collectGroupTargets`（空 groupId 与无 groupId 被排除） |
| `frontend/src/imports.test.ts` | 11 | `importSSH`（多 Host、HostName/User/Port/IdentityFile 共享、引号剥离、通配符 `*`/`?` 跳过、端口非法回退 22、无 Host 报错且不落库）；`importLegacy`（分组 id 重写与 parentId/profile groupId 重映射、裸数组、缺 profile 列表报错）；`importData`（空内容、auto 识别 ssh/legacy、显式格式、Lucas 文档走 backend + 本地命令刷新 + 计数文案） |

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

### Phase 1（本次）

| 命令 | 结果 | 对比基线 |
|---|---|---|
| `npx tsc -p tsconfig.json` | 通过，0 错误 | — |
| `npx vitest run` | **57 文件 / 423 用例全通过**（3.56s） | 55 / 398 → +2 文件 +25 用例，0 用例删除 |
| `npm run build` | 通过（1.27s），1687 modules | 1685 → +2（两个新模块） |
| JS 产物体积 | **885.60 KB**（gzip 261.56） | 885.49 KB（gzip 261.61）：+0.11 KB，来自新增模块边界 |
| CSS 产物体积 | **93.83 KB**（gzip 17.83） | 完全一致（本阶段未触碰 CSS） |
| `go build ./...` | 通过 | — |
| `go vet ./...` | 0 告警 | — |
| `go test ./... -count=1` | 4 包 / **82** 个 Test / 0 失败 | 与基线一致 |
| `git status --short` | 仅 `M frontend/src/App.tsx` + 4 个新增源码/测试文件 + 原有未跟踪 `build/darwin/Info.dev.plist` | 无越界改动 |

---

## 6. 后续阶段的红线（来自 Phase 0 源码断言实测）

1. **不要改** `TerminalView.tsx` 中的 `classList.toggle('alternate-screen', screenGuard.isActive)`、`lineHeight: preferences.terminalLineHeight,`、`className="terminal-disconnected"`、`session.state === 'closed' ? '会话已关闭' : '连接已中断'`、`onClick={onReconnect}`、`<Power size={14} />`、`data-state={session.state}`。
2. **不要改** `FilePanel.tsx` 中的 `onContextMenu={(event) => showMenu(event, entry)}`、`backend.pickFile('选择要上传的文件')`、`<HorizontalScrollbar target={fileTable}`。
3. **不要改** `Sidebar.tsx` 中 `8 + depth * 20`、`size={16}`；`Sidebar.test.tsx` 断言 `class="group-row "`（含行尾空格）与 `style="padding-left:28px"`。
4. **不要改** `CommandDock.tsx` / `ResourcePanel.tsx` 的内联 CSS 字符串位置（`commandDock.test`、`fileContextMenu.test` 直接在其中取块）。
5. **不要改** `main.tsx` 的 import 顺序：`apple-design.css → stately.css → apple-layout.css` 必须保持为最后三条。
6. **CSS 合并在决策项确认前不做**：任何改名、合并选择器、重排属性、调整空格都会打破断言；`SettingsDialog.css` 由组件静态引入，构建后位于级联末位，迁移它同样失败。
7. `uiLayout.test.ts:59` 对 `App.tsx` 只有两条**负向**断言（不得含 `status-session`、`ConnectionAddress`），本次改动已确认不触发。

---

## 7. 待用户决策项（沿用 Phase 0，尚未拍板）

1. 源码/CSS 断言型测试如何处理：A 改为渲染或计算样式断言（需改测试）｜B 保留断言、只删死规则｜C 先建视觉回归基线。
2. 是否允许为换取重构空间而修改现有测试（数量不减、断言内容变）——决定 P2 能否触碰被钉死的 6 个文件。
3. `formatBytes` 三份分叉是否保持原样（**建议保持**）。
4. P5 旧版本备份目录：`/private/tmp` 可能被清理，是否改到 `~/Library/Application Support/Lucas/backups/`。
5. 未跟踪的 `build/darwin/Info.dev.plist` 是否加入 `.gitignore`。

---

## 8. 回滚指引

- 单阶段回滚：`git revert <该阶段 commit>` 或 `git reset --hard <上一阶段 commit>`（仅限尚未推送的本地分支）。
- Phase 1 回滚等价于恢复 `App.tsx` 并删除 `appHelpers.ts`、`imports.ts` 及对应两个测试文件；无数据格式、无持久化键名、无 wailsjs 绑定变化，因此不需要清理用户数据。
- 安装包回滚见 Phase 5 记录（备份旧的 `/Applications/Lucas.app` 后替换）。
