using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace MaxTek.Desktop.Engine;

internal sealed class CrosshairPreset
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "MaxTek Neon Red";
    [JsonPropertyName("color")] public string Color { get; set; } = "#ff1744";
    [JsonPropertyName("length")] public double Length { get; set; } = 5;
    [JsonPropertyName("thickness")] public double Thickness { get; set; } = 2;
    [JsonPropertyName("gap")] public double Gap { get; set; } = 3;
    [JsonPropertyName("centerDot")] public bool CenterDot { get; set; }
    [JsonPropertyName("outline")] public bool Outline { get; set; } = true;
    [JsonPropertyName("opacity")] public double Opacity { get; set; } = 0.95;
    [JsonPropertyName("updatedAt")] public string? UpdatedAt { get; set; }
    [JsonPropertyName("cs2Command")] public string? Cs2Command { get; set; }
}

internal sealed class VaultEntry
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("gameId")] public string GameId { get; set; } = "";
    [JsonPropertyName("fileName")] public string FileName { get; set; } = "";
    [JsonPropertyName("label")] public string Label { get; set; } = "";
    [JsonPropertyName("sourcePath")] public string SourcePath { get; set; } = "";
    [JsonPropertyName("vaultRelativePath")] public string VaultRelativePath { get; set; } = "";
    [JsonPropertyName("bytes")] public long Bytes { get; set; }
    [JsonPropertyName("sha256")] public string Sha256 { get; set; } = "";
    [JsonPropertyName("shortHash")] public string ShortHash { get; set; } = "";
    [JsonPropertyName("revision")] public int Revision { get; set; } = 1;
    [JsonPropertyName("updatedAt")] public string UpdatedAt { get; set; } = "";
}

internal sealed class VaultManifest
{
    [JsonPropertyName("entries")] public List<VaultEntry> Entries { get; set; } = [];
}

internal sealed class AimBestsDoc
{
    [JsonPropertyName("version")] public int Version { get; set; } = 1;
    [JsonPropertyName("gridshot")] public JsonElement? Gridshot { get; set; }
    [JsonPropertyName("reaction")] public JsonElement? Reaction { get; set; }
    [JsonPropertyName("input")] public JsonElement? Input { get; set; }
    [JsonPropertyName("runsLogged")] public int RunsLogged { get; set; }
    [JsonPropertyName("updatedAt")] public string? UpdatedAt { get; set; }
}

