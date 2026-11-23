using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MaxTek.Desktop.Engine;

internal sealed class GameDefinition
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("genre")] public string Genre { get; set; } = "";
    [JsonPropertyName("yaw")] public double Yaw { get; set; } = 0.022;
    [JsonPropertyName("defaultFov")] public double DefaultFov { get; set; } = 90;
    [JsonPropertyName("processes")] public List<string> Processes { get; set; } = [];
}

internal sealed class GamesRegistryDoc
{
    [JsonPropertyName("games")] public List<GameDefinition> Games { get; set; } = [];
}

internal sealed class NetworkTarget
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("host")] public string Host { get; set; } = "";
    [JsonPropertyName("port")] public int Port { get; set; } = 443;
    [JsonPropertyName("region")] public string Region { get; set; } = "Global";
}

internal sealed class DesktopUserSettings
{
    [JsonPropertyName("startWithWindows")] public bool StartWithWindows { get; set; } = false;
    [JsonPropertyName("autoUpdate")] public bool AutoUpdate { get; set; } = false;
    [JsonPropertyName("trayNotifications")] public bool TrayNotifications { get; set; } = false;
    [JsonPropertyName("updateRepo")] public string UpdateRepo { get; set; } = "";
}

internal static class EmbeddedAssets
{
    private static readonly Assembly Asm = Assembly.GetExecutingAssembly();

    public static byte[]? ReadBytes(string logicalName)
    {
        using var stream = Asm.GetManifestResourceStream(logicalName);
        if (stream == null) return null;
        using var ms = new MemoryStream();
        stream.CopyTo(ms);
        return ms.ToArray();
    }

    public static string ReadText(string logicalName)
    {
        var bytes = ReadBytes(logicalName)
            ?? throw new FileNotFoundException($"Missing embedded asset: {logicalName}");
        return Encoding.UTF8.GetString(bytes);
    }
}

internal sealed class AppState
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    public string AppDataDir { get; }
    public string RoamingAppDataDir { get; }
    public string PluginsDir { get; }
    public string DataDir { get; }
    public string VaultDir { get; }
    public string SettingsPath { get; }
    public DesktopUserSettings Settings { get; private set; }
    public List<GameDefinition> Games { get; }
    public List<NetworkTarget> DefaultTargets { get; }
    public string DefaultReleaseRepo { get; }

    public AppState()
    {
        AppDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MaxTek");
        Directory.CreateDirectory(AppDataDir);

        RoamingAppDataDir = Environment.GetEnvironmentVariable("MAXTEK_APPDATA_DIR")
            ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MaxTek");

        PluginsDir = Environment.GetEnvironmentVariable("MAXTEK_PLUGINS_DIR")
            ?? Path.Combine(RoamingAppDataDir, "plugins");

        DataDir = Path.Combine(AppDataDir, "data");
        VaultDir = Path.Combine(DataDir, "vault");
        Directory.CreateDirectory(DataDir);
        Directory.CreateDirectory(VaultDir);

        SettingsPath = Path.Combine(AppDataDir, "hub-settings.json");

        var gamesDoc = JsonSerializer.Deserialize<GamesRegistryDoc>(
            EmbeddedAssets.ReadText("assets/config/games.json"), JsonOpts) ?? new GamesRegistryDoc();
        Games = gamesDoc.Games;

        DefaultTargets = ParseDefaultTargets();
        DefaultReleaseRepo = ParseDefaultReleaseRepo();
        Settings = LoadSettings();
    }

    private static List<NetworkTarget> ParseDefaultTargets()
    {
        try
        {
            using var doc = JsonDocument.Parse(EmbeddedAssets.ReadText("assets/config/default.json"));
            if (doc.RootElement.TryGetProperty("network", out var netEl) &&
                netEl.TryGetProperty("targets", out var targetsEl))
            {
                return JsonSerializer.Deserialize<List<NetworkTarget>>(targetsEl.GetRawText(), JsonOpts) ?? [];
            }
        }
        catch { }

        return
        [
            new NetworkTarget { Id = "cloudflare", Name = "Cloudflare Anycast", Host = "1.1.1.1", Port = 443, Region = "Global Edge" },
            new NetworkTarget { Id = "google", Name = "Google Gaming Edge", Host = "8.8.8.8", Port = 443, Region = "Global Edge" },
            new NetworkTarget { Id = "quad9", Name = "Quad9 DNS Edge", Host = "9.9.9.9", Port = 443, Region = "Global Edge" },
            new NetworkTarget { Id = "steam", Name = "Steam Storefront", Host = "store.steampowered.com", Port = 443, Region = "Valve CDN" }
        ];
    }

    private static string ParseDefaultReleaseRepo()
    {
        try
        {
            using var doc = JsonDocument.Parse(EmbeddedAssets.ReadText("assets/config/default.json"));
            if (doc.RootElement.TryGetProperty("updates", out var updEl) &&
                updEl.TryGetProperty("releaseRepo", out var repoEl) &&
                repoEl.ValueKind == JsonValueKind.String)
            {
                return (repoEl.GetString() ?? "").Trim();
            }
        }
        catch { }
        return "";
    }

    private DesktopUserSettings LoadSettings()
    {
        try
        {
            if (File.Exists(SettingsPath))
            {
                var loaded = JsonSerializer.Deserialize<DesktopUserSettings>(File.ReadAllText(SettingsPath), JsonOpts);
                if (loaded != null) return loaded;
            }
        }
        catch { }

        return new DesktopUserSettings();
    }

    public void SaveSettings()
    {
        Directory.CreateDirectory(AppDataDir);
        File.WriteAllText(SettingsPath, JsonSerializer.Serialize(Settings, JsonOpts));
    }
}
