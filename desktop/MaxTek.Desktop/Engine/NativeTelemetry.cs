using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace MaxTek.Desktop.Engine;

internal sealed class TelemetrySnapshot
{
    [JsonPropertyName("timestamp")] public string Timestamp { get; set; } = "";
    [JsonPropertyName("system")] public SystemInfoDto System { get; set; } = new();
    [JsonPropertyName("gpu")] public GpuInfoDto? Gpu { get; set; }
    [JsonPropertyName("activity")] public ActivityInfoDto Activity { get; set; } = new();
    [JsonPropertyName("quickPingMs")] public double? QuickPingMs { get; set; }
}

internal sealed class SystemInfoDto
{
    [JsonPropertyName("timestamp")] public string Timestamp { get; set; } = "";
    [JsonPropertyName("hostname")] public string Hostname { get; set; } = Environment.MachineName;
    [JsonPropertyName("platform")] public string Platform { get; set; } = "win32";
    [JsonPropertyName("arch")] public string Arch { get; set; } = RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant();
    [JsonPropertyName("uptimeSec")] public long UptimeSec { get; set; }
    [JsonPropertyName("cpu")] public CpuInfoDto Cpu { get; set; } = new();
    [JsonPropertyName("memory")] public MemoryInfoDto Memory { get; set; } = new();
}

internal sealed class CpuInfoDto
{
    [JsonPropertyName("model")] public string Model { get; set; } = "Windows x64 Processor";
    [JsonPropertyName("cores")] public int Cores { get; set; } = Environment.ProcessorCount;
    [JsonPropertyName("usagePct")] public double UsagePct { get; set; }
}

internal sealed class MemoryInfoDto
{
    [JsonPropertyName("totalBytes")] public ulong TotalBytes { get; set; }
    [JsonPropertyName("usedBytes")] public ulong UsedBytes { get; set; }
    [JsonPropertyName("freeBytes")] public ulong FreeBytes { get; set; }
    [JsonPropertyName("usagePct")] public double UsagePct { get; set; }
}

internal sealed class GpuInfoDto
{
    [JsonPropertyName("source")] public string Source { get; set; } = "unavailable";
    [JsonPropertyName("name")] public string Name { get; set; } = "GPU probe unavailable";
    [JsonPropertyName("usagePct")] public double? UsagePct { get; set; }
    [JsonPropertyName("tempC")] public double? TempC { get; set; }
    [JsonPropertyName("vramUsedMb")] public double? VramUsedMb { get; set; }
    [JsonPropertyName("vramTotalMb")] public double? VramTotalMb { get; set; }
    [JsonPropertyName("vramUsagePct")] public double? VramUsagePct { get; set; }
    [JsonPropertyName("powerWatts")] public double? PowerWatts { get; set; }
}

internal sealed class ActiveGameDto
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("genre")] public string Genre { get; set; } = "";
    [JsonPropertyName("processName")] public string ProcessName { get; set; } = "";
    [JsonPropertyName("pid")] public int Pid { get; set; }
    [JsonPropertyName("memMb")] public double MemMb { get; set; }
}

internal sealed class TopProcessDto
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("instances")] public int Instances { get; set; }
    [JsonPropertyName("memMb")] public double MemMb { get; set; }
}

internal sealed class ActivityInfoDto
{
    [JsonPropertyName("totalProcesses")] public int TotalProcesses { get; set; }
    [JsonPropertyName("activeGames")] public List<ActiveGameDto> ActiveGames { get; set; } = [];
    [JsonPropertyName("primaryGame")] public ActiveGameDto? PrimaryGame { get; set; }
    [JsonPropertyName("topProcesses")] public List<TopProcessDto> TopProcesses { get; set; } = [];
}

internal sealed class TelemetryHistoryPoint
{
    [JsonPropertyName("timestamp")] public string Timestamp { get; set; } = "";
    [JsonPropertyName("cpuPct")] public double CpuPct { get; set; }
    [JsonPropertyName("memPct")] public double MemPct { get; set; }
    [JsonPropertyName("gpuPct")] public double? GpuPct { get; set; }
    [JsonPropertyName("gpuTempC")] public double? GpuTempC { get; set; }
    [JsonPropertyName("pingMs")] public double? PingMs { get; set; }
    [JsonPropertyName("activeGame")] public string? ActiveGame { get; set; }
}

