# LucasTerm

LucasTerm 是一款本地优先的终端与远程文件工作区，提供连接管理、终端、SFTP/FTP 文件管理、资源监控、命令历史和可配置外观。主体使用 Go、Wails、React、TypeScript 和 xterm.js 独立实现。

当前发布版本：**3.4.14**。

### v3.4.14 更新

- 文件管理器自动刷新：终端里新建/删除/修改文件（如 rm、touch、上传落地）约 2 秒内自动同步到面板，无需手动点刷新；保留当前选中项，选中文件被删则自动取消选中；窗口失焦/后台暂停轮询，回到前台立即刷新。

### v3.4.13 更新

- 修复拖拽文件到文件管理器白屏：拖放不再触发 WebView 默认打开文件行为；「松开以上传」浮层改为穿透点击，落点按面板几何判断，Finder 拖入即可上传（此前浮层挡住落点导致上传被丢弃）。
- 新增全局错误边界：任何界面渲染异常都会显示可重试的提示卡片，不再整窗白屏。

### v3.4.12 更新

- 修复 Linux 上本地终端正常退出被误判为连接错误：Linux PTY 在 shell 退出后返回 EIO，现统一归一化为 EOF，会话正常进入「已关闭」并显示就地重连卡片（macOS/Windows 行为不变）。

### v3.4.11 更新

- 「重新连接」改为原终端就地重连：保留同一标签页、历史输出与滚动位置，不再新开一个会话；重连失败在原会话上提示并可继续重试。

### v3.4.10 更新

- 三平台 Release 全绿收尾：SFTP 取消回归测试在 Windows CI 跳过（该平台的分阶段回环 SSH 测试服务器在密钥交换阶段停滞，属测试基建限制；取消响应性由 macOS/Linux 矩阵与单元测试覆盖）。功能与配色同 v3.4.7。

### v3.4.9 更新

- 三平台 Release 修复收尾：安装器测试在低于 Python 3.11 的 CI Linux 环境按版本跳过（安装器本身要求 3.11+）；Windows 慢速 CI 的 SFTP 阶段等待放宽到 20s，消除偶发超时误报。功能与配色同 v3.4.7。

### v3.4.8 更新

- 修复三平台 Release 构建：darwin 专属内核测试移入 `//go:build darwin` 文件（Windows/Linux 不再编译失败）；Windows 上"recordings 为普通文件"不触发迁移失败的平台差异测试按平台跳过。功能与配色同 v3.4.7。

### v3.4.7 更新

- 会话地址端口号由亮紫改为亮绿（#7ee787）：侧栏与资源面板的用户名/主机/端口 = 亮青/亮蓝/亮绿，彻底去除紫色与粉色。

### v3.4.6 更新

- 侧栏会话列表与资源面板的地址配色同步换为高亮 Snazzy 亮色系：用户名亮青、主机亮蓝、端口亮紫，与终端 16 色一致；告别暗淡的灰紫/薰衣草色，全程无粉色。

### v3.4.5 更新

- 会话配色整体更换为高亮度亮色系（Snazzy 风格 16 色 ANSI + 语义角色）：告别暗淡的深色 ANSI，紫色取代全部粉色系，时间戳与注释灰更亮。

### v3.4.4 更新

- 彻底修复丢键：zsh 提示符标记重写改为无损策略——检测到键入回显（含退格整行重绘）与标记交错时放弃重写、原样放行，任何按键不再被吞掉或错位；提示符即时落地不再等待空闲计时器。
- 会话配色替换为 WindTerm dige-black 原版提取值：16 色 ANSI、语法角色、灰色时间戳与 50% 蓝色选区，与 WindTerm 逐项一致。
- 资源面板活动会话卡彻底去掉底色（透明），仅保留左侧指示条。

### v3.4.3 更新

- 修复键入字符偶发不回显、需要重试的问题：目录探测只在回车后触发，不再为每个按键开 SSH 通道；回显字节不再卡在缓冲层。
- 会话目录改由操作系统内核观测（/proc、proc_pidinfo），cd、su、Tab 补全均准确跟随，失败保留旧值。
- 资源面板与活动会话卡去掉黄绿底色，统一为 WindTerm 风格选中蓝；CPU/内存/网络数值改为冷静蓝灰配色。
- WindTerm 风格界面与配色、文件管理器目录跟随修复、名称与图标全面更新为 LucasTerm。

