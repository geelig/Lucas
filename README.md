# Lucas 2.0 Independent

Lucas 是独立编写的终端与远程文件工作区。没有使用 EdgeTerm 或 LucasTerm
的源代码、图标、翻译和界面样式；Lucas 主体代码及原创视觉资产为专有许可。

## 技术

- Go + Wails：本地终端、SSH、Telnet、串口、SFTP、FTP 与数据存储。
- React + TypeScript + xterm.js：全新现代化界面。

## 构建

```sh
cd frontend && npm ci && cd ..
sh scripts/build.sh
```

应用输出：`build/bin/Lucas.app`。

## 数据

新版数据位于 `~/Library/Application Support/Lucas 2`。首次运行可只读导入
旧版 `~/.hamel/profiles.json`，源文件不会修改或删除。密码与密钥口令使用
本机独立密钥加密保存。

## 许可

Lucas 主体见 `LICENSE`。第三方组件的许可文本由构建脚本汇总到
`THIRD_PARTY_NOTICES.txt` 并放入应用包；公开Lucas主体源码不是必要条件。
