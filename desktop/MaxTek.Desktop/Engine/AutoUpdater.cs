using System.Diagnostics;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MaxTek.Desktop.Engine;

internal sealed class UpdateStatusDto
{
    [JsonPropertyName("supported")] public bool Supported { get; set; } = true;
    [JsonPropertyName("canAutoInstall")] public bool CanAutoInstall { get; set; } = true;
    [JsonPropertyName("currentVersion")] public string CurrentVersion { get; set; } = "2.0.0";
    [JsonPropertyName("latestVersion")] public string? LatestVersion { get; set; }
    [JsonPropertyName("latestTag")] public string? LatestTag { get; set; }
    [JsonPropertyName("releaseUrl")] public string? ReleaseUrl { get; set; }
    [JsonPropertyName("releaseNotes")] public string? ReleaseNotes { get; set; }
    [JsonPropertyName("releaseRepo")] public string? ReleaseRepo { get; set; }
    [JsonPropertyName("updateAvailable")] public bool UpdateAvailable { get; set; }
    [JsonPropertyName("autoUpdate")] public bool AutoUpdate { get; set; } = true;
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

    private string? _assetApiUrl;
    private string? _browserDownloadUrl;
    private string? _stagedExePath;
    private string? _cachedToken;
    private bool _tokenProbed;
    private bool _usedAuthForRelease;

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
        Status.ReleaseRepo = ResolveReleaseRepo();
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"MaxTek/{ver}");
    }

    private static string ReadEmbeddedReleaseRepo()
    {
        try
        {
            var attrs = Assembly.GetExecutingAssembly().GetCustomAttributes<AssemblyMetadataAttribute>();
            var match = attrs.FirstOrDefault(a => string.Equals(a.Key, "MaxTekReleaseRepo", StringComparison.OrdinalIgnoreCase));
            return (match?.Value ?? "").Trim();
        }
        catch
        {
            return "";
        }
    }

    private string ResolveReleaseRepo()
    {
        var envRepo = Environment.GetEnvironmentVariable("MAXTEK_UPDATE_REPO");
        if (!string.IsNullOrWhiteSpace(envRepo)) return envRepo.Trim();
        if (!string.IsNullOrWhiteSpace(_state.Settings.UpdateRepo)) return _state.Settings.UpdateRepo.Trim();
        if (!string.IsNullOrWhiteSpace(_state.DefaultReleaseRepo)) return _state.DefaultReleaseRepo.Trim();
        return ReadEmbeddedReleaseRepo();
    }

    private async Task<string?> TryGetAuthTokenAsync(bool forceRefresh = false)
    {
        if (_tokenProbed && !forceRefresh) return _cachedToken;
        _tokenProbed = true;

        var envToken = Environment.GetEnvironmentVariable("GH_TOKEN") ?? Environment.GetEnvironmentVariable("GITHUB_TOKEN");
        if (!string.IsNullOrWhiteSpace(envToken))
        {
            _cachedToken = envToken.Trim();
            return _cachedToken;
        }

        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "gh",
                Arguments = "auth token",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8
            };
            using var proc = new Process { StartInfo = psi };
            if (!proc.Start()) return null;
            var outTask = proc.StandardOutput.ReadToEndAsync();
            using var cts = new CancellationTokenSource(4000);
            await proc.WaitForExitAsync(cts.Token).ConfigureAwait(false);
            if (proc.ExitCode == 0)
            {
                var tok = (await outTask.ConfigureAwait(false)).Trim();
                if (!string.IsNullOrWhiteSpace(tok))
                {
                    _cachedToken = tok;
                    return _cachedToken;
                }
            }
        }
        catch { }

        _cachedToken = null;
        return null;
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
            Status.ReleaseRepo = repo;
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
            Status.Message = "Checking GitHub Releases for a newer version of MaxTek...";
            Notify();

            var apiUrl = $"https://api.github.com/repos/{repo}/releases/latest";
            HttpResponseMessage resp;
            string? usedToken = null;

            using (var req = new HttpRequestMessage(HttpMethod.Get, apiUrl))
            {
                req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
                resp = await _http.SendAsync(req).ConfigureAwait(false);
            }

            // Fallback to local gh/env auth token if repo is private or rate-limited
            if ((int)resp.StatusCode is 404 or 403)
            {
                var token = await TryGetAuthTokenAsync().ConfigureAwait(false);
                if (!string.IsNullOrWhiteSpace(token))
                {
                    resp.Dispose();
                    usedToken = token;
                    using var authReq = new HttpRequestMessage(HttpMethod.Get, apiUrl);
                    authReq.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
                    authReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    resp = await _http.SendAsync(authReq).ConfigureAwait(false);
                }
            }

            using (resp)
            {
                if (!resp.IsSuccessStatusCode)
                {
                    Status.State = "error";
                    Status.Message = $"Could not reach GitHub Releases (HTTP {(int)resp.StatusCode}).";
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

                string? assetApiUrl = null;
                string? browserUrl = null;
                if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var asset in assetsEl.EnumerateArray())
                    {
                        var name = asset.TryGetProperty("name", out var nEl) ? nEl.GetString() ?? "" : "";
                        if (name.Equals("MaxTek.exe", StringComparison.OrdinalIgnoreCase))
                        {
                            if (asset.TryGetProperty("url", out var apiEl)) assetApiUrl = apiEl.GetString();
                            if (asset.TryGetProperty("browser_download_url", out var dlEl)) browserUrl = dlEl.GetString();
                            break;
                        }
                        if (assetApiUrl == null && name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                        {
                            if (asset.TryGetProperty("url", out var apiEl)) assetApiUrl = apiEl.GetString();
                            if (asset.TryGetProperty("browser_download_url", out var dlEl)) browserUrl = dlEl.GetString();
                        }
                    }
                }

                _assetApiUrl = assetApiUrl;
                _browserDownloadUrl = browserUrl;
                _usedAuthForRelease = !string.IsNullOrWhiteSpace(usedToken);
                if (_usedAuthForRelease) _cachedToken = usedToken;

                var hasExeAsset = !string.IsNullOrEmpty(assetApiUrl) || !string.IsNullOrEmpty(browserUrl);
                Status.LatestTag = tag;
                Status.LatestVersion = cleanVer;
                Status.ReleaseUrl = htmlUrl;
                Status.ReleaseNotes = body;
                Status.CanAutoInstall = hasExeAsset;
                Status.CheckedAt = DateTime.UtcNow.ToString("O");

                if (!string.IsNullOrEmpty(cleanVer) && IsNewerVersion(Status.CurrentVersion, cleanVer))
                {
                    Status.UpdateAvailable = true;
                    Status.State = "available";
                    Status.Message = hasExeAsset
                        ? $"New update {tag} is available on GitHub!"
                        : $"New release {tag} is available on GitHub (open release page to download).";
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

        if (autoDownloadIfEnabled && Status.UpdateAvailable && Status.CanAutoInstall)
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
            var token = _usedAuthForRelease ? await TryGetAuthTokenAsync().ConfigureAwait(false) : null;
            var useAuthApi = _usedAuthForRelease && !string.IsNullOrWhiteSpace(token) && !string.IsNullOrWhiteSpace(_assetApiUrl);
            var targetUrl = useAuthApi ? _assetApiUrl : (_browserDownloadUrl ?? _assetApiUrl);

            if (string.IsNullOrWhiteSpace(targetUrl))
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

            HttpResponseMessage resp;
            using (var req = new HttpRequestMessage(HttpMethod.Get, targetUrl))
            {
                if (useAuthApi)
                {
                    req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/octet-stream"));
                }
                resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false);
            }

            // Fallback to authenticated asset API if public browser URL fails (e.g., private repo)
            if (!resp.IsSuccessStatusCode && !useAuthApi && !string.IsNullOrWhiteSpace(_assetApiUrl))
            {
                var fallbackToken = await TryGetAuthTokenAsync().ConfigureAwait(false);
                if (!string.IsNullOrWhiteSpace(fallbackToken))
                {
                    resp.Dispose();
                    using var authReq = new HttpRequestMessage(HttpMethod.Get, _assetApiUrl);
                    authReq.Headers.Authorization = new AuthenticationHeaderValue("Bearer", fallbackToken);
                    authReq.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/octet-stream"));
                    resp = await _http.SendAsync(authReq, HttpCompletionOption.ResponseHeadersRead).ConfigureAwait(false);
                }
            }

            using (resp)
            {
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
            Status.Message = $"MaxTek {safeTag} is downloaded and ready! Click Update & Restart Now.";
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
