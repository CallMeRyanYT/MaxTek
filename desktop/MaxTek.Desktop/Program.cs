namespace MaxTek.Desktop;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        var smokeTest = false;
        var startMinimized = false;

        for (var i = 0; i < args.Length; i++)
        {
            if (string.Equals(args[i], "--smoke-test", StringComparison.OrdinalIgnoreCase))
            {
                smokeTest = true;
            }
            else if (string.Equals(args[i], "--minimized", StringComparison.OrdinalIgnoreCase))
            {
                startMinimized = true;
            }
        }

        if (!smokeTest)
        {
            using var mutex = new Mutex(true, @"Local\MaxTekGamingHubSingleton", out var createdNew);
            if (!createdNew)
            {
                if (!startMinimized)
                {
                    MessageBox.Show(
                        "MaxTek is already running — check your Windows System Tray (bottom-right) to open it.",
                        "MaxTek Already Active",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information);
                }
                return;
            }

            ApplicationConfiguration.Initialize();
            Application.Run(new MainForm(smokeTest: false, startMinimized: startMinimized));
            return;
        }

        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm(smokeTest: true, startMinimized: false));
    }
}
