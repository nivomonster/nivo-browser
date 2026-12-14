using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyProduct("Nivo Browser")]

internal static class Setup
{
    private const string Version = SetupBuildVersion.Value;
    private const string Marker = ".nivo-install";
#if WEBSITE_INSTALLER
    private const bool WebsiteInstaller = true;
#else
    private const bool WebsiteInstaller = false;
#endif
    private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NivoBrowser";
    private static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    private static readonly string Installation = Path.Combine(Local, "Programs", "NivoBrowser");
    private static readonly string Profile = Path.Combine(Local, "Nivo Browser");
    private static readonly string Shortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Nivo.lnk");

    [DllImport("shell32.dll")] private static extern void SHChangeNotify(uint events, uint flags, IntPtr first, IntPtr second);

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLink
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int capacity, IntPtr data, uint flags);
        void GetIdList(out IntPtr list);
        void SetIdList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder description, int capacity);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string description);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder directory, int capacity);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string directory);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder arguments, int capacity);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string arguments);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCommand(out int command);
        void SetShowCommand(int command);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int capacity, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string file, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint flags);
        void Resolve(IntPtr hwnd, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    [STAThread]
    private static void Main(string[] args)
    {
#if !UNINSTALL
        if (args.Length == 2 && args[0] == "--apply-update")
        {
            Environment.ExitCode = ApplyUpdate(args[1]) ? 0 : 1;
            return;
        }
#endif
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool unique;
        using (var installer = new Mutex(true, @"Local\Nivo.Browser.Setup", out unique))
        {
            if (!unique)
            {
                MessageBox.Show("Another Nivo setup window is already open.", "Nivo", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
#if UNINSTALL
            RemoveBrowser();
#else
            if (!Environment.Is64BitOperatingSystem)
            {
                MessageBox.Show("Nivo requires 64-bit Windows.", "Nivo Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            try
            {
                var ui = new System.Windows.Application();
                var window = SetupWindow.Create(SetupBuildVersion.Display, BrowserProfiles.Scan, Install, Launch, WebsiteInstaller);
                ui.Run(window);
            }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, "Could not open Nivo Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
#endif
        }
    }

#if !UNINSTALL
    private static bool ApplyUpdate(string parentPid)
    {
        int pid;
        if (!Environment.Is64BitOperatingSystem || !Int32.TryParse(parentPid, out pid) || pid <= 0) return false;
        try
        {
            Process browser = null;
            try { browser = Process.GetProcessById(pid); }
            catch (ArgumentException) { /* The browser may have exited already. */ }
            using (browser)
            {
                if (browser != null && !browser.HasExited)
                {
                    string executable = Path.Combine(Installation, "Nivo.exe");
                    if (!String.Equals(browser.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase) ||
                        !browser.WaitForExit(20000)) return false;
                }
            }
            bool unique;
            using (var installer = new Mutex(true, @"Local\Nivo.Browser.Setup", out unique))
            {
                if (!unique || !InstallUpdateInto(Installation)) return false;
                RegisterBrowser();
            }
            return true;
        }
        catch (Exception) { return false; }
    }

    private static bool InstallUpdateInto(string destination)
    {
        if (!InstalledByNivo(destination)) return false;
        var marker = new FileInfo(Path.Combine(destination, Marker));
        if ((marker.Attributes & FileAttributes.ReparsePoint) != 0 || marker.Length > 32) return false;
        System.Version installed;
        if (!System.Version.TryParse(File.ReadAllText(marker.FullName), out installed) ||
            installed >= new System.Version(Version)) return false;
        InstallInto(destination, null);
        return true;
    }

    private static async Task<bool> Install(IProgress<int> progress, bool sendCount)
    {
        bool firstInstall = !InstalledByNivo(Installation);
        await Task.Run(() => InstallInto(Installation, progress.Report));
        try { RegisterBrowser(); }
        catch (COMException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
        catch (System.Security.SecurityException) { return false; }
        catch (IOException) { return false; }
#if WEBSITE_INSTALLER
        if (sendCount && firstInstall) await Task.Run((Action)ReportInstall);
#endif
        return true;
    }

#if WEBSITE_INSTALLER
    private static void ReportInstall()
    {
        try
        {
            var request = (System.Net.HttpWebRequest)System.Net.WebRequest.Create("https://nivo.monster/install-report");
            request.Method = "POST";
            request.ContentLength = 0;
            request.AllowAutoRedirect = false;
            request.Timeout = 2500;
            request.Headers["X-Nivo-Installer"] = Version;
            using (request.GetResponse()) { }
        }
        catch (System.Net.WebException) { }
    }
#endif

    private static void Launch(string arguments)
    {
        using (Process.Start(new ProcessStartInfo(Path.Combine(Installation, "Nivo.exe"), arguments)
            { WorkingDirectory = Installation, UseShellExecute = false })) { }
    }
#endif

    private static void CheckClosed(string folder)
    {
        string binary = Path.GetFullPath(Path.Combine(folder, "Nivo.exe"));
        foreach (Process process in Process.GetProcessesByName("Nivo"))
        {
            using (process)
            {
                string executable;
                try { executable = process.MainModule.FileName; }
                catch (System.ComponentModel.Win32Exception) { continue; }
                catch (InvalidOperationException) { continue; }
                if (String.Equals(executable, binary, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Close Nivo, then run setup again.");
            }
        }
    }

    private static Stream Resource(string name)
    {
        Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (resource == null) throw new InvalidDataException("Setup is missing part of its installation package.");
        return resource;
    }

    private static bool InstalledByNivo(string folder)
    {
        return Directory.Exists(folder) && (File.GetAttributes(folder) & FileAttributes.ReparsePoint) == 0 &&
            File.Exists(Path.Combine(folder, Marker)) && File.Exists(Path.Combine(folder, "Nivo.exe"));
    }

    private static void InstallInto(string destination, Action<int> report)
    {
        destination = Path.GetFullPath(destination);
        CheckClosed(destination);
        if (Directory.Exists(destination) && !InstalledByNivo(destination))
            throw new InvalidOperationException("The Nivo program folder already contains a different installation.");

        string parent = Path.GetDirectoryName(destination);
        Directory.CreateDirectory(parent);
        string stage = Path.Combine(parent, ".nivo-stage-" + Guid.NewGuid().ToString("N"));
        string backup = Path.Combine(parent, ".nivo-previous-" + Guid.NewGuid().ToString("N"));
        bool backedUp = false;
        Directory.CreateDirectory(stage);
        try
        {
            string prefix = stage + Path.DirectorySeparatorChar;
            using (Stream data = Resource("nivo.payload.zip"))
            using (var archive = new ZipArchive(data, ZipArchiveMode.Read))
            {
                long total = 0;
                foreach (ZipArchiveEntry entry in archive.Entries) total += entry.Length;
                long written = 0;
                int lastReport = -1;
                byte[] buffer = new byte[128 * 1024];
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string target = Path.GetFullPath(Path.Combine(stage, entry.FullName));
                    if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Setup contains an invalid file path.");
                    if (String.IsNullOrEmpty(entry.Name)) { Directory.CreateDirectory(target); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (Stream source = entry.Open())
                    using (var file = new FileStream(target, FileMode.CreateNew, FileAccess.Write))
                    {
                        int count;
                        while ((count = source.Read(buffer, 0, buffer.Length)) != 0)
                        {
                            file.Write(buffer, 0, count);
                            written += count;
                            int percent = (int)(written * 96 / Math.Max(1, total));
                            if (report != null && percent != lastReport) { lastReport = percent; report(percent); }
                        }
                    }
                }
            }

            foreach (string file in new[] { "Nivo.exe", "NivoProfiles.exe", "MemoryProbe.exe", "resources.pak", "icudtl.dat", @"locales\en-US.pak",
                @"resources\app\main.cjs", @"resources\app\search.cjs", @"resources\app\local-answer.cjs",
                @"resources\app\destinations.cjs", @"resources\app\quick-answer.cjs",
                @"resources\app\viewport.cjs", @"resources\app\music-shield.cjs", @"resources\ai\NivoAnswer.exe",
                @"resources\app\tools.html", @"resources\app\tools-ui.cjs", @"resources\app\tools.css",
                @"resources\app\security.cjs", @"resources\app\private-store.cjs", @"resources\app\login-preload.cjs",
                @"resources\app\migration.cjs", @"resources\app\downloads.cjs", @"resources\app\browser-tools.cjs",
                @"resources\app\updates.cjs", @"resources\app\update-key.pem",
                @"resources\app\price-answer.cjs", @"resources\app\instant-answer.cjs",
                @"resources\app\filters.bin", @"resources\app\youtube.ico", @"resources\ai\llama.dll", @"resources\ai\qwen3-0.6b-q3.gguf" })
                if (!File.Exists(Path.Combine(stage, file))) throw new InvalidDataException("The Nivo program package is incomplete.");
            File.WriteAllText(Path.Combine(stage, Marker), Version);

            CheckClosed(destination);
            if (Directory.Exists(destination)) { Directory.Move(destination, backup); backedUp = true; }
            try { Directory.Move(stage, destination); }
            catch
            {
                if (backedUp && !Directory.Exists(destination)) { Directory.Move(backup, destination); backedUp = false; }
                throw;
            }
            if (backedUp) Cleanup(backup);
            if (report != null) report(99);
        }
        finally { Cleanup(stage); }
    }

    private static void Cleanup(string folder)
    {
        if (!Directory.Exists(folder) || (File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0) return;
        try { Directory.Delete(folder, true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static void RegisterBrowser()
    {
        string binary = Path.Combine(Installation, "Nivo.exe");
        string icon = Path.Combine(Installation, "Nivo.ico");
        string remove = Path.Combine(Profile, "Uninstall-Nivo.exe");
        Directory.CreateDirectory(Profile);
        using (Stream data = Resource("nivo.uninstall.exe"))
        using (var writer = new FileStream(remove, FileMode.Create, FileAccess.Write)) data.CopyTo(writer);

        CreateShortcut(Shortcut, binary, icon);

        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            key.SetValue("DisplayName", "Nivo Browser");
            key.SetValue("DisplayVersion", SetupBuildVersion.Display);
            key.SetValue("Publisher", "Nivo");
            key.SetValue("InstallLocation", Installation);
            key.SetValue("DisplayIcon", icon);
            key.SetValue("UninstallString", "\"" + remove + "\"");
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }
        using (RegistryKey capability = Registry.CurrentUser.CreateSubKey(@"Software\Nivo\Browser\Capabilities"))
        {
            capability.SetValue("ApplicationName", "Nivo");
            capability.SetValue("ApplicationDescription", "Nivo Browser for Windows");
            capability.SetValue("ApplicationIcon", icon);
            using (RegistryKey urls = capability.CreateSubKey("URLAssociations"))
            {
                urls.SetValue("http", "Nivo.Browser.URL");
                urls.SetValue("https", "Nivo.Browser.URL");
            }
        }
        using (RegistryKey registered = Registry.CurrentUser.CreateSubKey(@"Software\RegisteredApplications"))
            registered.SetValue("Nivo", @"Software\Nivo\Browser\Capabilities");
        using (RegistryKey scheme = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Nivo.Browser.URL"))
        {
            scheme.SetValue("", "Nivo web link");
            scheme.SetValue("URL Protocol", "");
            using (RegistryKey open = scheme.CreateSubKey(@"shell\open\command"))
                open.SetValue("", "\"" + binary + "\" --url \"%1\"");
        }
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }

    private static void CreateShortcut(string location, string binary, string icon)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(location));
        var shortcut = (IShellLink)new ShellLink();
        try
        {
            shortcut.SetPath(binary);
            shortcut.SetWorkingDirectory(Path.GetDirectoryName(binary));
            shortcut.SetIconLocation(icon, 0);
            shortcut.SetDescription("Nivo Browser");
            ((IPersistFile)shortcut).Save(location, true);
        }
        finally { Marshal.FinalReleaseComObject(shortcut); }
    }

    private static void RemoveBrowser()
    {
        try
        {
            CheckClosed(Installation);
            if (!InstalledByNivo(Installation)) throw new InvalidOperationException("Nivo could not find its program folder.");
            if (MessageBox.Show("Remove Nivo Browser? Your browsing profile will stay on this computer.", "Uninstall Nivo",
                MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            Directory.Delete(Installation, true);
            File.Delete(Shortcut);
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
            Registry.CurrentUser.DeleteSubKeyTree(@"Software\Nivo\Browser\Capabilities", false);
            Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\Nivo.Browser.URL", false);
            using (RegistryKey registered = Registry.CurrentUser.OpenSubKey(@"Software\RegisteredApplications", writable: true))
                if (registered != null) registered.DeleteValue("Nivo", false);
            SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
            MessageBox.Show("Nivo was removed.", "Uninstall Nivo", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        catch (Exception error) { MessageBox.Show(error.Message, "Uninstall Nivo", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }
}
