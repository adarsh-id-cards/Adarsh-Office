using System.Diagnostics;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Win32;

namespace AdarshEtrkAgent;

/// <summary>
/// Adarsh Pro Office — Kumaran eTRK Background Windows Agent.
/// Captures foreground application, active window title, and user idle duration via Win32 APIs,
/// buffers offline telemetry to disk, scans installed Windows software periodically,
/// and pushes encrypted HTTPS heartbeats to Pro Office.
/// </summary>
internal static class Program
{
    private const string AgentVersion = "1.0.0-etrk";
    private const string MutexName = @"Local\AdarshProOfficeEtrkAgentSingleton";
    private const string RunRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "AdarshEtrkAgent";

    // Win32 P/Invoke declarations aligned with Kumaran eTrk WindowsAgent
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr hWnd, string lpText, string lpCaption, uint uType);

    [DllImport("kernel32.dll")]
    private static extern bool AttachConsole(int dwProcessId);

    private const int AttachParentProcess = -1;

    [StructLayout(LayoutKind.Sequential)]
    private struct LASTINPUTINFO
    {
        public uint cbSize;
        public uint dwTime;
    }

    private static readonly string AppDataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "AdarshEtrk"
    );

    private static readonly string QueueFilePath = Path.Combine(AppDataDir, "offline-queue.jsonl");
    private static readonly string LogFilePath = Path.Combine(AppDataDir, "agent.log");

    private static readonly HttpClient Http = new()
    {
        Timeout = TimeSpan.FromSeconds(15),
    };

    [STAThread]
    private static async Task<int> Main(string[] args)
    {
        AttachConsole(AttachParentProcess);

        Directory.CreateDirectory(AppDataDir);
        string? arg = args.Length > 0 ? args[0].Trim().ToLowerInvariant() : null;

        if (arg is "--help" or "-h" or "/?")
        {
            PrintUsage();
            return 0;
        }

        if (arg is "--uninstall")
        {
            UninstallStartup();
            Console.WriteLine("Removed AdarshEtrkAgent from Windows Startup.");
            return 0;
        }

        var configPath = ResolveConfigPath();
        var config = configPath is not null ? LoadConfig(configPath) : null;

        if (arg is "--install")
        {
            if (config is null || string.IsNullOrWhiteSpace(config.DeviceToken))
            {
                Console.Error.WriteLine("Cannot install without etrk-config.json containing device_token.");
                return 2;
            }
            InstallFilesAndStartup(configPath!);
            Console.WriteLine($"Installed AdarshEtrkAgent to {AppDataDir} and registered Windows Startup.");
            return 0;
        }

        if (arg is "--status")
        {
            bool running = IsAlreadyRunning();
            Console.WriteLine($"Agent Version : {AgentVersion}");
            Console.WriteLine($"Data Folder   : {AppDataDir}");
            Console.WriteLine($"Config File   : {configPath ?? "(missing)"}");
            Console.WriteLine($"Server URL    : {config?.ServerUrl ?? "(not configured)"}");
            Console.WriteLine($"Employee      : {config?.EmployeeName ?? "(unknown)"} ({config?.EmployeeCode ?? "-"})");
            Console.WriteLine($"Device Name   : {config?.DeviceName ?? Environment.MachineName}");
            Console.WriteLine($"Running       : {(running ? "YES (background daemon active)" : "NO")}");
            return 0;
        }

        if (config is null || string.IsNullOrWhiteSpace(config.DeviceToken) || string.IsNullOrWhiteSpace(config.ServerUrl))
        {
            var msg =
                "Adarsh eTRK Tracker is not configured yet.\n\n" +
                "1. Open Adarsh Pro Office -> Employees -> Enroll PC -> Download Installer ZIP.\n" +
                "2. Place etrk-config.json next to AdarshEtrkAgent.exe (or run Install-Adarsh-Tracker.bat).\n\n" +
                $"Expected config path:\n{Path.Combine(AppContext.BaseDirectory, "etrk-config.json")}";
            Console.Error.WriteLine(msg);
            if (!Console.IsOutputRedirected && args.Length == 0)
            {
                MessageBoxW(IntPtr.Zero, msg, "Adarsh Pro Office — eTRK Tracker", 0x00000030);
            }
            return 2;
        }

        if (arg is "--test")
        {
            return await RunConnectivityTestAsync(config);
        }

        using var mutex = new Mutex(initiallyOwned: true, MutexName, out bool createdNew);
        if (!createdNew)
        {
            WriteLog("Another AdarshEtrkAgent instance is already running. Exiting duplicate instance.");
            return 0;
        }

        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };

        await RunDaemonAsync(config, cts.Token);
        return 0;
    }

    private static void PrintUsage()
    {
        Console.WriteLine($"Adarsh Pro Office eTRK Tracker v{AgentVersion}");
        Console.WriteLine("Usage:");
        Console.WriteLine("  AdarshEtrkAgent.exe              Run silently in background");
        Console.WriteLine("  AdarshEtrkAgent.exe --test       Capture 1 sample and test upload to server");
        Console.WriteLine("  AdarshEtrkAgent.exe --status     Show configuration and daemon status");
        Console.WriteLine("  AdarshEtrkAgent.exe --install    Copy to %LOCALAPPDATA%\\AdarshEtrk & enable auto-start");
        Console.WriteLine("  AdarshEtrkAgent.exe --uninstall  Disable Windows Startup auto-run");
    }

    private static bool IsAlreadyRunning()
    {
        if (Mutex.TryOpenExisting(MutexName, out var existing))
        {
            existing.Dispose();
            return true;
        }
        return false;
    }

    private static string? ResolveConfigPath()
    {
        var exeDir = AppContext.BaseDirectory;
        var besideExe = Path.Combine(exeDir, "etrk-config.json");
        if (File.Exists(besideExe))
        {
            return besideExe;
        }

        var cwdPath = Path.Combine(Environment.CurrentDirectory, "etrk-config.json");
        if (File.Exists(cwdPath))
        {
            return cwdPath;
        }

        var localAppDataConfig = Path.Combine(AppDataDir, "etrk-config.json");
        if (File.Exists(localAppDataConfig))
        {
            return localAppDataConfig;
        }

        return null;
    }

    private static AgentConfig? LoadConfig(string path)
    {
        try
        {
            var json = File.ReadAllText(path, Encoding.UTF8);
            var cfg = JsonSerializer.Deserialize(json, AgentJsonContext.Default.AgentConfig);
            if (cfg is null)
            {
                return null;
            }
            cfg.ServerUrl = (cfg.ServerUrl ?? "").Trim().TrimEnd('/');
            cfg.DeviceToken = (cfg.DeviceToken ?? "").Trim();
            cfg.PollIntervalSeconds = Math.Clamp(cfg.PollIntervalSeconds <= 0 ? 5 : cfg.PollIntervalSeconds, 3, 60);
            cfg.UploadIntervalSeconds = Math.Clamp(cfg.UploadIntervalSeconds <= 0 ? 30 : cfg.UploadIntervalSeconds, 10, 300);
            cfg.IdleThresholdSeconds = Math.Clamp(cfg.IdleThresholdSeconds <= 0 ? 300 : cfg.IdleThresholdSeconds, 30, 3600);
            cfg.SoftwareScanMinutes = Math.Clamp(cfg.SoftwareScanMinutes <= 0 ? 30 : cfg.SoftwareScanMinutes, 5, 1440);
            return cfg;
        }
        catch (Exception ex)
        {
            WriteLog($"Failed to load config from {path}: {ex.Message}");
            return null;
        }
    }

    private static void InstallFilesAndStartup(string sourceConfigPath)
    {
        Directory.CreateDirectory(AppDataDir);
        var currentExe = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "AdarshEtrkAgent.exe");
        var targetExe = Path.Combine(AppDataDir, "AdarshEtrkAgent.exe");
        var targetConfig = Path.Combine(AppDataDir, "etrk-config.json");

        if (!string.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(targetExe), StringComparison.OrdinalIgnoreCase))
        {
            File.Copy(currentExe, targetExe, overwrite: true);
        }
        if (!string.Equals(Path.GetFullPath(sourceConfigPath), Path.GetFullPath(targetConfig), StringComparison.OrdinalIgnoreCase))
        {
            File.Copy(sourceConfigPath, targetConfig, overwrite: true);
        }

        using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true)
            ?? Registry.CurrentUser.CreateSubKey(RunRegistryPath, writable: true);
        key?.SetValue(RunValueName, $"\"{targetExe}\"", RegistryValueKind.String);
    }

    private static void UninstallStartup()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true);
            key?.DeleteValue(RunValueName, throwOnMissingValue: false);
        }
        catch (Exception ex)
        {
            WriteLog($"UninstallStartup error: {ex.Message}");
        }
    }

    private static async Task<int> RunConnectivityTestAsync(AgentConfig config)
    {
        var sample = CaptureSample(config.PollIntervalSeconds, config.IdleThresholdSeconds);
        var installed = ScanInstalledSoftware();
        var payload = new HeartbeatPayload
        {
            OsVersion = Environment.OSVersion.VersionString,
            AgentVersion = AgentVersion,
            MachineGuid = ReadMachineGuid(),
            CurrentApp = sample.ProcessName,
            CurrentWindowTitle = sample.WindowTitle,
            IsIdle = sample.IsIdle,
            InstalledSoftware = installed,
            Samples = [sample],
        };

        var result = await PostHeartbeatAsync(config, payload, CancellationToken.None);
        if (result is null)
        {
            Console.Error.WriteLine($"FAILED to sync test heartbeat to {config.ServerUrl}");
            return 1;
        }

        Console.WriteLine($"SUCCESS: Synced test sample to {config.ServerUrl}");
        Console.WriteLine($"  Employee  : {result.EmployeeName} ({result.EmployeeCode})");
        Console.WriteLine($"  Active App: {sample.ProcessName} | {sample.WindowTitle}");
        Console.WriteLine($"  Ingested  : {result.IngestedSamples} sample(s), {installed.Count} installed apps reported");
        return 0;
    }

    private static async Task RunDaemonAsync(AgentConfig config, CancellationToken ct)
    {
        WriteLog($"Started AdarshEtrkAgent v{AgentVersion} -> {config.ServerUrl} (device={config.DeviceName})");

        var buffer = LoadQueuedSamples();
        var lastUpload = DateTimeOffset.UtcNow.AddSeconds(-config.UploadIntervalSeconds);
        var lastSoftwareScan = DateTimeOffset.MinValue;
        List<string>? cachedSoftware = null;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var sample = CaptureSample(config.PollIntervalSeconds, config.IdleThresholdSeconds);
                buffer.Add(sample);
                if (buffer.Count > 2500)
                {
                    buffer.RemoveRange(0, buffer.Count - 2500);
                }

                var now = DateTimeOffset.UtcNow;
                if ((now - lastUpload).TotalSeconds >= config.UploadIntervalSeconds)
                {
                    bool includeSoftware = (now - lastSoftwareScan).TotalMinutes >= config.SoftwareScanMinutes;
                    if (includeSoftware)
                    {
                        cachedSoftware = ScanInstalledSoftware();
                        lastSoftwareScan = now;
                    }

                    // Upload up to 400 samples per batch cleanly
                    var batchCount = Math.Min(buffer.Count, 400);
                    var batch = buffer.GetRange(0, batchCount);
                    var latest = batch.Count > 0 ? batch[^1] : sample;

                    var payload = new HeartbeatPayload
                    {
                        OsVersion = Environment.OSVersion.VersionString,
                        AgentVersion = AgentVersion,
                        MachineGuid = ReadMachineGuid(),
                        CurrentApp = latest.ProcessName,
                        CurrentWindowTitle = latest.WindowTitle,
                        IsIdle = latest.IsIdle,
                        InstalledSoftware = includeSoftware ? cachedSoftware : null,
                        Samples = batch,
                    };

                    var response = await PostHeartbeatAsync(config, payload, ct);
                    if (response is not null)
                    {
                        buffer.RemoveRange(0, batchCount);
                        SaveQueuedSamples(buffer);
                        lastUpload = now;

                        if (response.IdleThresholdSeconds >= 30)
                        {
                            config.IdleThresholdSeconds = response.IdleThresholdSeconds;
                        }
                        if (response.PollIntervalSeconds >= 3)
                        {
                            config.PollIntervalSeconds = response.PollIntervalSeconds;
                        }
                        if (response.UploadIntervalSeconds >= 10)
                        {
                            config.UploadIntervalSeconds = response.UploadIntervalSeconds;
                        }
                    }
                    else
                    {
                        SaveQueuedSamples(buffer);
                        lastUpload = now;
                    }
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                WriteLog($"Loop error: {ex.Message}");
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(config.PollIntervalSeconds), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }

        SaveQueuedSamples(buffer);
        WriteLog("Stopped AdarshEtrkAgent cleanly.");
    }

    private static ActivitySamplePayload CaptureSample(int durationSeconds, int idleThresholdSeconds)
    {
        uint idleSeconds = ReadIdleSeconds();
        bool isIdle = idleSeconds >= (uint)idleThresholdSeconds;
        string procName = "idle";
        string windowTitle = isIdle ? "Idle / Away from keyboard" : "";

        if (!isIdle)
        {
            IntPtr hwnd = GetForegroundWindow();
            if (hwnd != IntPtr.Zero)
            {
                int len = GetWindowTextLength(hwnd);
                if (len > 0)
                {
                    var sb = new StringBuilder(len + 2);
                    GetWindowText(hwnd, sb, sb.Capacity);
                    windowTitle = sb.ToString().Trim();
                }

                GetWindowThreadProcessId(hwnd, out uint pid);
                if (pid > 0)
                {
                    try
                    {
                        using var proc = Process.GetProcessById((int)pid);
                        procName = (proc.ProcessName ?? "unknown").Trim().ToLowerInvariant();
                    }
                    catch
                    {
                        procName = "unknown";
                    }
                }
            }
            else
            {
                procName = "desktop";
                windowTitle = "Windows Desktop / Lock Screen";
            }
        }

        if (windowTitle.Length > 290)
        {
            windowTitle = windowTitle[..290];
        }

        return new ActivitySamplePayload
        {
            RecordedAt = DateTimeOffset.Now.ToString("o"),
            DurationSeconds = durationSeconds,
            ProcessName = procName,
            WindowTitle = windowTitle,
            AppOrDomain = "",
            IsIdle = isIdle,
            IdleSeconds = (int)Math.Min(idleSeconds, int.MaxValue),
        };
    }

    private static uint ReadIdleSeconds()
    {
        var lii = new LASTINPUTINFO
        {
            cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>(),
        };
        if (!GetLastInputInfo(ref lii))
        {
            return 0;
        }
        uint tickCount = (uint)Environment.TickCount;
        uint elapsedMs = unchecked(tickCount - lii.dwTime);
        return elapsedMs / 1000;
    }

    private static string ReadMachineGuid()
    {
        try
        {
            using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                .OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            return key?.GetValue("MachineGuid")?.ToString() ?? Environment.MachineName;
        }
        catch
        {
            return Environment.MachineName;
        }
    }

    private static List<string> ScanInstalledSoftware()
    {
        var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string[] roots =
        [
            @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ];

        void ScanHive(RegistryHive hive, RegistryView view, string subKeyPath)
        {
            try
            {
                using var baseKey = RegistryKey.OpenBaseKey(hive, view);
                using var uninstall = baseKey.OpenSubKey(subKeyPath);
                if (uninstall is null) return;
                foreach (var name in uninstall.GetSubKeyNames())
                {
                    try
                    {
                        using var appKey = uninstall.OpenSubKey(name);
                        var displayName = appKey?.GetValue("DisplayName")?.ToString()?.Trim();
                        if (!string.IsNullOrWhiteSpace(displayName) && !displayName.StartsWith("KB", StringComparison.OrdinalIgnoreCase))
                        {
                            var ver = appKey?.GetValue("DisplayVersion")?.ToString()?.Trim();
                            var entry = string.IsNullOrWhiteSpace(ver) ? displayName : $"{displayName} ({ver})";
                            if (entry.Length > 135) entry = entry[..135];
                            found.Add(entry);
                        }
                    }
                    catch
                    {
                        // ignore single unreadable subkey
                    }
                }
            }
            catch
            {
                // ignore inaccessible hive
            }
        }

        foreach (var path in roots)
        {
            ScanHive(RegistryHive.LocalMachine, RegistryView.Registry64, path);
            ScanHive(RegistryHive.CurrentUser, RegistryView.Registry64, path);
        }

        return found.OrderBy(x => x, StringComparer.OrdinalIgnoreCase).Take(250).ToList();
    }

    private static async Task<HeartbeatResponse?> PostHeartbeatAsync(
        AgentConfig config,
        HeartbeatPayload payload,
        CancellationToken ct)
    {
        var endpoint = $"{config.ServerUrl}/api/v1/employees/agent/heartbeat/";
        var bodyJson = JsonSerializer.Serialize(payload, AgentJsonContext.Default.HeartbeatPayload);

        using var req = new HttpRequestMessage(HttpMethod.Post, endpoint);
        req.Headers.Add("X-Etrk-Token", config.DeviceToken);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");

        try
        {
            using var resp = await Http.SendAsync(req, ct);
            if (!resp.IsSuccessStatusCode)
            {
                var err = await resp.Content.ReadAsStringAsync(ct);
                WriteLog($"Heartbeat HTTP {(int)resp.StatusCode}: {err}");
                return null;
            }
            var respJson = await resp.Content.ReadAsStringAsync(ct);
            return JsonSerializer.Deserialize(respJson, AgentJsonContext.Default.HeartbeatResponse);
        }
        catch (Exception ex)
        {
            WriteLog($"Heartbeat upload error: {ex.Message}");
            return null;
        }
    }

    private static List<ActivitySamplePayload> LoadQueuedSamples()
    {
        var list = new List<ActivitySamplePayload>();
        try
        {
            if (!File.Exists(QueueFilePath)) return list;
            foreach (var line in File.ReadLines(QueueFilePath, Encoding.UTF8))
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                try
                {
                    var item = JsonSerializer.Deserialize(line, AgentJsonContext.Default.ActivitySamplePayload);
                    if (item is not null) list.Add(item);
                }
                catch
                {
                    // skip corrupt line
                }
            }
        }
        catch (Exception ex)
        {
            WriteLog($"Queue load error: {ex.Message}");
        }
        return list;
    }

    private static void SaveQueuedSamples(List<ActivitySamplePayload> buffer)
    {
        try
        {
            if (buffer.Count == 0)
            {
                if (File.Exists(QueueFilePath)) File.Delete(QueueFilePath);
                return;
            }
            var sb = new StringBuilder();
            foreach (var item in buffer)
            {
                sb.AppendLine(JsonSerializer.Serialize(item, AgentJsonContext.Default.ActivitySamplePayload));
            }
            File.WriteAllText(QueueFilePath, sb.ToString(), Encoding.UTF8);
        }
        catch (Exception ex)
        {
            WriteLog($"Queue save error: {ex.Message}");
        }
    }

    private static void WriteLog(string message)
    {
        try
        {
            var line = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {message}{Environment.NewLine}";
            File.AppendAllText(LogFilePath, line, Encoding.UTF8);
            // Rotate simple log if over 1 MB
            var info = new FileInfo(LogFilePath);
            if (info.Exists && info.Length > 1024 * 1024)
            {
                var bak = LogFilePath + ".old";
                if (File.Exists(bak)) File.Delete(bak);
                File.Move(LogFilePath, bak);
            }
        }
        catch
        {
            // never crash background loop on logging errors
        }
    }
}

