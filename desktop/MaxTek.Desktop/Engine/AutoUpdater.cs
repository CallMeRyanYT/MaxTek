using System.Diagnostics;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MaxTek.Desktop.Engine;

internal sealed class UpdateStatusDto
{
    [JsonPropertyName("supported")] public bool Supported { get; set; } = true;
    [JsonPropertyName("currentVersion")] public string CurrentVersion { get; set; } = "2.0.0";
    [JsonPropertyName("latestVersion")] public string? LatestVersion { get; set; }
    [JsonPropertyName("latestTag")] public string? LatestTag { get; set; }
    [JsonPropertyName("releaseUrl")] public string? ReleaseUrl { get; set; }
    [JsonPropertyName("releaseNotes")] public string? ReleaseNotes { get; set; }
    [JsonPropertyName("updateAvailable")] public bool UpdateAvailable { get; set; }
    [JsonPropertyName("autoUpdate")] public bool AutoUpdate { get; set; } = false;
    [JsonPropertyName("state")] public string State { get; set; } = "idle";
    [JsonPropertyName("progressPct")] public int ProgressPct { get; set; }
    [JsonPropertyName("message")] public string Message { get; set; } = "Ready to check for updates.";
    [JsonPropertyName("checkedAt")] public string? CheckedAt { get; set; }
}

