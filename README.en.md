# 拾页 Dayleaf

[简体中文](README.md) · English · [Contribute](CONTRIBUTING.md)

Dayleaf is a local notebook for Windows and macOS. Write a quick update while you work, then group scattered notes by project when you have time. Each project has room for three short lines you can catch up on at a glance. You can write them yourself or ask a model for suggestions.

The interface and built-in model prompts are in Simplified Chinese. This guide includes the Chinese labels you'll see on screen.

![Dayleaf themes](docs/images/themes.png)

## Get Dayleaf

[Latest release](https://github.com/mingmingde5106/Dayleaf/releases/latest) · [Checksums](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.3.0/SHA256SUMS.txt)

**Mac** · [Apple silicon](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.3.0/Dayleaf-1.3.0-mac-arm64.zip) · [Intel](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.3.0/Dayleaf-1.3.0-mac-x64.zip)

Requires macOS 14.5 or later. Extract the ZIP and move `Dayleaf.app` to Applications. The app is ad hoc signed and has no Developer ID signature or Apple notarization. Verify the source and checksum before following [Apple’s guidance](https://support.apple.com/en-us/102445) if macOS prevents opening it. The notebook lives in `~/Library/Application Support/Dayleaf`. Use Command instead of Ctrl for the shortcuts below.

**Windows** · [Installer](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.3.0/Dayleaf-1.3.0-win-x64.msi) · [Portable ZIP](https://github.com/mingmingde5106/Dayleaf/releases/download/v1.3.0/Dayleaf-1.3.0-win-x64.zip)

Use Windows x64 with .NET Framework 4.8 and Microsoft Edge WebView2 Runtime. Both packages include the Python runtime and the built interface. You can start writing without installing development tools or connecting a model.

- **Installer** — Install for the current Windows user under `%LOCALAPPDATA%\Programs\Dayleaf`, then open **拾页 Dayleaf** from the desktop or Start menu.
- **Portable ZIP** — Extract the entire archive and open `Dayleaf.exe`. Keep the files together.

Both editions use the same notebook under `%LOCALAPPDATA%\Shiye`, including notes from earlier versions of 拾页. Uninstalling the app leaves the notebook in place. Copying the portable app folder alone won't transfer your notes.

## Start writing

1. Create a local account on first launch or sign in to your existing notebook. Each notebook has one account. Usernames are case-sensitive and passwords are 8–128 characters long. There is no cloud recovery.
2. Press **Ctrl + /** to focus the editor. Type a note, add an optional tag like `#design`, and press **Ctrl + Enter** to save. **Enter** starts a new line. You can paste or drop images and start a checklist with `- [ ] `.
3. Press **Ctrl + K** to search the current list. Filter by project, tag or date. Use the **…** menu on a note to assign it to a project. Use **移除示例** to remove untouched sample notes.
4. Click the lock at the bottom of the sidebar when you step away. Wait for **草稿已保存** before closing with a new note in progress. Changes to an existing note need an explicit save.

In v1.1.2, use the size menu above each picture to choose a preset or drag the slider from 10% to 100% of the text width. Resizing a picture on a saved card saves the change automatically. Double-click a paragraph or use the pencil to edit a note in place. Paste pictures at the caret, drag them between paragraphs, or insert code blocks and links from the toolbar. You can delete a whole code block or turn it into plain text. Save edits with **Ctrl + Enter**. Markdown exports preserve picture placement and original files. Display widths are local to Dayleaf.

In v1.2.0, open **皮肤** at the bottom of the sidebar to preview four illustrated themes, including a dark aurora scene. Choose **应用皮肤** to keep the theme across restarts or press **Esc** to cancel. Choose **原版留白** for the original plain workspace. All artwork works offline.

## Keep a project in view

![Project memory with the goal, progress and next step](docs/images/memory.png)

Select a project and open **项目记忆**. The pencil lets you edit **目标** (goal), **进展** (progress) and **下一步** (next step) offline. Each field holds up to 60 characters and can be left blank.

To update from notes, choose **更新记忆** and check **查看本次笔记**. Dayleaf considers the project's text notes on the first pass, then checks for changes. Each batch covers up to 50 notes, subject to a 60,000-character input limit.

Choose **生成建议** to request suggestions. Follow a source back to the original note, edit a line, keep the old wording or skip a suggestion. **确认更新** saves your choices and marks the whole batch as reviewed, including skipped suggestions. Canceling leaves your saved memory unchanged. **记忆历史** keeps the latest 10 versions. Restoring one creates a new version.

To sort notes across projects, open **AI 整理**, select the notes and choose **开始整理**. Review the groups and summaries, then choose **确认应用** to apply them. You can revisit summaries and their sources under **整理记录**. The original note text and images stay intact.

## Choose a model and review what it receives

Writing, searching, editing project memory by hand and exporting work offline. For optional AI features, use the default signed-in **Codex CLI** or go to **设置 → 兼容 API**. Enter an OpenAI Chat Completions-compatible base URL, model ID and optional key. Remote endpoints require HTTPS. A running local service can use an address such as `http://127.0.0.1:1234/v1`. The service must support non-streaming text responses.

| Action | Data sent to the selected model |
| --- | --- |
| **开始整理** | Selected note text, IDs, timestamps and project IDs, plus the names and IDs of existing projects |
| **生成建议** | The current project name, saved memory with source IDs, the batch's note text, IDs and timestamps, and IDs of removed sources |

Dayleaf excludes image attachments and your notebook login details from these requests. Review the selection before sending. Closing a preview cannot recall a request, and provider charges or usage limits may apply.

## Protect and back up your notes

The login controls access through the app and its local service. Anyone who can read the unencrypted database, drafts or exports can read their contents. Dayleaf uses Windows DPAPI or the macOS login keychain for saved API keys. There is no cloud sync.

- **Readable export** — Choose **设置 → 导出全部笔记**. The ZIP includes Markdown files, images, trash, current project memory and saved summaries. Keep it private. It omits drafts, memory history and credentials. Dayleaf does not import these ZIPs.
- **Restorable backup** — Close Dayleaf. Copy the entire data folder listed in **设置** (Settings), including the database, its companion files, drafts and appearance settings. Reenter API keys on a new computer. Before restoring, close Dayleaf and save a separate copy of the current notebook.

## Build from source

For Mac builds, follow the [macOS instructions](CONTRIBUTING.md#macos).

On Windows x64, install PowerShell 7, Node.js 22.12+ with npm, and Python 3.12+ with `python3.exe` on PATH. Use a PowerShell session in the repository root.

```powershell
npm ci
pwsh -NoProfile -File .\desktop\release.ps1
```

The release script runs `npm run build` and packages the Windows app. The first build downloads the WebView2 SDK, Python 3.13.14 embeddable distribution and WiX 3.14.1. Find the installer, ZIP and `SHA256SUMS.txt` in the `release` directory. See the [contribution guide](CONTRIBUTING.md) for isolated development, tests and reporting issues.

## License

Dayleaf is available under the [MIT License](LICENSE). Third-party components retain their own terms. See [frontend notices](THIRD_PARTY.txt), [WebView2 license](desktop/WebView2.LICENSE.txt), [WebView2 notices](desktop/WebView2.NOTICE.txt) and the bundled notices under `runtime\LICENSE.txt` on Windows or `Contents/Resources/Licenses` on macOS.
