using System.Diagnostics;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using MaxTek.Desktop.Engine;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MaxTek.Desktop;

internal sealed class MainForm : Form
{
    private const int DwmwaUseImmersiveDarkMode = 20;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly bool _smokeTest;
    private readonly bool _startMinimized;

    private AppState? _state;
    private NativeTelemetry? _telemetry;
    private PluginLoader? _pluginLoader;
    private AutoUpdater? _updater;
    private EmbeddedServer? _server;
    private CancellationTokenSource? _bgUpdateCts;

    private readonly WebView2 _webView = new();
    private readonly Panel _splashPanel = new();
    private readonly Label _splashStatus = new();
    private readonly NotifyIcon _trayIcon = new();

    private bool _allowClose;
    private bool _hasShownOnce;
    private bool _engineStarted;
    private bool _webViewStarted;
    private string? _serverUrl;
    private ToolStripMenuItem? _startupMenuItem;

    public MainForm(bool smokeTest = false, bool startMinimized = false)
    {
        _smokeTest = smokeTest;
        _startMinimized = startMinimized;

        Text = "MaxTek // Gaming Hub";
        Width = 1380;
        Height = 880;
        MinimumSize = new Size(980, 640);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(8, 4, 6);
        ForeColor = Color.FromArgb(252, 236, 239);
        if (_startMinimized)
        {
            WindowState = FormWindowState.Minimized;
            ShowInTaskbar = false;
        }

        var appIcon = LoadEmbeddedIcon();
        if (appIcon != null)
            Icon = appIcon;

        BuildSplash();
        BuildWebView();
        BuildTray(appIcon);

        Load += OnFormLoadAsync;
        FormClosing += OnFormClosing;
    }

