using System.Text.Json;
using System.Text.Json.Serialization;

namespace MaxTek.Desktop.Engine;

internal sealed class MatchRecordDto
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("timestamp")] public string Timestamp { get; set; } = "";
    [JsonPropertyName("game")] public string Game { get; set; } = "PC Gaming";
    [JsonPropertyName("result")] public string Result { get; set; } = "WIN";
    [JsonPropertyName("kills")] public int Kills { get; set; }
    [JsonPropertyName("deaths")] public int Deaths { get; set; }
    [JsonPropertyName("assists")] public int Assists { get; set; }
    [JsonPropertyName("kd")] public double Kd { get; set; }
    [JsonPropertyName("score")] public string Score { get; set; } = "";
    [JsonPropertyName("note")] public string Note { get; set; } = "";
}

internal sealed class MatchFileDoc
{
    [JsonPropertyName("version")] public int Version { get; set; } = 1;
    [JsonPropertyName("updatedAt")] public string UpdatedAt { get; set; } = "";
    [JsonPropertyName("matches")] public List<MatchRecordDto> Matches { get; set; } = [];
}

internal sealed class MatchSummaryDto
{
    [JsonPropertyName("total")] public int Total { get; set; }
    [JsonPropertyName("wins")] public int Wins { get; set; }
    [JsonPropertyName("losses")] public int Losses { get; set; }
    [JsonPropertyName("draws")] public int Draws { get; set; }
    [JsonPropertyName("winRatePct")] public double WinRatePct { get; set; }
    [JsonPropertyName("avgKd")] public double AvgKd { get; set; }
    [JsonPropertyName("bestKd")] public double BestKd { get; set; }
    [JsonPropertyName("totalKills")] public int TotalKills { get; set; }
    [JsonPropertyName("totalDeaths")] public int TotalDeaths { get; set; }
    [JsonPropertyName("totalAssists")] public int TotalAssists { get; set; }
    [JsonPropertyName("streakType")] public string? StreakType { get; set; }
    [JsonPropertyName("streakCount")] public int StreakCount { get; set; }
}

internal sealed class GameCountDto
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("count")] public int Count { get; set; }
}

internal static class MatchStore
{
    private static readonly object FileLock = new();
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private static string GetMatchesPath(string dataDir) => Path.Combine(dataDir, "matches.json");

    private static List<MatchRecordDto> ReadAllUnsafe(string dataDir)
    {
        var path = GetMatchesPath(dataDir);
        if (!File.Exists(path)) return [];
        try
        {
            var raw = File.ReadAllText(path);
            var doc = JsonSerializer.Deserialize<MatchFileDoc>(raw, JsonOpts);
            if (doc?.Matches != null) return doc.Matches;
        }
        catch { }
        return [];
    }

    private static void SaveAllUnsafe(string dataDir, List<MatchRecordDto> matches)
    {
        Directory.CreateDirectory(dataDir);
        var path = GetMatchesPath(dataDir);
        var tmp = $"{path}.{Environment.ProcessId}.{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.tmp";
        var doc = new MatchFileDoc
        {
            Version = 1,
            UpdatedAt = DateTime.UtcNow.ToString("O"),
            Matches = matches
        };
        File.WriteAllText(tmp, JsonSerializer.Serialize(doc, JsonOpts));
        File.Move(tmp, path, overwrite: true);
    }

