# 参与拾页 Dayleaf · Contributing

[中文说明](README.md) · [English guide](README.en.md) · [Issues](https://github.com/mingmingde5106/Dayleaf/issues)

## 提交问题或改动

- 普通问题请附应用版本、系统版本、处理器类型、安装方式、最短复现步骤、预期和实际结果。截图使用示例笔记，裁掉账号、文件路径和其他窗口。
- 一次拉取请求集中解决一个问题。写明用户看到的变化和验证方式。修复缺陷时尽量附回归测试。涉及存储格式时说明旧笔记库如何升级和备份。
- 开发时使用下方的临时笔记库。请勿提交数据库、草稿、模型配置、导出包、个人日志或构建产物。模型测试使用模拟服务。

## Issues and pull requests

- For ordinary bugs, include the Dayleaf version, operating system version, processor, installation method, minimal steps, expected result and actual result. Use sample notes in screenshots and crop out account names, file paths and other windows.
- Keep each pull request focused. Describe what changes for users and how you tested it. Include a regression test for fixes where possible. Explain upgrades and backup steps for storage changes.
- Use an isolated notebook as shown below. Keep databases, drafts, model settings, exports, personal logs and build artifacts out of commits. Use mock services for model tests.

## 本地验证 · Local checks

在仓库根目录用 PowerShell 7 运行。开发依赖见 [构建说明](README.en.md#build-from-source)。界面测试使用本机 Edge。

Run these commands in PowerShell 7 at the repository root. See [build prerequisites](README.en.md#build-from-source). UI tests use the installed Microsoft Edge browser.

```powershell
npm ci
npm run build
npm test
npm run test:ui
```

手动测试时，在单独的 PowerShell 窗口运行下列命令，打开终端输出的本机地址。按 **Ctrl + C** 停止，关闭窗口即可结束本次环境设置。

For manual testing, open a separate PowerShell session, run the commands below and open the local URL printed in the terminal. Press **Ctrl + C** to stop and close the session to discard the environment override.

```powershell
$env:SHIYE_HOME = Join-Path $env:TEMP ("dayleaf-dev-" + [guid]::NewGuid())
python3 -B server.py
```

验证便携包时，把下面的路径改成解压后包含 `Dayleaf.exe` 的目录。测试会使用包内运行时和临时笔记库。

To test a portable build, replace the example path with the extracted folder containing `Dayleaf.exe`. The tests use the bundled runtime and a temporary notebook.

```powershell
$env:DAYLEAF_BUNDLE = (Resolve-Path '.\extracted\Dayleaf' -ErrorAction Stop).Path
try { npm run test:ui } finally { Remove-Item Env:DAYLEAF_BUNDLE }
```

跨版本检查用两个便携包在临时库中验证账号、图文、草稿、项目记忆和模型设置。可替换下方版本号。

To test an upgrade with synthetic data, pass two portable builds in version order.

```powershell
python3 -B tests/upgrade.py release/Dayleaf-1.2.0-win-x64.zip release/Dayleaf-1.3.0-win-x64.zip
```

## macOS

使用 Mac、Xcode 命令行工具、Node.js 22.12+ 和原生架构 Python 3.13。分别在 Apple 芯片和 Intel Mac 上构建。脚本使用独立临时库测试。

Use Xcode command line tools, Node.js 22.12+ and native Python 3.13 on each Mac architecture. Run from the repository root.

```sh
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r desktop/macos/requirements.txt
node node_modules/playwright-core/cli.js install webkit
SHIYE_HOME="$(mktemp -d)" npm test
.venv/bin/python -B desktop/macos/build.py
```

The build uses Swift, WKWebView and a private PyInstaller server. It tests an extracted ZIP with WebKit, then recompiles the shell in the test copy to verify that the registration form loads in a real window. The test entry point is absent from the release ZIP. Find the archive in `release/`. GitHub Actions also exercises Keychain access on disposable Mac runners. Distribution builds are ad hoc signed without Apple notarization.

## 安全问题 · Security reports

如果仓库的 **Security** 页面提供 **Report a vulnerability**，请通过该入口私下报告。若没有该入口，可在公开 Issue 中仅请求维护者提供私密联系方式。获得私密渠道前，请保留技术细节。任何渠道都不要附上真实笔记、密码、密钥或完整数据库。

If **Report a vulnerability** is available under the repository's **Security** tab, use it for a private report. Otherwise, open an issue asking only for a private contact channel. Hold technical details until one is available. Never include real notes, passwords, API keys or a full notebook database in a report.
