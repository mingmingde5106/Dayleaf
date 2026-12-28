import Cocoa
import Darwin
import UniformTypeIdentifiers
import WebKit

private let appTitle = "拾页 Dayleaf"

// Lock the notebook directory itself. The descriptor is not inherited by the
// server or WebKit, and the kernel releases it even if the app quits abruptly.
private final class NotebookLock {
    let fd: Int32

    init?(_ folder: URL) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let descriptor = open(folder.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard descriptor >= 0 else { throw CocoaError(.fileReadNoPermission) }
        guard flock(descriptor, LOCK_EX | LOCK_NB) == 0 else {
            let busy = errno == EWOULDBLOCK
            close(descriptor)
            if busy { return nil }
            throw CocoaError(.fileWriteUnknown)
        }
        fd = descriptor
    }

    deinit { close(fd) }
}

@MainActor
private final class Dayleaf: NSObject, NSApplicationDelegate, NSWindowDelegate,
                             WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let server = Process()
    private let exited = DispatchSemaphore(value: 0)
    private var notebookLock: NotebookLock?
    private var input: FileHandle?
    private var service: URL?
    private var window: NSWindow!
    private var browser: WKWebView!
    private var loaded = false
    private var stopping = false
    private var checkingClose = false
    private var exports: [ObjectIdentifier: (part: URL, destination: URL)] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        let env = ProcessInfo.processInfo.environment
        let override = env["SHIYE_HOME"].flatMap { $0.isEmpty ? nil : $0 }
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let home = override.map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? support.appendingPathComponent("Dayleaf", isDirectory: true)
        #if SMOKE_TEST
        guard override != nil,
              !FileManager.default.fileExists(atPath: home.appendingPathComponent("shiye.sqlite3").path)
        else { fail("启动测试需要全新的临时 SHIYE_HOME。"); return }
        #endif
        do {
            notebookLock = try NotebookLock(home)
        } catch {
            fail("无法打开本机笔记目录，请检查目录权限。")
            return
        }
        guard notebookLock != nil else {
            if let id = Bundle.main.bundleIdentifier,
               let other = NSRunningApplication.runningApplications(withBundleIdentifier: id)
                .first(where: { $0.processIdentifier != getpid() }) {
                other.activate(options: [.activateAllWindows])
            }
            #if SMOKE_TEST
            fail("临时笔记库正在使用中。")
            #else
            NSApp.terminate(nil)
            #endif
            return
        }
        installMenus()
        openWindow()
        startServer(home)
    }

    private func installMenus() {
        let bar = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            item.submenu = NSMenu(title: title)
            bar.addItem(item)
            return item.submenu!
        }
        let app = menu(appTitle)
        app.addItem(withTitle: "关于拾页", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
                    keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏拾页", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出拾页", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = menu("编辑")
        for (title, action, key) in [("撤销", "undo:", "z"), ("重做", "redo:", "Z"),
                                     ("剪切", "cut:", "x"), ("拷贝", "copy:", "c"),
                                     ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let windows = menu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = windows
        NSApp.mainMenu = bar
    }

    private func openWindow() {
        let area = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
        let rect = NSRect(x: 0, y: 0, width: min(1360, area.width - 48), height: min(940, area.height - 70))
        window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = appTitle
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: min(820, rect.width), height: min(530, rect.height))
        window.center()
        window.delegate = self
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        browser = WKWebView(frame: rect, configuration: config)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        window.contentView = browser
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    private func startServer(_ home: URL) {
        guard let backend = Bundle.main.resourceURL?.appendingPathComponent("backend", isDirectory: true)
        else { fail("找不到应用资源，请重新安装完整的拾页。"); return }
        server.currentDirectoryURL = backend
        server.executableURL = backend.appendingPathComponent("dayleaf-server")
        server.arguments = ["--desktop"]
        var environment = ProcessInfo.processInfo.environment
        environment["SHIYE_HOME"] = home.path
        server.environment = environment
        let stdin = Pipe()
        let stdout = Pipe()
        server.standardInput = stdin
        input = stdin.fileHandleForWriting
        server.standardOutput = stdout
        server.terminationHandler = { [weak self, exited] _ in
            exited.signal()
            DispatchQueue.main.async { self?.serverStopped() }
        }
        do {
            try server.run()
        } catch {
            fail("无法启动本机服务，请重新安装完整的拾页。")
            return
        }
        // Read the one-line handshake away from the application event loop.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            var data = Data()
            while data.count < 128 && !data.contains(10) {
                let bytes = stdout.fileHandleForReading.availableData
                if bytes.isEmpty { break }
                data.append(bytes)
            }
            let address = String(decoding: data.prefix(while: { $0 != 10 }), as: UTF8.self)
            DispatchQueue.main.async { self?.connect(address) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in
            if let self, !self.loaded { self.fail("本机服务启动超时，请重新打开拾页。") }
        }
    }

    private func connect(_ address: String) {
        guard !stopping else { return }
        guard let url = URL(string: address), let port = url.port, (1...65535).contains(port),
              address == "http://127.0.0.1:\(port)/" else {
            fail("本机服务未能启动，请检查笔记目录是否可写。")
            return
        }
        service = url
        browser.load(URLRequest(url: url))
    }

    private func serverStopped() {
        guard !stopping else { return }
        if !loaded { fail("本机服务已停止，请重新打开拾页。"); return }
        alert("本机服务已停止。请先复制未保存的内容，再重新打开拾页。")
    }

    private func alert(_ message: String) {
        let alert = NSAlert()
        alert.messageText = appTitle
        alert.informativeText = message
        alert.runModal()
    }

    private func fail(_ message: String) {
        guard !stopping else { return }
        stopping = true
        #if SMOKE_TEST
        print("FAIL: " + message)
        stopServer()
        exit(1)
        #else
        alert(message)
        NSApp.terminate(nil)
        #endif
    }

    private func stopServer() {
        stopping = true
        try? input?.close()
        if server.isRunning && exited.wait(timeout: .now() + 3) == .timedOut && server.isRunning {
            server.terminate()
        }
        for item in exports.values { try? FileManager.default.removeItem(at: item.part) }
    }

    func applicationWillTerminate(_ notification: Notification) { stopServer() }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if stopping || !loaded { return .terminateNow }
        if checkingClose { return .terminateLater }
        checkingClose = true
        // Check only a boolean. Never copy the notebook contents into the native host.
        let script = "!!document.querySelector('[data-unsaved], .editor[aria-busy=true]')"
        browser.evaluateJavaScript(script) { [weak self] value, _ in
            self?.finishClose(pending: (value as? Bool) ?? true)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            self?.finishClose(pending: true)
        }
        return .terminateLater
    }

    private func finishClose(pending: Bool) {
        guard checkingClose else { return }
        checkingClose = false
        var quit = true
        if pending || !exports.isEmpty {
            let dialog = NSAlert()
            dialog.messageText = "要退出拾页吗？"
            dialog.informativeText = "仍有未保存的修改或进行中的操作，退出后可能丢失。"
            dialog.addButton(withTitle: "返回拾页")
            dialog.addButton(withTitle: "退出")
            quit = dialog.runModal() == .alertSecondButtonReturn
        }
        NSApp.reply(toApplicationShouldTerminate: quit)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let service else {
            decisionHandler(.cancel)
            return
        }
        if url == service && navigationAction.targetFrame?.isMainFrame == true {
            decisionHandler(.allow)
        } else if navigationAction.shouldPerformDownload,
                  url.absoluteString.hasPrefix("blob:" + service.absoluteString) {
            decisionHandler(.download)
        } else {
            decisionHandler(.cancel)
            if navigationAction.navigationType == .linkActivated, let scheme = url.scheme?.lowercased(),
               ["https", "http"].contains(scheme), url.host != nil, url.user == nil, url.password == nil {
                NSWorkspace.shared.open(url)
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView.url == service else { return }
        loaded = true
        window.makeFirstResponder(webView)
        #if SMOKE_TEST
        checkRegistration()
        #endif
    }

    #if SMOKE_TEST
    private func checkRegistration() {
        browser.evaluateJavaScript("!!document.querySelector('.login-sheet #confirm')") { [weak self] value, _ in
            guard let self else { return }
            if value as? Bool == true {
                self.stopServer()
                print("PASS: packaged backend and WKWebView rendered the Dayleaf registration form")
                exit(0)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.checkRegistration() }
        }
    }
    #endif

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fail("显示进程已停止，请重新打开拾页。")
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
        let dialog = NSAlert()
        dialog.messageText = message
        dialog.addButton(withTitle: "取消")
        dialog.addButton(withTitle: "确定")
        dialog.beginSheetModal(for: window) { completionHandler($0 == .alertSecondButtonReturn) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.allowedContentTypes = [.png, .jpeg, .webP]
        panel.beginSheetModal(for: window) { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.title = "导出笔记"
        panel.allowedContentTypes = [.zip]
        panel.nameFieldStringValue = "拾页笔记-" + String(Date().ISO8601Format().prefix(10)) + ".zip"
        panel.beginSheetModal(for: window) { [weak self] result in
            guard let self, result == .OK, let destination = panel.url else {
                completionHandler(nil)
                return
            }
            // WebKit requires a non-existent path. Replace an approved destination
            // only after the complete archive is available on the same volume.
            let part = destination.deletingLastPathComponent().appendingPathComponent(".\(UUID()).part")
            self.exports[ObjectIdentifier(download)] = (part, destination)
            completionHandler(part)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let item = exports.removeValue(forKey: ObjectIdentifier(download)) else { return }
        if rename(item.part.path, item.destination.path) != 0 {
            try? FileManager.default.removeItem(at: item.part)
            alert("无法保存导出文件，请更换目录后重试。")
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard let item = exports.removeValue(forKey: ObjectIdentifier(download)) else { return }
        try? FileManager.default.removeItem(at: item.part)
        alert("导出失败，请检查剩余空间或更换目录。")
    }
}

@main
private enum DayleafApp {
    @MainActor
    static func main() {
        let app = NSApplication.shared
        let delegate = Dayleaf()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        #if SMOKE_TEST
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { exit(1) }
        #endif
        withExtendedLifetime(delegate) { app.run() }
    }
}