internal sealed class NativeTelemetry : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    private struct FileTime
    {
        public uint Low;
        public uint High;
        public ulong ToUInt64() => ((ulong)High << 32) | Low;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MemoryStatusEx
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetSystemTimes(out FileTime idle, out FileTime kernel, out FileTime user);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx lpBuffer);

    private readonly AppState _state;
    private readonly object _lock = new();
    private readonly List<TelemetryHistoryPoint> _history = [];
    private System.Threading.Timer? _timer;
    private int _polling;
    private int _tickCount;

    private ulong _prevIdle;
    private ulong _prevTotal;
    private readonly string _cpuName;
    private bool? _nvidiaAvailable;
    private GpuInfoDto? _cachedStaticGpu;
    private GpuInfoDto? _lastGpu;
    private ActivityInfoDto _lastActivity = new();
    private double? _lastPingMs;

    public TelemetrySnapshot? Latest { get; private set; }
    public event Action<TelemetrySnapshot>? OnSample;

    public NativeTelemetry(AppState state)
    {
        _state = state;
        _cpuName = ReadCpuBrand();
        if (GetSystemTimes(out var idle, out var kernel, out var user))
        {
            _prevIdle = idle.ToUInt64();
            _prevTotal = kernel.ToUInt64() + user.ToUInt64();
        }
    }

    private static string ReadCpuBrand()
    {
        try
        {
            using var key = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
            var name = key?.GetValue("ProcessorNameString") as string;
            if (!string.IsNullOrWhiteSpace(name)) return name.Trim();
        }
        catch { }
        return $"Windows {Environment.ProcessorCount}-Core CPU";
    }

    private double SampleCpuPct()
    {
        if (!GetSystemTimes(out var idle, out var kernel, out var user)) return 0;
        var currIdle = idle.ToUInt64();
        var currTotal = kernel.ToUInt64() + user.ToUInt64();
        var deltaTotal = currTotal >= _prevTotal ? currTotal - _prevTotal : 0;
        var deltaIdle = currIdle >= _prevIdle ? currIdle - _prevIdle : 0;
        _prevIdle = currIdle;
        _prevTotal = currTotal;
        if (deltaTotal == 0) return 0;
        var busy = deltaTotal > deltaIdle ? deltaTotal - deltaIdle : 0;
        return Math.Round((double)busy / deltaTotal * 100.0, 1);
    }

    private static MemoryInfoDto SampleMemory()
    {
        var mem = new MemoryStatusEx { dwLength = (uint)Marshal.SizeOf<MemoryStatusEx>() };
        if (!GlobalMemoryStatusEx(ref mem))
            return new MemoryInfoDto();

        var used = mem.ullTotalPhys >= mem.ullAvailPhys ? mem.ullTotalPhys - mem.ullAvailPhys : 0;
        var pct = mem.ullTotalPhys > 0 ? Math.Round((double)used / mem.ullTotalPhys * 100.0, 1) : 0;
        return new MemoryInfoDto
        {
            TotalBytes = mem.ullTotalPhys,
            UsedBytes = used,
            FreeBytes = mem.ullAvailPhys,
            UsagePct = pct
        };
    }

    private ActivityInfoDto ScanProcesses()
    {
        var all = Process.GetProcesses();
        var byName = new Dictionary<string, (string Name, int Pid, double MemMb)>(StringComparer.OrdinalIgnoreCase);
        var grouped = new Dictionary<string, (string Name, int Count, double MemMb)>(StringComparer.OrdinalIgnoreCase);

        foreach (var proc in all)
        {
            try
            {
                var name = proc.ProcessName;
                var memMb = Math.Round(proc.WorkingSet64 / (1024.0 * 1024.0), 1);
                if (!byName.TryGetValue(name, out var existing) || memMb > existing.MemMb)
                    byName[name] = (name, proc.Id, memMb);

                if (grouped.TryGetValue(name, out var g))
                    grouped[name] = (g.Name, g.Count + 1, Math.Round(g.MemMb + memMb, 1));
                else
                    grouped[name] = (name, 1, memMb);
            }
            catch { }
            finally
            {
                proc.Dispose();
            }
        }

        var activeGames = new List<ActiveGameDto>();
        foreach (var game in _state.Games)
        {
            foreach (var sig in game.Processes)
            {
                var clean = sig.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? sig[..^4] : sig;
                if (byName.TryGetValue(clean, out var match))
                {
                    activeGames.Add(new ActiveGameDto
                    {
                        Id = game.Id,
                        Name = game.Name,
                        Genre = game.Genre,
                        ProcessName = $"{match.Name}.exe",
                        Pid = match.Pid,
                        MemMb = match.MemMb
                    });
                    break;
                }
            }
        }

        var top = grouped.Values
            .OrderByDescending(v => v.MemMb)
            .Take(8)
            .Select(v => new TopProcessDto { Name = v.Name, Instances = v.Count, MemMb = v.MemMb })
            .ToList();

        return new ActivityInfoDto
        {
            TotalProcesses = all.Length,
            ActiveGames = activeGames,
            PrimaryGame = activeGames.FirstOrDefault(),
            TopProcesses = top
        };
    }

    private static async Task<string?> RunCommandAsync(string file, string args, int timeoutMs = 2500)
    {
        try
        {
            using var proc = new Process
            {
                StartInfo = new ProcessStartInfo
                {
                    FileName = file,
                    Arguments = args,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                }
            };
            if (!proc.Start()) return null;
            var outTask = proc.StandardOutput.ReadToEndAsync();
            using var cts = new CancellationTokenSource(timeoutMs);
            await proc.WaitForExitAsync(cts.Token).ConfigureAwait(false);
            if (proc.ExitCode != 0) return null;
            return (await outTask.ConfigureAwait(false)).Trim();
        }
        catch
        {
            return null;
        }
    }

    private async Task<GpuInfoDto> ProbeGpuAsync()
    {
        if (_nvidiaAvailable != false)
        {
            var nv = await RunCommandAsync(
                "nvidia-smi",
                "--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw --format=csv,noheader,nounits",
                2200).ConfigureAwait(false);

            if (!string.IsNullOrWhiteSpace(nv))
            {
                var firstLine = nv.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries).FirstOrDefault() ?? "";
                var parts = firstLine.Split(',').Select(p => p.Trim()).ToArray();
                if (parts.Length >= 5)
                {
                    _nvidiaAvailable = true;
                    double.TryParse(parts[1], System.Globalization.CultureInfo.InvariantCulture, out var util);
                    double.TryParse(parts[2], System.Globalization.CultureInfo.InvariantCulture, out var temp);
                    double.TryParse(parts[3], System.Globalization.CultureInfo.InvariantCulture, out var used);
                    double.TryParse(parts[4], System.Globalization.CultureInfo.InvariantCulture, out var total);
                    double? power = parts.Length >= 6 && double.TryParse(parts[5], System.Globalization.CultureInfo.InvariantCulture, out var p)
                        ? Math.Round(p, 1) : null;

                    return new GpuInfoDto
                    {
                        Source = "nvidia-smi",
                        Name = parts[0],
                        UsagePct = Math.Round(util, 1),
                        TempC = Math.Round(temp, 1),
                        VramUsedMb = Math.Round(used, 0),
                        VramTotalMb = Math.Round(total, 0),
                        VramUsagePct = total > 0 ? Math.Round(used / total * 100.0, 1) : null,
                        PowerWatts = power
                    };
                }
            }
            _nvidiaAvailable = false;
        }

        if (_cachedStaticGpu != null) return _cachedStaticGpu;

        var wmi = await RunCommandAsync(
            "powershell.exe",
            "-NoProfile -Command \"Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress\"",
            3500).ConfigureAwait(false);

        if (!string.IsNullOrWhiteSpace(wmi))
        {
            try
            {
                using var doc = JsonDocument.Parse(wmi);
                var items = doc.RootElement.ValueKind == JsonValueKind.Array
                    ? doc.RootElement.EnumerateArray().ToList()
                    : [doc.RootElement];

                var best = items.FirstOrDefault(el =>
                    el.TryGetProperty("Name", out var n) &&
                    Regex.IsMatch(n.GetString() ?? "", "nvidia|geforce|rtx|gtx|radeon|rx|arc", RegexOptions.IgnoreCase));
                if (best.ValueKind == JsonValueKind.Undefined && items.Count > 0) best = items[0];

                if (best.ValueKind == JsonValueKind.Object && best.TryGetProperty("Name", out var nameProp))
                {
                    double? vramMb = best.TryGetProperty("AdapterRAM", out var ramProp) && ramProp.ValueKind == JsonValueKind.Number
                        ? Math.Round(ramProp.GetDouble() / (1024.0 * 1024.0), 0) : null;
                    _cachedStaticGpu = new GpuInfoDto
                    {
                        Source = "wmi-cim",
                        Name = nameProp.GetString() ?? "Windows GPU",
                        VramTotalMb = vramMb
                    };
                    return _cachedStaticGpu;
                }
            }
            catch { }
        }

        return new GpuInfoDto();
    }

    public static async Task<(bool Ok, double? LatencyMs, string? Error)> ProbeTcpLatencyAsync(string host, int port = 443, int timeoutMs = 1500)
    {
        var sw = Stopwatch.StartNew();
        try
        {
            using var client = new TcpClient();
            using var cts = new CancellationTokenSource(timeoutMs);
            await client.ConnectAsync(host, port, cts.Token).ConfigureAwait(false);
            sw.Stop();
            return (true, Math.Round(sw.Elapsed.TotalMilliseconds, 2), null);
        }
        catch (OperationCanceledException)
        {
            return (false, null, "timeout");
        }
        catch (Exception ex)
        {
            return (false, null, ex.Message);
        }
    }

    public async Task<object> BenchmarkTargetsAsync(List<NetworkTarget> targets, int count = 4)
    {
        count = Math.Clamp(count, 1, 8);
        var tasks = targets.Select(async target =>
        {
            var samples = new List<object>();
            var okVals = new List<double>();
            for (var i = 0; i < count; i++)
            {
                var (ok, ms, err) = await ProbeTcpLatencyAsync(target.Host, target.Port > 0 ? target.Port : 443, 1500).ConfigureAwait(false);
                samples.Add(ok ? new { ok = true, latencyMs = ms } : new { ok = false, latencyMs = (double?)null, error = err });
                if (ok && ms.HasValue) okVals.Add(ms.Value);
            }

            var lossPct = Math.Round((double)(count - okVals.Count) / count * 100.0, 1);
            double? minMs = okVals.Count > 0 ? Math.Round(okVals.Min(), 2) : null;
            double? maxMs = okVals.Count > 0 ? Math.Round(okVals.Max(), 2) : null;
            double? avgMs = okVals.Count > 0 ? Math.Round(okVals.Average(), 2) : null;
            double? jitterMs = null;
            if (okVals.Count > 1)
            {
                double sum = 0;
                for (var i = 1; i < okVals.Count; i++) sum += Math.Abs(okVals[i] - okVals[i - 1]);
                jitterMs = Math.Round(sum / (okVals.Count - 1), 2);
            }
            else if (okVals.Count == 1) jitterMs = 0;

            var quality = "Offline";
            if (avgMs.HasValue)
            {
                if (lossPct > 5 || avgMs > 120 || (jitterMs ?? 0) > 30) quality = "Degraded";
                else if (lossPct == 0 && avgMs <= 30 && (jitterMs ?? 0) <= 5) quality = "Tournament";
                else if (lossPct == 0 && avgMs <= 60 && (jitterMs ?? 0) <= 12) quality = "Competitive";
                else quality = "Playable";
            }

            return new
            {
                id = target.Id,
                name = target.Name,
                host = target.Host,
                port = target.Port > 0 ? target.Port : 443,
                region = target.Region,
                timestamp = DateTime.UtcNow.ToString("O"),
                samples,
                minMs,
                avgMs,
                maxMs,
                jitterMs,
                packetLossPct = lossPct,
                quality
            };
        });

        var results = (await Task.WhenAll(tasks).ConfigureAwait(false)).ToList();
        var best = results.Where(r => r.avgMs.HasValue).OrderBy(r => r.avgMs).FirstOrDefault();

        return new
        {
            timestamp = DateTime.UtcNow.ToString("O"),
            results,
            bestTarget = best == null ? null : new { best.id, best.name, best.avgMs, best.quality }
        };
    }

    public async Task<object> RunGamingAuditAsync(bool includeNetwork)
    {
        var snap = Latest ?? await SampleOnceAsync().ConfigureAwait(false);
        var checks = new List<object>();
        var score = 100;

        var powerRaw = await RunCommandAsync("powercfg", "/getactivescheme", 2000).ConfigureAwait(false) ?? "Unknown";
        var match = Regex.Match(powerRaw, @"\(([^)]+)\)");
        var powerPlan = match.Success ? match.Groups[1].Value : powerRaw;
        var powerOptimal = Regex.IsMatch(powerPlan, "high performance|ultimate performance|bitsum|ryzen high", RegexOptions.IgnoreCase);

        if (powerOptimal)
        {
            checks.Add(new { id = "power-plan", title = "Windows Power Plan", status = "pass", detail = $"Active plan: {powerPlan}" });
        }
        else
        {
            score -= 15;
            checks.Add(new { id = "power-plan", title = "Windows Power Plan", status = "warn", detail = $"Active plan is \"{powerPlan}\". Switch to High/Ultimate Performance for steadier frametimes." });
        }

        var mem = snap.System.Memory;
        var freeGb = Math.Round(mem.FreeBytes / (1024.0 * 1024.0 * 1024.0), 2);
        var totalGb = Math.Round(mem.TotalBytes / (1024.0 * 1024.0 * 1024.0), 1);
        if (mem.UsagePct >= 85)
        {
            score -= 22;
            checks.Add(new { id = "memory-headroom", title = "Memory Headroom", status = "fail", detail = $"{mem.UsagePct}% RAM used ({freeGb} GB free of {totalGb} GB)." });
        }
        else if (mem.UsagePct >= 70)
        {
            score -= 10;
            checks.Add(new { id = "memory-headroom", title = "Memory Headroom", status = "warn", detail = $"{mem.UsagePct}% RAM used ({freeGb} GB free of {totalGb} GB)." });
        }
        else
        {
            checks.Add(new { id = "memory-headroom", title = "Memory Headroom", status = "pass", detail = $"{freeGb} GB free ({mem.UsagePct}% utilized of {totalGb} GB)." });
        }

        var cpuPct = snap.System.Cpu.UsagePct;
        if (cpuPct >= 75)
        {
            score -= 20;
            checks.Add(new { id = "cpu-headroom", title = "CPU Idle Headroom", status = "fail", detail = $"High CPU load at {cpuPct}% across {snap.System.Cpu.Cores} logical cores." });
        }
        else if (cpuPct >= 45)
        {
            score -= 8;
            checks.Add(new { id = "cpu-headroom", title = "CPU Idle Headroom", status = "warn", detail = $"Moderate background CPU load ({cpuPct}%)." });
        }
        else
        {
            checks.Add(new { id = "cpu-headroom", title = "CPU Idle Headroom", status = "pass", detail = $"Clean CPU headroom ({cpuPct}% across {snap.System.Cpu.Cores} logical cores)." });
        }

        var hogs = snap.Activity.TopProcesses
            .Where(p => Regex.IsMatch(p.Name, "chrome|msedge|firefox|opera|brave|discord|spotify|teams", RegexOptions.IgnoreCase) && p.MemMb >= 1024)
            .ToList();
        if (hogs.Count > 0)
        {
            score -= Math.Min(15, hogs.Count * 6);
            checks.Add(new
            {
                id = "background-hogs",
                title = "Background Browser / Overlay Footprint",
                status = "warn",
                detail = $"Heavy background apps detected: {string.Join(", ", hogs.Select(h => $"{h.Name} ({h.MemMb} MB)"))}."
            });
        }
        else
        {
            checks.Add(new { id = "background-hogs", title = "Background Browser / Overlay Footprint", status = "pass", detail = "No >1 GB browser or overlay memory hogs detected." });
        }

        if (includeNetwork)
        {
            var (ok, ms, _) = await ProbeTcpLatencyAsync("1.1.1.1", 443, 1200).ConfigureAwait(false);
            if (ok && ms.HasValue)
            {
                if (ms <= 35)
                    checks.Add(new { id = "network-latency", title = "Gaming Network Latency", status = "pass", detail = $"Edge ping to 1.1.1.1: {ms} ms." });
                else if (ms <= 80)
                {
                    score -= 8;
                    checks.Add(new { id = "network-latency", title = "Gaming Network Latency", status = "warn", detail = $"Edge ping to 1.1.1.1: {ms} ms." });
                }
                else
                {
                    score -= 18;
                    checks.Add(new { id = "network-latency", title = "Gaming Network Latency", status = "fail", detail = $"High edge latency: {ms} ms." });
                }
            }
        }

        score = Math.Clamp(score, 0, 100);
        var grade = score >= 90 ? "S" : score >= 80 ? "A" : score >= 65 ? "B" : score >= 50 ? "C" : "D";

        return new
        {
            timestamp = DateTime.UtcNow.ToString("O"),
            score,
            grade,
            powerPlan,
            activeGame = snap.Activity.PrimaryGame?.Name,
            checks
        };
    }

    public async Task<TelemetrySnapshot> SampleOnceAsync()
    {
        if (Interlocked.Exchange(ref _polling, 1) == 1 && Latest != null)
            return Latest;

        try
        {
            var now = DateTime.UtcNow.ToString("O");
            var cpuPct = SampleCpuPct();
            var mem = SampleMemory();
            var heavy = _tickCount % 3 == 0 || _lastGpu == null;
            _tickCount++;

            if (heavy)
            {
                var gpuTask = ProbeGpuAsync();
                var pingTask = ProbeTcpLatencyAsync("1.1.1.1", 443, 1200);
                var activity = ScanProcesses();
                await Task.WhenAll(gpuTask, pingTask).ConfigureAwait(false);
                _lastGpu = gpuTask.Result;
                _lastActivity = activity;
                _lastPingMs = pingTask.Result.Ok ? pingTask.Result.LatencyMs : null;
            }

            var snapshot = new TelemetrySnapshot
            {
                Timestamp = now,
                System = new SystemInfoDto
                {
                    Timestamp = now,
                    UptimeSec = Environment.TickCount64 / 1000,
                    Cpu = new CpuInfoDto { Model = _cpuName, Cores = Environment.ProcessorCount, UsagePct = cpuPct },
                    Memory = mem
                },
                Gpu = _lastGpu,
                Activity = _lastActivity,
                QuickPingMs = _lastPingMs
            };

            Latest = snapshot;
            lock (_lock)
            {
                _history.Add(new TelemetryHistoryPoint
                {
                    Timestamp = now,
                    CpuPct = cpuPct,
                    MemPct = mem.UsagePct,
                    GpuPct = _lastGpu?.UsagePct,
                    GpuTempC = _lastGpu?.TempC,
                    PingMs = _lastPingMs,
                    ActiveGame = _lastActivity.PrimaryGame?.Name
                });
                if (_history.Count > 120)
                    _history.RemoveRange(0, _history.Count - 120);
            }

            OnSample?.Invoke(snapshot);
            return snapshot;
        }
        finally
        {
            Interlocked.Exchange(ref _polling, 0);
        }
    }

    public List<TelemetryHistoryPoint> GetHistory()
    {
        lock (_lock)
        {
            return [.. _history];
        }
    }

    public void Start()
    {
        if (_timer != null) return;
        _ = SampleOnceAsync();
        _timer = new System.Threading.Timer(_ => { _ = SampleOnceAsync(); }, null, 2000, 2000);
    }

    public void Dispose()
    {
        _timer?.Dispose();
        _timer = null;
    }
}