    public static MatchSummaryDto Summarize(List<MatchRecordDto> list)
    {
        var wins = list.Count(m => m.Result == "WIN");
        var losses = list.Count(m => m.Result == "LOSS");
        var draws = list.Count(m => m.Result == "DRAW");
        var kills = list.Sum(m => m.Kills);
        var deaths = list.Sum(m => m.Deaths);
        var assists = list.Sum(m => m.Assists);
        var bestKd = list.Count > 0 ? Math.Round(list.Max(m => m.Kd), 2) : 0;

        string? streakType = null;
        var streakCount = 0;
        for (var i = list.Count - 1; i >= 0; i--)
        {
            var res = list[i].Result;
            if (streakType == null)
            {
                streakType = res;
                streakCount = 1;
            }
            else if (res == streakType)
            {
                streakCount++;
            }
            else
            {
                break;
            }
        }

        return new MatchSummaryDto
        {
            Total = list.Count,
            Wins = wins,
            Losses = losses,
            Draws = draws,
            WinRatePct = list.Count > 0 ? Math.Round((double)wins / list.Count * 100.0, 1) : 0,
            AvgKd = deaths > 0 ? Math.Round((double)kills / deaths, 2) : Math.Round((double)kills, 2),
            BestKd = bestKd,
            TotalKills = kills,
            TotalDeaths = deaths,
            TotalAssists = assists,
            StreakType = streakType,
            StreakCount = streakCount
        };
    }

    public static MatchRecordDto AppendMatch(
        string dataDir, string game, string result, int kills, int deaths, int assists, string score, string note)
    {
        var cleanGame = string.IsNullOrWhiteSpace(game) ? "PC Gaming" : game.Trim();
        if (cleanGame.Length > 40) cleanGame = cleanGame[..40];
        var cleanRes = (result ?? "WIN").Trim().ToUpperInvariant();
        if (cleanRes is not ("WIN" or "LOSS" or "DRAW")) cleanRes = "WIN";
        kills = Math.Clamp(kills, 0, 999);
        deaths = Math.Clamp(deaths, 0, 999);
        assists = Math.Clamp(assists, 0, 999);
        var kd = deaths > 0 ? Math.Round((double)kills / deaths, 2) : Math.Round((double)kills, 2);
        var cleanScore = (score ?? "").Trim();
        if (cleanScore.Length > 24) cleanScore = cleanScore[..24];
        var cleanNote = (note ?? "").Trim();
        if (cleanNote.Length > 100) cleanNote = cleanNote[..100];

        var entry = new MatchRecordDto
        {
            Id = $"m-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds():x}-{Random.Shared.Next(1000, 9999)}",
            Timestamp = DateTime.UtcNow.ToString("O"),
            Game = cleanGame,
            Result = cleanRes,
            Kills = kills,
            Deaths = deaths,
            Assists = assists,
            Kd = kd,
            Score = cleanScore,
            Note = cleanNote
        };

        lock (FileLock)
        {
            var all = ReadAllUnsafe(dataDir);
            all.Add(entry);
            SaveAllUnsafe(dataDir, all);
        }

        return entry;
    }

    public static bool DeleteMatch(string dataDir, string id)
    {
        if (string.IsNullOrWhiteSpace(id)) return false;
        lock (FileLock)
        {
            var all = ReadAllUnsafe(dataDir);
            var removed = all.RemoveAll(m => string.Equals(m.Id, id, StringComparison.Ordinal)) > 0;
            if (removed) SaveAllUnsafe(dataDir, all);
            return removed;
        }
    }

    public static object LoadMatchesPayload(string dataDir, string? gameFilter = null, int limit = 100)
    {
        List<MatchRecordDto> all;
        lock (FileLock)
        {
            all = ReadAllUnsafe(dataDir);
        }

        var filter = string.IsNullOrWhiteSpace(gameFilter) ? "all" : gameFilter.Trim();
        var games = all
            .Where(m => !string.IsNullOrWhiteSpace(m.Game))
            .GroupBy(m => m.Game, StringComparer.OrdinalIgnoreCase)
            .Select(g => new GameCountDto { Name = g.First().Game, Count = g.Count() })
            .OrderByDescending(g => g.Count)
            .ThenBy(g => g.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var filtered = !filter.Equals("all", StringComparison.OrdinalIgnoreCase)
            ? all.Where(m => m.Game.Equals(filter, StringComparison.OrdinalIgnoreCase)).ToList()
            : all;

        var recent = filtered.TakeLast(Math.Clamp(limit, 1, 500)).Reverse().ToList();

        return new
        {
            filter,
            games,
            summary = Summarize(filtered),
            overallSummary = Summarize(all),
            recent
        };
    }
}
