using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace MaxTek.Desktop.Engine;

internal sealed class PluginDescriptorDto
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("version")] public string Version { get; set; } = "1.0.0";
    [JsonPropertyName("apiPrefix")] public string ApiPrefix { get; set; } = "";
    [JsonPropertyName("styles")] public List<string> Styles { get; set; } = [];
    [JsonPropertyName("scripts")] public List<string> Scripts { get; set; } = [];
}

internal sealed class LoadedPluginRuntime : IDisposable
{
    public required PluginDescriptorDto Descriptor { get; init; }
    public required string PluginDir { get; init; }
    public string? BridgeUrl { get; set; }
    public Process? BridgeProcess { get; set; }

    public void Dispose()
    {
        if (BridgeProcess != null)
        {
            try
            {
                if (!BridgeProcess.HasExited)
                    BridgeProcess.Kill(entireProcessTree: true);
            }
            catch { }
            try { BridgeProcess.Dispose(); } catch { }
            BridgeProcess = null;
        }
    }
}

internal sealed class PluginLoader : IDisposable
{
    private static readonly Regex ValidIdRegex = new("^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$", RegexOptions.Compiled);
    private readonly AppState _state;
    private readonly Dictionary<string, LoadedPluginRuntime> _plugins = new(StringComparer.OrdinalIgnoreCase);
    private readonly HttpClient _proxyClient = new() { Timeout = Timeout.InfiniteTimeSpan };

    public IReadOnlyList<PluginDescriptorDto> Descriptors =>
        _plugins.Values.Select(p => p.Descriptor).ToList();

    public PluginLoader(AppState state)
    {
        _state = state;
    }

    private static string? ResolveSafePath(string baseDir, string? relPath)
    {
        if (string.IsNullOrWhiteSpace(relPath)) return null;
        var clean = relPath.TrimStart('/', '\\').Replace('/', Path.DirectorySeparatorChar);
        var fullBase = Path.GetFullPath(baseDir);
        var fullPath = Path.GetFullPath(Path.Combine(fullBase, clean));
        if (!fullPath.Equals(fullBase, StringComparison.OrdinalIgnoreCase) &&
            !fullPath.StartsWith(fullBase + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }
        return fullPath;
    }

    private static int FindFreePort()
    {
        using var sock = new TcpListener(IPAddress.Loopback, 0);
        sock.Start();
        var port = ((IPEndPoint)sock.LocalEndpoint).Port;
        sock.Stop();
        return port;
    }

    private static string? FindNodeExecutable()
    {
        var candidates = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe")
        };
        foreach (var path in candidates)
        {
            if (File.Exists(path)) return path;
        }
        return "node";
    }