internal sealed class AutoUpdater : IDisposable
{
    private readonly AppState _state;
    private readonly Action _requestCleanExit;
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromMinutes(3) };
    private readonly SemaphoreSlim _opLock = new(1, 1);

    private string? _browserDownloadUrl;
    private string? _stagedExePath;

    public UpdateStatusDto Status { get; } = new();
    public event Action<UpdateStatusDto>? OnStatusChanged;

    public AutoUpdater(AppState state, Action requestCleanExit)
    {
        _state = state;
        _requestCleanExit = requestCleanExit;
        var v = Assembly.GetExecutingAssembly().GetName().Version;
        var ver = v != null ? $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}" : "2.0.0";
        Status.CurrentVersion = ver;
        Status.AutoUpdate = state.Settings.AutoUpdate;
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"MaxTek/{ver}");
    }

    private string ResolveReleaseRepo()
    {
        var envRepo = Environment.GetEnvironmentVariable("MAXTEK_UPDATE_REPO");
        if (!string.IsNullOrWhiteSpace(envRepo)) return envRepo.Trim();
        if (!string.IsNullOrWhiteSpace(_state.Settings.UpdateRepo)) return _state.Settings.UpdateRepo.Trim();
        return _state.DefaultReleaseRepo;
    }

    private void Notify()
    {
        Status.AutoUpdate = _state.Settings.AutoUpdate;
        OnStatusChanged?.Invoke(Status);
    }

    private static bool IsNewerVersion(string currentStr, string latestStr)
    {
        var cClean = currentStr.Trim().TrimStart('v', 'V');
        var lClean = latestStr.Trim().TrimStart('v', 'V');
        if (Version.TryParse(cClean, out var cVer) && Version.TryParse(lClean, out var lVer))
            return lVer > cVer;
        return !string.Equals(cClean, lClean, StringComparison.OrdinalIgnoreCase);
    }

    public async Task<UpdateStatusDto> CheckForUpdatesAsync(bool autoDownloadIfEnabled = false)
    {
        await _opLock.WaitAsync().ConfigureAwait(false);
        try
        {
            var repo = ResolveReleaseRepo();
            if (string.IsNullOrWhiteSpace(repo) || !repo.Contains('/'))
            {
                Status.UpdateAvailable = false;
                Status.State = "up_to_date";
                Status.Message = $"Running local MaxTek v{Status.CurrentVersion}.";
                Status.CheckedAt = DateTime.UtcNow.ToString("O");
                Notify();
                return Status;
            }

            Status.State = "checking";
            Status.Message = "Checking for a newer version of MaxTek...";
            Notify();

            var apiUrl = $"https://api.github.com/repos/{repo}/releases/latest";
            using var req = new HttpRequestMessage(HttpMethod.Get, apiUrl);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));

            using var resp = await _http.SendAsync(req).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                Status.State = "error";
                Status.Message = $"Could not reach release feed (HTTP {(int)resp.StatusCode}).";
                Status.CheckedAt = DateTime.UtcNow.ToString("O");
                Notify();
                return Status;
            }

            var json = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            var tag = root.TryGetProperty("tag_name", out var tEl) ? tEl.GetString() ?? "" : "";
            var cleanVer = tag.TrimStart('v', 'V');
            var htmlUrl = root.TryGetProperty("html_url", out var uEl) ? uEl.GetString() : null;
            var body = root.TryGetProperty("body", out var bEl) ? bEl.GetString() : null;

            string? browserUrl = null;
            if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assetsEl.EnumerateArray())
                {
                    var name = asset.TryGetProperty("name", out var nEl) ? nEl.GetString() ?? "" : "";
                    if (name.Equals("MaxTek.exe", StringComparison.OrdinalIgnoreCase) &&
                        asset.TryGetProperty("browser_download_url", out var dlEl))
                    {
                        browserUrl = dlEl.GetString();
                        break;
                    }
                }
            }

            _browserDownloadUrl = browserUrl;
            Status.LatestTag = tag;
            Status.LatestVersion = cleanVer;
            Status.ReleaseUrl = htmlUrl;
            Status.ReleaseNotes = body;
            Status.CheckedAt = DateTime.UtcNow.ToString("O");

            if (!string.IsNullOrEmpty(cleanVer) && IsNewerVersion(Status.CurrentVersion, cleanVer) && !string.IsNullOrEmpty(browserUrl))
            {
                Status.UpdateAvailable = true;
                Status.State = "available";
                Status.Message = $"New update {tag} is available.";
                Notify();
            }
            else
            {
                Status.UpdateAvailable = false;
                Status.State = "up_to_date";
                Status.Message = $"You're on the latest version (v{Status.CurrentVersion}).";
                Notify();
                return Status;
            }
        }
        catch (Exception ex)
        {
            Status.State = "error";
            Status.Message = $"Update check failed: {ex.Message}";
            Status.CheckedAt = DateTime.UtcNow.ToString("O");
            Notify();
            return Status;
        }
        finally
        {
            _opLock.Release();
        }

        if (autoDownloadIfEnabled && _state.Settings.AutoUpdate && Status.UpdateAvailable)
        {
            await DownloadUpdateAsync().ConfigureAwait(false);
        }

        return Status;
    }

    public async Task<UpdateStatusDto> DownloadUpdateAsync()
    {
        await _opLock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (string.IsNullOrWhiteSpace(_browserDownloadUrl))
                throw new InvalidOperationException("No downloadable MaxTek.exe found for the latest release.");

            var updatesDir = Path.Combine(_state.AppDataDir, "updates");
            Directory.CreateDirectory(updatesDir);
            var safeTag = string.IsNullOrWhiteSpace(Status.LatestTag) ? "latest" : Status.LatestTag;
            var targetFile = Path.Combine(updatesDir, $"MaxTek-{safeTag}.exe");
            var tempFile = targetFile + ".part";

            Status.State = "downloading";
            Status.ProgressPct = 0;
            Status.Message = $"Downloading MaxTek {safeTag}...";
            Notify();

            using var resp = await _http.GetAsync(_browserDownloadUrl, HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false);
            resp.EnsureSuccessStatusCode();
            var totalBytes = resp.Content.Headers.ContentLength ?? 0;

            await using (var netStream = await resp.Content.ReadAsStreamAsync().ConfigureAwait(false))
            await using (var fileStream = new FileStream(tempFile, FileMode.Create, FileAccess.Write, FileShare.None, 81920, true))
            {
                var buffer = new byte[81920];
                long downloaded = 0;
                int lastPct = -1;
                int read;
                while ((read = await netStream.ReadAsync(buffer).ConfigureAwait(false)) > 0)
                {
                    await fileStream.WriteAsync(buffer.AsMemory(0, read)).ConfigureAwait(false);
                    downloaded += read;
                    if (totalBytes > 0)
                    {
                        var pct = (int)Math.Clamp(downloaded * 100 / totalBytes, 0, 100);
                        if (pct >= lastPct + 5 || pct == 100)
                        {
                            lastPct = pct;
                            Status.ProgressPct = pct;
                            Status.Message = $"Downloading MaxTek {safeTag}... {pct}%";
                            Notify();
                        }
                    }
                }
            }

            var fi = new FileInfo(tempFile);
            if (fi.Length < 1_000_000)
                throw new InvalidOperationException("Downloaded update file appears incomplete.");
            var header = new byte[2];
            using (var check = File.OpenRead(tempFile))
                _ = check.Read(header, 0, 2);
            if (header[0] != (byte)'M' || header[1] != (byte)'Z')
                throw new InvalidOperationException("Downloaded file is not a valid Windows executable.");

            if (File.Exists(targetFile)) File.Delete(targetFile);
            File.Move(tempFile, targetFile);

            _stagedExePath = targetFile;
            Status.ProgressPct = 100;
            Status.State = "ready";
            Status.Message = $"MaxTek {safeTag} is downloaded and ready to install.";
            Notify();
            return Status;
        }
        catch (Exception ex)
        {
            Status.State = "error";
            Status.Message = $"Update download failed: {ex.Message}";
            Notify();
            return Status;
        }
        finally
        {
            _opLock.Release();
        }
    }

    public async Task<UpdateStatusDto> InstallAndRestartAsync()
    {
        if (string.IsNullOrWhiteSpace(_stagedExePath) || !File.Exists(_stagedExePath))
        {
            if (!Status.UpdateAvailable)
                await CheckForUpdatesAsync(autoDownloadIfEnabled: false).ConfigureAwait(false);
            if (Status.UpdateAvailable)
                await DownloadUpdateAsync().ConfigureAwait(false);
        }

        if (string.IsNullOrWhiteSpace(_stagedExePath) || !File.Exists(_stagedExePath))
            throw new InvalidOperationException("No downloaded update is ready to install.");

        var currentExe = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(currentExe) || !currentExe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Cannot determine running MaxTek.exe path.");

        Status.State = "installing";
        Status.Message = $"Installing MaxTek {Status.LatestTag} and restarting...";
        Notify();

        var pid = Environment.ProcessId;
        var scriptPath = Path.Combine(Path.GetTempPath(), $"maxtek-updater-{pid}.cmd");
        var script = $"""
@echo off
setlocal
:waitloop
tasklist /FI "PID eq {pid}" 2>NUL | find /I "{pid}" >NUL
if not errorlevel 1 (
  timeout /t 1 /nobreak >NUL
  goto waitloop
)
copy /Y "{_stagedExePath}" "{currentExe}" >NUL
del /Q "{_stagedExePath}" >NUL 2>&1
start "" "{currentExe}"
del /Q "%~f0" >NUL 2>&1
""";
        File.WriteAllText(scriptPath, script);

        Process.Start(new ProcessStartInfo
        {
            FileName = "cmd.exe",
            Arguments = $"/C \"{scriptPath}\"",
            UseShellExecute = false,
            CreateNoWindow = true
        });

        _ = Task.Run(async () =>
        {
            await Task.Delay(350).ConfigureAwait(false);
            _requestCleanExit();
        });

        return Status;
    }

    public void Dispose()
    {
        _http.Dispose();
        _opLock.Dispose();
    }
}
