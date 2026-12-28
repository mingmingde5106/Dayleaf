# 拾页 Dayleaf

## v1.3.0

- 新增 macOS 14.5 及以上版本的桌面应用，分别提供 Apple 芯片版和 Intel 版，内置笔记服务，无需安装 Python 或 Node.js。
- 使用 macOS 原生窗口、文件选择与导出、编辑菜单和 ⌘ 快捷键。可选的兼容 API 密钥存入 Mac 登录钥匙串。
- Windows 与 Mac 均包含四款风景皮肤、原版留白、卡片内图文编辑、图片缩放、代码块与链接、项目记忆和离线导出。两台设备分别使用本地笔记库，不自动同步。
- Mac 包仅做临时签名，未获 Apple Developer ID 签名和公证。

## v1.2.0

- 新增「湖山晨雾」「落日海岸」「花间春信」「极光雪夜」四款风景皮肤，保留「原版留白」。默认使用延续登录封面画风的「湖山晨雾」。
- 在侧栏底部点「皮肤」即可预览。确认应用后，登录封面、笔记页横幅、侧栏、日历、随机漫步、编辑器和弹窗同步切换。极光雪夜适合深色阅读。
- 插画随软件安装，离线可用。皮肤选择保存在本机，重启仍生效。切换时保留草稿和卡片编辑内容。

## v1.1.2

- 已保存的笔记也能直接调整图片大小，调整完成后自动保存。新建和编辑笔记时，图片大小随正文一起保存。
- 每张图片上方都能看到「大小」。可选小图、半宽、全宽或自动，也可拖动滑杆或图片右下角，在正文宽度的 10% 到 100% 之间等比缩放。原图文件保持不变。

## v1.1.1

- 编辑时可拖动图片右下角等比缩放，或点「还原」恢复自动大小。草稿和笔记会分别记住每张图片的显示宽度，原图保持不变。
- 代码块右上角增加「删除代码块」和「转为正文」。在空代码块内按退格键即可退出。缩放和删除均可用 Ctrl + Z 撤销。
- 升级会为旧库增加图片宽度表，旧图片继续使用自动大小。

## v1.1.0

- 双击正文或点铅笔在原卡片上修改笔记。长文直接展开，编辑工具栏跟随滚动，退出时提醒未保存的修改。
- 新建和编辑都可在光标处粘贴或选择图片，支持拖动、上移、下移和在图下插入文字。草稿和 Markdown 导出保留图文顺序。
- 增加可复制的代码块、行内代码和网页链接。代码里的标签和待办不会计入列表筛选。
- 旧库自动添加图片位置表，已有图片默认留在文末。更新前关闭拾页并备份整个数据目录。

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