internal static class GamingLogic
{
    private const double CmPerInch = 2.54;
    private static readonly HashSet<string> AllowedExts = new(StringComparer.OrdinalIgnoreCase)
        { ".cfg", ".ini", ".json", ".txt", ".xml", ".yaml", ".yml", ".properties", ".toml", ".conf" };
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true, WriteIndented = true };

    private static string ClassifyCm360(double cm) =>
        cm >= 55 ? "Ultra-Low Arm Tactical" :
        cm >= 38 ? "Tactical Competitive" :
        cm >= 25 ? "Hybrid All-Rounder" :
        cm >= 16 ? "High Tracking" : "Ultra-High Wrist Flick";

    public static object ComputeSensMetrics(GameDefinition game, double sensitivity, double dpi)
    {
        if (sensitivity <= 0) throw new ArgumentException("Sensitivity must be positive.");
        if (dpi < 50 || dpi > 50000) throw new ArgumentException("DPI must be between 50 and 50,000.");

        var degPerCount = game.Yaw * sensitivity;
        var countsPer360 = 360.0 / degPerCount;
        var inPer360 = countsPer360 / dpi;
        var cmPer360 = inPer360 * CmPerInch;
        var edpi = sensitivity * dpi;

        return new
        {
            gameId = game.Id,
            gameName = game.Name,
            genre = game.Genre,
            yaw = game.Yaw,
            dpi = Math.Round(dpi, 0),
            sensitivity = Math.Round(sensitivity, 4),
            edpi = Math.Round(edpi, 1),
            inchesPer360 = Math.Round(inPer360, 2),
            cmPer360 = Math.Round(cmPer360, 2),
            style = ClassifyCm360(cmPer360)
        };
    }

    public static object ConvertSensitivity(List<GameDefinition> games, string fromId, string? toId, double sens, double dpi, double? targetDpi)
    {
        var sourceGame = games.FirstOrDefault(g => g.Id.Equals(fromId, StringComparison.OrdinalIgnoreCase) || g.Name.Equals(fromId, StringComparison.OrdinalIgnoreCase))
            ?? throw new ArgumentException($"Unknown game: {fromId}");
        var outDpi = targetDpi is > 0 ? targetDpi.Value : dpi;
        var srcMetrics = ComputeSensMetrics(sourceGame, sens, dpi);

        if (!string.IsNullOrWhiteSpace(toId))
        {
            var tgtGame = games.FirstOrDefault(g => g.Id.Equals(toId, StringComparison.OrdinalIgnoreCase) || g.Name.Equals(toId, StringComparison.OrdinalIgnoreCase))
                ?? throw new ArgumentException($"Unknown target game: {toId}");
            var tgtSens = (sourceGame.Yaw * sens * dpi) / (tgtGame.Yaw * outDpi);
            return new { source = srcMetrics, target = ComputeSensMetrics(tgtGame, tgtSens, outDpi) };
        }

        var conversions = games.Select(g =>
        {
            var tSens = (sourceGame.Yaw * sens * dpi) / (g.Yaw * outDpi);
            return ComputeSensMetrics(g, tSens, outDpi);
        }).ToList();

        return new { source = srcMetrics, conversions };
    }

    public static JsonElement? LoadSavedSensitivity(string dataDir)
    {
        var path = Path.Combine(dataDir, "sensitivity.json");
        if (!File.Exists(path)) return null;
        try { return JsonSerializer.Deserialize<JsonElement>(File.ReadAllText(path)); }
        catch { return null; }
    }

    public static JsonElement SaveSensitivityProfile(string dataDir, JsonElement sourceMetrics)
    {
        Directory.CreateDirectory(dataDir);
        var dict = JsonSerializer.Deserialize<Dictionary<string, object?>>(sourceMetrics.GetRawText()) ?? [];
        dict["savedAt"] = DateTime.UtcNow.ToString("O");
        var json = JsonSerializer.Serialize(dict, JsonOpts);
        File.WriteAllText(Path.Combine(dataDir, "sensitivity.json"), json);
        return JsonSerializer.Deserialize<JsonElement>(json);
    }

    public static string ToCs2ConsoleString(CrosshairPreset p)
    {
        var clean = p.Color.TrimStart('#');
        var r = clean.Length == 6 ? Convert.ToInt32(clean[0..2], 16) : 255;
        var g = clean.Length == 6 ? Convert.ToInt32(clean[2..4], 16) : 23;
        var b = clean.Length == 6 ? Convert.ToInt32(clean[4..6], 16) : 68;
        var alpha = (int)Math.Round(p.Opacity * 255);
        return $"cl_crosshairsize {p.Length}; cl_crosshairthickness {p.Thickness}; cl_crosshairgap {p.Gap - 3}; cl_crosshairdot {(p.CenterDot ? 1 : 0)}; cl_crosshair_drawoutline {(p.Outline ? 1 : 0)}; cl_crosshaircolor 5; cl_crosshaircolor_r {r}; cl_crosshaircolor_g {g}; cl_crosshaircolor_b {b}; cl_crosshairalpha {alpha}";
    }

    public static List<CrosshairPreset> LoadCrosshairs(string dataDir)
    {
        var file = Path.Combine(dataDir, "crosshairs.json");
        List<CrosshairPreset>? list = null;
        if (File.Exists(file))
        {
            try { list = JsonSerializer.Deserialize<List<CrosshairPreset>>(File.ReadAllText(file), JsonOpts); }
            catch { }
        }

        if (list == null || list.Count == 0)
        {
            list =
            [
                new CrosshairPreset { Id = "neon-crimson-classic", Name = "Neon Crimson Classic", Color = "#ff1744", Length = 5, Thickness = 2, Gap = 3, CenterDot = false, Outline = true, Opacity = 0.95 },
                new CrosshairPreset { Id = "precision-dot-green", Name = "Precision Headshot Dot", Color = "#39ff14", Length = 0, Thickness = 3, Gap = 0, CenterDot = true, Outline = true, Opacity = 1.0 },
                new CrosshairPreset { Id = "tactical-white-tight", Name = "Tactical White Tight", Color = "#ffffff", Length = 4, Thickness = 1.5, Gap = 2, CenterDot = false, Outline = true, Opacity = 0.9 }
            ];
        }

        foreach (var item in list) item.Cs2Command = ToCs2ConsoleString(item);
        return list;
    }

    public static CrosshairPreset SaveCrosshair(string dataDir, CrosshairPreset input)
    {
        var name = string.IsNullOrWhiteSpace(input.Name) ? "Custom Crosshair" : input.Name.Trim();
        if (name.Length > 48) name = name[..48];
        var id = Regex.Replace(name.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
        if (string.IsNullOrEmpty(id)) id = $"crosshair-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";

        var color = Regex.IsMatch(input.Color ?? "", "^#[0-9a-fA-F]{6}$") ? input.Color! : "#ff1744";
        var normalized = new CrosshairPreset
        {
            Id = id,
            Name = name,
            Color = color,
            Length = Math.Clamp(input.Length, 0, 20),
            Thickness = Math.Clamp(input.Thickness, 1, 8),
            Gap = Math.Clamp(input.Gap, -4, 20),
            CenterDot = input.CenterDot,
            Outline = input.Outline,
            Opacity = Math.Clamp(input.Opacity <= 0 ? 0.95 : input.Opacity, 0.2, 1.0),
            UpdatedAt = DateTime.UtcNow.ToString("O")
        };

        var file = Path.Combine(dataDir, "crosshairs.json");
        Directory.CreateDirectory(dataDir);
        var existing = LoadCrosshairs(dataDir);
        foreach (var item in existing) item.Cs2Command = null;

        var idx = existing.FindIndex(p => p.Id == normalized.Id);
        if (idx >= 0) existing[idx] = normalized;
        else existing.Add(normalized);

        File.WriteAllText(file, JsonSerializer.Serialize(existing, JsonOpts));
        normalized.Cs2Command = ToCs2ConsoleString(normalized);
        return normalized;
    }

    public static AimBestsDoc LoadAimBests(string dataDir)
    {
        var file = Path.Combine(dataDir, "aim-bests.json");
        if (!File.Exists(file)) return new AimBestsDoc();
        try { return JsonSerializer.Deserialize<AimBestsDoc>(File.ReadAllText(file), JsonOpts) ?? new AimBestsDoc(); }
        catch { return new AimBestsDoc(); }
    }

    public static (AimBestsDoc Bests, bool IsPersonalBest) RecordAimResult(string dataDir, string kind, object resultObj)
    {
        var bests = LoadAimBests(dataDir);
        var now = DateTime.UtcNow.ToString("O");
        var resEl = JsonSerializer.SerializeToElement(resultObj);
        var isPb = false;

        if (kind == "gridshot")
        {
            var newScore = resEl.TryGetProperty("score", out var sEl) ? sEl.GetInt32() : 0;
            var oldScore = bests.Gridshot.HasValue && bests.Gridshot.Value.TryGetProperty("score", out var osEl) ? osEl.GetInt32() : -1;
            if (!bests.Gridshot.HasValue || newScore > oldScore)
            {
                bests.Gridshot = resEl;
                isPb = true;
            }
        }
        else if (kind == "reaction")
        {
            var newAvg = resEl.TryGetProperty("avgMs", out var aEl) ? aEl.GetDouble() : double.MaxValue;
            var oldAvg = bests.Reaction.HasValue && bests.Reaction.Value.TryGetProperty("avgMs", out var oaEl) ? oaEl.GetDouble() : double.MaxValue;
            if (!bests.Reaction.HasValue || newAvg < oldAvg)
            {
                bests.Reaction = resEl;
                isPb = true;
            }
        }
        else if (kind == "input")
        {
            var newPeak = resEl.TryGetProperty("peakPollingHz", out var pEl) ? pEl.GetDouble() : 0;
            var newCps = resEl.TryGetProperty("cps", out var cEl) ? cEl.GetDouble() : 0;
            var oldPeak = bests.Input.HasValue && bests.Input.Value.TryGetProperty("peakPollingHz", out var opEl) ? opEl.GetDouble() : 0;
            var oldCps = bests.Input.HasValue && bests.Input.Value.TryGetProperty("cps", out var ocEl) ? ocEl.GetDouble() : 0;
            if (!bests.Input.HasValue || newPeak > oldPeak || newCps > oldCps)
            {
                bests.Input = resEl;
                isPb = true;
            }
        }

        bests.RunsLogged++;
        bests.UpdatedAt = now;
        Directory.CreateDirectory(dataDir);
        File.WriteAllText(Path.Combine(dataDir, "aim-bests.json"), JsonSerializer.Serialize(bests, JsonOpts));
        return (bests, isPb);
    }

    public static object EvaluateGridshot(int hits, int misses, double durationSec, double avgReactionMs, int maxStreak)
    {
        hits = Math.Max(0, hits);
        misses = Math.Max(0, misses);
        durationSec = Math.Max(5, durationSec <= 0 ? 30 : durationSec);
        var total = hits + misses;
        var acc = total > 0 ? Math.Round((double)hits / total * 100.0, 1) : 0;
        var tps = Math.Round(hits / durationSec, 2);
        var score = (int)Math.Round(tps * 24000.0 * (0.5 + acc / 100.0 * 0.65) + Math.Min(8000, Math.Max(0, maxStreak) * 120));
        var rank = score >= 95000 ? "Radiant" : score >= 78000 ? "Immortal" : score >= 62000 ? "Diamond" :
            score >= 48000 ? "Platinum" : score >= 34000 ? "Gold" : score >= 20000 ? "Silver" : "Bronze";

        return new
        {
            mode = "gridshot",
            hits,
            misses,
            durationSec = Math.Round(durationSec, 1),
            accuracyPct = acc,
            targetsPerSec = tps,
            avgReactionMs = Math.Round(avgReactionMs, 1),
            maxStreak = Math.Max(0, maxStreak),
            score,
            rank
        };
    }

    public static object EvaluateReaction(List<double> trials)
    {
        var valid = (trials ?? []).Where(v => v >= 80 && v <= 2000).OrderBy(v => v).ToList();
        if (valid.Count == 0) throw new ArgumentException("At least one valid reaction trial (80ms - 2000ms) is required.");

        var avg = valid.Average();
        var mid = valid.Count / 2;
        var median = valid.Count % 2 == 0 ? (valid[mid - 1] + valid[mid]) / 2.0 : valid[mid];
        var std = Math.Sqrt(valid.Average(v => Math.Pow(v - avg, 2)));
        var (rank, pct) = avg <= 165 ? ("Pro Reflex", 99) : avg <= 190 ? ("Immortal", 95) : avg <= 215 ? ("Diamond", 85) :
            avg <= 245 ? ("Platinum", 68) : avg <= 280 ? ("Gold", 48) : ("Warmup", 25);

        return new
        {
            mode = "reaction",
            trials = valid.Select(v => Math.Round(v, 1)).ToList(),
            trialCount = valid.Count,
            bestMs = Math.Round(valid[0], 1),
            worstMs = Math.Round(valid[^1], 1),
            avgMs = Math.Round(avg, 1),
            medianMs = Math.Round(median, 1),
            consistencyStdMs = Math.Round(std, 1),
            percentile = pct,
            rank
        };
    }

    public static object EvaluateInput(double avgHz, double peakHz, double cps, int clickCount, double durationSec)
    {
        var hz = Math.Max(0, Math.Round(avgHz, 0));
        var peak = Math.Max(hz, Math.Round(peakHz, 0));
        var dur = Math.Max(1, durationSec <= 0 ? 5 : durationSec);
        var clicks = Math.Max(0, clickCount);
        var computedCps = cps > 0 ? Math.Round(cps, 2) : Math.Round(clicks / dur, 2);
        var grade = hz >= 3500 ? "Ultra 4K-8K Esports" : hz >= 1800 ? "Pro 2K Wireless" : hz >= 850 ? "1000Hz Tournament Standard" :
            hz >= 420 ? "500Hz Competitive" : hz >= 200 ? "250Hz Casual" : "125Hz Office / Power-Save";

        return new
        {
            mode = "input",
            avgPollingHz = hz,
            peakPollingHz = peak,
            pollingGrade = grade,
            clickCount = clicks,
            durationSec = Math.Round(dur, 1),
            cps = computedCps
        };
    }

    public static VaultManifest LoadVaultManifest(string vaultDir)
    {
        var path = Path.Combine(vaultDir, "manifest.json");
        if (!File.Exists(path)) return new VaultManifest();
        try { return JsonSerializer.Deserialize<VaultManifest>(File.ReadAllText(path), JsonOpts) ?? new VaultManifest(); }
        catch { return new VaultManifest(); }
    }

    public static (bool Changed, VaultEntry Entry) SnapshotConfig(string vaultDir, string gameId, string sourcePath, string? label)
    {
        var resolved = Path.GetFullPath(sourcePath);
        if (!File.Exists(resolved)) throw new FileNotFoundException($"Config file not found: {resolved}");
        var info = new FileInfo(resolved);
        if (info.Length > 2 * 1024 * 1024) throw new InvalidOperationException("Config file exceeds 2 MB vault limit.");
        var ext = info.Extension;
        if (!string.IsNullOrEmpty(ext) && !AllowedExts.Contains(ext))
            throw new InvalidOperationException($"Unsupported config extension {ext}.");

        var content = File.ReadAllBytes(resolved);
        var hash = Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();
        var safeGame = Regex.Replace((gameId ?? "custom").Trim().ToLowerInvariant(), "[^a-z0-9_-]+", "-").Trim('-');
        if (string.IsNullOrEmpty(safeGame)) safeGame = "custom";
        var baseName = Path.GetFileName(resolved);

        var destDir = Path.Combine(vaultDir, safeGame);
        Directory.CreateDirectory(destDir);
        var destPath = Path.Combine(destDir, baseName);

        var manifest = LoadVaultManifest(vaultDir);
        var id = $"{safeGame}/{baseName}";
        var existing = manifest.Entries.FirstOrDefault(e => e.Id == id);
        var changed = existing == null || existing.Sha256 != hash || !File.Exists(destPath);
        if (changed) File.WriteAllBytes(destPath, content);

        var entry = new VaultEntry
        {
            Id = id,
            GameId = safeGame,
            FileName = baseName,
            Label = string.IsNullOrWhiteSpace(label) ? baseName : label.Trim(),
            SourcePath = resolved,
            VaultRelativePath = $"{safeGame}/{baseName}",
            Bytes = content.Length,
            Sha256 = hash,
            ShortHash = hash[..12],
            Revision = existing == null ? 1 : (changed ? existing.Revision + 1 : existing.Revision),
            UpdatedAt = DateTime.UtcNow.ToString("O")
        };

        if (existing != null)
        {
            var idx = manifest.Entries.IndexOf(existing);
            manifest.Entries[idx] = entry;
        }
        else
        {
            manifest.Entries.Add(entry);
        }

        var manifestPath = Path.Combine(vaultDir, "manifest.json");
        Directory.CreateDirectory(vaultDir);
        File.WriteAllText(manifestPath, JsonSerializer.Serialize(manifest, JsonOpts));
        return (changed, entry);
    }

    public static object RestoreConfig(string vaultDir, string entryId, string? targetPath)
    {
        var manifest = LoadVaultManifest(vaultDir);
        var entry = manifest.Entries.FirstOrDefault(e => string.Equals(e.Id, entryId, StringComparison.Ordinal))
            ?? throw new FileNotFoundException($"Vault entry \"{entryId}\" not found.");
        var src = Path.Combine(vaultDir, entry.VaultRelativePath.Replace('/', Path.DirectorySeparatorChar));
        if (!File.Exists(src)) throw new FileNotFoundException($"Backed-up file missing at {src}");
        var dest = Path.GetFullPath(string.IsNullOrWhiteSpace(targetPath) ? entry.SourcePath : targetPath);
        Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
        File.Copy(src, dest, overwrite: true);
        return new { restoredTo = dest, entry };
    }
}
