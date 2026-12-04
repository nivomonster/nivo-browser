using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class MemoryProbe
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Counters
    {
        public uint Size, Faults;
        public UIntPtr PeakWorking, Working, PeakPaged, Paged, PeakNonPaged, NonPaged, PageFile, PeakPageFile, PrivateBytes, PrivateResident;
        public ulong SharedCommit;
    }

    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("psapi.dll")] private static extern bool GetProcessMemoryInfo(IntPtr handle, ref Counters counters, uint size);
    [DllImport("psapi.dll")] private static extern bool EmptyWorkingSet(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(IntPtr handle, uint flags, StringBuilder name, ref uint size);

    private static bool IsNivo(IntPtr process)
    {
        var image = new StringBuilder(32768);
        uint size = (uint)image.Capacity;
        return QueryFullProcessImageName(process, 0, image, ref size) &&
            String.Equals(image.ToString(), Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Nivo.exe"), StringComparison.OrdinalIgnoreCase);
    }

    private static void Main(string[] args)
    {
        var seen = new HashSet<int>();
        ulong ram = 0, commit = 0, working = 0;
        int count = 0;
        int trimmed = 0;
        bool trim = args.Length > 0 && args[0] == "--trim";
        uint size = (uint)Marshal.SizeOf(typeof(Counters));
        foreach (string argument in args)
        {
            int pid;
            if (!Int32.TryParse(argument, out pid) || !seen.Add(pid)) continue;
            IntPtr process = OpenProcess(trim ? 0x1100U : 0x1000U, false, pid);
            if (process == IntPtr.Zero) continue;
            try
            {
                if (trim)
                {
                    if (IsNivo(process) && EmptyWorkingSet(process)) trimmed++;
                    continue;
                }
                var data = new Counters { Size = size };
                if (!GetProcessMemoryInfo(process, ref data, size)) continue;
                ram += data.PrivateResident.ToUInt64();
                commit += data.PrivateBytes.ToUInt64();
                working += data.Working.ToUInt64();
                count++;
            }
            finally { CloseHandle(process); }
        }
        Console.WriteLine(trim ? "{\"trimmed\":" + trimmed + "}" :
            "{\"resident\":" + ram + ",\"commit\":" + commit + ",\"working\":" + working + ",\"processes\":" + count + "}");
    }
}
