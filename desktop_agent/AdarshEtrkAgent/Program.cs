using System.Diagnostics;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Security;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Win32;

namespace AdarshEtrkAgent;

/// <summary>
/// Adarsh Pro Office — Kumaran eTRK Silent Background Windows Agent v1.1.0.
/// - Runs invisibly in background (no window, no tray icon, hidden install directory)
/// - Auto-starts on Windows logon AND auto-recovers on wake from Sleep / Hibernate via Task Scheduler Watchdog
/// - Uses Win32 GetForegroundWindow / GetWindowText / GetLastInputInfo + periodic Installed Software inventory
/// - Persists offline queue across disconnects and handles pre/post-sleep network resets cleanly
/// </summary>
internal static class Program
{
    private const string AgentVersion = "1.5.0-etrk";
    private const string MutexName = @"Local\AdarshProOfficeEtrkAgentSingleton";
    private const string RunRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "AdarshEtrkAgent";
    private const string ScheduledTaskName = "AdarshSystemHost";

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

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("kernel32.dll")]
    private static extern bool SetProcessShutdownParameters(uint dwLevel, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr hWnd, string lpText, string lpCaption, uint uType);

    [DllImport("kernel32.dll")]
    private static extern bool AttachConsole(int dwProcessId);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetModuleHandleW(string? lpModuleName);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern ushort RegisterClassExW(ref WNDCLASSEXW lpwcx);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateWindowExW(
        uint dwExStyle,
        string lpClassName,
        string lpWindowName,
        uint dwStyle,
        int x, int y, int nWidth, int nHeight,
        IntPtr hWndParent, IntPtr hMenu, IntPtr hInstance, IntPtr lpParam);

    [DllImport("user32.dll")]
    private static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessageW(ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    private const int AttachParentProcess = -1;
    private const uint WmQueryEndSession = 0x0011;
    private const uint WmEndSession = 0x0016;
    private const uint WmPowerBroadcast = 0x0218;
    private const uint WmQuit = 0x0012;
    private const nint PbtApmSuspend = 0x0004;

    private delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    private static readonly WndProcDelegate PinnedWndProc = PowerWindowProc;
    private static AgentConfig? _activeConfig;
    private static IntPtr _powerHwnd;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WNDCLASSEXW
    {
        public uint cbSize;
        public uint style;
        public IntPtr lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public string? lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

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
    private static readonly string UpdateTempExePath = Path.Combine(AppDataDir, "AdarshEtrkAgent.update.exe");
    private static volatile bool _updatingSelf;
    private static DateTimeOffset _lastUpdateAttemptUtc = DateTimeOffset.MinValue;

    // SocketsHttpHandler refreshes pooled connections frequently so wake-from-sleep / Wi-Fi reconnects never hang on stale sockets
    private static readonly SocketsHttpHandler HttpHandler = new()
    {
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(45),
        ConnectTimeout = TimeSpan.FromSeconds(10),
        AutomaticDecompression = System.Net.DecompressionMethods.All,
    };

    private static readonly HttpClient Http = new(HttpHandler)
    {
        Timeout = TimeSpan.FromSeconds(15),
    };

    [STAThread]
    private static async Task<int> Main(string[] args)
    {
        if (!Console.IsOutputRedirected)
        {
            AttachConsole(AttachParentProcess);
        }

        AppDomain.CurrentDomain.UnhandledException += (_, ev) =>
        {
            WriteLog($"UnhandledException: {ev.ExceptionObject}");
        };
        TaskScheduler.UnobservedTaskException += (_, ev) =>
        {
            WriteLog($"UnobservedTaskException: {ev.Exception.Message}");
            ev.SetObserved();
        };

        Directory.CreateDirectory(AppDataDir);
        string? arg = args.Length > 0 ? args[0].Trim().ToLowerInvariant() : null;

        if (arg is "--help" or "-h" or "/?")
        {
            PrintUsage();
            return 0;
        }

        if (arg is "--uninstall")
        {
            UninstallPersistence();
            Console.WriteLine("Removed AdarshEtrkAgent scheduled task and startup entries.");
            return 0;
        }

        if (arg is "--apply-update" && args.Length >= 3)
        {
            return await ApplySelfUpdateAsync(args[1], int.TryParse(args[2], out var pid) ? pid : 0);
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
            InstallFilesTaskAndStartup(configPath!);
            var testRc = await RunConnectivityTestAsync(config);
            LaunchBackgroundAgent();
            return testRc;
        }

        // If double-clicked directly inside extracted ZIP folder (not from %LOCALAPPDATA%\AdarshEtrk), self-install automatically
        if (args.Length == 0 && config is not null && !IsRunningFromInstallDir())
        {
            try
            {
                InstallFilesTaskAndStartup(configPath!);
                var testRc = await RunConnectivityTestAsync(config);
                LaunchBackgroundAgent();
                if (!Console.IsOutputRedirected)
                {
                    var text = testRc == 0
                        ? $"Adarsh Pro Office eTRK Tracker installed and connected!\n\nEmployee: {config.EmployeeName} ({config.EmployeeCode})\nServer: {config.ServerUrl}\n\nRunning silently in background."
                        : $"Adarsh Tracker installed, but failed to reach {config.ServerUrl}.\nCheck internet connection or see:\n{LogFilePath}";
                    MessageBoxW(IntPtr.Zero, text, "Adarsh Pro Office — eTRK Tracker", testRc == 0 ? 0x00000040u : 0x00000030u);
                }
                return testRc;
            }
            catch (Exception ex)
            {
                WriteLog($"Self-install error: {ex}");
                if (!Console.IsOutputRedirected)
                {
                    MessageBoxW(IntPtr.Zero, $"Installation error: {ex.Message}\n\nLog: {LogFilePath}", "Adarsh Pro Office — eTRK Tracker", 0x00000010u);
                }
                return 1;
            }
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
                "1. Open Adarsh Pro Office -> Employee -> Enroll PC -> Installer ZIP.\n" +
                "2. Extract all files and double-click Install-Adarsh-Tracker.bat.\n\n" +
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
            // Exit silently when watchdog checks while daemon is already alive
            return 0;
        }

        _activeConfig = config;
        try { SetProcessShutdownParameters(0x4FF, 0); } catch { }
        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            if (!_updatingSelf)
            {
                SendOfflineSignalSync(config, reason: "process_exit");
            }
        };

        var msgThread = StartPowerAndShutdownListenerThread();
        try
        {
            await RunDaemonAsync(config, cts.Token);
        }
        finally
        {
            if (_powerHwnd != IntPtr.Zero)
            {
                PostMessageW(_powerHwnd, WmQuit, IntPtr.Zero, IntPtr.Zero);
            }
            if (!_updatingSelf)
            {
                SendOfflineSignalSync(config, reason: "daemon_stopped");
            }
            _ = msgThread;
        }
        return 0;
    }

    private static Thread StartPowerAndShutdownListenerThread()
    {
        var t = new Thread(() =>
        {
            try
            {
                var hInstance = GetModuleHandleW(null);
                var clsName = "AdarshEtrkPowerSinkClass";
                var wcex = new WNDCLASSEXW
                {
                    cbSize = (uint)Marshal.SizeOf<WNDCLASSEXW>(),
                    lpfnWndProc = Marshal.GetFunctionPointerForDelegate(PinnedWndProc),
                    hInstance = hInstance,
                    lpszClassName = clsName,
                };
                RegisterClassExW(ref wcex);
                // Top-level hidden message receiver (User32 sends WM_QUERYENDSESSION/WM_ENDSESSION/WM_POWERBROADCAST here)
                _powerHwnd = CreateWindowExW(
                    0, clsName, "AdarshEtrkPowerSink", 0,
                    0, 0, 0, 0,
                    IntPtr.Zero, IntPtr.Zero, hInstance, IntPtr.Zero);

                while (GetMessageW(out var msg, IntPtr.Zero, 0, 0) > 0)
                {
                    TranslateMessage(ref msg);
                    DispatchMessageW(ref msg);
                }
            }
            catch (Exception ex)
            {
                WriteLog($"Power listener warning: {ex.Message}");
            }
        })
        {
            IsBackground = true,
            Name = "PowerAndShutdownListener",
        };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        return t;
    }

    private static IntPtr PowerWindowProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        if (msg == WmQueryEndSession)
        {
            return new IntPtr(1);
        }
        if (msg == WmEndSession && wParam != IntPtr.Zero)
        {
            if (_activeConfig is not null)
            {
                SendOfflineSignalSync(_activeConfig, reason: "windows_shutdown");
            }
            return IntPtr.Zero;
        }
        if (msg == WmPowerBroadcast && wParam == PbtApmSuspend)
        {
            if (_activeConfig is not null)
            {
                SendOfflineSignalSync(_activeConfig, reason: "windows_sleep");
            }
        }
        return DefWindowProcW(hWnd, msg, wParam, lParam);
    }

    private static int _offlineSentRecently;

    private static void SendOfflineSignalSync(AgentConfig config, string reason)
    {
        // Guard rapid duplicate shutdown signals within 2 seconds
        if (Interlocked.Exchange(ref _offlineSentRecently, 1) == 1)
        {
            return;
        }
        try
        {
            var endpoint = $"{config.ServerUrl}/api/v1/employees/agent/offline/";
            var payload = new HeartbeatPayload
            {
                OsVersion = Environment.OSVersion.VersionString,
                AgentVersion = AgentVersion,
                MachineGuid = ReadMachineGuid(),
                CurrentApp = "",
                CurrentWindowTitle = "",
                IsIdle = false,
                Samples = [],
            };
            var bodyJson = JsonSerializer.Serialize(payload, AgentJsonContext.Default.HeartbeatPayload);
            using var shortClient = new HttpClient { Timeout = TimeSpan.FromSeconds(2.5) };
            using var req = new HttpRequestMessage(HttpMethod.Post, endpoint);
            req.Headers.Add("X-Etrk-Token", config.DeviceToken);
            req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
            using var resp = shortClient.Send(req);
            WriteLog($"Sent offline status ({reason}) -> HTTP {(int)resp.StatusCode}");
        }
        catch (Exception ex)
        {
            WriteLog($"Offline signal skipped ({reason}): {ex.Message}");
        }
        finally
        {
            _ = Task.Delay(2000).ContinueWith(_ => Interlocked.Exchange(ref _offlineSentRecently, 0));
        }
    }

    private static void PrintUsage()
    {
        Console.WriteLine($"Adarsh Pro Office eTRK Tracker v{AgentVersion}");
        Console.WriteLine("Usage:");
        Console.WriteLine("  AdarshEtrkAgent.exe              Run invisibly in background");
        Console.WriteLine("  AdarshEtrkAgent.exe --test       Capture 1 sample and verify server sync");
        Console.WriteLine("  AdarshEtrkAgent.exe --status     Show configuration and background status");
        Console.WriteLine("  AdarshEtrkAgent.exe --install    Install hidden service + sleep/boot watchdog");
        Console.WriteLine("  AdarshEtrkAgent.exe --uninstall  Stop agent and remove all startup hooks");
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

    private static bool IsRunningFromInstallDir()
    {
        try
        {
            var cur = Path.TrimEndingDirectorySeparator(Path.GetFullPath(AppContext.BaseDirectory));
            var target = Path.TrimEndingDirectorySeparator(Path.GetFullPath(AppDataDir));
            return string.Equals(cur, target, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static void StopOtherAgentInstances()
    {
        var myPid = Environment.ProcessId;
        foreach (var proc in Process.GetProcessesByName("AdarshEtrkAgent"))
        {
            try
            {
                if (proc.Id == myPid) continue;
                proc.Kill(entireProcessTree: true);
                proc.WaitForExit(3000);
            }
            catch
            {
                // ignore protected/exiting processes
            }
            finally
            {
                proc.Dispose();
            }
        }
    }

    private static void RemoveZoneIdentifier(string filePath)
    {
        try
        {
            File.Delete(filePath + ":Zone.Identifier");
        }
        catch
        {
            // ignore if ADS does not exist
        }
    }

    private static void InstallFilesTaskAndStartup(string sourceConfigPath)
    {
        StopOtherAgentInstances();
        Directory.CreateDirectory(AppDataDir);

        var currentExe = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "AdarshEtrkAgent.exe");
        var targetExe = Path.Combine(AppDataDir, "AdarshEtrkAgent.exe");
        var targetConfig = Path.Combine(AppDataDir, "etrk-config.json");

        RemoveZoneIdentifier(currentExe);
        RemoveZoneIdentifier(sourceConfigPath);

        if (!string.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(targetExe), StringComparison.OrdinalIgnoreCase))
        {
            if (File.Exists(targetExe))
            {
                try { File.SetAttributes(targetExe, FileAttributes.Normal); } catch { }
            }
            File.Copy(currentExe, targetExe, overwrite: true);
            RemoveZoneIdentifier(targetExe);
        }
        if (!string.Equals(Path.GetFullPath(sourceConfigPath), Path.GetFullPath(targetConfig), StringComparison.OrdinalIgnoreCase))
        {
            if (File.Exists(targetConfig))
            {
                try { File.SetAttributes(targetConfig, FileAttributes.Normal); } catch { }
            }
            File.Copy(sourceConfigPath, targetConfig, overwrite: true);
            RemoveZoneIdentifier(targetConfig);
        }

        // Remove stale queued errors if config changed
        if (File.Exists(QueueFilePath))
        {
            try { File.Delete(QueueFilePath); } catch { }
        }

        // 1) Registry Run key (fast logon startup)
        using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true)
            ?? Registry.CurrentUser.CreateSubKey(RunRegistryPath, writable: true);
        key?.SetValue(RunValueName, $"\"{targetExe}\"", RegistryValueKind.String);

        // 2) Hidden Windows Scheduled Task (Logon + Sleep/Wakeup Event + 1-min watchdog, never stops on battery)
        RegisterScheduledTask(targetExe);
        WriteLog($"Installed hidden eTRK service & Task Scheduler watchdog -> {targetExe}");
    }

    private static void RegisterScheduledTask(string targetExe)
    {
        try
        {
            var identity = WindowsIdentity.GetCurrent();
            var userId = identity.User?.Value ?? $"{Environment.UserDomainName}\\{Environment.UserName}";
            var author = identity.Name ?? $"{Environment.UserDomainName}\\{Environment.UserName}";
            var escapedUser = SecurityElement.Escape(userId);
            var escapedAuthor = SecurityElement.Escape(author);
            var escapedExe = SecurityElement.Escape(targetExe);
            var escapedDir = SecurityElement.Escape(Path.GetDirectoryName(targetExe) ?? AppDataDir);
            var startBoundary = DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm:ss");

            var taskXml = $@"<?xml version=""1.0"" encoding=""UTF-16""?>
<Task version=""1.4"" xmlns=""http://schemas.microsoft.com/windows/2004/02/mit/task"">
  <RegistrationInfo>
    <Author>{escapedAuthor}</Author>
    <Description>Adarsh Pro Office Telemetry Host</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>{escapedUser}</UserId>
      <Delay>PT5S</Delay>
    </LogonTrigger>
    <TimeTrigger>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>{startBoundary}</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
    <EventTrigger>
      <Enabled>true</Enabled>
      <Subscription>&lt;QueryList&gt;&lt;Query Id=""0"" Path=""System""&gt;&lt;Select Path=""System""&gt;*[System[Provider[@Name='Microsoft-Windows-Power-Troubleshooter'] and (EventID=1)]]&lt;/Select&gt;&lt;/Query&gt;&lt;/QueryList&gt;</Subscription>
      <Delay>PT4S</Delay>
    </EventTrigger>
  </Triggers>
  <Principals>
    <Principal id=""Author"">
      <UserId>{escapedUser}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <DisallowStartOnRemoteAppSession>false</DisallowStartOnRemoteAppSession>
    <UseUnifiedSchedulingEngine>true</UseUnifiedSchedulingEngine>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context=""Author"">
    <Exec>
      <Command>{escapedExe}</Command>
      <WorkingDirectory>{escapedDir}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>";

            var tmpXml = Path.Combine(Path.GetTempPath(), $"adarsh-task-{Guid.NewGuid():N}.xml");
            File.WriteAllText(tmpXml, taskXml, Encoding.Unicode);
            try
            {
                int rc = RunHiddenProcess("schtasks.exe", $"/Create /TN \"{ScheduledTaskName}\" /XML \"{tmpXml}\" /F");
                if (rc != 0)
                {
                    WriteLog($"schtasks XML failed (exit={rc}); falling back to ONLOGON schtasks.");
                    RunHiddenProcess("schtasks.exe", $"/Create /TN \"{ScheduledTaskName}\" /SC ONLOGON /TR \"\\\"{targetExe}\\\"\" /F");
                }
            }
            finally
            {
                try { File.Delete(tmpXml); } catch { }
            }
        }
        catch (Exception ex)
        {
            WriteLog($"RegisterScheduledTask warning: {ex.Message}");
        }
    }

    private static void LaunchBackgroundAgent()
    {
        try
        {
            // Prefer Task Scheduler Run so Windows isolates it from the installer CMD job object
            int rc = RunHiddenProcess("schtasks.exe", $"/Run /TN \"{ScheduledTaskName}\"");
            if (rc == 0) return;
        }
        catch
        {
            // fallback to direct hidden start
        }

        try
        {
            var targetExe = Path.Combine(AppDataDir, "AdarshEtrkAgent.exe");
            Process.Start(new ProcessStartInfo
            {
                FileName = targetExe,
                WorkingDirectory = AppDataDir,
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            });
        }
        catch (Exception ex)
        {
            WriteLog($"LaunchBackgroundAgent error: {ex.Message}");
        }
    }

    private static int RunHiddenProcess(string fileName, string arguments)
    {
        using var proc = Process.Start(new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        });
        if (proc is null) return -1;
        proc.WaitForExit(10_000);
        return proc.ExitCode;
    }

    private static void UninstallPersistence()
    {
        try
        {
            RunHiddenProcess("schtasks.exe", $"/End /TN \"{ScheduledTaskName}\"");
            RunHiddenProcess("schtasks.exe", $"/Delete /TN \"{ScheduledTaskName}\" /F");
        }
        catch { }

        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true);
            key?.DeleteValue(RunValueName, throwOnMissingValue: false);
        }
        catch (Exception ex)
        {
            WriteLog($"UninstallPersistence error: {ex.Message}");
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

        var (result, statusCode) = await PostHeartbeatAsync(config, payload, CancellationToken.None);
        if (result is null)
        {
            Console.Error.WriteLine($"FAILED (HTTP {statusCode}) syncing to {config.ServerUrl}");
            WriteLog($"Connectivity test FAILED (HTTP {statusCode}) -> {config.ServerUrl}");
            return 1;
        }

        Console.WriteLine($"SUCCESS: Synced test sample to {config.ServerUrl}");
        Console.WriteLine($"  Employee  : {result.EmployeeName} ({result.EmployeeCode})");
        Console.WriteLine($"  Active App: {sample.ProcessName} | {sample.WindowTitle}");
        Console.WriteLine($"  Ingested  : {result.IngestedSamples} sample(s), {installed.Count} installed apps reported");
        WriteLog($"Connectivity test OK -> {result.EmployeeCode} ({sample.ProcessName})");
        return 0;
    }

    private static async Task RunDaemonAsync(AgentConfig config, CancellationToken ct)
    {
        TryCleanupTempUpdateFile();
        var currentExeSha256 = ComputeSelfSha256();
        WriteLog($"Started AdarshEtrkAgent v{AgentVersion} -> {config.ServerUrl} (device={config.DeviceName})");

        var startupAtIso = DateTimeOffset.Now.ToString("o");
        try
        {
            var startupPing = new HeartbeatPayload
            {
                OsVersion = Environment.OSVersion.VersionString,
                AgentVersion = AgentVersion,
                MachineGuid = ReadMachineGuid(),
                StartupEvent = true,
                PcStartedAt = startupAtIso,
                Samples = [],
            };
            var (startupResp, _) = await PostHeartbeatAsync(config, startupPing, ct);
            if (startupResp is not null)
            {
                ApplyServerSchedule(config, startupResp);
                if (await TryTriggerSelfUpdateAsync(config, startupResp, currentExeSha256, [], ct))
                {
                    return;
                }
            }
        }
        catch
        {
            // Retry naturally during first 30s upload cycle if network just came up
        }

        var buffer = LoadQueuedSamples();
        var lastUpload = DateTimeOffset.UtcNow.AddSeconds(-config.UploadIntervalSeconds);
        var lastSoftwareScan = DateTimeOffset.MinValue;
        var lastLoopWallClock = DateTimeOffset.UtcNow;
        List<string>? cachedSoftware = null;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var now = DateTimeOffset.UtcNow;
                var wallGapSeconds = (now - lastLoopWallClock).TotalSeconds;
                lastLoopWallClock = now;

                // If PC slept/hibernated (wall-clock jump > 4x poll interval), wait briefly for network and trigger catch-up
                if (wallGapSeconds > Math.Max(30, config.PollIntervalSeconds * 4))
                {
                    WriteLog($"Detected system wake/sleep gap ({Math.Round(wallGapSeconds)}s); reconnecting upload.");
                    await Task.Delay(TimeSpan.FromSeconds(3), ct);
                    lastUpload = DateTimeOffset.UtcNow.AddSeconds(-config.UploadIntervalSeconds);
                    lastLoopWallClock = DateTimeOffset.UtcNow;
                }

                // Capture real 5s window engagement (500ms input, cursor movement, and focus/tab changes)
                var sample = await CaptureWindowIntervalAsync(config.PollIntervalSeconds, config.IdleThresholdSeconds, ct);
                buffer.Add(sample);
                if (buffer.Count > 2500)
                {
                    buffer.RemoveRange(0, buffer.Count - 2500);
                }

                now = DateTimeOffset.UtcNow;
                if ((now - lastUpload).TotalSeconds >= config.UploadIntervalSeconds)
                {
                    bool includeSoftware = (now - lastSoftwareScan).TotalMinutes >= config.SoftwareScanMinutes;
                    if (includeSoftware)
                    {
                        cachedSoftware = ScanInstalledSoftware();
                        lastSoftwareScan = now;
                    }

                    var batchCount = Math.Min(buffer.Count, 400);
                    var batch = buffer.GetRange(0, batchCount);
                    var latest = batch.Count > 0 ? batch[^1] : sample;

                    var payload = new HeartbeatPayload
                    {
                        OsVersion = Environment.OSVersion.VersionString,
                        AgentVersion = AgentVersion,
                        MachineGuid = ReadMachineGuid(),
                        IsOffShift = false,
                        CurrentApp = latest.ProcessName,
                        CurrentWindowTitle = latest.WindowTitle,
                        IsIdle = latest.IsIdle,
                        InstalledSoftware = includeSoftware ? cachedSoftware : null,
                        Samples = batch,
                    };

                    var (response, _) = await PostHeartbeatAsync(config, payload, ct);
                    if (response is not null)
                    {
                        buffer.RemoveRange(0, batchCount);
                        SaveQueuedSamples(buffer);
                        lastUpload = now;
                        ApplyServerSchedule(config, response);
                        if (await TryTriggerSelfUpdateAsync(config, response, currentExeSha256, buffer, ct))
                        {
                            return;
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
                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(config.PollIntervalSeconds), ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }

        SaveQueuedSamples(buffer);
        WriteLog("Stopped AdarshEtrkAgent cleanly.");
    }

    private static async Task<ActivitySamplePayload> CaptureWindowIntervalAsync(
        int durationSeconds,
        int idleThresholdSeconds,
        CancellationToken ct)
    {
        int subTicks = Math.Max(1, durationSeconds * 2); // 500ms ticks
        int inputActiveTicks = 0;
        long mouseDistPx = 0;
        int focusChanges = 0;

        uint prevInputTime = ReadLastInputTick();
        GetCursorPos(out var prevPt);
        var (lastProc, lastTitle) = ReadForegroundAppAndTitle();
        var cpuStart = SnapshotWorkCpuMs();

        for (int i = 0; i < subTicks; i++)
        {
            await Task.Delay(500, ct);

            uint curInputTime = ReadLastInputTick();
            if (curInputTime != prevInputTime)
            {
                inputActiveTicks++;
                prevInputTime = curInputTime;
            }

            if (GetCursorPos(out var curPt))
            {
                long dist = Math.Abs((long)curPt.X - prevPt.X) + Math.Abs((long)curPt.Y - prevPt.Y);
                if (dist >= 4)
                {
                    mouseDistPx += Math.Min(dist, 5000);
                }
                prevPt = curPt;
            }

            var (curProc, curTitle) = ReadForegroundAppAndTitle();
            if (!string.Equals(curProc, lastProc, StringComparison.Ordinal) ||
                !string.Equals(curTitle, lastTitle, StringComparison.Ordinal))
            {
                focusChanges++;
                lastProc = curProc;
                lastTitle = curTitle;
            }
        }

        double cpuDeltaMs = ComputeWorkCpuDeltaMs(cpuStart);
        bool bgWorkActive = cpuDeltaMs >= 140.0;

        uint idleSeconds = ReadIdleSeconds();
        bool isIdle = (idleSeconds >= (uint)idleThresholdSeconds) && !bgWorkActive;
        string procName = isIdle ? "idle" : lastProc;
        string windowTitle = isIdle ? "Idle / Away from keyboard" : lastTitle;
        if (windowTitle.Length > 290)
        {
            windowTitle = windowTitle[..290];
        }

        int activeInputSec = isIdle
            ? 0
            : Math.Clamp((int)Math.Round(inputActiveTicks * 0.5), 0, durationSeconds);

        return new ActivitySamplePayload
        {
            RecordedAt = DateTimeOffset.Now.ToString("o"),
            DurationSeconds = durationSeconds,
            ProcessName = procName,
            WindowTitle = windowTitle,
            AppOrDomain = "",
            IsIdle = isIdle,
            IdleSeconds = (int)Math.Min(idleSeconds, int.MaxValue),
            ActiveInputSeconds = activeInputSec,
            InputEventsCount = isIdle ? 0 : inputActiveTicks,
            MouseDistancePx = isIdle ? 0 : (int)Math.Min(mouseDistPx, 100000),
            FocusChanges = isIdle ? 0 : focusChanges,
            BackgroundWorkActive = bgWorkActive,
        };
    }

    private static readonly HashSet<string> BackgroundWorkProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "coreldrw", "corelpp", "photoshop", "illustrator", "indesign", "acrobat", "acrord32",
        "winword", "excel", "powerpnt", "splwow64", "spoolsv",
        "code", "cursor", "antigravity", "node", "python", "dotnet", "docker", "git", "chrome", "msedge"
    };

    private static Dictionary<int, double> SnapshotWorkCpuMs()
    {
        var map = new Dictionary<int, double>();
        try
        {
            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    if (BackgroundWorkProcesses.Contains(p.ProcessName))
                    {
                        map[p.Id] = p.TotalProcessorTime.TotalMilliseconds;
                    }
                }
                catch { }
                finally
                {
                    p.Dispose();
                }
            }
        }
        catch { }
        return map;
    }

    private static double ComputeWorkCpuDeltaMs(Dictionary<int, double> startMap)
    {
        double totalDelta = 0;
        if (startMap.Count == 0) return 0;
        try
        {
            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    if (startMap.TryGetValue(p.Id, out var prevMs))
                    {
                        double delta = p.TotalProcessorTime.TotalMilliseconds - prevMs;
                        if (delta > 0) totalDelta += delta;
                    }
                }
                catch { }
                finally
                {
                    p.Dispose();
                }
            }
        }
        catch { }
        return totalDelta;
    }

    private static (string procName, string windowTitle) ReadForegroundAppAndTitle()
    {
        string procName = "desktop";
        string windowTitle = "Windows Desktop / Lock Screen";

        IntPtr hwnd = GetForegroundWindow();
        if (hwnd != IntPtr.Zero)
        {
            int len = GetWindowTextLength(hwnd);
            windowTitle = "";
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
            else
            {
                procName = "unknown";
            }
        }
        return (procName, windowTitle);
    }

    private static uint ReadLastInputTick()
    {
        var lii = new LASTINPUTINFO
        {
            cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>(),
        };
        return GetLastInputInfo(ref lii) ? lii.dwTime : 0;
    }

    private static ActivitySamplePayload CaptureSample(int durationSeconds, int idleThresholdSeconds)
    {
        uint idleSeconds = ReadIdleSeconds();
        bool isIdle = idleSeconds >= (uint)idleThresholdSeconds;
        var (procName, windowTitle) = isIdle
            ? ("idle", "Idle / Away from keyboard")
            : ReadForegroundAppAndTitle();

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
            ActiveInputSeconds = isIdle ? 0 : durationSeconds,
            InputEventsCount = isIdle ? 0 : 1,
            MouseDistancePx = 0,
            FocusChanges = 0,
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

    private static async Task<(HeartbeatResponse? response, int statusCode)> PostHeartbeatAsync(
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
                return (null, (int)resp.StatusCode);
            }
            var respJson = await resp.Content.ReadAsStringAsync(ct);
            var parsed = JsonSerializer.Deserialize(respJson, AgentJsonContext.Default.HeartbeatResponse);
            return (parsed, (int)resp.StatusCode);
        }
        catch (Exception ex)
        {
            WriteLog($"Heartbeat upload error: {ex.Message}");
            return (null, 0);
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

    private static bool IsWithinTrackingWindow(AgentConfig config, DateTime localNow)
    {
        if (!config.TrackOnlyShiftHours)
        {
            return true;
        }
        if (!TimeOnly.TryParse(config.ShiftStartTime, out var start))
        {
            start = new TimeOnly(10, 0);
        }
        if (!TimeOnly.TryParse(config.ShiftEndTime, out var end))
        {
            end = new TimeOnly(19, 0);
        }
        var cur = TimeOnly.FromDateTime(localNow);
        if (start <= end)
        {
            return cur >= start && cur <= end;
        }
        return cur >= start || cur <= end;
    }

    private static string ComputeSha256Hex(string filePath)
    {
        try
        {
            using var stream = File.OpenRead(filePath);
            var hash = SHA256.HashData(stream);
            return Convert.ToHexString(hash).ToLowerInvariant();
        }
        catch
        {
            return "";
        }
    }

    private static string ComputeSelfSha256()
    {
        var selfPath = Environment.ProcessPath;
        return string.IsNullOrWhiteSpace(selfPath) ? "" : ComputeSha256Hex(selfPath);
    }

    private static void TryCleanupTempUpdateFile()
    {
        try
        {
            if (File.Exists(UpdateTempExePath))
            {
                var selfPath = Environment.ProcessPath ?? "";
                if (!string.Equals(Path.GetFullPath(selfPath), Path.GetFullPath(UpdateTempExePath), StringComparison.OrdinalIgnoreCase))
                {
                    File.Delete(UpdateTempExePath);
                }
            }
        }
        catch
        {
            // best effort
        }
    }

    private static async Task<bool> TryTriggerSelfUpdateAsync(
        AgentConfig config,
        HeartbeatResponse response,
        string currentExeSha256,
        List<ActivitySamplePayload> buffer,
        CancellationToken ct)
    {
        try
        {
            if (ct.IsCancellationRequested) return false;
            var targetSha = (response.AgentSha256 ?? "").Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(targetSha) || targetSha.Length != 64) return false;
            if (string.Equals(targetSha, currentExeSha256, StringComparison.OrdinalIgnoreCase)) return false;

            if ((DateTimeOffset.UtcNow - _lastUpdateAttemptUtc).TotalMinutes < 5)
            {
                return false;
            }
            _lastUpdateAttemptUtc = DateTimeOffset.UtcNow;

            var relOrAbsUrl = string.IsNullOrWhiteSpace(response.AgentDownloadUrl)
                ? "/api/v1/employees/agent/download-update/"
                : response.AgentDownloadUrl.Trim();
            var downloadUrl = relOrAbsUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase)
                ? relOrAbsUrl
                : $"{config.ServerUrl.TrimEnd('/')}{relOrAbsUrl}";

            WriteLog($"New agent update detected (server={response.AgentLatestVersion}, current={AgentVersion}). Downloading silently...");

            using var dlClient = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
            using var req = new HttpRequestMessage(HttpMethod.Get, downloadUrl);
            req.Headers.Add("X-Etrk-Token", config.DeviceToken);
            using var resp = await dlClient.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!resp.IsSuccessStatusCode)
            {
                WriteLog($"Auto-update download HTTP {(int)resp.StatusCode}; will retry later.");
                return false;
            }

            Directory.CreateDirectory(AppDataDir);
            if (File.Exists(UpdateTempExePath))
            {
                try { File.Delete(UpdateTempExePath); } catch { }
            }

            await using (var netStream = await resp.Content.ReadAsStreamAsync(ct))
            await using (var fileStream = File.Create(UpdateTempExePath))
            {
                await netStream.CopyToAsync(fileStream, ct);
            }

            var downloadedInfo = new FileInfo(UpdateTempExePath);
            if (!downloadedInfo.Exists || downloadedInfo.Length < 1_000_000)
            {
                WriteLog("Auto-update rejected: downloaded binary incomplete.");
                TryCleanupTempUpdateFile();
                return false;
            }

            var downloadedSha = ComputeSha256Hex(UpdateTempExePath);
            if (!string.Equals(downloadedSha, targetSha, StringComparison.OrdinalIgnoreCase))
            {
                WriteLog($"Auto-update SHA-256 mismatch (expected={targetSha[..12]}, got={downloadedSha[..Math.Min(12, downloadedSha.Length)]}); discarding.");
                TryCleanupTempUpdateFile();
                return false;
            }

            RemoveZoneIdentifier(UpdateTempExePath);
            SaveQueuedSamples(buffer);

            var currentExe = Environment.ProcessPath ?? Path.Combine(AppDataDir, "AdarshEtrkAgent.exe");
            int myPid = Environment.ProcessId;

            _updatingSelf = true;
            var psi = new ProcessStartInfo
            {
                FileName = UpdateTempExePath,
                Arguments = $"--apply-update \"{currentExe}\" {myPid}",
                WorkingDirectory = AppDataDir,
                CreateNoWindow = true,
                UseShellExecute = false,
            };
            Process.Start(psi);
            WriteLog($"Launched silent updater helper for {currentExe} -> transitioning without offline interruption.");
            return true;
        }
        catch (Exception ex)
        {
            _updatingSelf = false;
            WriteLog($"Auto-update error: {ex.Message}");
            return false;
        }
    }

    private static async Task<int> ApplySelfUpdateAsync(string targetExePath, int parentPid)
    {
        try
        {
            Directory.CreateDirectory(AppDataDir);
            WriteLog($"Updater helper started (parentPid={parentPid}, target={targetExePath})");

            if (parentPid > 0)
            {
                for (int i = 0; i < 40; i++)
                {
                    try
                    {
                        using var parent = Process.GetProcessById(parentPid);
                        if (parent.HasExited) break;
                    }
                    catch
                    {
                        break;
                    }
                    await Task.Delay(350);
                }
            }

            // Ensure no stray instance holds the target binary lock
            StopOtherAgentInstances();
            await Task.Delay(300);

            var selfExe = Environment.ProcessPath ?? UpdateTempExePath;
            bool copied = false;
            for (int attempt = 1; attempt <= 15; attempt++)
            {
                try
                {
                    if (File.Exists(targetExePath))
                    {
                        File.SetAttributes(targetExePath, FileAttributes.Normal);
                    }
                    File.Copy(selfExe, targetExePath, overwrite: true);
                    RemoveZoneIdentifier(targetExePath);
                    copied = true;
                    break;
                }
                catch (Exception ex)
                {
                    WriteLog($"Updater replace attempt {attempt}/15 failed: {ex.Message}");
                    await Task.Delay(400);
                }
            }

            if (!copied)
            {
                WriteLog("Updater could not overwrite target EXE; aborting update.");
                return 1;
            }

            using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true)
                ?? Registry.CurrentUser.CreateSubKey(RunRegistryPath, writable: true);
            key?.SetValue(RunValueName, $"\"{targetExePath}\"", RegistryValueKind.String);
            RegisterScheduledTask(targetExePath);

            WriteLog($"Auto-update applied cleanly to {targetExePath} (v{AgentVersion}); restarting agent.");
            LaunchBackgroundAgent();
            return 0;
        }
        catch (Exception ex)
        {
            WriteLog($"ApplySelfUpdate fatal error: {ex}");
            return 1;
        }
    }

    private static void ApplyServerSchedule(AgentConfig config, HeartbeatResponse response)
    {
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
        config.TrackOnlyShiftHours = response.TrackOnlyShiftHours;
        if (!string.IsNullOrWhiteSpace(response.ShiftStartTime))
        {
            config.ShiftStartTime = response.ShiftStartTime.Trim();
        }
        if (!string.IsNullOrWhiteSpace(response.ShiftEndTime))
        {
            config.ShiftEndTime = response.ShiftEndTime.Trim();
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

    [JsonPropertyName("track_only_shift_hours")]
    public bool TrackOnlyShiftHours { get; set; }

    [JsonPropertyName("shift_start_time")]
    public string ShiftStartTime { get; set; } = "10:00";

    [JsonPropertyName("shift_end_time")]
    public string ShiftEndTime { get; set; } = "19:00";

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

    [JsonPropertyName("is_off_shift")]
    public bool IsOffShift { get; set; }

    [JsonPropertyName("idle_seconds")]
    public int IdleSeconds { get; set; }

    [JsonPropertyName("active_input_seconds")]
    public int ActiveInputSeconds { get; set; }

    [JsonPropertyName("input_events_count")]
    public int InputEventsCount { get; set; }

    [JsonPropertyName("mouse_distance_px")]
    public int MouseDistancePx { get; set; }

    [JsonPropertyName("focus_changes")]
    public int FocusChanges { get; set; }

    [JsonPropertyName("background_work_active")]
    public bool BackgroundWorkActive { get; set; }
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

    [JsonPropertyName("is_off_shift")]
    public bool IsOffShift { get; set; }

    [JsonPropertyName("startup_event")]
    public bool StartupEvent { get; set; }

    [JsonPropertyName("pc_started_at")]
    public string? PcStartedAt { get; set; }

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

    [JsonPropertyName("track_only_shift_hours")]
    public bool TrackOnlyShiftHours { get; set; }

    [JsonPropertyName("shift_start_time")]
    public string ShiftStartTime { get; set; } = "10:00";

    [JsonPropertyName("shift_end_time")]
    public string ShiftEndTime { get; set; } = "19:00";

    [JsonPropertyName("poll_interval_seconds")]
    public int PollIntervalSeconds { get; set; }

    [JsonPropertyName("upload_interval_seconds")]
    public int UploadIntervalSeconds { get; set; }

    [JsonPropertyName("agent_latest_version")]
    public string AgentLatestVersion { get; set; } = "";

    [JsonPropertyName("agent_sha256")]
    public string AgentSha256 { get; set; } = "";

    [JsonPropertyName("agent_download_url")]
    public string AgentDownloadUrl { get; set; } = "";
}

[JsonSerializable(typeof(AgentConfig))]
[JsonSerializable(typeof(ActivitySamplePayload))]
[JsonSerializable(typeof(HeartbeatPayload))]
[JsonSerializable(typeof(HeartbeatResponse))]
internal sealed partial class AgentJsonContext : JsonSerializerContext
{
}
