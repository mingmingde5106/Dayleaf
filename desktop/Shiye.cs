using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("拾页 Dayleaf")]
[assembly: AssemblyProduct("拾页 Dayleaf")]
[assembly: AssemblyCompany("Dayleaf")]
[assembly: AssemblyVersion("1.3.0.0")]
[assembly: AssemblyFileVersion("1.3.0.0")]

internal sealed class Shiye : Form
{
    readonly WebView2 browser = new WebView2 { Dock = DockStyle.Fill };
    readonly Label status = new Label {
        Text = "正在打开拾页…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
        ForeColor = Color.DimGray, Font = new Font("Microsoft YaHei UI", 10)
    };
    Process server;
    Uri service;

    [STAThread]
    static void Main()
    {
        Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
        string home = Environment.GetEnvironmentVariable("SHIYE_HOME");
        if (String.IsNullOrWhiteSpace(home))
            home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Shiye");
        home = Path.GetFullPath(home);
        string key;
        using (var hash = SHA256.Create())
            key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(home.TrimEnd('\\').ToUpperInvariant())));

        bool primary;
        using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Shiye-" + key, out primary))
        {
            if (!primary) { wake.Set(); return; }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                using (var window = new Shiye())
                {
                    window.Shown += delegate { window.Start(home); };
                    var activation = ThreadPool.RegisterWaitForSingleObject(wake, delegate {
                        if (window.IsHandleCreated)
                            window.BeginInvoke((Action)window.Restore);
                    }, null, Timeout.Infinite, false);
                    try { Application.Run(window); }
                    finally { activation.Unregister(null); }
                }
            }
            catch (Exception e)
            {
                MessageBox.Show("无法打开拾页，请检查应用文件是否完整。\n" + e.Message, "拾页 Dayleaf",
                                MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    Shiye()
    {
        Text = "拾页 Dayleaf";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.White;
        StartPosition = FormStartPosition.Manual;
        var area = Screen.PrimaryScreen.WorkingArea;
        float scale;
        using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
        MinimumSize = new Size(Math.Min((int)(850 * scale), area.Width - 20),
                               Math.Min((int)(550 * scale), area.Height - 20));
        Size = new Size(Math.Min((int)(1360 * scale), area.Width - 64),
                        Math.Min((int)(940 * scale), area.Height - 48));
        Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
        Controls.Add(status);
        Controls.Add(browser);
    }

    void Restore()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        browser.Focus();
    }

    async void Start(string home)
    {
        try
        {
            if (!File.Exists("server.py") || !File.Exists(@"dist\index.html"))
                throw new FileNotFoundException("缺少 server.py 或 dist\\index.html，请从完整的拾页目录启动。");
#if DAYLEAF_BUNDLE
            string python = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"runtime\python.exe");
            if (!File.Exists(python))
                throw new FileNotFoundException("未找到内置运行环境，请重新安装拾页 Dayleaf。");
            const string args = "-I -B -u -X utf8 server.py --desktop";
#else
            const string python = "python3.exe";
            const string args = "-B -u -X utf8 server.py --desktop";
#endif
            var start = new ProcessStartInfo(python, args) {
                WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory,
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            start.EnvironmentVariables["PYTHONUTF8"] = "1";
            start.EnvironmentVariables["SHIYE_HOME"] = home;
            try { server = Process.Start(start); }
            catch (System.ComponentModel.Win32Exception e)
            {
                throw new InvalidOperationException("无法启动本地服务，请检查安装文件。\n" + e.Message, e);
            }
            var first = server.StandardOutput.ReadLineAsync();
            var errors = server.StandardError.ReadToEndAsync();
            if (await Task.WhenAny(first, Task.Delay(15000)) != first)
                throw new TimeoutException("本地服务启动超时，请关闭后重试。");
            if (IsDisposed) return;
            if (!Uri.TryCreate(await first, UriKind.Absolute, out service)
                || service.Scheme != "http" || service.Host != "127.0.0.1" || service.UserInfo != "")
                throw new InvalidOperationException("本地服务启动失败。\n" + (errors.IsCompleted ? await errors : ""));

            server.SynchronizingObject = this;
            server.Exited += delegate {
                if (!IsDisposed)
                    MessageBox.Show(this, "本地服务已停止。请先复制未保存的内容，再重新打开拾页。", Text);
            };
            server.EnableRaisingEvents = true;

            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(home, "WebView2"));
            if (IsDisposed) return;
            await browser.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var core = browser.CoreWebView2;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += delegate(object _, CoreWebView2NavigationStartingEventArgs e) {
                if (!SameOrigin(e.Uri))
                {
                    e.Cancel = true;
                    if (e.IsUserInitiated) OpenExternal(e.Uri);
                }
            };
            core.NewWindowRequested += delegate(object _, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled = true;
                if (!e.IsUserInitiated) return;
                if (SameOrigin(e.Uri)) core.Navigate(e.Uri);
                else OpenExternal(e.Uri);
            };
            core.DownloadStarting += SaveExport;
            core.NavigationCompleted += delegate(object _, CoreWebView2NavigationCompletedEventArgs e) {
                if (e.IsSuccess) { status.Hide(); browser.Focus(); }
                else if (status.Visible)
                    status.Text = "未能加载笔记，请重新打开拾页。";
            };
            core.Navigate(service.AbsoluteUri);
        }
        catch (Exception e)
        {
            if (IsDisposed) return;
            string detail = e is WebView2RuntimeNotFoundException
                ? "请先安装 Microsoft Edge WebView2 运行时。"
                : e.Message;
            MessageBox.Show(this, "无法打开拾页。\n" + detail, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    bool SameOrigin(string url)
    {
        Uri target;
        return Uri.TryCreate(url, UriKind.Absolute, out target) && target.Scheme == service.Scheme
            && target.Host == service.Host && target.Port == service.Port && target.UserInfo == "";
    }

    void OpenExternal(string url)
    {
        Uri target;
        if (!Uri.TryCreate(url, UriKind.Absolute, out target)
            || (target.Scheme != "https" && target.Scheme != "http")) return;
        try { Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception)
        {
            BeginInvoke((Action)delegate { MessageBox.Show(this, "请检查默认浏览器设置。", Text); });
        }
    }

    async void SaveExport(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
        string uri = e.DownloadOperation.Uri;
        if (!SameOrigin(uri) && !(uri.StartsWith("blob:") && SameOrigin(uri.Substring(5))))
        {
            e.Cancel = true;
            return;
        }
        // Post the dialog to avoid a nested message loop inside a WebView callback.
        using (e.GetDeferral())
        {
            await Task.Yield();
            using (var dialog = new SaveFileDialog {
                Title = "导出笔记", Filter = "ZIP 压缩包 (*.zip)|*.zip", DefaultExt = "zip",
                FileName = "拾页-" + DateTime.Now.ToString("yyyy-MM-dd") + ".zip",
                RestoreDirectory = true
            })
            {
                if (!IsDisposed && dialog.ShowDialog(this) == DialogResult.OK)
                    e.ResultFilePath = dialog.FileName;
                else e.Cancel = true;
            }
        }
    }

    bool checkingClose, confirmedClose;

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (e.Cancel || confirmedClose || e.CloseReason != CloseReason.UserClosing ||
            browser.CoreWebView2 == null || server == null || server.HasExited) return;

        // A WinForms close bypasses the browser's beforeunload event. Ask only for a flag,
        // never send the note contents to the host.
        e.Cancel = true;
        if (checkingClose) return;
        checkingClose = true;
        try
        {
            var check = browser.CoreWebView2.ExecuteScriptAsync(
                "!!document.querySelector('[data-unsaved], .editor[aria-busy=true]')");
            bool pending = await Task.WhenAny(check, Task.Delay(2000)) != check || await check == "true";
            if (IsDisposed) return;
            if (pending && MessageBox.Show(this, "笔记还有未保存的修改。确定要退出拾页吗？",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        }
        catch (InvalidOperationException) { }
        finally { checkingClose = false; }
        if (!IsDisposed)
        {
            confirmedClose = true;
            BeginInvoke((Action)Close);
        }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        if (server != null)
        {
            server.EnableRaisingEvents = false;
            server.StandardInput.Close();
            server.Dispose();
        }
        base.OnFormClosed(e);
    }
}