    protected override void SetVisibleCore(bool value)
    {
        if (_startMinimized && !_hasShownOnce && value)
        {
            if (!IsHandleCreated)
                CreateHandle();
            base.SetVisibleCore(false);
            BeginInvoke(() => _ = EnsureEngineStartedAsync());
            return;
        }
        base.SetVisibleCore(value);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            var dark = 1;
            DwmSetWindowAttribute(Handle, DwmwaUseImmersiveDarkMode, ref dark, sizeof(int));
        }
        catch { }
    }

    private static Icon? LoadEmbeddedIcon()
    {
        try
        {
            using var stream = Assembly.GetExecutingAssembly()
                .GetManifestResourceStream("MaxTek.Desktop.maxtek.ico");
            if (stream != null)
                return new Icon(stream);
        }
        catch { }
        return null;
    }

    private void BuildSplash()
    {
        _splashPanel.Dock = DockStyle.Fill;
        _splashPanel.BackColor = Color.FromArgb(8, 4, 6);

        var title = new Label
        {
            Text = "MAXTEK // GAMING HUB",
            Font = new Font("Segoe UI", 22, FontStyle.Bold),
            ForeColor = Color.FromArgb(255, 23, 68),
            AutoSize = true
        };

        _splashStatus.Text = "Starting local Gaming Hub...";
        _splashStatus.Font = new Font("Segoe UI", 10.5f, FontStyle.Regular);
        _splashStatus.ForeColor = Color.FromArgb(176, 136, 146);
        _splashStatus.AutoSize = true;

        var layout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            RowCount = 4,
            ColumnCount = 1,
            BackColor = Color.Transparent
        };
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 44));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 56));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));

        title.Anchor = AnchorStyles.None;
        _splashStatus.Anchor = AnchorStyles.None;

        layout.Controls.Add(title, 0, 1);
        layout.Controls.Add(_splashStatus, 0, 2);
        _splashPanel.Controls.Add(layout);
        Controls.Add(_splashPanel);
    }

    private void BuildWebView()
    {
        _webView.Dock = DockStyle.Fill;
        _webView.DefaultBackgroundColor = Color.FromArgb(8, 4, 6);
        _webView.Visible = false;
        Controls.Add(_webView);
    }

    private Task<string?> PickFolderOnUiThreadAsync()
    {
        var tcs = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        BeginInvoke(() =>
        {
            try
            {
                using var dlg = new FolderBrowserDialog
                {
                    Description = "Select a local folder",
                    UseDescriptionForTitle = true,
                    SelectedPath = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
                };
                var res = dlg.ShowDialog(this);
                tcs.TrySetResult(res == DialogResult.OK ? dlg.SelectedPath : null);
            }
            catch
            {
                tcs.TrySetResult(null);
            }
        });
        return tcs.Task;
    }

    private void BuildTray(Icon? appIcon)
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open MaxTek", null, (_, _) => RestoreWindow());
        menu.Items.Add(new ToolStripSeparator());

        _startupMenuItem = new ToolStripMenuItem("Start with Windows (Minimized)")
        {
            Checked = WindowsStartup.IsEnabled()
        };
        _startupMenuItem.Click += (_, _) =>
        {
            var wantEnabled = !WindowsStartup.IsEnabled();
            WindowsStartup.SetEnabled(wantEnabled);
            var actual = WindowsStartup.IsEnabled();
            _startupMenuItem.Checked = actual;
            if (_state != null)
            {
                _state.Settings.StartWithWindows = actual;
                _state.SaveSettings();
            }
        };
        menu.Items.Add(_startupMenuItem);
        menu.Opening += (_, _) =>
        {
            if (_startupMenuItem != null)
                _startupMenuItem.Checked = WindowsStartup.IsEnabled();
        };

        menu.Items.Add("Check for Updates", null, async (_, _) =>
        {
            if (_updater == null) return;
            var st = await _updater.CheckForUpdatesAsync(autoDownloadIfEnabled: _state?.Settings.AutoUpdate ?? true);
            if (st.UpdateAvailable)
                BeginInvoke(RestoreWindow);
            ShowBalloon("MaxTek", st.Message, ToolTipIcon.Info);
        });
        menu.Items.Add("Open Local Data Folder", null, (_, _) =>
        {
            if (!string.IsNullOrEmpty(_state?.DataDir))
                Process.Start(new ProcessStartInfo("explorer.exe", $"\"{_state.DataDir}\"") { UseShellExecute = true });
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quit MaxTek", null, (_, _) => ExitApp());

        _trayIcon.Text = "MaxTek // Gaming Hub";
        _trayIcon.Icon = appIcon ?? SystemIcons.Application;
        _trayIcon.ContextMenuStrip = menu;
        _trayIcon.Visible = !_smokeTest;
        _trayIcon.DoubleClick += (_, _) => RestoreWindow();
    }

    private void ShowBalloon(string title, string message, ToolTipIcon icon)
    {
        // Quiet UX: tray/desktop alert balloons are disabled by default
        if (!_trayIcon.Visible || !(_state?.Settings.TrayNotifications ?? false))
            return;
        _trayIcon.ShowBalloonTip(2800, title, message, icon);
    }

    private void RestoreWindow()
    {
        _hasShownOnce = true;
        ShowInTaskbar = true;
        Show();
        WindowState = FormWindowState.Normal;
        Activate();
        _ = EnsureWebViewInitializedAsync();
    }

    private void ExitApp()
    {
        _allowClose = true;
        _trayIcon.Visible = false;
        DisposeEngine();
        Close();
        Application.Exit();
    }

    private void DisposeEngine()
    {
        try { _bgUpdateCts?.Cancel(); } catch { }
        _bgUpdateCts?.Dispose();
        _bgUpdateCts = null;
        _server?.Dispose();
        _server = null;
        _pluginLoader?.Dispose();
        _pluginLoader = null;
        _updater?.Dispose();
        _updater = null;
        _telemetry?.Dispose();
        _telemetry = null;
    }

    private async void OnFormLoadAsync(object? sender, EventArgs e)
    {
        await EnsureEngineStartedAsync();
        if (!_startMinimized || _hasShownOnce)
            await EnsureWebViewInitializedAsync();
    }

    private async Task EnsureEngineStartedAsync()
    {
        if (_engineStarted) return;
        _engineStarted = true;

        try
        {
            _splashStatus.Text = "Starting local hardware monitor & Gaming Hub...";
            _state = new AppState();
            _telemetry = new NativeTelemetry(_state);
            _pluginLoader = new PluginLoader(_state);
            _updater = new AutoUpdater(_state, () => BeginInvoke(ExitApp));
            _server = new EmbeddedServer(_state, _telemetry, _pluginLoader, _updater, PickFolderOnUiThreadAsync);
            _serverUrl = _server.Start();

            // Optionally load plugins from %APPDATA%\MaxTek\plugins\ (no-op if missing or empty)
            _pluginLoader.DiscoverAndStart(_serverUrl);

            if (!_smokeTest)
            {
                if (_state.Settings.StartWithWindows)
                {
                    WindowsStartup.SetEnabled(true);
                }
                if (_startupMenuItem != null)
                {
                    _startupMenuItem.Checked = WindowsStartup.IsEnabled();
                }

                // Silently check for newer GitHub Releases 3s after launch and every 30 min while running
                // (updates in-app banner & header button via SSE; zero tray balloon spam)
                _bgUpdateCts = new CancellationTokenSource();
                var bgCt = _bgUpdateCts.Token;
                _ = Task.Run(async () =>
                {
                    try
                    {
                        await Task.Delay(3000, bgCt).ConfigureAwait(false);
                        while (!bgCt.IsCancellationRequested)
                        {
                            if (_updater != null && _state != null)
                            {
                                await _updater.CheckForUpdatesAsync(autoDownloadIfEnabled: _state.Settings.AutoUpdate).ConfigureAwait(false);
                            }
                            await Task.Delay(TimeSpan.FromMinutes(30), bgCt).ConfigureAwait(false);
                        }
                    }
                    catch (OperationCanceledException) { }
                    catch { }
                }, bgCt);
            }

            if (!_startMinimized || _hasShownOnce)
                await EnsureWebViewInitializedAsync();
        }
        catch (Exception ex)
        {
            if (_smokeTest)
            {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "maxtek-smoke-result.txt"), $"EX: {ex}");
                Environment.ExitCode = 1;
                ExitApp();
                return;
            }

            if (_startMinimized && !_hasShownOnce)
            {
                try
                {
                    var logDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "MaxTek");
                    Directory.CreateDirectory(logDir);
                    File.WriteAllText(Path.Combine(logDir, "startup-error.log"), $"{DateTimeOffset.Now:O}\n{ex}");
                }
                catch { }
                ExitApp();
                return;
            }

            _splashStatus.Text = "Startup failed — see error dialog.";
            MessageBox.Show(
                this,
                $"MaxTek could not start:\n\n{ex.Message}",
                "MaxTek Startup Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            ExitApp();
        }
    }

    private async Task EnsureWebViewInitializedAsync()
    {
        if (_webViewStarted) return;
        if (!_engineStarted)
            await EnsureEngineStartedAsync();
        if (_state == null || string.IsNullOrEmpty(_serverUrl) || _webViewStarted)
            return;

        _webViewStarted = true;
        var url = _serverUrl;

        try
        {
            _splashStatus.Text = "Initializing Edge WebView2 HUD...";
            var userDataDir = _smokeTest
                ? Path.Combine(Path.GetTempPath(), $"MaxTek-Smoke-WV2-{Environment.ProcessId}")
                : Path.Combine(_state.AppDataDir, "WebView2");
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await _webView.EnsureCoreWebView2Async(env);

            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;
            _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;

            var navDone = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _webView.NavigationCompleted += (_, args) =>
            {
                _splashPanel.Visible = false;
                _webView.Visible = true;
                navDone.TrySetResult(args.IsSuccess);
            };

            _webView.CoreWebView2.Navigate(url);

            if (_smokeTest)
            {
                var okNav = await Task.WhenAny(navDone.Task, Task.Delay(15000)) == navDone.Task && navDone.Task.Result;
                using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
                var healthOk = (await http.GetAsync($"{url}/api/health")).IsSuccessStatusCode;
                var gamesOk = (await http.GetAsync($"{url}/api/games")).IsSuccessStatusCode;
                var matchesOk = (await http.GetAsync($"{url}/api/matches")).IsSuccessStatusCode;
                var aimOk = (await http.GetAsync($"{url}/api/aim/bests")).IsSuccessStatusCode;
                var pluginsOk = (await http.GetAsync($"{url}/api/plugins")).IsSuccessStatusCode;
                var updatesOk = (await http.GetAsync($"{url}/api/updates/status")).IsSuccessStatusCode;
                File.WriteAllText(
                    Path.Combine(Path.GetTempPath(), "maxtek-smoke-result.txt"),
                    $"nav={okNav} health={healthOk} games={gamesOk} matches={matchesOk} aim={aimOk} plugins={pluginsOk} updates={updatesOk}");
                Environment.ExitCode = okNav && healthOk && gamesOk && matchesOk && aimOk && pluginsOk && updatesOk ? 0 : 1;
                ExitApp();
            }
        }
        catch (Exception ex)
        {
            _webViewStarted = false;
            if (_smokeTest)
            {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "maxtek-smoke-result.txt"), $"EX: {ex}");
                Environment.ExitCode = 1;
                ExitApp();
                return;
            }

            _splashStatus.Text = "Startup failed — see error dialog.";
            MessageBox.Show(
                this,
                $"MaxTek could not initialize UI:\n\n{ex.Message}",
                "MaxTek UI Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_allowClose && !_smokeTest && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
            return;
        }

        _trayIcon.Visible = false;
        _trayIcon.Dispose();
        DisposeEngine();
    }
}
