# 拾页 Dayleaf

## v1.0.0

首个公开版本，适用于 Windows x64，界面为简体中文。

- 用时间流随手记录，支持图片、待办、标签、搜索、日历和本地草稿。
- 通过已登录的 Codex CLI 或兼容 API 整理选中的笔记，预览并确认项目归属。
- 项目记忆分为目标、进展和下一步，每项最多 60 字。可手动编辑、核对来源、跳过建议及恢复历史。
- 本地账号、锁定、改密和 Markdown / 图片导出。账号保护界面和本机服务入口，数据库和导出文件未加密。

### 安装与更新

- **Dayleaf-1.0.0-win-x64.msi** 安装到当前 Windows 用户，提供桌面和开始菜单快捷方式。
- **Dayleaf-1.0.0-win-x64.zip** 完整解压，打开文件夹中的 `Dayleaf.exe`。
- 两种方式均使用 `%LOCALAPPDATA%\Shiye`。旧版用户关闭程序、备份笔记库后可直接登录。卸载会保留笔记。
- 运行需要 .NET Framework 4.8 和 WebView2 Runtime。程序未签名，可用 `Get-FileHash` 对照 `SHA256SUMS.txt`。

### English

Dayleaf is a local Windows notebook with optional AI organization. Capture daily notes, group them by project, and keep the goal, progress and next step in view. Review every suggested change before saving. The interface is in Simplified Chinese. Choose the MSI for desktop shortcuts or extract the ZIP and open `Dayleaf.exe`. Both include the Python runtime and use the same local notebook. See the [English guide](https://github.com/mingmingde5106/Dayleaf/blob/v1.0.0/README.en.md).
