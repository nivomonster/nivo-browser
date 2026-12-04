using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal static class BrowserProfiles
{
    internal sealed class Profile
    {
        public string id { get; set; }
        public string browser { get; set; }
        public string name { get; set; }
        public string path { get; set; }
        public string format { get; set; }
        public bool bookmarks { get; set; }
        public bool history { get; set; }
        public override string ToString() { return browser + " \u2014 " + name; }
    }

    internal static List<Profile> Scan()
    {
        return Scan(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData));
    }

    internal static List<Profile> Scan(string local, string roaming)
    {
        var profiles = new List<Profile>();
        if (Path.IsPathRooted(local))
        {
            Chromium(profiles, "Google Chrome", Path.Combine(local, @"Google\Chrome\User Data"), false);
            Chromium(profiles, "Brave", Path.Combine(local, @"BraveSoftware\Brave-Browser\User Data"), false);
            Chromium(profiles, "Microsoft Edge", Path.Combine(local, @"Microsoft\Edge\User Data"), false);
            Chromium(profiles, "Vivaldi", Path.Combine(local, @"Vivaldi\User Data"), false);
            Chromium(profiles, "Chromium", Path.Combine(local, @"Chromium\User Data"), false);
        }
        if (Path.IsPathRooted(roaming))
        {
            Chromium(profiles, "Opera", Path.Combine(roaming, @"Opera Software\Opera Stable"), true);
            Chromium(profiles, "Opera GX", Path.Combine(roaming, @"Opera Software\Opera GX Stable"), true);
            Firefox(profiles, Path.Combine(roaming, @"Mozilla\Firefox"));
        }
        var result = profiles.Take(180).ToList();
        foreach (var group in result.GroupBy(profile => profile.browser + "\n" + profile.name, StringComparer.OrdinalIgnoreCase))
            if (group.Count() > 1)
                foreach (var profile in group)
                    profile.name = new string(profile.name.Take(49).ToArray()) + " (" +
                        new string(Path.GetFileName(profile.path).Where(character => Char.IsLetterOrDigit(character) || character == ' ' || character == '-').Take(24).ToArray()) + ")";
        return result;
    }

    private static bool Ordinary(string filename, bool directory)
    {
        try
        {
            var attributes = File.GetAttributes(filename);
            return (attributes & FileAttributes.ReparsePoint) == 0 && ((attributes & FileAttributes.Directory) != 0) == directory;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
        catch (ArgumentException) { return false; }
    }

    private static string SmallText(string file, int limit)
    {
        if (!Ordinary(file, false)) return null;
        try
        {
            using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var input = new StreamReader(stream, Encoding.UTF8, true))
            {
                if (stream.Length > limit) return null;
                var data = new char[limit + 1];
                int count = input.ReadBlock(data, 0, data.Length);
                return count > limit ? null : new string(data, 0, count);
            }
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static IDictionary<string, object> ObjectAt(IDictionary<string, object> data, string name)
    {
        object value;
        return data != null && data.TryGetValue(name, out value) ? value as IDictionary<string, object> : null;
    }

    private static string[] Subdirectories(string folder)
    {
        if (!Ordinary(folder, true)) return new string[0];
        try { return Directory.EnumerateDirectories(folder).Take(100).ToArray(); }
        catch (IOException) { return new string[0]; }
        catch (UnauthorizedAccessException) { return new string[0]; }
    }

    private static void Chromium(List<Profile> profiles, string browser, string root, bool includeRoot)
    {
        if (!Ordinary(root, true)) return;
        IDictionary<string, object> cache = null;
        string metadata = SmallText(Path.Combine(root, "Local State"), 2 * 1024 * 1024);
        if (metadata != null)
        {
            try
            {
                var reader = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024, RecursionLimit = 32 };
                var state = reader.DeserializeObject(metadata) as IDictionary<string, object>;
                cache = ObjectAt(ObjectAt(state, "profile"), "info_cache");
            }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
        }
        var folders = Subdirectories(root).Where(folder =>
        {
            string key = Path.GetFileName(folder);
            return key == "Default" || key.StartsWith("Profile ", StringComparison.Ordinal) || ObjectAt(cache, key) != null;
        }).OrderBy(folder => folder, StringComparer.OrdinalIgnoreCase);
        if (includeRoot) Add(profiles, browser, "Default", root, false);
        foreach (string folder in folders)
        {
            string key = Path.GetFileName(folder);
            var info = ObjectAt(cache, key);
            object name;
            Add(profiles, browser, info != null && info.TryGetValue("name", out name) ? name as string ?? key : key, folder, false);
        }
    }

    private static void Firefox(List<Profile> profiles, string root)
    {
        if (!Ordinary(root, true)) return;
        var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        string contents = SmallText(Path.Combine(root, "profiles.ini"), 128 * 1024);
        if (contents != null)
        {
            string[] sections = contents.Replace("\r", "").Split('\n');
            string name = null;
            string relative = null;
            bool profile = false;
            foreach (string line in sections.Concat(new[] { "[End]" }))
            {
                if (line.StartsWith("[", StringComparison.Ordinal))
                {
                    if (profile && !String.IsNullOrWhiteSpace(relative))
                    {
                        var parts = relative.Replace('\\', '/').Split('/');
                        if (parts.Length == 2 && parts[0].Equals("Profiles", StringComparison.OrdinalIgnoreCase) &&
                            parts[1] != "." && parts[1] != ".." && parts[1].IndexOfAny(Path.GetInvalidFileNameChars()) < 0)
                            names[parts[1]] = name;
                    }
                    profile = line.StartsWith("[Profile", StringComparison.Ordinal);
                    name = relative = null;
                }
                else if (profile && line.StartsWith("Name=", StringComparison.Ordinal)) name = line.Substring(5).Trim();
                else if (profile && line.StartsWith("Path=", StringComparison.Ordinal)) relative = line.Substring(5).Trim();
            }
        }
        foreach (string folder in Subdirectories(Path.Combine(root, "Profiles")).OrderBy(item => item, StringComparer.OrdinalIgnoreCase))
        {
            string key = Path.GetFileName(folder);
            string name;
            if (!names.TryGetValue(key, out name) || String.IsNullOrWhiteSpace(name))
            {
                int separator = key.IndexOf('.');
                name = separator < 0 ? key : key.Substring(separator + 1);
            }
            Add(profiles, "Firefox", name, folder, true);
        }
    }

    private static void Add(List<Profile> profiles, string browser, string name, string directory, bool firefox)
    {
        if (!Ordinary(directory, true)) return;
        bool history = Ordinary(Path.Combine(directory, firefox ? "places.sqlite" : "History"), false);
        bool bookmarks = firefox ? history : Ordinary(Path.Combine(directory, "Bookmarks"), false);
        if (!history && !bookmarks) return;
        string full = Path.GetFullPath(directory);
        string id;
        using (var hash = SHA256.Create())
            id = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(browser + "\n" + full.ToUpperInvariant()))).Replace("-", "").ToLowerInvariant();
        string label = new string((name ?? "").Where(charValue => !Char.IsControl(charValue) && Char.GetUnicodeCategory(charValue) != UnicodeCategory.Format)
            .Take(72).ToArray()).Trim();
        profiles.Add(new Profile { id = id, browser = browser, name = label.Length > 0 ? label : Path.GetFileName(full),
            path = full, format = firefox ? "firefox" : "chromium", history = history, bookmarks = bookmarks });
    }

#if PROFILE_LIST
    private static void Main(string[] arguments)
    {
        if (arguments.Length != 1 || arguments[0] != "--list") return;
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.Write(new JavaScriptSerializer().Serialize(Scan()));
    }
#endif
}