## 功能

- **连接管理**：SSH、Telnet、串口、FTP 和本地 Shell；分组、搜索、复制、拖动排序、系统图标检测。
- **终端体验**：单击定位、双击或 Enter 连接；分屏、搜索、选择复制、右键粘贴、多行粘贴确认。
- **安全保护**：主机指纹确认、密钥变更二次确认、可配置高风险命令拦截、AES-GCM 凭据加密。
- **命令配色**：命令、参数、路径、权限、文件类型、JSON、日志级别、错误、警告和成功信息均可配色。
- **文件工作区**：远程目录跟随、七列表格、上传下载、重命名、新建目录、删除和传输记录。
- **资源管理**：连接状态、用户、地址、CPU、内存、网络速率与进程管理。
- **效率工具**：常用命令、历史命令、批量发送、配置导入导出和配置目录迁移。
- **界面定制**：左右模块自由停靠、面板宽度调整、深浅主题、字体与完整颜色角色设置。

## 下载

前往 [Releases](https://github.com/geelig/LucasTerm/releases) 获取对应平台安装包。

| 平台 | 发布文件 | 说明 |
|---|---|---|
| macOS（Apple Silicon） | `LucasTerm-3.4.14-macos-arm64.zip` | 解压后打开 `LucasTerm.app` |
| Windows x64 | `LucasTerm-3.4.14-windows-amd64.zip` | 解压后运行 `LucasTerm.exe` |
| Linux x64 | `LucasTerm-3.4.14-linux-amd64.tar.gz` | 解压后运行 `LucasTerm` |
| HarmonyOS | 暂不提供 | 当前 Wails 目标平台不包含鸿蒙，需独立 ArkTS 适配，不以其他平台包冒充 |

Linux 解压后如缺少执行权限，可在终端执行 `chmod +x LucasTerm`。不同操作系统的安全策略可能要求用户确认应用来源。

## 数据与安全

- 默认数据目录：macOS 为 `~/Library/Application Support/Lucas`（沿用旧数据目录）；其他桌面系统使用对应的用户配置目录。
- SSH 主机记录使用 `~/.ssh/known_hosts`。主机密钥变化时不会自动信任，必须核对新指纹并明确接受。
- 密码和私钥口令使用本机独立密钥加密保存，配置备份不包含这些凭据。
- 命令历史和常用命令可随备份导出并在导入时合并去重。
- 不连接任何远程服务即可使用本地 Shell、配置和外观功能。

## 从源码构建

要求：Go 1.26、Node.js 22、Wails CLI 2.17.1、Python 3（含 Pillow），以及对应平台的构建环境。

```sh
# 安装 Wails CLI
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1

# 安装前端依赖
cd frontend && npm ci && cd ..

# 测试（先生成 Go 嵌入的前端资源）
cd frontend && npm test && npm run build && cd ..
go test ./...

# macOS 构建、签名并输出应用
sh scripts/build.sh
```

macOS 应用输出为 `build/bin/LucasTerm.app`。Windows 和 Linux 使用对应原生环境执行：

```sh
wails build -platform windows/amd64
wails build -platform linux/amd64
```

跨平台 Release 由 `.github/workflows/release.yml` 在 macOS、Windows 和 Ubuntu 原生 runner 上分别构建，不使用本机交叉编译产物代替。

## 发布

推送 `v*` 标签会触发测试、三平台构建和 Release 附件上传。也可在 Actions 中手动运行 Release 工作流。

当前版本不包括 HarmonyOS 原生安装包。后续如支持，将使用独立的鸿蒙实现与真实设备验证，而不是复用不兼容的桌面二进制。

## 许可

主体代码和原创视觉资产的许可见 [LICENSE](LICENSE)。第三方框架与组件保留各自许可，详见 [NOTICE](NOTICE) 和构建生成的 `THIRD_PARTY_NOTICES.txt`。
