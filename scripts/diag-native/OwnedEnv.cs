// Diagnostic helper (not product code). Read-only Win32 environment-block reader
// for ONE process id the caller spawned, plus a parser that returns ONLY the
// requested variable names. No other variable is ever returned or logged.
// C# 5 syntax: compiled by Windows PowerShell 5.1 Add-Type.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class OwnedEnv
{
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, UIntPtr size, out UIntPtr read);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool IsWow64Process(IntPtr h, out bool wow);
    [DllImport("ntdll.dll")]
    static extern int NtQueryInformationProcess(IntPtr h, int cls, ref PBI pbi, int len, out int ret);

    [StructLayout(LayoutKind.Sequential)]
    struct PBI
    {
        public IntPtr ExitStatus; public IntPtr PebBaseAddress; public IntPtr AffinityMask;
        public IntPtr BasePriority; public IntPtr UniqueProcessId; public IntPtr InheritedFromUniqueProcessId;
    }

    // PROCESS_QUERY_INFORMATION (0x400) | PROCESS_VM_READ (0x10): read-only rights.
    const uint Access = 0x0400 | 0x0010;
    const int MaxEnvBytes = 4 * 1024 * 1024;

    static bool Read(IntPtr h, IntPtr addr, byte[] buf, string what, out string err)
    {
        UIntPtr n;
        if (!ReadProcessMemory(h, addr, buf, (UIntPtr)buf.Length, out n) || n.ToUInt64() != (ulong)buf.Length)
        {
            int e = Marshal.GetLastWin32Error();
            err = "ReadProcessMemory(" + what + ") failed: win32=" + e + " (" + new Win32Exception(e).Message + ")";
            return false;
        }
        err = null;
        return true;
    }

    // Returns the raw UTF-16 environment block of `pid`, or null with `err` set.
    // x64 layout (PEB.ProcessParameters @0x20, RTL_USER_PROCESS_PARAMETERS.Environment @0x80,
    // EnvironmentSize @0x3F0). Refuses 32-bit targets rather than guessing offsets.
    public static byte[] ReadBlock(uint pid, out string err)
    {
        IntPtr h = OpenProcess(Access, false, pid);
        if (h == IntPtr.Zero)
        {
            int e = Marshal.GetLastWin32Error();
            err = "OpenProcess(pid=" + pid + ", QUERY_INFORMATION|VM_READ) failed: win32=" + e + " (" + new Win32Exception(e).Message + ")";
            return null;
        }
        try
        {
            if (IntPtr.Size != 8) { err = "reader requires a 64-bit host"; return null; }
            bool wow;
            if (IsWow64Process(h, out wow) && wow) { err = "target is a WOW64 (32-bit) process; offsets not implemented"; return null; }
            PBI pbi = new PBI();
            int ret;
            int st = NtQueryInformationProcess(h, 0, ref pbi, Marshal.SizeOf(typeof(PBI)), out ret);
            if (st != 0) { err = "NtQueryInformationProcess failed: NTSTATUS=0x" + st.ToString("X8"); return null; }
            byte[] p8 = new byte[8];
            if (!Read(h, new IntPtr(pbi.PebBaseAddress.ToInt64() + 0x20), p8, "PEB.ProcessParameters", out err)) return null;
            long pars = BitConverter.ToInt64(p8, 0);
            if (!Read(h, new IntPtr(pars + 0x80), p8, "Params.Environment", out err)) return null;
            long env = BitConverter.ToInt64(p8, 0);
            if (!Read(h, new IntPtr(pars + 0x3F0), p8, "Params.EnvironmentSize", out err)) return null;
            long size = BitConverter.ToInt64(p8, 0);
            if (env == 0 || size <= 0 || size > MaxEnvBytes) { err = "implausible environment block (ptr/size=" + size + ")"; return null; }
            byte[] block = new byte[size];
            if (!Read(h, new IntPtr(env), block, "environment block", out err)) return null;
            err = null;
            return block;
        }
        finally { CloseHandle(h); }
    }

    // Parse a UTF-16 MULTI_SZ block and return ONLY the requested names
    // (case-insensitive). Unrequested variables are dropped here and never leave.
    public static Dictionary<string, string> Select(byte[] block, string[] names)
    {
        Dictionary<string, string> res = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        HashSet<string> want = new HashSet<string>(names, StringComparer.OrdinalIgnoreCase);
        string all = Encoding.Unicode.GetString(block);
        int i = 0;
        while (i < all.Length)
        {
            int z = all.IndexOf('\0', i);
            if (z < 0) z = all.Length;
            if (z == i) break; // empty entry == terminator
            string entry = all.Substring(i, z - i);
            i = z + 1;
            int eq = entry.IndexOf('=', 1); // index 1: skips hidden "=C:=..." style names
            if (eq > 0)
            {
                string n = entry.Substring(0, eq);
                if (want.Contains(n)) res[n] = entry.Substring(eq + 1);
            }
        }
        return res;
    }

    public static byte[] Build(string[] entries)
    {
        StringBuilder sb = new StringBuilder();
        foreach (string e in entries) { sb.Append(e); sb.Append('\0'); }
        sb.Append('\0');
        return Encoding.Unicode.GetBytes(sb.ToString());
    }
}

// Captures redirected output of the process we spawn (avoids pipe-full deadlocks).
public class OutCap
{
    public StringBuilder Out = new StringBuilder();
    public StringBuilder Err = new StringBuilder();
    readonly object gate = new object();
    public void Attach(Process p)
    {
        p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (gate) { Out.AppendLine(e.Data); } };
        p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (gate) { Err.AppendLine(e.Data); } };
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
    }
    public string OutText() { lock (gate) { return Out.ToString(); } }
    public string ErrText() { lock (gate) { return Err.ToString(); } }
}