internal sealed class AgentConfig
{
    [JsonPropertyName("server_url")]
    public string ServerUrl { get; set; } = "";

    [JsonPropertyName("device_token")]
    public string DeviceToken { get; set; } = "";

    [JsonPropertyName("employee_code")]
    public string EmployeeCode { get; set; } = "";

    [JsonPropertyName("employee_name")]
    public string EmployeeName { get; set; } = "";

    [JsonPropertyName("device_name")]
    public string DeviceName { get; set; } = "";

    [JsonPropertyName("poll_interval_seconds")]
    public int PollIntervalSeconds { get; set; } = 5;

    [JsonPropertyName("upload_interval_seconds")]
    public int UploadIntervalSeconds { get; set; } = 30;

    [JsonPropertyName("idle_threshold_seconds")]
    public int IdleThresholdSeconds { get; set; } = 300;

    [JsonPropertyName("software_scan_minutes")]
    public int SoftwareScanMinutes { get; set; } = 30;
}

internal sealed class ActivitySamplePayload
{
    [JsonPropertyName("recorded_at")]
    public string RecordedAt { get; set; } = "";

    [JsonPropertyName("duration_seconds")]
    public int DurationSeconds { get; set; } = 5;

    [JsonPropertyName("process_name")]
    public string ProcessName { get; set; } = "";

