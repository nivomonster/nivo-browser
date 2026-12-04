using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class DesktopTest
{
    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr handle, int attribute, out int value, int size);

    private static void RecordBackdrop(string folder, Process process)
    {
        var watch = Stopwatch.StartNew();
        while (!process.HasExited && watch.ElapsedMilliseconds < 8000)
        {
            process.Refresh();
            IntPtr handle = process.MainWindowHandle;
            if (handle != IntPtr.Zero)
            {
                int material;
                int status = DwmGetWindowAttribute(handle, 38, out material, sizeof(int));
                File.WriteAllText(Path.Combine(folder, "backdrop.txt"), "DWM status " + status + ", material " + material + "\n");
                return;
            }
            Thread.Sleep(90);
        }
    }

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        using (var window = new Form { Text = "Nivo — local verification", ClientSize = new Size(360, 102),
            StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false, MinimizeBox = false })
        using (var label = new Label { Text = "Checking Nivo with a disposable profile…", Dock = DockStyle.Fill,
            TextAlign = ContentAlignment.MiddleCenter })
        {
            window.Controls.Add(label);
            window.Shown += async (sender, args) =>
            {
                string root = AppDomain.CurrentDomain.BaseDirectory;
                string folder = Path.Combine(root, "desktop-check-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(folder);
                File.WriteAllText(Path.Combine(root, "desktop-check-current.txt"), folder);
                string result = await Task.Run(() => Run(folder, root));
                label.Text = result;
                await Task.Delay(2200);
                window.Close();
            };
            Application.Run(window);
        }
    }

    private static string Run(string folder, string root)
    {
        try
        {
            File.WriteAllText(Path.Combine(folder, "Session-v2.json"),
                "{\"bookmarks\":[{\"title\":\"Legacy test bookmark\",\"url\":\"https://legacy-nivo.test/saved\"}]}");
            string staged = Path.Combine(root, "installer-test-283", "Programs", "NivoBrowser");
            bool verifyingInstaller = File.Exists(Path.Combine(staged, "resources", "app", "qa.cjs"));
            string qa = verifyingInstaller ? staged : Path.Combine(root, "qa");
            string executable = Path.Combine(qa, "Nivo.exe");
            string flags = "--enable-logging=file --log-file=\"" + Path.Combine(folder, "chromium.log") + "\"";
            var start = new ProcessStartInfo(executable, flags)
            {
                WorkingDirectory = qa, UseShellExecute = false, RedirectStandardError = true, RedirectStandardOutput = true
            };
            start.EnvironmentVariables["NIVO_TEST_FOLDER"] = folder;
#if IMPORT_ONLY
            start.EnvironmentVariables["NIVO_TEST_IMPORT_ONLY"] = "1";
#endif
#if MUSIC_ONLY
            start.EnvironmentVariables["NIVO_TEST_MUSIC_ONLY"] = "1";
#endif
            start.EnvironmentVariables["ELECTRON_ENABLE_STACK_DUMPING"] = "1";
            using (var process = Process.Start(start))
            {
                File.WriteAllText(Path.Combine(folder, "process.txt"), "Started PID " + process.Id + "\n");
                Task<string> stderr = process.StandardError.ReadToEndAsync();
                Task<string> stdout = process.StandardOutput.ReadToEndAsync();
                RecordBackdrop(folder, process);
                if (!process.WaitForExit(125000)) return "Nivo is still completing its test.";
                File.AppendAllText(Path.Combine(folder, "process.txt"), "Exit " + process.ExitCode + "\n");
                if (stderr.Wait(2000)) File.WriteAllText(Path.Combine(folder, "stderr.txt"), stderr.Result);
                if (stdout.Wait(2000)) File.WriteAllText(Path.Combine(folder, "stdout.txt"), stdout.Result);
            }
            return "Nivo test finished.";
        }
        catch (Exception error)
        {
            File.WriteAllText(Path.Combine(folder, "runner-error.txt"), error.ToString());
            return "Nivo could not start the test.";
        }
    }
}
