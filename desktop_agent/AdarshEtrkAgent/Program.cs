using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32;

namespace AdarshEtrkAgent
{
    /// <summary>
    /// Adarsh Pro Office — Kumaran eTRK Silent Background Windows Agent v1.6.0.
    /// - Built on AnyCPU .NET Framework 4.0 baseline: runs natively on Windows 7 (x86/x64), 8, 10, and 11
    ///   without .NET Core/10 runtime or Win10-only KERNEL32 exports like LocateXStateFeature.
    /// - Tracks active window, background process work, mouse clicks, cursor spread, key diversity,
    ///   and modifier-only taps (without ever capturing/storing typed text) so genuine work is protected
    ///   and random key mashing / aimless mouse jiggling are surfaced cleanly.
    /// - Handles Windows shutdown/sleep notifications, offline buffering, and silent SHA-256 auto-updates.
    /// </summary>
    internal static class Program
    {
        private const string AgentVersion = "1.6.0-etrk";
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

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("kernel32.dll")]
        private static extern bool SetProcessShutdownParameters(uint dwLevel, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int MessageBoxW(IntPtr hWnd, string lpText, string lpCaption, uint uType);

        [DllImport("kernel32.dll")]
        private static extern bool AttachConsole(int dwProcessId);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr GetModuleHandleW(string lpModuleName);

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
        private static readonly IntPtr PbtApmSuspend = new IntPtr(0x0004);

        private delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
        private static readonly WndProcDelegate PinnedWndProc = PowerWindowProc;
        private static AgentConfig _activeConfig;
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
            public string lpszMenuName;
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
        private static DateTime _lastUpdateAttemptUtc = DateTime.MinValue;
        private static volatile bool _stopRequested;

        // Tracked non-modifier virtual key codes (pure counts & diversity only, zero key text stored)
        private static readonly int[] TrackedWorkKeys = BuildTrackedKeyList();
        private static readonly int[] TrackedModifierKeys = { 0x10, 0x11, 0x12, 0x14, 0x90, 0x91 };
        private static readonly int[] TrackedMouseButtons = { 0x01, 0x02, 0x04 };

        private static readonly HashSet<string> BackgroundWorkProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "coreldrw", "corelpp", "photoshop", "illustrator", "indesign", "acrobat", "acrord32",
            "winword", "excel", "powerpnt", "splwow64", "spoolsv",
            "code", "cursor", "antigravity", "node", "python", "dotnet", "docker", "git", "chrome", "msedge"
        };

        private static int[] BuildTrackedKeyList()
        {
            var list = new List<int>();
            list.Add(0x08); // Backspace
            list.Add(0x09); // Tab
            list.Add(0x0D); // Enter
            list.Add(0x1B); // Esc
            list.Add(0x20); // Space
            for (int k = 0x21; k <= 0x28; k++) list.Add(k); // PgUp, PgDn, End, Home, Arrows
            list.Add(0x2D); // Ins
            list.Add(0x2E); // Del
            for (int k = 0x30; k <= 0x39; k++) list.Add(k); // 0-9
            for (int k = 0x41; k <= 0x5A; k++) list.Add(k); // A-Z
            for (int k = 0x60; k <= 0x6F; k++) list.Add(k); // Numpad
            for (int k = 0x70; k <= 0x7B; k++) list.Add(k); // F1-F12
            for (int k = 0xBA; k <= 0xC0; k++) list.Add(k); // Punctuation
            for (int k = 0xDB; k <= 0xDF; k++) list.Add(k); // Brackets/Quotes
            return list.ToArray();
        }

