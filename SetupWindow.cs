using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Icon = System.Drawing.Icon;

internal static class SetupWindow
{
    private const int ImmersiveDarkMode = 20;
    private const int WindowCornerPreference = 33;
    private const int SystemBackdropType = 38;
    private const int DesktopAcrylic = 3;

    [StructLayout(LayoutKind.Sequential)]
    private struct Margins
    {
        public int Left, Right, Top, Bottom;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref Margins margins);

    private static void ApplyBackdrop(Window window, Border backdrop)
    {
        var source = (HwndSource)PresentationSource.FromVisual(window);
        int dark = 1, round = 2, material = DesktopAcrylic;
        bool acrylic = false;
        if (source != null && Environment.OSVersion.Version.Build >= 22621)
        {
            DwmSetWindowAttribute(source.Handle, ImmersiveDarkMode, ref dark, sizeof(int));
            DwmSetWindowAttribute(source.Handle, WindowCornerPreference, ref round, sizeof(int));
            var full = new Margins { Left = -1, Right = -1, Top = -1, Bottom = -1 };
            acrylic = !SystemParameters.HighContrast &&
                DwmSetWindowAttribute(source.Handle, SystemBackdropType, ref material, sizeof(int)) == 0 &&
                DwmExtendFrameIntoClientArea(source.Handle, ref full) == 0;
            if (acrylic)
            {
                window.Background = Brushes.Transparent;
                source.CompositionTarget.BackgroundColor = Colors.Transparent;
            }
        }
        backdrop.Background = new LinearGradientBrush(
            acrylic ? Color.FromArgb(118, 66, 66, 73) : Color.FromRgb(62, 62, 69),
            acrylic ? Color.FromArgb(170, 34, 35, 40) : Color.FromRgb(36, 37, 43), 142);
    }