    [JsonPropertyName("window_title")]
    public string WindowTitle { get; set; } = "";

    [JsonPropertyName("app_or_domain")]
    public string AppOrDomain { get; set; } = "";

    [JsonPropertyName("is_idle")]
    public bool IsIdle { get; set; }

    [JsonPropertyName("idle_seconds")]
    public int IdleSeconds { get; set; }
}

internal sealed class HeartbeatPayload
{
    [JsonPropertyName("os_version")]
    public string OsVersion { get; set; } = "";

    [JsonPropertyName("agent_version")]
    public string AgentVersion { get; set; } = "";

    [JsonPropertyName("machine_guid")]
    public string MachineGuid { get; set; } = "";

    [JsonPropertyName("current_app")]
    public string CurrentApp { get; set; } = "";

    [JsonPropertyName("current_window_title")]
    public string CurrentWindowTitle { get; set; } = "";

    [JsonPropertyName("is_idle")]
    public bool IsIdle { get; set; }

    [JsonPropertyName("installed_software")]
    public List<string>? InstalledSoftware { get; set; }

    [JsonPropertyName("samples")]
    public List<ActivitySamplePayload> Samples { get; set; } = [];
}

internal sealed class HeartbeatResponse
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("ingested_samples")]
    public int IngestedSamples { get; set; }

    [JsonPropertyName("employee_code")]
    public string EmployeeCode { get; set; } = "";

    [JsonPropertyName("employee_name")]
    public string EmployeeName { get; set; } = "";

    [JsonPropertyName("idle_threshold_seconds")]
    public int IdleThresholdSeconds { get; set; }

    [JsonPropertyName("poll_interval_seconds")]
    public int PollIntervalSeconds { get; set; }

    [JsonPropertyName("upload_interval_seconds")]
    public int UploadIntervalSeconds { get; set; }
}

[JsonSerializable(typeof(AgentConfig))]
[JsonSerializable(typeof(ActivitySamplePayload))]
[JsonSerializable(typeof(HeartbeatPayload))]
[JsonSerializable(typeof(HeartbeatResponse))]
internal sealed partial class AgentJsonContext : JsonSerializerContext
{
}