    public void DiscoverAndStart(string coreBaseUrl)
    {
        var pluginsDir = _state.PluginsDir;
        if (string.IsNullOrWhiteSpace(pluginsDir) || !Directory.Exists(pluginsDir))
            return;

        string[] subdirs;
        try
        {
            subdirs = Directory.GetDirectories(pluginsDir).OrderBy(d => d, StringComparer.OrdinalIgnoreCase).ToArray();
        }
        catch
        {
            return;
        }

        foreach (var dir in subdirs)
        {
            var manifestPath = Path.Combine(dir, "plugin.json");
            if (!File.Exists(manifestPath)) continue;

            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(manifestPath));
                var root = doc.RootElement;
                var id = root.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.String
                    ? (idEl.GetString() ?? "").Trim()
                    : Path.GetFileName(dir);

                if (!ValidIdRegex.IsMatch(id) || _plugins.ContainsKey(id))
                    continue;

                var name = root.TryGetProperty("name", out var nEl) && nEl.ValueKind == JsonValueKind.String
                    ? (nEl.GetString() ?? id) : id;
                var version = root.TryGetProperty("version", out var vEl) && vEl.ValueKind == JsonValueKind.String
                    ? (vEl.GetString() ?? "1.0.0") : "1.0.0";

                var styles = new List<string>();
                var scripts = new List<string>();
                if (root.TryGetProperty("frontend", out var fe) && fe.ValueKind == JsonValueKind.Object)
                {
                    if (fe.TryGetProperty("styles", out var stArr) && stArr.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var s in stArr.EnumerateArray())
                        {
                            var rel = s.GetString();
                            var full = ResolveSafePath(dir, rel);
                            if (full != null && File.Exists(full))
                                styles.Add($"/plugins/{id}/{rel!.Replace('\\', '/').TrimStart('/')}");
                        }
                    }
                    if (fe.TryGetProperty("scripts", out var scArr) && scArr.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var s in scArr.EnumerateArray())
                        {
                            var rel = s.GetString();
                            var full = ResolveSafePath(dir, rel);
                            if (full != null && File.Exists(full))
                                scripts.Add($"/plugins/{id}/{rel!.Replace('\\', '/').TrimStart('/')}");
                        }
                    }
                }

                var runtime = new LoadedPluginRuntime
                {
                    PluginDir = dir,
                    Descriptor = new PluginDescriptorDto
                    {
                        Id = id,
                        Name = name,
                        Version = version,
                        ApiPrefix = $"/api/plugins/{id}",
                        Styles = styles,
                        Scripts = scripts
                    }
                };

                if (root.TryGetProperty("backend", out var be) && be.ValueKind == JsonValueKind.Object &&
                    be.TryGetProperty("bridgeEntry", out var brEl) && brEl.ValueKind == JsonValueKind.String)
                {
                    var bridgeFile = ResolveSafePath(dir, brEl.GetString());
                    if (bridgeFile != null && File.Exists(bridgeFile))
                    {
                        TryStartNodeBridge(runtime, bridgeFile, coreBaseUrl);
                    }
                }

                _plugins[id] = runtime;
            }
            catch
            {
                // Skip invalid or broken optional plugins without impacting core startup
            }
        }
    }

    private void TryStartNodeBridge(LoadedPluginRuntime runtime, string bridgeScriptPath, string coreBaseUrl)
    {
        try
        {
            var nodeExe = FindNodeExecutable();
            if (string.IsNullOrWhiteSpace(nodeExe)) return;

            var port = FindFreePort();
            var psi = new ProcessStartInfo
            {
                FileName = nodeExe,
                WorkingDirectory = runtime.PluginDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            psi.ArgumentList.Add(bridgeScriptPath);
            psi.Environment["MAXTEK_PLUGIN_PORT"] = port.ToString();
            psi.Environment["MAXTEK_CORE_URL"] = coreBaseUrl;
            psi.Environment["MAXTEK_APPDATA_DIR"] = _state.RoamingAppDataDir;
            psi.Environment["MAXTEK_PLUGIN_DIR"] = runtime.PluginDir;

            var proc = new Process { StartInfo = psi };
            if (!proc.Start()) return;

            // Drain stdout/stderr asynchronously so buffers never block
            _ = Task.Run(async () => { try { await proc.StandardOutput.ReadToEndAsync().ConfigureAwait(false); } catch { } });
            _ = Task.Run(async () => { try { await proc.StandardError.ReadToEndAsync().ConfigureAwait(false); } catch { } });

            runtime.BridgeProcess = proc;
            runtime.BridgeUrl = $"http://127.0.0.1:{port}";
        }
        catch
        {
            // Optional plugin bridge startup failure never disrupts the core app
        }
    }

    public byte[]? ResolveAssetBytes(string pluginId, string relPath, out string? fullPath)
    {
        fullPath = null;
        if (!_plugins.TryGetValue(pluginId, out var runtime)) return null;
        var resolved = ResolveSafePath(runtime.PluginDir, relPath);
        if (resolved == null || !File.Exists(resolved)) return null;
        fullPath = resolved;
        return File.ReadAllBytes(resolved);
    }

    public async Task<bool> TryProxyApiAsync(
        string pluginId,
        string subPathAndQuery,
        HttpListenerRequest req,
        HttpListenerResponse res,
        CancellationToken ct)
    {
        if (!_plugins.TryGetValue(pluginId, out var runtime) || string.IsNullOrWhiteSpace(runtime.BridgeUrl))
            return false;

        var targetUrl = $"{runtime.BridgeUrl}/api/plugins/{pluginId}{subPathAndQuery}";
        using var outReq = new HttpRequestMessage(new HttpMethod(req.HttpMethod), targetUrl);
        if (req.HasEntityBody)
        {
            using var ms = new MemoryStream();
            await req.InputStream.CopyToAsync(ms, ct).ConfigureAwait(false);
            var content = new ByteArrayContent(ms.ToArray());
            if (!string.IsNullOrWhiteSpace(req.ContentType))
                content.Headers.TryAddWithoutValidation("Content-Type", req.ContentType);
            outReq.Content = content;
        }

        try
        {
            using var outResp = await _proxyClient.SendAsync(outReq, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
            res.StatusCode = (int)outResp.StatusCode;
            var mediaType = outResp.Content.Headers.ContentType?.MediaType ?? "";
            res.ContentType = outResp.Content.Headers.ContentType?.ToString() ?? "application/json; charset=utf-8";

            if (mediaType.Equals("text/event-stream", StringComparison.OrdinalIgnoreCase))
            {
                res.Headers["Cache-Control"] = "no-cache";
                res.SendChunked = true;
                await using var stream = await outResp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
                var buf = new byte[4096];
                int n;
                while ((n = await stream.ReadAsync(buf, ct).ConfigureAwait(false)) > 0)
                {
                    await res.OutputStream.WriteAsync(buf.AsMemory(0, n), ct).ConfigureAwait(false);
                    await res.OutputStream.FlushAsync(ct).ConfigureAwait(false);
                }
                res.Close();
                return true;
            }

            var bytes = await outResp.Content.ReadAsByteArrayAsync(ct).ConfigureAwait(false);
            res.Headers["Cache-Control"] = "no-store";
            res.ContentLength64 = bytes.Length;
            await res.OutputStream.WriteAsync(bytes, ct).ConfigureAwait(false);
            res.Close();
            return true;
        }
        catch (Exception ex)
        {
            var errBytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { error = $"Plugin service unavailable: {ex.Message}" }));
            res.StatusCode = 502;
            res.ContentType = "application/json; charset=utf-8";
            res.ContentLength64 = errBytes.Length;
            await res.OutputStream.WriteAsync(errBytes, ct).ConfigureAwait(false);
            res.Close();
            return true;
        }
    }

    public void Dispose()
    {
        foreach (var runtime in _plugins.Values)
            runtime.Dispose();
        _plugins.Clear();
        _proxyClient.Dispose();
    }
}