    internal static Window Create(string version, Func<List<BrowserProfiles.Profile>> scan,
        Func<IProgress<int>, bool, Task<bool>> install, Action<string> launch, bool websiteInstaller)
    {
        var assembly = typeof(SetupWindow).Assembly;
        Window window;
        using (Stream markup = assembly.GetManifestResourceStream("nivo.setup-window.xaml"))
            window = (Window)XamlReader.Load(markup);
        using (var icon = Icon.ExtractAssociatedIcon(assembly.Location))
        {
            if (icon != null)
            {
                var image = Imaging.CreateBitmapSourceFromHIcon(icon.Handle, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
                image.Freeze();
                window.Icon = ((Image)window.FindName("Mark")).Source = image;
            }
        }
        var backdrop = (Border)window.FindName("Backdrop");
        var dragBar = (Grid)window.FindName("DragBar");
        var close = (Button)window.FindName("WindowClose");
        var cancel = (Button)window.FindName("CancelSetup");
        var primary = (Button)window.FindName("PrimarySetup");
        var title = (TextBlock)window.FindName("SetupTitle");
        var detail = (TextBlock)window.FindName("SetupDetail");
        var import = (Border)window.FindName("ImportPanel");
        var choices = (StackPanel)window.FindName("ImportOptions");
        var source = (ComboBox)window.FindName("SourceProfile");
        var bookmarks = (CheckBox)window.FindName("ImportBookmarks");
        var history = (CheckBox)window.FindName("ImportHistory");
        var status = (TextBlock)window.FindName("ImportStatus");
        var progressPanel = (Border)window.FindName("ProgressPanel");
        var progressPhase = (TextBlock)window.FindName("ProgressPhase");
        var progressPercent = (TextBlock)window.FindName("ProgressPercent");
        var progress = (ProgressBar)window.FindName("InstallProgress");
        var ready = (Border)window.FindName("ReadyPanel");
        var installReport = (CheckBox)window.FindName("InstallReport");
        if (websiteInstaller)
        {
            installReport.Visibility = Visibility.Visible;
            window.Height += 36;
        }
        ((TextBlock)window.FindName("BuildVersion")).Text = "v" + version;

        bool installing = false;
        bool installed = false;
        bool retry = false;
        bool closed = false;
        string pendingImport = "";
        Func<string> importArguments = () =>
        {
            var profile = source.SelectedItem as BrowserProfiles.Profile;
            string types = (bookmarks.IsEnabled && bookmarks.IsChecked == true ? "b" : "") +
                (history.IsEnabled && history.IsChecked == true ? "h" : "");
            return profile == null || types.Length == 0 ? "" : "--import-profile " + profile.id + " " + types;
        };
        Action updateAction = () =>
        {
            primary.Content = installed ? (pendingImport.Length == 0 ? "Open Nivo" : "Open & import")
                : retry ? "Try again" : (importArguments().Length == 0 ? "Install Nivo" : "Install & import");
        };
        Action<int> setProgress = value =>
        {
            int percent = Math.Max(0, Math.Min(100, value));
            progress.Value = percent;
            progressPercent.Text = percent + "%";
            progressPhase.Text = percent == 0 ? "Preparing setup…" : percent >= 96 ? "Finishing setup…" : "Copying browser files…";
        };
        Action openBrowser = () =>
        {
            try { launch(pendingImport); window.Close(); }
            catch (Exception error)
            {
                detail.Text = "Could not open Nivo. " + error.Message;
                primary.Focus();
            }
        };
        window.SourceInitialized += (sender, args) => ApplyBackdrop(window, backdrop);
        dragBar.MouseLeftButtonDown += (sender, args) =>
        {
            if (!close.IsMouseOver && args.ButtonState == MouseButtonState.Pressed) window.DragMove();
        };
        window.Closing += (sender, args) => { if (installing) args.Cancel = true; };
        window.Closed += (sender, args) => { closed = true; };
        close.Click += (sender, args) => window.Close();
        cancel.Click += (sender, args) => window.Close();
        source.Items.Add("Skip import");
        source.SelectedIndex = 0;
        bookmarks.IsEnabled = history.IsEnabled = false;
        source.SelectionChanged += (sender, args) =>
        {
            var profile = source.SelectedItem as BrowserProfiles.Profile;
            choices.Visibility = profile == null ? Visibility.Collapsed : Visibility.Visible;
            bookmarks.IsEnabled = profile != null && profile.bookmarks;
            history.IsEnabled = profile != null && profile.history;
            bookmarks.IsChecked = bookmarks.IsEnabled;
            history.IsChecked = history.IsEnabled;
            updateAction();
        };
        bookmarks.Checked += (sender, args) => updateAction();
        bookmarks.Unchecked += (sender, args) => updateAction();
        history.Checked += (sender, args) => updateAction();
        history.Unchecked += (sender, args) => updateAction();
        window.Loaded += async (sender, args) =>
        {
            try
            {
                var profiles = await Task.Run(scan);
                if (closed) return;
                foreach (var profile in profiles) source.Items.Add(profile);
                status.Text = profiles.Count == 0 ? "No supported browser profiles found." : "Import is optional.";
            }
            catch { if (!closed) status.Text = "Could not list browser profiles. You can still install Nivo."; }
        };
        primary.Click += async (sender, args) =>
        {
            if (installing) return;
            if (installed) { openBrowser(); return; }

            pendingImport = importArguments();
            installing = true;
            close.IsEnabled = false;
            cancel.Visibility = primary.Visibility = Visibility.Collapsed;
            import.Visibility = Visibility.Collapsed;
            progressPanel.Visibility = Visibility.Visible;
            title.Text = "Installing Nivo";
            detail.Text = "Keep this window open while setup finishes.";
            setProgress(0);
            IProgress<int> updates = new Progress<int>(value => { if (installing) setProgress(value); });
            try
            {
                bool registered = await install(updates, websiteInstaller && installReport.IsChecked == true);
                installed = true;
                setProgress(100);
                ready.Visibility = Visibility.Visible;
                title.Text = "Nivo is ready";
                detail.Text = registered ? "Open Nivo now or find it later in the Start menu."
                    : "Open Nivo now. Windows could not complete all Start menu or Settings registration.";
                cancel.Content = "Done";
            }
            catch (Exception error)
            {
                retry = true;
                title.Text = "Setup could not finish";
                detail.Text = error.Message;
                import.Visibility = Visibility.Visible;
            }
            finally
            {
                installing = false;
                close.IsEnabled = true;
                progressPanel.Visibility = Visibility.Collapsed;
                cancel.Visibility = primary.Visibility = Visibility.Visible;
                updateAction();
                primary.Focus();
            }
            if (installed && pendingImport.Length > 0) openBrowser();
        };
        return window;
    }
}
