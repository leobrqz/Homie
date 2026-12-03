using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using Microsoft.Win32;

internal static class OurHomeLauncher
{
    private const string Frame = "OURHOME_CONTROL/1";
    private const string Host = "127.0.0.1";
    private const int DefaultPort = 3031;
    private static readonly string UserKey = ComputeUserKey();
    private static readonly string MutexName = "Local\\OurHome." + UserKey;
    private static readonly string SignalName = "Local\\OurHome.Activate." + UserKey;
    private static readonly string ExitSignalName = "Local\\OurHome.Exit." + UserKey;

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr handle);
    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);
    private static readonly IntPtr HwndBroadcast = new IntPtr(0xffff);

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Velopack.VelopackApp.Build()
                .SetArgs(args)
                .SetAutoApplyOnStartup(false)
                .Run();
        }
        catch (Exception ex)
        {
            MessageBox.Show("O mecanismo de atualizacao Velopack nao conseguiu inicializar.\n\n" + ex.Message,
                "Homie", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        if (Array.IndexOf(args, "--ourhome-exit") >= 0)
        {
            try { EventWaitHandle.OpenExisting(ExitSignalName).Set(); } catch (WaitHandleCannotBeOpenedException) { }
            return 0;
        }

        bool ownsMutex;
        using (var mutex = new Mutex(true, MutexName, out ownsMutex))
        using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset, SignalName))
        using (var exitSignal = new EventWaitHandle(false, EventResetMode.AutoReset, ExitSignalName))
        {
            if (!ownsMutex)
            {
                try { EventWaitHandle.OpenExisting(SignalName).Set(); } catch (WaitHandleCannotBeOpenedException) { }
                return 0;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            LauncherContext context = null;
            try
            {
                context = new LauncherContext(args, signal, exitSignal);
                context.Start();
                Application.Run(context);
                return 0;
            }
            catch (Exception ex)
            {
                MessageBox.Show("O Homie não conseguiu iniciar.\n\n" + ex.Message,
                    "Homie", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            finally
            {
                if (context != null) context.Dispose();
                try { mutex.ReleaseMutex(); } catch (ApplicationException) { }
            }
        }
    }

    private static string ComputeUserKey()
    {
        var suffix = Environment.GetEnvironmentVariable("OURHOME_TEST_INSTANCE_SUFFIX");
        if (!String.IsNullOrWhiteSpace(suffix) && !System.Text.RegularExpressions.Regex.IsMatch(suffix, "^[A-Za-z0-9_-]{1,32}$"))
            throw new InvalidOperationException("OURHOME_TEST_INSTANCE_SUFFIX possui caracteres invalidos.");
        using (var sha = SHA256.Create())
        {
            var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(Environment.UserDomainName + "\\" + Environment.UserName));
            return BitConverter.ToString(bytes, 0, 8).Replace("-", "") +
                (String.IsNullOrWhiteSpace(suffix) ? "" : ".test." + suffix);
        }
    }

    private sealed class LauncherContext : ApplicationContext
    {
        private readonly string[] _originalArgs;
        private readonly EventWaitHandle _activationSignal;
        private readonly EventWaitHandle _exitSignal;
        private readonly NotifyIcon _icon;
        private readonly Icon _appIcon;
        private readonly System.Windows.Forms.Timer _timer;
        private Process _server;
        private string _installRoot;
        private string _currentRoot;
        private string _logPath;
        private int _port;
        private volatile bool _ready;
        private volatile bool _protocolReady;
        private volatile bool _applying;
        private volatile bool _applyRequested;
        private volatile string _applyFailureMessage;
        private volatile bool _stopAcknowledged;
        private bool _exiting;
        private bool _childExitNotified;
        private bool _restarting;
        private int _applyRecoveryStarted;
        private bool _disposed;

        public LauncherContext(string[] args, EventWaitHandle activationSignal, EventWaitHandle exitSignal)
        {
            _originalArgs = args;
            _activationSignal = activationSignal;
            _exitSignal = exitSignal;
            _appIcon = CreateOurHomeIcon();
            _icon = new NotifyIcon
            {
                Icon = _appIcon,
                Text = "Homie",
                Visible = Environment.GetEnvironmentVariable("OURHOME_NO_TRAY_ICON") != "1",
                ContextMenuStrip = new ContextMenuStrip()
            };
            _icon.ContextMenuStrip.Items.Add("Abrir / iniciar Homie", null, delegate { OpenApp(); });
            _icon.ContextMenuStrip.Items.Add("Sair", null, delegate { ExitNormally(); });
            _icon.DoubleClick += delegate { OpenApp(); };
            _timer = new System.Windows.Forms.Timer { Interval = 500 };
            _timer.Tick += OnTimer;
        }

        public void Start()
        {
            _icon.ContextMenuStrip.CreateControl();
            var uiHandle = _icon.ContextMenuStrip.Handle;
            if (uiHandle == IntPtr.Zero) throw new InvalidOperationException("Não foi possível inicializar o controle da bandeja.");
            var current = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            var parent = Directory.GetParent(current);
            if (parent == null) throw new InvalidOperationException("A pasta do pacote Velopack é inválida.");
            _currentRoot = current;
            _installRoot = parent.FullName;
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var dataDirectory = ResolveDataDirectory(Environment.GetEnvironmentVariable("OURHOME_DATA_DIR"), localAppData);
            Directory.CreateDirectory(Path.Combine(dataDirectory, "logs"));
            Directory.CreateDirectory(Path.Combine(dataDirectory, "tls"));
            _logPath = Path.Combine(dataDirectory, "logs", "desktop.log");
            RegisterHomiePath();
            _port = ReadPort(Environment.GetEnvironmentVariable("OURHOME_API_PORT"));
            StartServer();
            if (!WaitUntilReady(90000))
            {
                var detail = "A API/interface local não ficou pronta em " + Host + ":" + _port + ". Consulte " + _logPath;
                StopServer();
                throw new InvalidOperationException(detail);
            }
            _ready = true;
            _timer.Start();
            if (Environment.GetEnvironmentVariable("OURHOME_NO_BROWSER") != "1") OpenApp();
        }

        private void RegisterHomiePath()
        {
            if (!File.Exists(Path.Combine(_currentRoot, "homie.cmd"))) return;
            try
            {
                var processPath = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.Process) ?? "";
                var processUpdated = AppendPath(processPath, _currentRoot);
                if (!String.Equals(processPath, processUpdated, StringComparison.Ordinal))
                    Environment.SetEnvironmentVariable("Path", processUpdated, EnvironmentVariableTarget.Process);
            }
            catch (Exception ex) { WriteLog("Falha ao atualizar Path do processo: " + ex.Message); }
            if (!String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("OURHOME_TEST_INSTANCE_SUFFIX"))) return;
            try
            {
                bool changed;
                using (var key = Registry.CurrentUser.CreateSubKey("Environment"))
                {
                    if (key == null) throw new InvalidOperationException("HKCU\\Environment não está disponível para gravação.");
                    changed = PersistHomiePath(key, _currentRoot);
                }
                if (changed)
                {
                    UIntPtr result;
                    if (SendMessageTimeout(HwndBroadcast, 0x001A, UIntPtr.Zero, "Environment", 2, 5000, out result) == IntPtr.Zero)
                        WriteLog("Não foi possível notificar o Windows sobre a alteração do Path (Win32 " + Marshal.GetLastWin32Error() + ").");
                }
            }
            catch (Exception ex) { WriteLog("Não foi possível registrar homie no Path do usuário: " + ex.Message); }
        }

        private static bool PersistHomiePath(RegistryKey key, string currentRoot)
        {
            var raw = key.GetValue("Path", null, RegistryValueOptions.DoNotExpandEnvironmentNames);
            var existing = Convert.ToString(raw) ?? "";
            var updated = AppendPath(existing, currentRoot);
            if (String.Equals(updated, existing, StringComparison.Ordinal)) return false;
            key.SetValue("Path", updated, raw == null ? RegistryValueKind.ExpandString : key.GetValueKind("Path"));
            return true;
        }

        private static string AppendPath(string value, string entry)
        {
            foreach (var part in value.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
                if (String.Equals(part.Trim().TrimEnd('\\'), entry.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return value;
            return String.IsNullOrEmpty(value) ? entry : value.TrimEnd(';') + ";" + entry;
        }

        private void StartServer()
        {
            var node = Path.Combine(_currentRoot, "resources", "runtime", "node.exe");
            var entry = Path.Combine(_currentRoot, "resources", "app", "dist", "server", "main.js");
            var appRoot = Path.Combine(_currentRoot, "resources", "app");
            var updateExe = Path.Combine(_installRoot, "Update.exe");
            if (!File.Exists(node) || !File.Exists(entry) || !File.Exists(updateExe))
                throw new FileNotFoundException("O pacote portátil está incompleto.");

            var info = new ProcessStartInfo
            {
                FileName = node,
                Arguments = Quote(entry) + " " + JoinArguments(_originalArgs),
                WorkingDirectory = appRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            info.EnvironmentVariables["HOST"] = Host;
            info.EnvironmentVariables["PORT"] = _port.ToString();
            info.EnvironmentVariables["OURHOME_API_PORT"] = _port.ToString();
            info.EnvironmentVariables["OURHOME_DESKTOP_LAUNCHER"] = "1";
            info.EnvironmentVariables["OURHOME_DESKTOP_UPDATES"] = "1";
            using (var currentProcess = Process.GetCurrentProcess())
                info.EnvironmentVariables["OURHOME_DESKTOP_LAUNCHER_PID"] = currentProcess.Id.ToString();
            info.EnvironmentVariables["OURHOME_DB"] = ResolveDatabasePath(info.EnvironmentVariables["OURHOME_DB"], appRoot);
            info.EnvironmentVariables["OURHOME_DATA_DIR"] = ResolveDataDirectory(info.EnvironmentVariables["OURHOME_DATA_DIR"], Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
            if (String.IsNullOrWhiteSpace(info.EnvironmentVariables["OURHOME_LEGACY_TLS_DIR"]))
                info.EnvironmentVariables["OURHOME_LEGACY_TLS_DIR"] = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OurHome", "tls");
            info.EnvironmentVariables["OURHOME_VELOPACK_ROOT"] = _installRoot;
            info.EnvironmentVariables["OURHOME_VELOPACK_CURRENT"] = _currentRoot;
            info.EnvironmentVariables["OURHOME_VELOPACK_UPDATE_EXE"] = updateExe;
            _server = new Process { StartInfo = info, EnableRaisingEvents = true };
            _server.OutputDataReceived += OnServerOutput;
            _server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) WriteLog(e.Data); };
            _server.Exited += delegate(object sender, EventArgs e)
            {
                _ready = false;
                _protocolReady = false;
            };
            if (!_server.Start()) throw new InvalidOperationException("Não foi possível iniciar o servidor local incluído.");
            _server.BeginOutputReadLine();
            _server.BeginErrorReadLine();
        }

        private void OnServerOutput(object sender, DataReceivedEventArgs e)
        {
            if (e.Data == null) return;
            if (e.Data == Frame + " APPLY")
            {
                _applyRequested = true;
                try
                {
                    if (_server != null && !_server.HasExited) _server.StandardInput.Close();
                }
                catch (InvalidOperationException ex) { WriteLog("Could not close Node input for update apply: " + ex.Message); }
                catch (IOException ex) { WriteLog("Could not close Node input for update apply: " + ex.Message); }
                return;
            }
            if (e.Data == Frame + " APPLY_STARTED")
            {
                if (!_applyRequested)
                {
                    WriteLog("Received an unexpected APPLY_STARTED control frame.");
                    return;
                }
                _applying = true;
                WriteLog("Velopack accepted the update apply request; closing the launcher.");
                try { BeginInvokeExit(); }
                catch (InvalidOperationException ex)
                {
                    WriteLog("Could not dispatch launcher exit after APPLY_STARTED; terminating to release the package: " + ex.Message);
                    Environment.Exit(0);
                }
                return;
            }
            if (e.Data.StartsWith(Frame + " APPLY_FAILED ", StringComparison.Ordinal))
            {
                _applying = false;
                _exiting = false;
                _applyFailureMessage = DecodeApplyFailure(e.Data.Substring((Frame + " APPLY_FAILED ").Length));
                WriteLog("Update apply failed: " + _applyFailureMessage);
                BeginApplyFailureRecovery();
                return;
            }
            if (e.Data == Frame + " STOPPED")
            {
                _stopAcknowledged = true;
                WriteLog("Node server acknowledged STOPPED.");
                return;
            }
            if (e.Data.StartsWith(Frame + " READY ", StringComparison.Ordinal))
            {
                var parts = e.Data.Split(' ');
                _protocolReady = parts.Length == 4 && parts[0] == "OURHOME_CONTROL/1" &&
                    parts[1] == "READY" && parts[2] == Host && parts[3] == _port.ToString();
                return;
            }
            if (e.Data.StartsWith(Frame + " ERROR ", StringComparison.Ordinal))
            {
                try { WriteLog(Encoding.UTF8.GetString(Convert.FromBase64String(e.Data.Substring((Frame + " ERROR ").Length)))); }
                catch (FormatException) { WriteLog("Servidor informou um erro de inicialização."); }
                return;
            }
            if (!e.Data.StartsWith(Frame + " ", StringComparison.Ordinal)) WriteLog(e.Data);
        }

        private bool WaitUntilReady(int timeoutMs)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline && _server != null && !_server.HasExited)
            {
                if (_protocolReady && IsHttpReady()) return true;
                Thread.Sleep(150);
            }
            return false;
        }

        private bool IsHttpReady()
        {
            try
            {
                var context = (HttpWebRequest)WebRequest.Create("http://" + Host + ":" + _port + "/api/local-context");
                context.Proxy = null;
                context.Timeout = 1200;
                using (var response = (HttpWebResponse)context.GetResponse())
                {
                    if (response.StatusCode != HttpStatusCode.OK) return false;
                }
                var ui = (HttpWebRequest)WebRequest.Create("http://" + Host + ":" + _port + "/");
                ui.Proxy = null;
                ui.Timeout = 1200;
                using (var response = (HttpWebResponse)ui.GetResponse())
                using (var reader = new StreamReader(response.GetResponseStream()))
                {
                    var html = reader.ReadToEnd();
                    return response.StatusCode == HttpStatusCode.OK && html.Contains("<div id=\"root\"></div>") && (html.Contains("Homie") || html.Contains("OurHome"));
                }
            }
            catch (WebException) { return false; }
        }

        private void OnTimer(object sender, EventArgs e)
        {
            if (_activationSignal.WaitOne(0)) OpenApp();
            if (_exitSignal.WaitOne(0)) ExitNormally();
            if (_applyRequested && !_applying && _server != null && _server.HasExited && !_restarting)
            {
                if (String.IsNullOrEmpty(_applyFailureMessage))
                    _applyFailureMessage = "O atualizador encerrou sem confirmar a aplicação.";
                BeginApplyFailureRecovery();
                return;
            }
            if (_server != null && _server.HasExited && !_exiting && !_applying && !_applyRequested && !_restarting && !_childExitNotified)
            {
                _childExitNotified = true;
                var exitCode = -1;
                try { _server.Refresh(); if (_server.HasExited) exitCode = _server.ExitCode; } catch (InvalidOperationException) { }
                WriteLog("Node server exited unexpectedly with code " + exitCode + ".");
                _icon.ShowBalloonTip(5000, "Homie", "O servidor local foi encerrado. Consulte o registro de diagnóstico.", ToolTipIcon.Warning);
            }
        }

        private void OpenApp()
        {
            if (!_ready)
            {
                if (_server == null || _server.HasExited) RestartServer();
                return;
            }
            try { Process.Start(new ProcessStartInfo("http://" + Host + ":" + _port + "/") { UseShellExecute = true }); }
            catch (Exception ex) { WriteLog("Não foi possível abrir o navegador: " + ex.Message); }
        }

        private void RestartServer()
        {
            if (_restarting || _exiting || _applying) return;
            _restarting = true;
            _childExitNotified = false;
            ThreadPool.QueueUserWorkItem(delegate
            {
                var ready = false;
                string error = null;
                try
                {
                    if (_server != null && !_server.HasExited) StopServer();
                    if (_server != null) { _server.Dispose(); _server = null; }
                    StartServer();
                    ready = WaitUntilReady(90000);
                    if (!ready) error = "O servidor local não ficou pronto. Consulte " + _logPath;
                }
                catch (Exception ex) { error = ex.Message; }
                if (!ready)
                {
                    try { StopServer(); }
                    catch (Exception ex) { error = (error ?? "") + " " + ex.Message; }
                }
                try
                {
                    _icon.ContextMenuStrip.BeginInvoke(new MethodInvoker(delegate
                    {
                        _restarting = false;
                        _ready = ready;
                        if (ready) OpenApp();
                        else _icon.ShowBalloonTip(6000, "Homie", error ?? "Não foi possível iniciar o servidor.", ToolTipIcon.Error);
                    }));
                }
                catch (InvalidOperationException) { _restarting = false; }
            });
        }

        private void BeginApplyFailureRecovery()
        {
            if (Interlocked.Exchange(ref _applyRecoveryStarted, 1) != 0) return;
            _restarting = true;
            _ready = false;
            ThreadPool.QueueUserWorkItem(delegate
            {
                var ready = false;
                string error = null;
                try
                {
                    var failedServer = _server;
                    if (failedServer != null && !failedServer.HasExited && !failedServer.WaitForExit(15000))
                    {
                        WriteLog("Node did not exit after update apply failure; stopping the owned server process.");
                        failedServer.Kill();
                        if (!failedServer.WaitForExit(5000))
                            throw new InvalidOperationException("O servidor não encerrou após a falha da atualização.");
                    }
                    if (failedServer != null)
                    {
                        failedServer.WaitForExit();
                        WriteLog("Node server exited after failed update apply with code " + failedServer.ExitCode + ".");
                        failedServer.Dispose();
                        _server = null;
                    }
                    _protocolReady = false;
                    _ready = false;
                    _childExitNotified = false;
                    StartServer();
                    ready = WaitUntilReady(90000);
                    if (!ready) error = "O servidor reiniciado não ficou pronto. Consulte " + _logPath;
                }
                catch (Exception ex) { error = ex.Message; }

                if (!ready)
                {
                    try { StopServer(); }
                    catch (Exception ex) { error = (error ?? "") + " " + ex.Message; }
                }

                var userMessage = ready
                    ? "A atualização não foi iniciada. O servidor foi reiniciado; tente novamente ou consulte o registro."
                    : "A atualização falhou e o servidor não reiniciou. Consulte o registro de diagnóstico.";
                if (!String.IsNullOrEmpty(error)) WriteLog("Update recovery failed: " + error);
                try
                {
                    _icon.ContextMenuStrip.BeginInvoke(new MethodInvoker(delegate
                    {
                        _ready = ready;
                        _applying = false;
                        _restarting = false;
                        _applyRequested = false;
                        _applyFailureMessage = null;
                        _childExitNotified = false;
                        Interlocked.Exchange(ref _applyRecoveryStarted, 0);
                        if (ready) _timer.Start();
                        _icon.ShowBalloonTip(7000, "Homie", userMessage, ready ? ToolTipIcon.Warning : ToolTipIcon.Error);
                    }));
                }
                catch (InvalidOperationException)
                {
                    _restarting = false;
                    Interlocked.Exchange(ref _applyRecoveryStarted, 0);
                }
            });
        }

        private static string DecodeApplyFailure(string encoded)
        {
            try
            {
                var message = Encoding.UTF8.GetString(Convert.FromBase64String(encoded));
                if (message.Length > 1000) message = message.Substring(0, 1000);
                return String.IsNullOrWhiteSpace(message) ? "Falha desconhecida ao iniciar a atualização." : message;
            }
            catch (FormatException) { return "O servidor informou um erro inválido ao iniciar a atualização."; }
        }

        private void ExitNormally()
        {
            if (_exiting) return;
            _exiting = true;
            _timer.Stop();
            try { StopServer(true); }
            catch (Exception ex)
            {
                _exiting = false;
                _timer.Start();
                _icon.ShowBalloonTip(7000, "Homie", "O servidor não confirmou o encerramento. " + ex.Message, ToolTipIcon.Error);
                return;
            }
            ExitThread();
        }

        private void BeginInvokeExit()
        {
            if (IsOnUiThread())
            {
                ExitForApply();
                return;
            }
            _icon.ContextMenuStrip.BeginInvoke(new MethodInvoker(ExitForApply));
        }

        private bool IsOnUiThread()
        {
            return !_icon.ContextMenuStrip.InvokeRequired;
        }

        private void ExitForApply()
        {
            if (_exiting) return;
            if (_applyRequested && !_applying) return;
            _exiting = true;
            _timer.Stop();
            try
            {
                if (_server != null && !_server.HasExited) _server.StandardInput.Close();
            }
            catch (InvalidOperationException) { }
            ExitThread();
        }

        private void StopServer(bool requireAcknowledgement = false)
        {
            if (_server == null || _server.HasExited)
            {
                if (requireAcknowledgement && !_stopAcknowledged)
                    throw new InvalidOperationException("O servidor encerrou antes de confirmar STOPPED.");
                return;
            }
            try
            {
                _stopAcknowledged = false;
                _server.StandardInput.WriteLine(Frame + " STOP");
                _server.StandardInput.Flush();
                if (!_server.WaitForExit(15000))
                {
                    WriteLog("Graceful shutdown timed out; stopping the owned Node process.");
                    _server.Kill();
                    if (!_server.WaitForExit(5000)) throw new InvalidOperationException("O processo Node não encerrou após o pedido de parada.");
                }
                _server.WaitForExit();
                if (requireAcknowledgement && !_stopAcknowledged)
                    throw new InvalidOperationException("O servidor encerrou sem confirmar STOPPED.");
                WriteLog("Node server exited with code " + _server.ExitCode + ".");
            }
            catch (InvalidOperationException)
            {
                if (_server != null && !_server.HasExited) throw;
                if (requireAcknowledgement && !_stopAcknowledged)
                    throw new InvalidOperationException("O servidor encerrou sem confirmar STOPPED.");
            }
        }

        protected override void ExitThreadCore()
        {
            Dispose();
            base.ExitThreadCore();
        }

        public new void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _timer.Stop();
            _icon.Visible = false;
            _icon.Dispose();
            _appIcon.Dispose();
            _timer.Dispose();
            if (!_applying) StopServer();
            if (_server != null) _server.Dispose();
        }

        private void WriteLog(string value)
        {
            try
            {
                var safe = System.Text.RegularExpressions.Regex.Replace(value, "(?i)Bearer\\s+[A-Za-z0-9._~-]+", "Bearer [redacted]");
                File.AppendAllText(_logPath, DateTime.UtcNow.ToString("o") + " " + safe + Environment.NewLine, Encoding.UTF8);
            }
            catch { }
        }
    }

    private static int ReadPort(string value)
    {
        if (String.IsNullOrEmpty(value)) return DefaultPort;
        int port;
        if (!Int32.TryParse(value, out port) || port < 1024 || port > 65535)
            throw new InvalidOperationException("OURHOME_API_PORT precisa estar entre 1024 e 65535; o servidor usa apenas 127.0.0.1.");
        return port;
    }

    private static Icon CreateOurHomeIcon()
    {
        using (var bitmap = new Bitmap(32, 32))
        using (var graphics = Graphics.FromImage(bitmap))
        using (var roof = new Pen(Color.FromArgb(32, 48, 58), 3.4f))
        using (var wall = new SolidBrush(Color.FromArgb(32, 48, 58)))
        using (var door = new SolidBrush(Color.White))
        using (var background = new SolidBrush(Color.FromArgb(232, 225, 207)))
        {
            graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            graphics.Clear(Color.Transparent);
            graphics.FillEllipse(background, 1, 1, 30, 30);
            graphics.DrawLines(roof, new[] { new Point(7, 15), new Point(16, 7), new Point(25, 15) });
            graphics.FillRectangle(wall, 9, 14, 14, 12);
            graphics.FillRectangle(door, 14, 19, 5, 7);
            var handle = bitmap.GetHicon();
            try { return (Icon)Icon.FromHandle(handle).Clone(); }
            finally { DestroyIcon(handle); }
        }
    }

    private static string ResolveDatabasePath(string value, string workingDirectory)
    {
        if (String.IsNullOrWhiteSpace(value))
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OurHomeData", "ourhome.sqlite");
        if (value == ":memory:") return value;
        return Path.IsPathRooted(value) ? value : Path.GetFullPath(Path.Combine(workingDirectory, value));
    }

    private static string ResolveDataDirectory(string value, string localAppData)
    {
        if (String.IsNullOrWhiteSpace(value)) return Path.Combine(localAppData, "OurHomeData");
        if (!Path.IsPathRooted(value)) throw new InvalidOperationException("OURHOME_DATA_DIR precisa ser um caminho absoluto.");
        return Path.GetFullPath(value);
    }

    private static string JoinArguments(string[] args)
    {
        var builder = new StringBuilder();
        foreach (var arg in args) builder.Append(Quote(arg)).Append(' ');
        return builder.ToString().TrimEnd();
    }

    private static string Quote(string value)
    {
        if (value.Length == 0) return "\"\"";
        if (value.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return value;
        var result = new StringBuilder("\"");
        var slashes = 0;
        foreach (var ch in value)
        {
            if (ch == '\\') { slashes++; continue; }
            if (ch == '"') { result.Append('\\', slashes * 2 + 1).Append('"'); slashes = 0; continue; }
            result.Append('\\', slashes).Append(ch);
            slashes = 0;
        }
        result.Append('\\', slashes * 2).Append('"');
        return result.ToString();
    }
}
