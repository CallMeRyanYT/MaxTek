using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MaxTek.Desktop.Engine;

internal sealed class EmbeddedServer : IDisposable
{
    private static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".js"] = "application/javascript; charset=utf-8",
        [".json"] = "application/json; charset=utf-8",
        [".svg"] = "image/svg+xml",
        [".png"] = "image/png",
        [".ico"] = "image/x-icon",
        [".txt"] = "text/plain; charset=utf-8"
    };

    private readonly AppState _state;
    private readonly NativeTelemetry _telemetry;
    private readonly PluginLoader _pluginLoader;
    private readonly AutoUpdater? _updater;
    private readonly Func<Task<string?>>? _pickFolderAsync;
    private readonly HttpListener _listener = new();
    private readonly CancellationTokenSource _cts = new();
    private readonly ConcurrentDictionary<Guid, StreamWriter> _sseClients = new();

    public string Url { get; private set; } = "";

    public EmbeddedServer(
        AppState state,
        NativeTelemetry telemetry,
        PluginLoader pluginLoader,
        AutoUpdater? updater = null,
        Func<Task<string?>>? pickFolderAsync = null)
    {
        _state = state;
        _telemetry = telemetry;
        _pluginLoader = pluginLoader;
        _updater = updater;
        _pickFolderAsync = pickFolderAsync;

        _telemetry.OnSample += snap => BroadcastSse("telemetry", snap);
        if (_updater != null)
            _updater.OnStatusChanged += st => BroadcastSse("update", st);
    }

    private static int FindFreePort()
    {
        using var sock = new TcpListener(IPAddress.Loopback, 0);
        sock.Start();
        var port = ((IPEndPoint)sock.LocalEndpoint).Port;
        sock.Stop();
        return port;
    }

    public string Start()
    {
        var port = FindFreePort();
        Url = $"http://127.0.0.1:{port}";
        _listener.Prefixes.Add($"{Url}/");
        _listener.Start();
        _telemetry.Start();
        _ = Task.Run(() => AcceptLoopAsync(_cts.Token));
        return Url;
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener.IsListening)
        {
            try
            {
                var ctx = await _listener.GetContextAsync().ConfigureAwait(false);
                _ = Task.Run(() => HandleRequestAsync(ctx, ct), ct);
            }
            catch
            {
                if (ct.IsCancellationRequested) break;
            }
        }
    }

    private void BroadcastSse(string evt, object data)
    {
        var frame = $"event: {evt}\ndata: {JsonSerializer.Serialize(data)}\n\n";
        foreach (var (id, writer) in _sseClients)
        {
            try
            {
                lock (writer)
                {
                    writer.Write(frame);
                    writer.Flush();
                }
            }
            catch
            {
                _sseClients.TryRemove(id, out _);
                try { writer.Dispose(); } catch { }
            }
        }
    }

    private static async Task SendJsonAsync(HttpListenerResponse res, int status, object payload)
    {
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
        res.StatusCode = status;
        res.ContentType = "application/json; charset=utf-8";
        res.Headers["Cache-Control"] = "no-store";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes).ConfigureAwait(false);
        res.Close();
    }

    private static async Task<JsonElement> ReadBodyAsync(HttpListenerRequest req)
    {
        using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
        var text = (await reader.ReadToEndAsync().ConfigureAwait(false)).Trim();
        if (string.IsNullOrEmpty(text)) return JsonDocument.Parse("{}").RootElement;
        return JsonDocument.Parse(text).RootElement;
    }

    private static string GetStr(JsonElement el, string key, string fallback = "") =>
        el.ValueKind == JsonValueKind.Object && el.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.String
            ? p.GetString() ?? fallback : fallback;

    private static double GetDouble(JsonElement el, string key, double fallback = 0) =>
        el.ValueKind == JsonValueKind.Object && el.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.Number
            ? p.GetDouble() : fallback;

    private static int GetInt(JsonElement el, string key, int fallback = 0) =>
        el.ValueKind == JsonValueKind.Object && el.TryGetProperty(key, out var p) && p.ValueKind == JsonValueKind.Number
            ? (int)Math.Round(p.GetDouble()) : fallback;

    private static bool GetBool(JsonElement el, string key, bool fallback = false) =>
        el.ValueKind == JsonValueKind.Object && el.TryGetProperty(key, out var p) && (p.ValueKind == JsonValueKind.True || p.ValueKind == JsonValueKind.False)
            ? p.GetBoolean() : fallback;

    private async Task HandleSseAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var res = ctx.Response;
        res.StatusCode = 200;
        res.ContentType = "text/event-stream";
        res.Headers["Cache-Control"] = "no-cache";
        res.SendChunked = true;

        var id = Guid.NewGuid();
        var writer = new StreamWriter(res.OutputStream, new UTF8Encoding(false)) { AutoFlush = true };
        _sseClients[id] = writer;

        try
        {
            if (_telemetry.Latest != null)
            {
                await writer.WriteAsync($"event: telemetry\ndata: {JsonSerializer.Serialize(_telemetry.Latest)}\n\n").ConfigureAwait(false);
            }

            while (!ct.IsCancellationRequested)
            {
                await Task.Delay(15000, ct).ConfigureAwait(false);
                lock (writer)
                {
                    writer.Write(": keepalive\n\n");
                    writer.Flush();
                }
            }
        }
        catch { }
        finally
        {
            _sseClients.TryRemove(id, out _);
            try { writer.Dispose(); } catch { }
            try { res.Close(); } catch { }
        }
    }

    private async Task HandleRequestAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        var method = req.HttpMethod.ToUpperInvariant();
        var path = req.Url?.AbsolutePath ?? "/";

        try
        {
            // Optional plugin API proxy: /api/plugins/<id>/*
            if (path.StartsWith("/api/plugins/", StringComparison.OrdinalIgnoreCase))
            {
                var rest = path["/api/plugins/".Length..];
                var slash = rest.IndexOf('/');
                var pluginId = slash > 0 ? rest[..slash] : rest;
                var subPath = slash > 0 ? rest[slash..] : "/";
                var subWithQuery = subPath + (req.Url?.Query ?? "");
                if (await _pluginLoader.TryProxyApiAsync(pluginId, subWithQuery, req, res, ct).ConfigureAwait(false))
                    return;
            }

            if (method == "GET" && path == "/api/telemetry/stream")
            {
                await HandleSseAsync(ctx, ct).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/health")
            {
                await SendJsonAsync(res, 200, new
                {
                    ok = true,
                    service = "maxtek-desktop",
                    version = _updater?.Status.CurrentVersion ?? "2.0.0",
                    pluginsLoaded = _pluginLoader.Descriptors.Count
                }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/plugins")
            {
                await SendJsonAsync(res, 200, new { plugins = _pluginLoader.Descriptors }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/games")
            {
                await SendJsonAsync(res, 200, new { games = _state.Games }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/telemetry/live")
            {
                var latest = _telemetry.Latest ?? await _telemetry.SampleOnceAsync().ConfigureAwait(false);
                await SendJsonAsync(res, 200, new { latest, history = _telemetry.GetHistory() }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/matches")
            {
                var game = req.QueryString["game"];
                int.TryParse(req.QueryString["limit"], out var limit);
                await SendJsonAsync(res, 200, MatchStore.LoadMatchesPayload(_state.DataDir, game, limit > 0 ? limit : 100)).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/matches")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var entry = MatchStore.AppendMatch(
                    _state.DataDir,
                    GetStr(body, "game", "PC Gaming"),
                    GetStr(body, "result", "WIN"),
                    GetInt(body, "kills", 0),
                    GetInt(body, "deaths", 0),
                    GetInt(body, "assists", 0),
                    GetStr(body, "score", ""),
                    GetStr(body, "note", ""));
                var filterGame = GetStr(body, "filterGame", "all");
                var payload = MatchStore.LoadMatchesPayload(_state.DataDir, filterGame, 100);
                var dict = JsonSerializer.Deserialize<Dictionary<string, object?>>(JsonSerializer.Serialize(payload)) ?? [];
                dict["entry"] = entry;
                await SendJsonAsync(res, 200, dict).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/matches/delete")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var removed = MatchStore.DeleteMatch(_state.DataDir, GetStr(body, "id"));
                var filterGame = GetStr(body, "filterGame", "all");
                var payload = MatchStore.LoadMatchesPayload(_state.DataDir, filterGame, 100);
                var dict = JsonSerializer.Deserialize<Dictionary<string, object?>>(JsonSerializer.Serialize(payload)) ?? [];
                dict["removed"] = removed;
                await SendJsonAsync(res, 200, dict).ConfigureAwait(false);
                return;
            }

            if (method == "DELETE" && path == "/api/matches")
            {
                var id = req.QueryString["id"] ?? "";
                var removed = MatchStore.DeleteMatch(_state.DataDir, id);
                var payload = MatchStore.LoadMatchesPayload(_state.DataDir, req.QueryString["game"], 100);
                var dict = JsonSerializer.Deserialize<Dictionary<string, object?>>(JsonSerializer.Serialize(payload)) ?? [];
                dict["removed"] = removed;
                await SendJsonAsync(res, 200, dict).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/audit")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var audit = await _telemetry.RunGamingAuditAsync(GetBool(body, "includeNetwork", true)).ConfigureAwait(false);
                await SendJsonAsync(res, 200, new { audit }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/aim/bests")
            {
                await SendJsonAsync(res, 200, new { bests = GamingLogic.LoadAimBests(_state.DataDir) }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/aim/gridshot")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var result = GamingLogic.EvaluateGridshot(
                    GetInt(body, "hits"), GetInt(body, "misses"),
                    GetDouble(body, "durationSec", 30), GetDouble(body, "avgReactionMs"),
                    GetInt(body, "maxStreak"));
                var (bests, isPersonalBest) = GamingLogic.RecordAimResult(_state.DataDir, "gridshot", result);
                await SendJsonAsync(res, 200, new { result, bests, isPersonalBest }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/aim/reaction")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var trials = body.TryGetProperty("trials", out var tEl) && tEl.ValueKind == JsonValueKind.Array
                    ? tEl.EnumerateArray().Where(v => v.ValueKind == JsonValueKind.Number).Select(v => v.GetDouble()).ToList()
                    : [];
                var result = GamingLogic.EvaluateReaction(trials);
                var (bests, isPersonalBest) = GamingLogic.RecordAimResult(_state.DataDir, "reaction", result);
                await SendJsonAsync(res, 200, new { result, bests, isPersonalBest }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/aim/input")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var result = GamingLogic.EvaluateInput(
                    GetDouble(body, "avgPollingHz"), GetDouble(body, "peakPollingHz"),
                    GetDouble(body, "cps"), GetInt(body, "clickCount"),
                    GetDouble(body, "durationSec", 5));
                var (bests, isPersonalBest) = GamingLogic.RecordAimResult(_state.DataDir, "input", result);
                await SendJsonAsync(res, 200, new { result, bests, isPersonalBest }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/sens/saved")
            {
                await SendJsonAsync(res, 200, new { profile = GamingLogic.LoadSavedSensitivity(_state.DataDir) }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/sens/convert")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var fromId = GetStr(body, "fromGameId", "valorant");
                var toId = GetStr(body, "toGameId", "");
                var sens = GetDouble(body, "sensitivity", 0.35);
                var dpi = GetDouble(body, "dpi", 800);
                var targetDpi = GetDouble(body, "targetDpi", 0);
                var payload = GamingLogic.ConvertSensitivity(_state.Games, fromId, string.IsNullOrWhiteSpace(toId) ? null : toId, sens, dpi, targetDpi > 0 ? targetDpi : null);

                object? saved = null;
                if (GetBool(body, "saveProfile", false))
                {
                    var el = JsonSerializer.SerializeToElement(payload);
                    saved = GamingLogic.SaveSensitivityProfile(_state.DataDir, el.GetProperty("source"));
                }

                var dict = JsonSerializer.Deserialize<Dictionary<string, object?>>(JsonSerializer.Serialize(payload)) ?? [];
                dict["saved"] = saved;
                await SendJsonAsync(res, 200, dict).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/crosshairs")
            {
                await SendJsonAsync(res, 200, new { presets = GamingLogic.LoadCrosshairs(_state.DataDir) }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/crosshairs")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var input = JsonSerializer.Deserialize<CrosshairPreset>(body.GetRawText(), new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new CrosshairPreset();
                var preset = GamingLogic.SaveCrosshair(_state.DataDir, input);
                await SendJsonAsync(res, 200, new { preset }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/network/benchmark")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var count = GetInt(body, "count", 4);
                var targets = new List<NetworkTarget>(_state.DefaultTargets);
                if (body.TryGetProperty("customTargets", out var customEl) && customEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in customEl.EnumerateArray())
                    {
                        var host = GetStr(item, "host").Trim();
                        if (!string.IsNullOrEmpty(host) && Regex.IsMatch(host, "^[a-zA-Z0-9.-]+$"))
                        {
                            targets.Add(new NetworkTarget
                            {
                                Id = $"custom-{host}",
                                Name = GetStr(item, "name", host),
                                Host = host,
                                Port = Math.Clamp(GetInt(item, "port", 443), 1, 65535),
                                Region = "Custom"
                            });
                        }
                    }
                }
                var bench = await _telemetry.BenchmarkTargetsAsync(targets, count).ConfigureAwait(false);
                await SendJsonAsync(res, 200, new { benchmark = bench }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/vault")
            {
                await SendJsonAsync(res, 200, GamingLogic.LoadVaultManifest(_state.VaultDir)).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/vault/snapshot")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var (changed, entry) = GamingLogic.SnapshotConfig(
                    _state.VaultDir, GetStr(body, "gameId", "custom"), GetStr(body, "sourcePath"), GetStr(body, "label"));
                await SendJsonAsync(res, 200, new { changed, entry }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/vault/restore")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var restored = GamingLogic.RestoreConfig(_state.VaultDir, GetStr(body, "entryId"), GetStr(body, "targetPath"));
                await SendJsonAsync(res, 200, restored).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/settings")
            {
                await SendJsonAsync(res, 200, new
                {
                    startWithWindows = WindowsStartup.IsEnabled(),
                    autoUpdate = _state.Settings.AutoUpdate,
                    trayNotifications = _state.Settings.TrayNotifications,
                    updateRepo = _state.Settings.UpdateRepo
                }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/settings")
            {
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                if (body.TryGetProperty("startWithWindows", out var sw) && (sw.ValueKind == JsonValueKind.True || sw.ValueKind == JsonValueKind.False))
                {
                    _state.Settings.StartWithWindows = sw.GetBoolean();
                    WindowsStartup.SetEnabled(_state.Settings.StartWithWindows);
                }
                if (body.TryGetProperty("autoUpdate", out var au) && (au.ValueKind == JsonValueKind.True || au.ValueKind == JsonValueKind.False))
                {
                    _state.Settings.AutoUpdate = au.GetBoolean();
                    if (_updater != null) _updater.Status.AutoUpdate = _state.Settings.AutoUpdate;
                }
                if (body.TryGetProperty("trayNotifications", out var tn) && (tn.ValueKind == JsonValueKind.True || tn.ValueKind == JsonValueKind.False))
                {
                    _state.Settings.TrayNotifications = tn.GetBoolean();
                }
                if (body.TryGetProperty("updateRepo", out var ur) && ur.ValueKind == JsonValueKind.String)
                {
                    _state.Settings.UpdateRepo = (ur.GetString() ?? "").Trim();
                }
                _state.SaveSettings();
                await SendJsonAsync(res, 200, new { settings = _state.Settings }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/desktop/pick-folder")
            {
                if (_pickFolderAsync == null)
                {
                    await SendJsonAsync(res, 400, new { error = "Folder picker unavailable." }).ConfigureAwait(false);
                    return;
                }
                var chosen = await _pickFolderAsync().ConfigureAwait(false);
                await SendJsonAsync(res, 200, new { folderPath = chosen }).ConfigureAwait(false);
                return;
            }

            if (method == "GET" && path == "/api/updates/status")
            {
                await SendJsonAsync(res, 200, _updater?.Status ?? new UpdateStatusDto { Supported = false }).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/updates/check")
            {
                if (_updater == null)
                {
                    await SendJsonAsync(res, 200, new UpdateStatusDto { Supported = false, Message = "Updater unavailable." }).ConfigureAwait(false);
                    return;
                }
                var body = await ReadBodyAsync(req).ConfigureAwait(false);
                var autoDl = GetBool(body, "autoDownload", _state.Settings.AutoUpdate);
                var st = await _updater.CheckForUpdatesAsync(autoDownloadIfEnabled: autoDl).ConfigureAwait(false);
                await SendJsonAsync(res, 200, st).ConfigureAwait(false);
                return;
            }

            if (method == "POST" && path == "/api/updates/install")
            {
                if (_updater == null)
                {
                    await SendJsonAsync(res, 400, new { error = "Updater unavailable." }).ConfigureAwait(false);
                    return;
                }
                var st = await _updater.InstallAndRestartAsync().ConfigureAwait(false);
                await SendJsonAsync(res, 200, st).ConfigureAwait(false);
                return;
            }

            // Optional plugin static assets: /plugins/<id>/<file>
            if (method == "GET" && path.StartsWith("/plugins/", StringComparison.OrdinalIgnoreCase))
            {
                var rest = Uri.UnescapeDataString(path["/plugins/".Length..]);
                var slash = rest.IndexOf('/');
                if (slash > 0)
                {
                    var pluginId = rest[..slash];
                    var relPath = rest[(slash + 1)..];
                    var pluginBytes = _pluginLoader.ResolveAssetBytes(pluginId, relPath, out var fullPath);
                    if (pluginBytes != null && fullPath != null)
                    {
                        var ext = Path.GetExtension(fullPath);
                        res.StatusCode = 200;
                        res.ContentType = MimeTypes.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";
                        res.Headers["Cache-Control"] = "no-store";
                        res.ContentLength64 = pluginBytes.Length;
                        await res.OutputStream.WriteAsync(pluginBytes).ConfigureAwait(false);
                        res.Close();
                        return;
                    }
                }
            }

            // Static embedded public assets
            if (method == "GET")
            {
                var clean = path == "/" ? "index.html" : path.TrimStart('/');
                var logicalName = $"assets/public/{clean}";
                var bytes = EmbeddedAssets.ReadBytes(logicalName);
                if (bytes != null)
                {
                    var ext = Path.GetExtension(clean);
                    res.StatusCode = 200;
                    res.ContentType = MimeTypes.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";
                    res.ContentLength64 = bytes.Length;
                    await res.OutputStream.WriteAsync(bytes).ConfigureAwait(false);
                    res.Close();
                    return;
                }
            }

            await SendJsonAsync(res, 404, new { error = $"Route not found: {method} {path}" }).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            try { await SendJsonAsync(res, 400, new { error = ex.Message }).ConfigureAwait(false); } catch { }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); } catch { }
        try { _listener.Close(); } catch { }
        foreach (var (_, writer) in _sseClients)
        {
            try { writer.Dispose(); } catch { }
        }
        _sseClients.Clear();
        _cts.Dispose();
    }
}