        private static void ConfigureTlsSecurity()
        {
            try
            {
                // 3072 = TLS 1.2, 768 = TLS 1.1, 192 = TLS 1.0 (works cleanly on Win7 + .NET 4.5+ even when compiled on .NET 4.0)
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)(3072 | 768 | 192);
            }
            catch
            {
                try
                {
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
                }
                catch
                {
                    try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls; } catch { }
                }
            }
            try
            {
                ServicePointManager.DefaultConnectionLimit = 8;
                ServicePointManager.DnsRefreshTimeout = 60000;
                ServicePointManager.Expect100Continue = false;
            }
            catch { }
        }

        [STAThread]
        private static int Main(string[] args)
        {
            ConfigureTlsSecurity();

            try
            {
                AttachConsole(AttachParentProcess);
            }
            catch { }

            AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs ev)
            {
                WriteLog("UnhandledException: " + ev.ExceptionObject);
            };

            Directory.CreateDirectory(AppDataDir);
            string arg = args.Length > 0 ? args[0].Trim().ToLowerInvariant() : null;

            if (arg == "--help" || arg == "-h" || arg == "/?")
            {
                PrintUsage();
                return 0;
            }

            if (arg == "--uninstall")
            {
                UninstallPersistence();
                Console.WriteLine("Removed AdarshEtrkAgent scheduled task and startup entries.");
                return 0;
            }

            if (arg == "--apply-update" && args.Length >= 3)
            {
                int pid;
                int.TryParse(args[2], out pid);
                return ApplySelfUpdate(args[1], pid);
            }

            string configPath = ResolveConfigPath();
            AgentConfig config = configPath != null ? LoadConfig(configPath) : null;

            if (arg == "--install")
            {
                if (config == null || string.IsNullOrEmpty(config.DeviceToken))
                {
                    Console.Error.WriteLine("Cannot install without etrk-config.json containing device_token.");
                    return 2;
                }
                InstallFilesTaskAndStartup(configPath);
                int testRc = RunConnectivityTest(config);
                LaunchBackgroundAgent();
                return testRc;
            }

            if (args.Length == 0 && config != null && !IsRunningFromInstallDir())
            {
                try
                {
                    InstallFilesTaskAndStartup(configPath);
                    int testRc = RunConnectivityTest(config);
                    LaunchBackgroundAgent();
                    string text = testRc == 0
                        ? string.Format(
                            "Adarsh Pro Office eTRK Tracker installed and connected!\n\nEmployee: {0} ({1})\nServer: {2}\n\nRunning silently in background.",
                            config.EmployeeName, config.EmployeeCode, config.ServerUrl)
                        : string.Format(
                            "Adarsh Tracker installed, but failed to reach {0}.\nCheck internet connection or see:\n{1}",
                            config.ServerUrl, LogFilePath);
                    MessageBoxW(IntPtr.Zero, text, "Adarsh Pro Office — eTRK Tracker", testRc == 0 ? 0x00000040u : 0x00000030u);
                    return testRc;
                }
                catch (Exception ex)
                {
                    WriteLog("Self-install error: " + ex);
                    MessageBoxW(IntPtr.Zero, "Installation error: " + ex.Message + "\n\nLog: " + LogFilePath, "Adarsh Pro Office — eTRK Tracker", 0x00000010u);
                    return 1;
                }
            }

            if (arg == "--status")
            {
                bool running = IsAlreadyRunning();
                Console.WriteLine("Agent Version : " + AgentVersion);
                Console.WriteLine("Data Folder   : " + AppDataDir);
                Console.WriteLine("Config File   : " + (configPath ?? "(missing)"));
                Console.WriteLine("Server URL    : " + (config != null ? config.ServerUrl : "(not configured)"));
                Console.WriteLine("Employee      : " + (config != null ? config.EmployeeName : "(unknown)") + " (" + (config != null ? config.EmployeeCode : "-") + ")");
                Console.WriteLine("Device Name   : " + (config != null ? config.DeviceName : Environment.MachineName));
                Console.WriteLine("Running       : " + (running ? "YES (background daemon active)" : "NO"));
                return 0;
            }

            if (config == null || string.IsNullOrEmpty(config.DeviceToken) || string.IsNullOrEmpty(config.ServerUrl))
            {
                string msg =
                    "Adarsh eTRK Tracker is not configured yet.\n\n" +
                    "1. Open Adarsh Pro Office -> Employee -> Enroll PC -> Installer ZIP.\n" +
                    "2. Extract all files and double-click Install-Adarsh-Tracker.bat.\n\n" +
                    "Expected config path:\n" + Path.Combine(GetBaseDirectory(), "etrk-config.json");
                Console.Error.WriteLine(msg);
                if (args.Length == 0)
                {
                    MessageBoxW(IntPtr.Zero, msg, "Adarsh Pro Office — eTRK Tracker", 0x00000030);
                }
                return 2;
            }

            if (arg == "--test")
            {
                return RunConnectivityTest(config);
            }

            bool createdNew;
            using (var mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    return 0;
                }

                _activeConfig = config;
                try { SetProcessShutdownParameters(0x4FF, 0); } catch { }
                Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e)
                {
                    e.Cancel = true;
                    _stopRequested = true;
                };
                AppDomain.CurrentDomain.ProcessExit += delegate
                {
                    if (!_updatingSelf)
                    {
                        SendOfflineSignalSync(config, "process_exit");
                    }
                };

                StartPowerAndShutdownListenerThread();
                try
                {
                    RunDaemonLoop(config);
                }
                finally
                {
                    if (_powerHwnd != IntPtr.Zero)
                    {
                        PostMessageW(_powerHwnd, WmQuit, IntPtr.Zero, IntPtr.Zero);
                    }
                    if (!_updatingSelf)
                    {
                        SendOfflineSignalSync(config, "daemon_stopped");
                    }
                }
            }
            return 0;
        }

        private static string GetBaseDirectory()
        {
            return AppDomain.CurrentDomain.BaseDirectory ?? Path.GetDirectoryName(GetSelfExecutablePath()) ?? AppDataDir;
        }

        private static string GetSelfExecutablePath()
        {
            try
            {
                using (var p = Process.GetCurrentProcess())
                {
                    if (p.MainModule != null && !string.IsNullOrEmpty(p.MainModule.FileName))
                    {
                        return p.MainModule.FileName;
                    }
                }
            }
            catch { }
            return Assembly.GetExecutingAssembly().Location;
        }

        private static int Clamp(int value, int min, int max)
        {
            if (value < min) return min;
            if (value > max) return max;
            return value;
        }

        private static Thread StartPowerAndShutdownListenerThread()
        {
            var t = new Thread(delegate()
            {
                try
                {
                    IntPtr hInstance = GetModuleHandleW(null);
                    string clsName = "AdarshEtrkPowerSinkClass";
                    var wcex = new WNDCLASSEXW
                    {
                        cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEXW)),
                        lpfnWndProc = Marshal.GetFunctionPointerForDelegate(PinnedWndProc),
                        hInstance = hInstance,
                        lpszClassName = clsName,
                    };
                    RegisterClassExW(ref wcex);
                    _powerHwnd = CreateWindowExW(
                        0, clsName, "AdarshEtrkPowerSink", 0,
                        0, 0, 0, 0,
                        IntPtr.Zero, IntPtr.Zero, hInstance, IntPtr.Zero);

                    MSG msg;
                    while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
                    {
                        TranslateMessage(ref msg);
                        DispatchMessageW(ref msg);
                    }
                }
                catch (Exception ex)
                {
                    WriteLog("Power listener warning: " + ex.Message);
                }
            });
            t.IsBackground = true;
            t.Name = "PowerAndShutdownListener";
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
                if (_activeConfig != null)
                {
                    SendOfflineSignalSync(_activeConfig, "windows_shutdown");
                }
                return IntPtr.Zero;
            }
            if (msg == WmPowerBroadcast && wParam == PbtApmSuspend)
            {
                if (_activeConfig != null)
                {
                    SendOfflineSignalSync(_activeConfig, "windows_sleep");
                }
            }
            return DefWindowProcW(hWnd, msg, wParam, lParam);
        }

        private static int _offlineSentRecently;

        private static void SendOfflineSignalSync(AgentConfig config, string reason)
        {
            if (Interlocked.Exchange(ref _offlineSentRecently, 1) == 1)
            {
                return;
            }
            try
            {
                string endpoint = config.ServerUrl + "/api/v1/employees/agent/offline/";
                var payload = new HeartbeatPayload
                {
                    OsVersion = Environment.OSVersion.VersionString,
                    AgentVersion = AgentVersion,
                    MachineGuid = ReadMachineGuid(),
                    CurrentApp = "",
                    CurrentWindowTitle = "",
                    IsIdle = false,
                    Samples = new List<ActivitySamplePayload>(),
                };
                string bodyJson = SerializeJson(payload);
                string unusedResp;
                int status = HttpPostJson(endpoint, config.DeviceToken, bodyJson, 2500, out unusedResp);
                WriteLog("Sent offline status (" + reason + ") -> HTTP " + status);
            }
            catch (Exception ex)
            {
                WriteLog("Offline signal skipped (" + reason + "): " + ex.Message);
            }
            finally
            {
                ThreadPool.QueueUserWorkItem(delegate
                {
                    Thread.Sleep(2000);
                    Interlocked.Exchange(ref _offlineSentRecently, 0);
                });
            }
        }

        private static void PrintUsage()
        {
            Console.WriteLine("Adarsh Pro Office eTRK Tracker v" + AgentVersion);
            Console.WriteLine("Usage:");
            Console.WriteLine("  AdarshEtrkAgent.exe              Run invisibly in background");
            Console.WriteLine("  AdarshEtrkAgent.exe --test       Capture 1 sample and verify server sync");
            Console.WriteLine("  AdarshEtrkAgent.exe --status     Show configuration and background status");
            Console.WriteLine("  AdarshEtrkAgent.exe --install    Install hidden service + sleep/boot watchdog");
            Console.WriteLine("  AdarshEtrkAgent.exe --uninstall  Stop agent and remove all startup hooks");
        }

        private static bool IsAlreadyRunning()
        {
            Mutex existing;
            if (Mutex.TryOpenExisting(MutexName, out existing))
            {
                existing.Dispose();
                return true;
            }
            return false;
        }

        private static string ResolveConfigPath()
        {
            string exeDir = GetBaseDirectory();
            string besideExe = Path.Combine(exeDir, "etrk-config.json");
            if (File.Exists(besideExe)) return besideExe;

            string cwdPath = Path.Combine(Environment.CurrentDirectory, "etrk-config.json");
            if (File.Exists(cwdPath)) return cwdPath;

            string localAppDataConfig = Path.Combine(AppDataDir, "etrk-config.json");
            if (File.Exists(localAppDataConfig)) return localAppDataConfig;

            return null;
        }

        private static AgentConfig LoadConfig(string path)
        {
            try
            {
                string json = File.ReadAllText(path, Encoding.UTF8);
                var cfg = DeserializeJson<AgentConfig>(json);
                if (cfg == null) return null;
                cfg.ServerUrl = (cfg.ServerUrl ?? "").Trim().TrimEnd('/');
                cfg.DeviceToken = (cfg.DeviceToken ?? "").Trim();
                cfg.PollIntervalSeconds = Clamp(cfg.PollIntervalSeconds <= 0 ? 5 : cfg.PollIntervalSeconds, 3, 60);
                cfg.UploadIntervalSeconds = Clamp(cfg.UploadIntervalSeconds <= 0 ? 30 : cfg.UploadIntervalSeconds, 10, 300);
                cfg.IdleThresholdSeconds = Clamp(cfg.IdleThresholdSeconds <= 0 ? 300 : cfg.IdleThresholdSeconds, 30, 3600);
                cfg.SoftwareScanMinutes = Clamp(cfg.SoftwareScanMinutes <= 0 ? 30 : cfg.SoftwareScanMinutes, 5, 1440);
                return cfg;
            }
            catch (Exception ex)
            {
                WriteLog("Failed to load config from " + path + ": " + ex.Message);
                return null;
            }
        }

        private static bool IsRunningFromInstallDir()
        {
            try
            {
                string cur = Path.GetFullPath(GetBaseDirectory()).TrimEnd('\\', '/');
                string target = Path.GetFullPath(AppDataDir).TrimEnd('\\', '/');
                return string.Equals(cur, target, StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        private static void StopOtherAgentInstances()
        {
            int myPid;
            using (var cur = Process.GetCurrentProcess()) { myPid = cur.Id; }
            foreach (var proc in Process.GetProcessesByName("AdarshEtrkAgent"))
            {
                try
                {
                    if (proc.Id == myPid) continue;
                    proc.Kill();
                    proc.WaitForExit(3000);
                }
                catch { }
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
            catch { }
        }

        private static void InstallFilesTaskAndStartup(string sourceConfigPath)
        {
            StopOtherAgentInstances();
            Directory.CreateDirectory(AppDataDir);

            string currentExe = GetSelfExecutablePath();
            string targetExe = Path.Combine(AppDataDir, "AdarshEtrkAgent.exe");
            string targetConfig = Path.Combine(AppDataDir, "etrk-config.json");

            RemoveZoneIdentifier(currentExe);
            RemoveZoneIdentifier(sourceConfigPath);

            if (!string.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(targetExe), StringComparison.OrdinalIgnoreCase))
            {
                if (File.Exists(targetExe))
                {
                    try { File.SetAttributes(targetExe, FileAttributes.Normal); } catch { }
                }
                File.Copy(currentExe, targetExe, true);
                RemoveZoneIdentifier(targetExe);
            }
            if (!string.Equals(Path.GetFullPath(sourceConfigPath), Path.GetFullPath(targetConfig), StringComparison.OrdinalIgnoreCase))
            {
                if (File.Exists(targetConfig))
                {
                    try { File.SetAttributes(targetConfig, FileAttributes.Normal); } catch { }
                }
                File.Copy(sourceConfigPath, targetConfig, true);
                RemoveZoneIdentifier(targetConfig);
            }

            if (File.Exists(QueueFilePath))
            {
                try { File.Delete(QueueFilePath); } catch { }
            }

            using (var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, true)
                ?? Registry.CurrentUser.CreateSubKey(RunRegistryPath))
            {
                if (key != null)
                {
                    key.SetValue(RunValueName, "\"" + targetExe + "\"", RegistryValueKind.String);
                }
            }

            RegisterScheduledTask(targetExe);
            WriteLog("Installed hidden eTRK service & Task Scheduler watchdog -> " + targetExe);
        }

        private static void RegisterScheduledTask(string targetExe)
        {
            try
            {
                var identity = WindowsIdentity.GetCurrent();
                string userId = (identity.User != null ? identity.User.Value : null) ?? (Environment.UserDomainName + "\\" + Environment.UserName);
                string author = identity.Name ?? (Environment.UserDomainName + "\\" + Environment.UserName);
                string escapedUser = SecurityElement.Escape(userId);
                string escapedAuthor = SecurityElement.Escape(author);
                string escapedExe = SecurityElement.Escape(targetExe);
                string escapedDir = SecurityElement.Escape(Path.GetDirectoryName(targetExe) ?? AppDataDir);
                string startBoundary = DateTime.Now.ToString("yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture);

                // Task XML version="1.2" works cleanly on Windows 7 SP1 as well as Windows 8 / 10 / 11
                string taskXml = string.Format(
                    CultureInfo.InvariantCulture,
                    @"<?xml version=""1.0"" encoding=""UTF-16""?>
<Task version=""1.2"" xmlns=""http://schemas.microsoft.com/windows/2004/02/mit/task"">
  <RegistrationInfo>
    <Author>{0}</Author>
    <Description>Adarsh Pro Office Telemetry Host</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>{1}</UserId>
      <Delay>PT5S</Delay>
    </LogonTrigger>
    <TimeTrigger>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>{2}</StartBoundary>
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
      <UserId>{1}</UserId>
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
      <Command>{3}</Command>
      <WorkingDirectory>{4}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>",
                    escapedAuthor, escapedUser, startBoundary, escapedExe, escapedDir);

                string tmpXml = Path.Combine(Path.GetTempPath(), "adarsh-task-" + Guid.NewGuid().ToString("N") + ".xml");
                File.WriteAllText(tmpXml, taskXml, Encoding.Unicode);
                try
                {
                    int rc = RunHiddenProcess("schtasks.exe", "/Create /TN \"" + ScheduledTaskName + "\" /XML \"" + tmpXml + "\" /F");
                    if (rc != 0)
                    {
                        WriteLog("schtasks XML failed (exit=" + rc + "); falling back to ONLOGON schtasks.");
                        RunHiddenProcess("schtasks.exe", "/Create /TN \"" + ScheduledTaskName + "\" /SC ONLOGON /TR \"\\\"" + targetExe + "\\\"\" /F");
                    }
                }
                finally
                {
                    try { File.Delete(tmpXml); } catch { }
                }
            }
            catch (Exception ex)
            {
                WriteLog("RegisterScheduledTask warning: " + ex.Message);
            }
        }

        private static void LaunchBackgroundAgent()
        {
            try
            {
                int rc = RunHiddenProcess("schtasks.exe", "/Run /TN \"" + ScheduledTaskName + "\"");
                if (rc == 0) return;
            }
            catch { }

            try
            {
                string targetExe = Path.Combine(AppDataDir, "AdarshEtrkAgent.exe");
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
                WriteLog("LaunchBackgroundAgent error: " + ex.Message);
            }
        }

        private static int RunHiddenProcess(string fileName, string arguments)
        {
            using (var proc = Process.Start(new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                CreateNoWindow = true,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            }))
            {
                if (proc == null) return -1;
                proc.WaitForExit(10000);
                return proc.ExitCode;
            }
        }

        private static void UninstallPersistence()
        {
            try
            {
                RunHiddenProcess("schtasks.exe", "/End /TN \"" + ScheduledTaskName + "\"");
                RunHiddenProcess("schtasks.exe", "/Delete /TN \"" + ScheduledTaskName + "\" /F");
            }
            catch { }

            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, true))
                {
                    if (key != null) key.DeleteValue(RunValueName, false);
                }
            }
            catch (Exception ex)
            {
                WriteLog("UninstallPersistence error: " + ex.Message);
            }
        }

        private static int RunConnectivityTest(AgentConfig config)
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
                Samples = new List<ActivitySamplePayload> { sample },
            };

            int statusCode;
            HeartbeatResponse result = PostHeartbeat(config, payload, out statusCode);
            if (result == null)
            {
                Console.Error.WriteLine("FAILED (HTTP " + statusCode + ") syncing to " + config.ServerUrl);
                WriteLog("Connectivity test FAILED (HTTP " + statusCode + ") -> " + config.ServerUrl);
                return 1;
            }

            Console.WriteLine("SUCCESS: Synced test sample to " + config.ServerUrl);
            Console.WriteLine("  Employee  : " + result.EmployeeName + " (" + result.EmployeeCode + ")");
            Console.WriteLine("  Active App: " + sample.ProcessName + " | " + sample.WindowTitle);
            Console.WriteLine("  Ingested  : " + result.IngestedSamples + " sample(s), " + installed.Count + " installed apps reported");
            WriteLog("Connectivity test OK -> " + result.EmployeeCode + " (" + sample.ProcessName + ")");
            return 0;
        }

        private static void RunDaemonLoop(AgentConfig config)
        {
            TryCleanupTempUpdateFile();
            string currentExeSha256 = ComputeSelfSha256();
            WriteLog("Started AdarshEtrkAgent v" + AgentVersion + " -> " + config.ServerUrl + " (device=" + config.DeviceName + ")");

            string startupAtIso = DateTimeOffset.Now.ToString("o", CultureInfo.InvariantCulture);
            try
            {
                var startupPing = new HeartbeatPayload
                {
                    OsVersion = Environment.OSVersion.VersionString,
                    AgentVersion = AgentVersion,
                    MachineGuid = ReadMachineGuid(),
                    StartupEvent = true,
                    PcStartedAt = startupAtIso,
                    Samples = new List<ActivitySamplePayload>(),
                };
                int rc;
                HeartbeatResponse startupResp = PostHeartbeat(config, startupPing, out rc);
                if (startupResp != null)
                {
                    ApplyServerSchedule(config, startupResp);
                    if (TryTriggerSelfUpdate(config, startupResp, currentExeSha256, new List<ActivitySamplePayload>()))
                    {
                        return;
                    }
                }
            }
            catch { }

            var buffer = LoadQueuedSamples();
            DateTime lastUpload = DateTime.UtcNow.AddSeconds(-config.UploadIntervalSeconds);
            DateTime lastSoftwareScan = DateTime.MinValue;
            DateTime lastLoopWallClock = DateTime.UtcNow;
            List<string> cachedSoftware = null;

            while (!_stopRequested)
            {
                try
                {
                    DateTime now = DateTime.UtcNow;
                    double wallGapSeconds = (now - lastLoopWallClock).TotalSeconds;
                    lastLoopWallClock = now;

                    if (wallGapSeconds > Math.Max(30, config.PollIntervalSeconds * 4))
                    {
                        WriteLog("Detected system wake/sleep gap (" + Math.Round(wallGapSeconds) + "s); reconnecting upload.");
                        Thread.Sleep(3000);
                        lastUpload = DateTime.UtcNow.AddSeconds(-config.UploadIntervalSeconds);
                        lastLoopWallClock = DateTime.UtcNow;
                    }

                    ActivitySamplePayload sample = CaptureWindowInterval(config.PollIntervalSeconds, config.IdleThresholdSeconds);
                    if (_stopRequested) break;

                    buffer.Add(sample);
                    if (buffer.Count > 2500)
                    {
                        buffer.RemoveRange(0, buffer.Count - 2500);
                    }

                    now = DateTime.UtcNow;
                    if ((now - lastUpload).TotalSeconds >= config.UploadIntervalSeconds)
                    {
                        bool includeSoftware = (now - lastSoftwareScan).TotalMinutes >= config.SoftwareScanMinutes;
                        if (includeSoftware)
                        {
                            cachedSoftware = ScanInstalledSoftware();
                            lastSoftwareScan = now;
                        }

                        int batchCount = Math.Min(buffer.Count, 400);
                        List<ActivitySamplePayload> batch = buffer.GetRange(0, batchCount);
                        ActivitySamplePayload latest = batch.Count > 0 ? batch[batch.Count - 1] : sample;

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

                        int status;
                        HeartbeatResponse response = PostHeartbeat(config, payload, out status);
                        if (response != null)
                        {
                            buffer.RemoveRange(0, batchCount);
                            SaveQueuedSamples(buffer);
                            lastUpload = now;
                            ApplyServerSchedule(config, response);
                            if (TryTriggerSelfUpdate(config, response, currentExeSha256, buffer))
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
                catch (Exception ex)
                {
                    WriteLog("Loop error: " + ex.Message);
                    Thread.Sleep(config.PollIntervalSeconds * 1000);
                }
            }

            SaveQueuedSamples(buffer);
            WriteLog("Stopped AdarshEtrkAgent cleanly.");
        }

        private static ActivitySamplePayload CaptureWindowInterval(int durationSeconds, int idleThresholdSeconds)
        {
            // 100ms sub-ticks detect real clicks, mouse spread, held keys & key variety without logging text
            int subTicks = Math.Max(1, durationSeconds * 10);
            int inputActiveTicks = 0;
            long mouseDistPx = 0;
            int focusChanges = 0;
            int mouseClicks = 0;
            int modifierPressCount = 0;

            uint prevInputTime = ReadLastInputTick();
            POINT prevPt;
            bool hasPrevPt = GetCursorPos(out prevPt);
            int minX = hasPrevPt ? prevPt.X : 0;
            int maxX = minX;
            int minY = hasPrevPt ? prevPt.Y : 0;
            int maxY = minY;

            var keyCounts = new Dictionary<int, int>();
            var heldKeyTicks = new Dictionary<int, int>();
            var prevDown = new Dictionary<int, bool>();

            // Prime key states so keys held from before the interval start cleanly
            for (int m = 0; m < TrackedMouseButtons.Length; m++)
            {
                int vk = TrackedMouseButtons[m];
                prevDown[vk] = (GetAsyncKeyState(vk) & 0x8000) != 0;
            }
            for (int k = 0; k < TrackedWorkKeys.Length; k++)
            {
                int vk = TrackedWorkKeys[k];
                prevDown[vk] = (GetAsyncKeyState(vk) & 0x8000) != 0;
            }
            for (int mod = 0; mod < TrackedModifierKeys.Length; mod++)
            {
                int vk = TrackedModifierKeys[mod];
                prevDown[vk] = (GetAsyncKeyState(vk) & 0x8000) != 0;
            }

            string lastProc;
            string lastTitle;
            ReadForegroundAppAndTitle(out lastProc, out lastTitle);
            Dictionary<int, double> cpuStart = SnapshotWorkCpuMs();

            for (int i = 0; i < subTicks; i++)
            {
                if (_stopRequested) break;
                Thread.Sleep(100);

                uint curInputTime = ReadLastInputTick();
                if (curInputTime != prevInputTime)
                {
                    inputActiveTicks++;
                    prevInputTime = curInputTime;
                }

                POINT curPt;
                if (GetCursorPos(out curPt))
                {
                    if (!hasPrevPt)
                    {
                        hasPrevPt = true;
                        minX = maxX = curPt.X;
                        minY = maxY = curPt.Y;
                    }
                    else
                    {
                        long dist = Math.Abs((long)curPt.X - prevPt.X) + Math.Abs((long)curPt.Y - prevPt.Y);
                        if (dist >= 4)
                        {
                            mouseDistPx += Math.Min(dist, 5000);
                        }
                        if (curPt.X < minX) minX = curPt.X;
                        if (curPt.X > maxX) maxX = curPt.X;
                        if (curPt.Y < minY) minY = curPt.Y;
                        if (curPt.Y > maxY) maxY = curPt.Y;
                    }
                    prevPt = curPt;
                }

                for (int m = 0; m < TrackedMouseButtons.Length; m++)
                {
                    int vk = TrackedMouseButtons[m];
                    bool down = (GetAsyncKeyState(vk) & 0x8000) != 0;
                    if (down && !prevDown[vk])
                    {
                        mouseClicks++;
                    }
                    prevDown[vk] = down;
                }

                for (int k = 0; k < TrackedWorkKeys.Length; k++)
                {
                    int vk = TrackedWorkKeys[k];
                    bool down = (GetAsyncKeyState(vk) & 0x8000) != 0;
                    if (down && !prevDown[vk])
                    {
                        int curCnt;
                        keyCounts.TryGetValue(vk, out curCnt);
                        keyCounts[vk] = curCnt + 1;
                    }
                    else if (down)
                    {
                        int hCnt;
                        heldKeyTicks.TryGetValue(vk, out hCnt);
                        heldKeyTicks[vk] = hCnt + 1;
                    }
                    prevDown[vk] = down;
                }

                for (int mod = 0; mod < TrackedModifierKeys.Length; mod++)
                {
                    int vk = TrackedModifierKeys[mod];
                    bool down = (GetAsyncKeyState(vk) & 0x8000) != 0;
                    if (down && !prevDown[vk])
                    {
                        modifierPressCount++;
                    }
                    prevDown[vk] = down;
                }

                // Poll window transitions every 500ms (every 5th 100ms tick)
                if (i % 5 == 4)
                {
                    string curProc;
                    string curTitle;
                    ReadForegroundAppAndTitle(out curProc, out curTitle);
                    if (!string.Equals(curProc, lastProc, StringComparison.Ordinal) ||
                        !string.Equals(curTitle, lastTitle, StringComparison.Ordinal))
                    {
                        focusChanges++;
                        lastProc = curProc;
                        lastTitle = curTitle;
                    }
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
                windowTitle = windowTitle.Substring(0, 290);
            }

            int activeInputSec = isIdle
                ? 0
                : Clamp((int)Math.Round(inputActiveTicks * 0.1), 0, durationSeconds);

            // Fold long held-key events (key weighed down for >= 0.8s) into key diversity/repetition metrics
            foreach (var kv in heldKeyTicks)
            {
                if (kv.Value >= 8)
                {
                    int curCnt;
                    keyCounts.TryGetValue(kv.Key, out curCnt);
                    keyCounts[kv.Key] = curCnt + (kv.Value / 4);
                }
            }

            int totalKeyEvents = 0;
            int maxSingleKeyCount = 0;
            foreach (var kv in keyCounts)
            {
                totalKeyEvents += kv.Value;
                if (kv.Value > maxSingleKeyCount) maxSingleKeyCount = kv.Value;
            }
            int distinctKeys = keyCounts.Count;
            int dominantKeyRatio = totalKeyEvents > 0
                ? (int)Math.Round((maxSingleKeyCount * 100.0) / totalKeyEvents)
                : 0;
            bool modifierOnly = !isIdle && modifierPressCount > 0 && totalKeyEvents == 0 && mouseClicks == 0;
            int mouseSpreadPx = hasPrevPt ? Math.Max(0, (maxX - minX) + (maxY - minY)) : 0;

            return new ActivitySamplePayload
            {
                RecordedAt = DateTimeOffset.Now.ToString("o", CultureInfo.InvariantCulture),
                DurationSeconds = durationSeconds,
                ProcessName = procName,
                WindowTitle = windowTitle,
                AppOrDomain = "",
                IsIdle = isIdle,
                IdleSeconds = (int)Math.Min(idleSeconds, int.MaxValue),
                ActiveInputSeconds = activeInputSec,
                InputEventsCount = isIdle ? 0 : Math.Max(inputActiveTicks, totalKeyEvents + mouseClicks),
                MouseDistancePx = isIdle ? 0 : (int)Math.Min(mouseDistPx, 100000),
                FocusChanges = isIdle ? 0 : focusChanges,
                BackgroundWorkActive = bgWorkActive,
                MouseClicks = isIdle ? 0 : mouseClicks,
                MouseSpreadPx = isIdle ? 0 : Math.Min(mouseSpreadPx, 50000),
                KeyEvents = isIdle ? 0 : totalKeyEvents,
                DistinctKeys = isIdle ? 0 : distinctKeys,
                DominantKeyRatio = isIdle ? 0 : dominantKeyRatio,
                ModifierOnly = modifierOnly,
            };
        }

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
                        double prevMs;
                        if (startMap.TryGetValue(p.Id, out prevMs))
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

        private static void ReadForegroundAppAndTitle(out string procName, out string windowTitle)
        {
            procName = "desktop";
            windowTitle = "Windows Desktop / Lock Screen";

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

                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                if (pid > 0)
                {
                    try
                    {
                        using (var proc = Process.GetProcessById((int)pid))
                        {
                            procName = (proc.ProcessName ?? "unknown").Trim().ToLowerInvariant();
                        }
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
        }

        private static uint ReadLastInputTick()
        {
            var lii = new LASTINPUTINFO
            {
                cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)),
            };
            return GetLastInputInfo(ref lii) ? lii.dwTime : 0;
        }

        private static ActivitySamplePayload CaptureSample(int durationSeconds, int idleThresholdSeconds)
        {
            uint idleSeconds = ReadIdleSeconds();
            bool isIdle = idleSeconds >= (uint)idleThresholdSeconds;
            string procName;
            string windowTitle;
            if (isIdle)
            {
                procName = "idle";
                windowTitle = "Idle / Away from keyboard";
            }
            else
            {
                ReadForegroundAppAndTitle(out procName, out windowTitle);
            }

            if (windowTitle.Length > 290)
            {
                windowTitle = windowTitle.Substring(0, 290);
            }

            return new ActivitySamplePayload
            {
                RecordedAt = DateTimeOffset.Now.ToString("o", CultureInfo.InvariantCulture),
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
                MouseClicks = 0,
                MouseSpreadPx = 0,
                KeyEvents = 0,
                DistinctKeys = 0,
                DominantKeyRatio = 0,
                ModifierOnly = false,
            };
        }

        private static uint ReadIdleSeconds()
        {
            var lii = new LASTINPUTINFO
            {
                cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)),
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
                var view = Environment.Is64BitOperatingSystem ? RegistryView.Registry64 : RegistryView.Default;
                using (var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
                using (var key = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography"))
                {
                    object val = key != null ? key.GetValue("MachineGuid") : null;
                    return val != null ? val.ToString() : Environment.MachineName;
                }
            }
            catch
            {
                return Environment.MachineName;
            }
        }

        private static List<string> ScanInstalledSoftware()
        {
            var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string[] roots = Environment.Is64BitOperatingSystem
                ? new[] {
                    @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                    @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
                }
                : new[] {
                    @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                };

            RegistryView view = Environment.Is64BitOperatingSystem ? RegistryView.Registry64 : RegistryView.Default;

            Action<RegistryHive, string> scanHive = delegate(RegistryHive hive, string subKeyPath)
            {
                try
                {
                    using (var baseKey = RegistryKey.OpenBaseKey(hive, view))
                    using (var uninstall = baseKey.OpenSubKey(subKeyPath))
                    {
                        if (uninstall == null) return;
                        foreach (string name in uninstall.GetSubKeyNames())
                        {
                            try
                            {
                                using (var appKey = uninstall.OpenSubKey(name))
                                {
                                    object rawName = appKey != null ? appKey.GetValue("DisplayName") : null;
                                    string displayName = rawName != null ? rawName.ToString().Trim() : null;
                                    if (!string.IsNullOrEmpty(displayName) && !displayName.StartsWith("KB", StringComparison.OrdinalIgnoreCase))
                                    {
                                        object rawVer = appKey.GetValue("DisplayVersion");
                                        string ver = rawVer != null ? rawVer.ToString().Trim() : null;
                                        string entry = string.IsNullOrEmpty(ver) ? displayName : (displayName + " (" + ver + ")");
                                        if (entry.Length > 135) entry = entry.Substring(0, 135);
                                        found.Add(entry);
                                    }
                                }
                            }
                            catch { }
                        }
                    }
                }
                catch { }
            };

            foreach (string path in roots)
            {
                scanHive(RegistryHive.LocalMachine, path);
                scanHive(RegistryHive.CurrentUser, path);
            }

            return found.OrderBy(delegate(string x) { return x; }, StringComparer.OrdinalIgnoreCase).Take(250).ToList();
        }

        private static int HttpPostJson(string url, string token, string jsonBody, int timeoutMs, out string responseText)
        {
            responseText = "";
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.ContentType = "application/json";
                req.Accept = "application/json";
                req.Headers.Add("X-Etrk-Token", token);

                byte[] bytes = Encoding.UTF8.GetBytes(jsonBody);
                req.ContentLength = bytes.Length;
                using (var reqStream = req.GetRequestStream())
                {
                    reqStream.Write(bytes, 0, bytes.Length);
                }

                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    responseText = reader.ReadToEnd();
                    return (int)resp.StatusCode;
                }
            }
            catch (WebException wex)
            {
                var errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    try
                    {
                        using (var reader = new StreamReader(errResp.GetResponseStream(), Encoding.UTF8))
                        {
                            responseText = reader.ReadToEnd();
                        }
                    }
                    catch { }
                    return (int)errResp.StatusCode;
                }
                throw;
            }
        }

        private static HeartbeatResponse PostHeartbeat(AgentConfig config, HeartbeatPayload payload, out int statusCode)
        {
            statusCode = 0;
            string endpoint = config.ServerUrl + "/api/v1/employees/agent/heartbeat/";
            string bodyJson = SerializeJson(payload);
            try
            {
                string respJson;
                statusCode = HttpPostJson(endpoint, config.DeviceToken, bodyJson, 15000, out respJson);
                if (statusCode < 200 || statusCode >= 300)
                {
                    WriteLog("Heartbeat HTTP " + statusCode + ": " + respJson);
                    return null;
                }
                return DeserializeJson<HeartbeatResponse>(respJson);
            }
            catch (Exception ex)
            {
                WriteLog("Heartbeat upload error: " + ex.Message);
                return null;
            }
        }

        private static List<ActivitySamplePayload> LoadQueuedSamples()
        {
            var list = new List<ActivitySamplePayload>();
            try
            {
                if (!File.Exists(QueueFilePath)) return list;
                foreach (string line in File.ReadAllLines(QueueFilePath, Encoding.UTF8))
                {
                    if (string.IsNullOrEmpty(line) || line.Trim().Length == 0) continue;
                    try
                    {
                        var item = DeserializeJson<ActivitySamplePayload>(line);
                        if (item != null) list.Add(item);
                    }
                    catch { }
                }
            }
            catch (Exception ex)
            {
                WriteLog("Queue load error: " + ex.Message);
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
                    sb.AppendLine(SerializeJson(item));
                }
                File.WriteAllText(QueueFilePath, sb.ToString(), Encoding.UTF8);
            }
            catch (Exception ex)
            {
                WriteLog("Queue save error: " + ex.Message);
            }
        }

        private static void WriteLog(string message)
        {
            try
            {
                string line = "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + "] " + message + Environment.NewLine;
                File.AppendAllText(LogFilePath, line, Encoding.UTF8);
                var info = new FileInfo(LogFilePath);
                if (info.Exists && info.Length > 1024 * 1024)
                {
                    string bak = LogFilePath + ".old";
                    if (File.Exists(bak)) File.Delete(bak);
                    File.Move(LogFilePath, bak);
                }
            }
            catch { }
        }

        private static string ComputeSha256Hex(string filePath)
        {
            try
            {
                using (var stream = File.OpenRead(filePath))
                using (var sha = SHA256.Create())
                {
                    byte[] hash = sha.ComputeHash(stream);
                    return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant();
                }
            }
            catch
            {
                return "";
            }
        }

        private static string ComputeSelfSha256()
        {
            string selfPath = GetSelfExecutablePath();
            return string.IsNullOrEmpty(selfPath) ? "" : ComputeSha256Hex(selfPath);
        }

        private static void TryCleanupTempUpdateFile()
        {
            try
            {
                if (File.Exists(UpdateTempExePath))
                {
                    string selfPath = GetSelfExecutablePath() ?? "";
                    if (!string.Equals(Path.GetFullPath(selfPath), Path.GetFullPath(UpdateTempExePath), StringComparison.OrdinalIgnoreCase))
                    {
                        File.Delete(UpdateTempExePath);
                    }
                }
            }
            catch { }
        }

        private static bool TryTriggerSelfUpdate(
            AgentConfig config,
            HeartbeatResponse response,
            string currentExeSha256,
            List<ActivitySamplePayload> buffer)
        {
            try
            {
                if (_stopRequested) return false;
                string targetSha = (response.AgentSha256 ?? "").Trim().ToLowerInvariant();
                if (string.IsNullOrEmpty(targetSha) || targetSha.Length != 64) return false;
                if (string.Equals(targetSha, currentExeSha256, StringComparison.OrdinalIgnoreCase)) return false;

                if ((DateTime.UtcNow - _lastUpdateAttemptUtc).TotalMinutes < 5)
                {
                    return false;
                }
                _lastUpdateAttemptUtc = DateTime.UtcNow;

                string relOrAbsUrl = string.IsNullOrEmpty(response.AgentDownloadUrl) || response.AgentDownloadUrl.Trim().Length == 0
                    ? "/api/v1/employees/agent/download-update/"
                    : response.AgentDownloadUrl.Trim();
                string downloadUrl = relOrAbsUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase)
                    ? relOrAbsUrl
                    : (config.ServerUrl.TrimEnd('/') + relOrAbsUrl);

                WriteLog("New agent update detected (server=" + response.AgentLatestVersion + ", current=" + AgentVersion + "). Downloading silently...");

                Directory.CreateDirectory(AppDataDir);
                if (File.Exists(UpdateTempExePath))
                {
                    try { File.Delete(UpdateTempExePath); } catch { }
                }

                var req = (HttpWebRequest)WebRequest.Create(downloadUrl);
                req.Method = "GET";
                req.Timeout = 180000;
                req.ReadWriteTimeout = 180000;
                req.Headers.Add("X-Etrk-Token", config.DeviceToken);

                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)resp.StatusCode < 200 || (int)resp.StatusCode >= 300)
                    {
                        WriteLog("Auto-update download HTTP " + (int)resp.StatusCode + "; will retry later.");
                        return false;
                    }
                    using (var netStream = resp.GetResponseStream())
                    using (var fileStream = File.Create(UpdateTempExePath))
                    {
                        byte[] chunk = new byte[65536];
                        int read;
                        while ((read = netStream.Read(chunk, 0, chunk.Length)) > 0)
                        {
                            fileStream.Write(chunk, 0, read);
                        }
                    }
                }

                var downloadedInfo = new FileInfo(UpdateTempExePath);
                if (!downloadedInfo.Exists || downloadedInfo.Length < 20000)
                {
                    WriteLog("Auto-update rejected: downloaded binary incomplete.");
                    TryCleanupTempUpdateFile();
                    return false;
                }

                string downloadedSha = ComputeSha256Hex(UpdateTempExePath);
                if (!string.Equals(downloadedSha, targetSha, StringComparison.OrdinalIgnoreCase))
                {
                    WriteLog("Auto-update SHA-256 mismatch; discarding.");
                    TryCleanupTempUpdateFile();
                    return false;
                }

                RemoveZoneIdentifier(UpdateTempExePath);
                SaveQueuedSamples(buffer);

                string currentExe = GetSelfExecutablePath();
                int myPid;
                using (var cur = Process.GetCurrentProcess()) { myPid = cur.Id; }

                _updatingSelf = true;
                var psi = new ProcessStartInfo
                {
                    FileName = UpdateTempExePath,
                    Arguments = "--apply-update \"" + currentExe + "\" " + myPid,
                    WorkingDirectory = AppDataDir,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                };
                Process.Start(psi);
                WriteLog("Launched silent updater helper for " + currentExe + " -> transitioning without offline interruption.");
                return true;
            }
            catch (Exception ex)
            {
                _updatingSelf = false;
                WriteLog("Auto-update error: " + ex.Message);
                return false;
            }
        }

        private static int ApplySelfUpdate(string targetExePath, int parentPid)
        {
            try
            {
                Directory.CreateDirectory(AppDataDir);
                WriteLog("Updater helper started (parentPid=" + parentPid + ", target=" + targetExePath + ")");

                if (parentPid > 0)
                {
                    for (int i = 0; i < 40; i++)
                    {
                        try
                        {
                            using (var parent = Process.GetProcessById(parentPid))
                            {
                                if (parent.HasExited) break;
                            }
                        }
                        catch
                        {
                            break;
                        }
                        Thread.Sleep(350);
                    }
                }

                StopOtherAgentInstances();
                Thread.Sleep(300);

                string selfExe = GetSelfExecutablePath() ?? UpdateTempExePath;
                bool copied = false;
                for (int attempt = 1; attempt <= 15; attempt++)
                {
                    try
                    {
                        if (File.Exists(targetExePath))
                        {
                            File.SetAttributes(targetExePath, FileAttributes.Normal);
                        }
                        File.Copy(selfExe, targetExePath, true);
                        RemoveZoneIdentifier(targetExePath);
                        copied = true;
                        break;
                    }
                    catch (Exception ex)
                    {
                        WriteLog("Updater replace attempt " + attempt + "/15 failed: " + ex.Message);
                        Thread.Sleep(400);
                    }
                }

                if (!copied)
                {
                    WriteLog("Updater could not overwrite target EXE; aborting update.");
                    return 1;
                }

                using (var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, true)
                    ?? Registry.CurrentUser.CreateSubKey(RunRegistryPath))
                {
                    if (key != null)
                    {
                        key.SetValue(RunValueName, "\"" + targetExePath + "\"", RegistryValueKind.String);
                    }
                }
                RegisterScheduledTask(targetExePath);

                WriteLog("Auto-update applied cleanly to " + targetExePath + " (v" + AgentVersion + "); restarting agent.");
                LaunchBackgroundAgent();
                return 0;
            }
            catch (Exception ex)
            {
                WriteLog("ApplySelfUpdate fatal error: " + ex);
                return 1;
            }
        }

        private static void ApplyServerSchedule(AgentConfig config, HeartbeatResponse response)
        {
            if (response.IdleThresholdSeconds >= 30) config.IdleThresholdSeconds = response.IdleThresholdSeconds;
            if (response.PollIntervalSeconds >= 3) config.PollIntervalSeconds = response.PollIntervalSeconds;
            if (response.UploadIntervalSeconds >= 10) config.UploadIntervalSeconds = response.UploadIntervalSeconds;
            config.TrackOnlyShiftHours = response.TrackOnlyShiftHours;
            if (!string.IsNullOrEmpty(response.ShiftStartTime)) config.ShiftStartTime = response.ShiftStartTime.Trim();
            if (!string.IsNullOrEmpty(response.ShiftEndTime)) config.ShiftEndTime = response.ShiftEndTime.Trim();
        }

        private static string SerializeJson<T>(T obj)
        {
            var serializer = new DataContractJsonSerializer(typeof(T));
            using (var ms = new MemoryStream())
            {
                serializer.WriteObject(ms, obj);
                return Encoding.UTF8.GetString(ms.ToArray());
            }
        }

        private static T DeserializeJson<T>(string json) where T : class
        {
            var serializer = new DataContractJsonSerializer(typeof(T));
            using (var ms = new MemoryStream(Encoding.UTF8.GetBytes(json)))
            {
                return serializer.ReadObject(ms) as T;
            }
        }
    }

    [DataContract]
    internal sealed class AgentConfig
    {
        [DataMember(Name = "server_url")]
        public string ServerUrl { get; set; }

        [DataMember(Name = "device_token")]
        public string DeviceToken { get; set; }

        [DataMember(Name = "employee_code")]
        public string EmployeeCode { get; set; }

        [DataMember(Name = "employee_name")]
        public string EmployeeName { get; set; }

        [DataMember(Name = "device_name")]
        public string DeviceName { get; set; }

        [DataMember(Name = "poll_interval_seconds")]
        public int PollIntervalSeconds { get; set; }

        [DataMember(Name = "upload_interval_seconds")]
        public int UploadIntervalSeconds { get; set; }

        [DataMember(Name = "idle_threshold_seconds")]
        public int IdleThresholdSeconds { get; set; }

        [DataMember(Name = "track_only_shift_hours")]
        public bool TrackOnlyShiftHours { get; set; }

        [DataMember(Name = "shift_start_time")]
        public string ShiftStartTime { get; set; }

        [DataMember(Name = "shift_end_time")]
        public string ShiftEndTime { get; set; }

        [DataMember(Name = "software_scan_minutes")]
        public int SoftwareScanMinutes { get; set; }
    }

    [DataContract]
    internal sealed class ActivitySamplePayload
    {
        [DataMember(Name = "recorded_at")]
        public string RecordedAt { get; set; }

        [DataMember(Name = "duration_seconds")]
        public int DurationSeconds { get; set; }

        [DataMember(Name = "process_name")]
        public string ProcessName { get; set; }

        [DataMember(Name = "window_title")]
        public string WindowTitle { get; set; }

        [DataMember(Name = "app_or_domain")]
        public string AppOrDomain { get; set; }

        [DataMember(Name = "is_idle")]
        public bool IsIdle { get; set; }

        [DataMember(Name = "is_off_shift")]
        public bool IsOffShift { get; set; }

        [DataMember(Name = "idle_seconds")]
        public int IdleSeconds { get; set; }

        [DataMember(Name = "active_input_seconds")]
        public int ActiveInputSeconds { get; set; }

        [DataMember(Name = "input_events_count")]
        public int InputEventsCount { get; set; }

        [DataMember(Name = "mouse_distance_px")]
        public int MouseDistancePx { get; set; }

        [DataMember(Name = "focus_changes")]
        public int FocusChanges { get; set; }

        [DataMember(Name = "background_work_active")]
        public bool BackgroundWorkActive { get; set; }

        [DataMember(Name = "mouse_clicks")]
        public int MouseClicks { get; set; }

        [DataMember(Name = "mouse_spread_px")]
        public int MouseSpreadPx { get; set; }

        [DataMember(Name = "key_events")]
        public int KeyEvents { get; set; }

        [DataMember(Name = "distinct_keys")]
        public int DistinctKeys { get; set; }

        [DataMember(Name = "dominant_key_ratio")]
        public int DominantKeyRatio { get; set; }

        [DataMember(Name = "modifier_only")]
        public bool ModifierOnly { get; set; }
    }

    [DataContract]
    internal sealed class HeartbeatPayload
    {
        [DataMember(Name = "os_version")]
        public string OsVersion { get; set; }

        [DataMember(Name = "agent_version")]
        public string AgentVersion { get; set; }

        [DataMember(Name = "machine_guid")]
        public string MachineGuid { get; set; }

        [DataMember(Name = "current_app")]
        public string CurrentApp { get; set; }

        [DataMember(Name = "current_window_title")]
        public string CurrentWindowTitle { get; set; }

        [DataMember(Name = "is_idle")]
        public bool IsIdle { get; set; }

        [DataMember(Name = "is_off_shift")]
        public bool IsOffShift { get; set; }

        [DataMember(Name = "startup_event")]
        public bool StartupEvent { get; set; }

        [DataMember(Name = "pc_started_at")]
        public string PcStartedAt { get; set; }

        [DataMember(Name = "installed_software", EmitDefaultValue = false)]
        public List<string> InstalledSoftware { get; set; }

        [DataMember(Name = "samples")]
        public List<ActivitySamplePayload> Samples { get; set; }
    }

    [DataContract]
    internal sealed class HeartbeatResponse
    {
        [DataMember(Name = "ok")]
        public bool Ok { get; set; }

        [DataMember(Name = "ingested_samples")]
        public int IngestedSamples { get; set; }

        [DataMember(Name = "employee_code")]
        public string EmployeeCode { get; set; }

        [DataMember(Name = "employee_name")]
        public string EmployeeName { get; set; }

        [DataMember(Name = "idle_threshold_seconds")]
        public int IdleThresholdSeconds { get; set; }

        [DataMember(Name = "track_only_shift_hours")]
        public bool TrackOnlyShiftHours { get; set; }

        [DataMember(Name = "shift_start_time")]
        public string ShiftStartTime { get; set; }

        [DataMember(Name = "shift_end_time")]
        public string ShiftEndTime { get; set; }

        [DataMember(Name = "poll_interval_seconds")]
        public int PollIntervalSeconds { get; set; }

        [DataMember(Name = "upload_interval_seconds")]
        public int UploadIntervalSeconds { get; set; }

        [DataMember(Name = "agent_latest_version")]
        public string AgentLatestVersion { get; set; }

        [DataMember(Name = "agent_sha256")]
        public string AgentSha256 { get; set; }

        [DataMember(Name = "agent_download_url")]
        public string AgentDownloadUrl { get; set; }
    }
}
