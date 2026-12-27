<div align="center">
  <img src="public/leaf.svg" width="72" alt="">
  <h1>拾页 Dayleaf</h1>
  <p>每天随手记，按项目回顾。</p>
  <p><a href="https://github.com/mingmingde5106/Dayleaf/releases/latest">下载 Windows 版</a> · <a href="docs/使用指南.md">使用指南</a> · <a href="README.en.md">English</a> · <a href="CONTRIBUTING.md">参与开发</a></p>
</div>

拾页是一款免费开源的 Windows 本地笔记软件。灵感来了，先写一句。等你有空，再用 Codex 或兼容 API 把散落在不同日期的记录归到项目里。每次打开项目，先看三行就能接着做。

![拾页的笔记流、项目、标签和记录日历](docs/images/overview.png)

## 下载与使用

| Windows x64 · v1.0.0 | 打开方式 |
| --- | --- |
| [下载 MSI 安装包](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.0.0/Dayleaf-1.0.0-win-x64.msi) | 安装到当前用户，在桌面或开始菜单打开「拾页 Dayleaf」 |
| [下载免安装 ZIP](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.0.0/Dayleaf-1.0.0-win-x64.zip) | 完整解压文件夹，双击 `Dayleaf.exe` |

两个包都已内置 Python 和编译好的界面，运行需要 .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。当前版本未做代码签名，可核对 [SHA-256 校验值](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.0.0/SHA256SUMS.txt)。中文界面，无需在线注册。

首次打开时创建本地账号。已有拾页笔记库的用户直接登录即可。密码没有云端找回功能，请妥善保管。

## 从一句话开始

- **随手记**　按 `Ctrl + /` 开始写，`Ctrl + Enter` 保存。支持粘贴图片、勾选待办和添加 `#标签`。
- **找回来**　按 `Ctrl + K` 搜索当前列表，也可以按项目、标签、日期或星标筛选。
- **按项目整理**　点击「AI 整理」，选中要整理的笔记。先看分组和摘要，改好再确认。原文、图片和记录时间都会保留。

## 项目记忆只写三行

![街巷声音地图项目的目标、进展、下一步和可回看的来源](docs/images/memory.png)

比如你在收集一座城市的声音。几周过后，打开项目就能看到进度。

| 目标 | 进展 | 下一步 |
| --- | --- | --- |
| 收集 12 段街巷声音 | 已录 6 段，最新一段是菜场的雨声 | 周三去渡口录第一班船的汽笛声 |

每项最多 60 字，可以留空、手写或折叠。点击「更新记忆」可以检查这次会处理哪些笔记。只有点击「生成建议」才会请求模型。你可以逐项看来源、修改或跳过，确认后才写入。最近 10 个版本可回看和恢复。文中截图使用虚构的示例数据。

## 数据和模型

- **离线使用**　写笔记、搜索、手写项目记忆和导出都能离线完成。安装版和免安装版共用 `%LOCALAPPDATA%\Shiye`，卸载软件会保留这个目录。复制程序目录不会带走笔记。
- **账号与备份**　账号保护应用和本机服务入口。数据库、草稿和导出的 ZIP 未加密。可在「设置」中导出 Markdown 和图片。恢复整库需另外备份数据库，详见[使用指南](docs/使用指南.md)。
- **可选模型**　默认调用已登录的 Codex CLI，也可以在「设置 → 兼容 API」接入支持 OpenAI Chat Completions 的服务。服务商可能计费。远程请求使用 HTTPS，保存的 API 密钥由 Windows DPAPI 保护。
- **发送范围**　整理时会发送所选文字笔记、时间、标识和已有项目列表。更新记忆时会发送当前项目名、已有记忆和本批文字笔记等来源信息。请求不附带图片和登录凭据。请在生成前核对范围。

## 从源码构建

在 Windows x64 上准备 PowerShell 7、Node.js 22.12+、npm，以及可用 `python3.exe` 启动的 Python 3.12+。在项目根目录执行以下命令。

```powershell
npm ci
pwsh -NoProfile -File .\desktop\release.ps1
```

脚本会构建 React 界面和 C# 桌面程序，下载并核对 WebView2 SDK、Python 3.13.14 嵌入包及 WiX 3.14.1，输出到 `release\`。开发和隔离测试步骤见[贡献指南](CONTRIBUTING.md)。

## 参考与许可

拾页的快捷输入与标签交互参考了[浮墨](https://help.flomoapp.com/basic/quick-input.html)。[Memos](https://github.com/usememos/memos) 的短笔记流、[Blinko](https://github.com/blinkospace/blinko) 的 AI 整理和 [QOwnNotes](https://github.com/pbek/QOwnNotes) 的 Markdown 工作流给了我们灵感。拾页独立实现，未复用这些产品的代码或图标。

项目采用 [MIT 许可证](LICENSE)。第三方组件保留各自许可，见[前端组件声明](THIRD_PARTY.txt)、[WebView2 许可](desktop/WebView2.LICENSE.txt)、[附加声明](desktop/WebView2.NOTICE.txt) 和发行包内的 `runtime\LICENSE.txt`。
