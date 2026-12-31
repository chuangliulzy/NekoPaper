using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace TavernGeminiDesktop
{
    internal static class NativeMethods
    {
        // Window styles & offsets
        public const int GWL_STYLE = -16;
        public const int GWL_EXSTYLE = -20;
        public const uint WS_THICKFRAME = 0x00040000;
        public const uint WS_MAXIMIZEBOX = 0x00010000;
        public const uint WS_EX_TOOLWINDOW = 0x00000080;
        public const uint WS_EX_TOPMOST = 0x00000008;
        public const uint WS_EX_NOACTIVATE = 0x08000000;

        // ShowWindow commands
        public const int SW_HIDE = 0;
        public const int SW_SHOWNORMAL = 1;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_SHOWMINNOACTIVE = 7;
        public const int SW_RESTORE = 9;

        // GetWindow commands
        public const uint GW_HWNDPREV = 3;

        // SetWindowPos flags
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_FRAMECHANGED = 0x0020;
        public const uint SWP_SHOWWINDOW = 0x0040;
        public const uint SWP_HIDEWINDOW = 0x0080;
        public const uint SWP_NOOWNERZORDER = 0x0200;
        public const uint SWP_ASYNCWINDOWPOS = 0x4000;

        public static readonly IntPtr HWND_TOP = new IntPtr(0);
        public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
        public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        // DWM attributes
        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_CLOAKED = 14;

        // Monitor flags
        public const uint MONITOR_DEFAULTTONEAREST = 2;

        // WinEvent constants
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint EVENT_SYSTEM_MOVESIZESTART = 0x000A;
        public const uint EVENT_SYSTEM_MOVESIZEEND = 0x000B;
        public const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
        public const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
        public const uint EVENT_OBJECT_DESTROY = 0x8001;
        public const uint EVENT_OBJECT_HIDE = 0x8003;
        public const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
        public const uint EVENT_OBJECT_CLOAKED = 0x8017;
        public const uint EVENT_OBJECT_UNCLOAKED = 0x8018;

        // DPI awareness contexts
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE = new IntPtr(-3);

        // SendInput constants
        public const uint INPUT_MOUSE = 0;
        public const uint INPUT_KEYBOARD = 1;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP = 0x0004;
        public const ushort VK_CONTROL = 0x11;
        public const ushort VK_RETURN = 0x0D;
        public const ushort VK_V = 0x56;

        // Window messages for silent background input (no SetForegroundWindow, no Z-order change)
        public const uint WM_ACTIVATE = 0x0006;
        public const uint WM_SETFOCUS = 0x0007;
        public const uint WM_KILLFOCUS = 0x0008;
        public const uint WM_NCACTIVATE = 0x0086;
        public const uint WM_KEYDOWN = 0x0100;
        public const uint WM_KEYUP = 0x0101;
        public const uint WM_CHAR = 0x0102;
        public const uint WM_MOUSEMOVE = 0x0200;
        public const uint WM_LBUTTONDOWN = 0x0201;
        public const uint WM_LBUTTONUP = 0x0202;
        public const int WA_INACTIVE = 0;
        public const int WA_ACTIVE = 1;
        public const int MK_LBUTTON = 0x0001;

        // Clipboard constants
        public const uint CF_UNICODETEXT = 13;
        public const uint GMEM_MOVEABLE = 0x0002;
        public const uint GMEM_ZEROINIT = 0x0040;

        // SHQueryUserNotificationState
        public const int QUNS_BUSY = 2;
        public const int QUNS_RUNNING_D3D_FULL_SCREEN = 3;
        public const int QUNS_PRESENTATION_MODE = 4;

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        public delegate void WinEventDelegate(
            IntPtr hWinEventHook,
            uint eventType,
            IntPtr hwnd,
            int idObject,
            int idChild,
            uint dwEventThread,
            uint dwmsEventTime);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;

            public int Width
            {
                get { return Right - Left; }
            }

            public int Height
            {
                get { return Bottom - Top; }
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct WINDOWPLACEMENT
        {
            public int length;
            public int flags;
            public int showCmd;
            public POINT ptMinPosition;
            public POINT ptMaxPosition;
            public RECT rcNormalPosition;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool EnableWindow(IntPtr hWnd, bool bEnable);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr SetFocus(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
        private static extern IntPtr GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        public static long GetWindowLongAuto(IntPtr hWnd, int nIndex)
        {
            if (IntPtr.Size == 8)
            {
                return GetWindowLongPtr64(hWnd, nIndex).ToInt64();
            }
            return GetWindowLong32(hWnd, nIndex).ToInt64();
        }

        [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
        private static extern IntPtr SetWindowLong32(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        public static long SetWindowLongAuto(IntPtr hWnd, int nIndex, long dwNewLong)
        {
            if (IntPtr.Size == 8)
            {
                return SetWindowLongPtr64(hWnd, nIndex, new IntPtr(dwNewLong)).ToInt64();
            }
            return SetWindowLong32(hWnd, nIndex, new IntPtr(dwNewLong)).ToInt64();
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern uint MapVirtualKeyW(uint uCode, uint uMapType);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(
            uint eventMin,
            uint eventMax,
            IntPtr hmodWinEventProc,
            WinEventDelegate lpfnWinEventProc,
            uint idProcess,
            uint idThread,
            uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [DllImport("user32.dll")]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        public static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool OpenClipboard(IntPtr hWndNewOwner);

        [DllImport("user32.dll")]
        public static extern bool CloseClipboard();

        [DllImport("user32.dll")]
        public static extern bool EmptyClipboard();

        [DllImport("user32.dll")]
        public static extern IntPtr GetClipboardData(uint uFormat);

        [DllImport("user32.dll")]
        public static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);

        [DllImport("user32.dll")]
        public static extern uint EnumClipboardFormats(uint format);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern uint RegisterClipboardFormat(string lpszFormat);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClipboardFormatName(uint format, StringBuilder lpszFormatName, int cchMaxCount);

        [DllImport("user32.dll")]
        public static extern uint GetClipboardSequenceNumber();

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("kernel32.dll")]
        public static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GlobalLock(IntPtr hMem);

        [DllImport("kernel32.dll")]
        public static extern bool GlobalUnlock(IntPtr hMem);

        [DllImport("kernel32.dll")]
        public static extern UIntPtr GlobalSize(IntPtr hMem);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GlobalFree(IntPtr hMem);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("shell32.dll")]
        public static extern int SHQueryUserNotificationState(out int pquns);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("a5cd92ff-29be-454c-8d04-d82879fb3f1b")]
    internal interface IVirtualDesktopManager
    {
        [PreserveSig]
        int IsWindowOnCurrentVirtualDesktop(IntPtr topLevelWindow, [MarshalAs(UnmanagedType.Bool)] out bool onCurrentDesktop);

        [PreserveSig]
        int GetWindowDesktopId(IntPtr topLevelWindow, out Guid desktopId);

        [PreserveSig]
        int MoveWindowToDesktop(IntPtr topLevelWindow, [In] ref Guid desktopId);
    }

    [ComImport]
    [Guid("aa509086-5ca9-4c25-8f95-589d3c07b48a")]
    internal class VirtualDesktopManagerClass
    {
    }

    internal static class JsonHelper
    {
        private static readonly object LockObj = new object();

        public static JavaScriptSerializer CreateSerializer()
        {
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = int.MaxValue;
            serializer.RecursionLimit = 64;
            return serializer;
        }

        public static string Serialize(object obj)
        {
            return CreateSerializer().Serialize(obj);
        }

        public static Dictionary<string, object> DeserializeDict(string json)
        {
            object parsed = CreateSerializer().DeserializeObject(json);
            return parsed as Dictionary<string, object>;
        }

        public static void Emit(object payload)
        {
            string line = Serialize(payload);
            lock (LockObj)
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
        }

        public static string GetString(Dictionary<string, object> dict, string key, string fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null)
            {
                return fallback;
            }
            return Convert.ToString(dict[key]);
        }

        public static bool GetBool(Dictionary<string, object> dict, string key, bool fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null)
            {
                return fallback;
            }
            object val = dict[key];
            if (val is bool)
            {
                return (bool)val;
            }
            bool parsed;
            if (bool.TryParse(Convert.ToString(val), out parsed))
            {
                return parsed;
            }
            return fallback;
        }

        public static int GetInt(Dictionary<string, object> dict, string key, int fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null)
            {
                return fallback;
            }
            int parsed;
            if (int.TryParse(Convert.ToString(dict[key]), out parsed))
            {
                return parsed;
            }
            return fallback;
        }

        public static IntPtr GetHwnd(Dictionary<string, object> dict, string key)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null)
            {
                return IntPtr.Zero;
            }
            object val = dict[key];
            if (val is int)
            {
                return new IntPtr((int)val);
            }
            if (val is long)
            {
                return new IntPtr((long)val);
            }
            string s = Convert.ToString(val).Trim();
            if (string.IsNullOrEmpty(s))
            {
                return IntPtr.Zero;
            }
            if (s.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            {
                long hexVal;
                if (long.TryParse(s.Substring(2), System.Globalization.NumberStyles.HexNumber, null, out hexVal))
                {
                    return new IntPtr(hexVal);
                }
            }
            long decVal;
            if (long.TryParse(s, out decVal))
            {
                return new IntPtr(decVal);
            }
            return IntPtr.Zero;
        }

        public static List<string> ToStringList(object obj)
        {
            List<string> result = new List<string>();
            if (obj == null)
            {
                return result;
            }
            object[] arr = obj as object[];
            if (arr != null)
            {
                for (int i = 0; i < arr.Length; i++)
                {
                    if (arr[i] != null)
                    {
                        string s = Convert.ToString(arr[i]).Trim();
                        if (s.Length > 0)
                        {
                            result.Add(s);
                        }
                    }
                }
                return result;
            }
            System.Collections.ArrayList list = obj as System.Collections.ArrayList;
            if (list != null)
            {
                for (int i = 0; i < list.Count; i++)
                {
                    if (list[i] != null)
                    {
                        string s = Convert.ToString(list[i]).Trim();
                        if (s.Length > 0)
                        {
                            result.Add(s);
                        }
                    }
                }
            }
            return result;
        }
    }

    internal sealed class SelectorConfig
    {
        public int MaxNodes;
        public int MaxDepth;
        public int MatchTimeoutMs;
        public List<string> InputLabels;
        public List<string> SendLabels;
        public List<string> StopLabels;
        public List<string> CopyLabels;
        public List<string> NewChatLabels;
        public List<string> InputIds;
        public List<string> SendIds;
        public List<string> StopIds;
        public List<string> CopyIds;
        public List<string> NewChatIds;
        public List<string> ProcessHints;
        public List<string> BrowserProcesses;
        public string SourcePath;
        public DateTime LastWriteUtc;

        public SelectorConfig()
        {
            MaxNodes = 2500;
            MaxDepth = 24;
            MatchTimeoutMs = 2500;
            InputLabels = new List<string>(new string[] {
                "Ask Gemini", "Enter a prompt", "Enter a prompt here", "Type a message", "Message Gemini", "Ask anything", "Prompt",
                "向 Gemini 提问", "向 Gemini 提問", "输入提示词", "輸入提示詞", "在此输入提示", "在此輸入提示", "请输入消息", "請輸入訊息", "提问", "提問"
            });
            SendLabels = new List<string>(new string[] {
                "Send message", "Submit", "Send",
                "发送消息", "傳送訊息", "发送", "傳送", "提交"
            });
            StopLabels = new List<string>(new string[] {
                "Stop generating", "Stop response", "Stop streaming", "Stop",
                "停止生成", "停止回答", "停止回覆", "停止回复", "停止"
            });
            CopyLabels = new List<string>(new string[] {
                "Copy response", "Copy message", "Copy",
                "复制回答", "複製回覆", "复制回复", "复制内容", "複製內容", "复制", "複製"
            });
            NewChatLabels = new List<string>(new string[] {
                "New chat", "Start new chat", "New conversation",
                "新建对话", "新建對話", "发起新对话", "發起新對話", "新对话", "新對話", "新聊天"
            });
            InputIds = new List<string>();
            SendIds = new List<string>();
            StopIds = new List<string>();
            CopyIds = new List<string>();
            NewChatIds = new List<string>();
            ProcessHints = new List<string>(new string[] { "gemini", "google gemini" });
            BrowserProcesses = new List<string>(new string[] { "chrome", "msedge" });
            SourcePath = "built-in";
            LastWriteUtc = DateTime.MinValue;
        }
    }

    internal sealed class SelectorStore
    {
        private readonly object _lock = new object();
        private readonly string _configuredPath;
        private SelectorConfig _current;

        public SelectorStore(string explicitPath)
        {
            _configuredPath = ResolvePath(explicitPath);
            _current = new SelectorConfig();
            ReloadIfNeeded(true);
        }

        private static string ResolvePath(string explicitPath)
        {
            if (!string.IsNullOrEmpty(explicitPath))
            {
                return Path.GetFullPath(explicitPath);
            }
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[] {
                Path.Combine(exeDir, "selectors.json"),
                Path.Combine(exeDir, "selectors.default.json"),
                Path.Combine(exeDir, "..\\native\\selectors.default.json")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                string full = Path.GetFullPath(candidates[i]);
                if (File.Exists(full))
                {
                    return full;
                }
            }
            return null;
        }

        public SelectorConfig GetConfig()
        {
            lock (_lock)
            {
                ReloadIfNeededLocked(false);
                return _current;
            }
        }

        public Dictionary<string, object> ForceReload()
        {
            lock (_lock)
            {
                bool reloaded = ReloadIfNeededLocked(true);
                Dictionary<string, object> res = new Dictionary<string, object>();
                res.Add("reloaded", reloaded);
                res.Add("sourcePath", _current.SourcePath);
                res.Add("inputCount", _current.InputLabels.Count);
                res.Add("sendCount", _current.SendLabels.Count);
                res.Add("stopCount", _current.StopLabels.Count);
                res.Add("copyCount", _current.CopyLabels.Count);
                res.Add("newChatCount", _current.NewChatLabels.Count);
                return res;
            }
        }

        public void ReloadIfNeeded(bool force)
        {
            lock (_lock)
            {
                ReloadIfNeededLocked(force);
            }
        }

        private bool ReloadIfNeededLocked(bool force)
        {
            if (string.IsNullOrEmpty(_configuredPath) || !File.Exists(_configuredPath))
            {
                return false;
            }
            DateTime writeUtc;
            try
            {
                writeUtc = File.GetLastWriteTimeUtc(_configuredPath);
            }
            catch
            {
                return false;
            }
            if (!force && writeUtc == _current.LastWriteUtc)
            {
                return false;
            }
            try
            {
                string json = File.ReadAllText(_configuredPath, Encoding.UTF8);
                Dictionary<string, object> dict = JsonHelper.DeserializeDict(json);
                if (dict == null)
                {
                    return false;
                }
                SelectorConfig cfg = new SelectorConfig();
                cfg.MaxNodes = Math.Max(200, Math.Min(15000, JsonHelper.GetInt(dict, "maxNodes", cfg.MaxNodes)));
                cfg.MaxDepth = Math.Max(5, Math.Min(64, JsonHelper.GetInt(dict, "maxDepth", cfg.MaxDepth)));
                cfg.MatchTimeoutMs = Math.Max(300, Math.Min(15000, JsonHelper.GetInt(dict, "matchTimeoutMs", cfg.MatchTimeoutMs)));

                ReplaceIfNonEmpty(cfg.InputLabels, dict, "input");
                ReplaceIfNonEmpty(cfg.SendLabels, dict, "send");
                ReplaceIfNonEmpty(cfg.StopLabels, dict, "stop");
                ReplaceIfNonEmpty(cfg.CopyLabels, dict, "copy");
                ReplaceIfNonEmpty(cfg.NewChatLabels, dict, "newChat");
                ReplaceIfNonEmpty(cfg.ProcessHints, dict, "processHints");
                ReplaceIfNonEmpty(cfg.BrowserProcesses, dict, "browserProcesses");

                if (dict.ContainsKey("automationIds") && dict["automationIds"] is Dictionary<string, object>)
                {
                    Dictionary<string, object> ids = (Dictionary<string, object>)dict["automationIds"];
                    ReplaceIfNonEmpty(cfg.InputIds, ids, "input");
                    ReplaceIfNonEmpty(cfg.SendIds, ids, "send");
                    ReplaceIfNonEmpty(cfg.StopIds, ids, "stop");
                    ReplaceIfNonEmpty(cfg.CopyIds, ids, "copy");
                    ReplaceIfNonEmpty(cfg.NewChatIds, ids, "newChat");
                }

                cfg.SourcePath = _configuredPath;
                cfg.LastWriteUtc = writeUtc;
                _current = cfg;
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void ReplaceIfNonEmpty(List<string> target, Dictionary<string, object> dict, string key)
        {
            if (!dict.ContainsKey(key))
            {
                return;
            }
            List<string> parsed = JsonHelper.ToStringList(dict[key]);
            if (parsed.Count > 0)
            {
                target.Clear();
                target.AddRange(parsed);
            }
        }
    }

    internal static class WindowUtils
    {
        public static string DpiAwarenessMode = "uninitialized";
        private static readonly object VdmLock = new object();
        private static IVirtualDesktopManager _vdm;
        private static bool _vdmInitAttempted;
        private static bool _vdmAvailable;
        private static string _vdmError;

        public static void InitDpiAwareness()
        {
            try
            {
                if (NativeMethods.SetProcessDpiAwarenessContext(NativeMethods.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
                {
                    DpiAwarenessMode = "per-monitor-v2";
                    return;
                }
            }
            catch
            {
            }
            try
            {
                if (NativeMethods.SetProcessDpiAwarenessContext(NativeMethods.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE))
                {
                    DpiAwarenessMode = "per-monitor";
                    return;
                }
            }
            catch
            {
            }
            try
            {
                if (NativeMethods.SetProcessDPIAware())
                {
                    DpiAwarenessMode = "system";
                    return;
                }
            }
            catch
            {
            }
            DpiAwarenessMode = "unaware";
        }

        public static uint SafeGetDpiForWindow(IntPtr hwnd)
        {
            try
            {
                uint dpi = NativeMethods.GetDpiForWindow(hwnd);
                if (dpi > 0)
                {
                    return dpi;
                }
            }
            catch
            {
            }
            return 96;
        }

        public static NativeMethods.RECT GetVisibleBounds(IntPtr hwnd, out bool usedDwm)
        {
            NativeMethods.RECT rect;
            try
            {
                int hr = NativeMethods.DwmGetWindowAttribute(
                    hwnd,
                    NativeMethods.DWMWA_EXTENDED_FRAME_BOUNDS,
                    out rect,
                    Marshal.SizeOf(typeof(NativeMethods.RECT)));
                if (hr == 0 && rect.Width > 0 && rect.Height > 0)
                {
                    usedDwm = true;
                    return rect;
                }
            }
            catch
            {
            }
            usedDwm = false;
            NativeMethods.GetWindowRect(hwnd, out rect);
            return rect;
        }

        public static bool IsWindowCloaked(IntPtr hwnd)
        {
            try
            {
                int cloaked = 0;
                int hr = NativeMethods.DwmGetWindowAttribute(
                    hwnd,
                    NativeMethods.DWMWA_CLOAKED,
                    out cloaked,
                    Marshal.SizeOf(typeof(int)));
                return hr == 0 && cloaked != 0;
            }
            catch
            {
                return false;
            }
        }

        public static string GetWindowTitle(IntPtr hwnd)
        {
            int len = NativeMethods.GetWindowTextLength(hwnd);
            if (len <= 0)
            {
                return string.Empty;
            }
            StringBuilder sb = new StringBuilder(len + 2);
            NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        public static string GetWindowClass(IntPtr hwnd)
        {
            StringBuilder sb = new StringBuilder(256);
            NativeMethods.GetClassName(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        public static int GetNotificationState()
        {
            try
            {
                int state;
                int hr = NativeMethods.SHQueryUserNotificationState(out state);
                if (hr == 0)
                {
                    return state;
                }
            }
            catch
            {
            }
            return -1;
        }

        public static bool IsFullscreenBusy(out int state)
        {
            state = GetNotificationState();
            return state == NativeMethods.QUNS_BUSY
                || state == NativeMethods.QUNS_RUNNING_D3D_FULL_SCREEN
                || state == NativeMethods.QUNS_PRESENTATION_MODE;
        }

        public static bool EnsureVirtualDesktopManager(out string error)
        {
            lock (VdmLock)
            {
                if (!_vdmInitAttempted)
                {
                    _vdmInitAttempted = true;
                    try
                    {
                        _vdm = (IVirtualDesktopManager)new VirtualDesktopManagerClass();
                        _vdmAvailable = _vdm != null;
                    }
                    catch (Exception ex)
                    {
                        _vdm = null;
                        _vdmAvailable = false;
                        _vdmError = ex.Message;
                    }
                }
                error = _vdmError;
                return _vdmAvailable;
            }
        }

        public static bool IsWindowOnCurrentDesktop(IntPtr hwnd, out bool supported)
        {
            string err;
            supported = EnsureVirtualDesktopManager(out err);
            if (!supported)
            {
                return true;
            }
            try
            {
                bool onCurrent;
                int hr = _vdm.IsWindowOnCurrentVirtualDesktop(hwnd, out onCurrent);
                if (hr == 0)
                {
                    return onCurrent;
                }
                return true;
            }
            catch
            {
                return true;
            }
        }

        public static bool GetMonitorWorkArea(IntPtr hwnd, out NativeMethods.RECT rcWork, out NativeMethods.RECT rcMonitor)
        {
            IntPtr hMon = NativeMethods.MonitorFromWindow(hwnd, NativeMethods.MONITOR_DEFAULTTONEAREST);
            NativeMethods.MONITORINFO info = new NativeMethods.MONITORINFO();
            info.cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFO));
            if (hMon != IntPtr.Zero && NativeMethods.GetMonitorInfo(hMon, ref info))
            {
                rcWork = info.rcWork;
                rcMonitor = info.rcMonitor;
                return true;
            }
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Rectangle ba = Screen.PrimaryScreen.Bounds;
            rcWork = new NativeMethods.RECT { Left = wa.Left, Top = wa.Top, Right = wa.Right, Bottom = wa.Bottom };
            rcMonitor = new NativeMethods.RECT { Left = ba.Left, Top = ba.Top, Right = ba.Right, Bottom = ba.Bottom };
            return false;
        }

        public static void SetVisibleWindowBounds(IntPtr hwnd, int visLeft, int visTop, int visWidth, int visHeight, IntPtr insertAfter, uint extraFlags)
        {
            NativeMethods.RECT raw;
            NativeMethods.GetWindowRect(hwnd, out raw);
            bool usedDwm;
            NativeMethods.RECT vis = GetVisibleBounds(hwnd, out usedDwm);

            int insetLeft = vis.Left - raw.Left;
            int insetTop = vis.Top - raw.Top;
            int insetRight = raw.Right - vis.Right;
            int insetBottom = raw.Bottom - vis.Bottom;

            int adjX = visLeft - insetLeft;
            int adjY = visTop - insetTop;
            int adjW = Math.Max(80, visWidth + insetLeft + insetRight);
            int adjH = Math.Max(60, visHeight + insetTop + insetBottom);

            NativeMethods.SetWindowPos(
                hwnd,
                insertAfter,
                adjX,
                adjY,
                adjW,
                adjH,
                NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER | extraFlags);
        }

        public static IntPtr GetSandwichInsertAfter(IntPtr targetHwnd, IntPtr companionHwnd, out bool alreadyPositioned)
        {
            alreadyPositioned = false;
            IntPtr prev = NativeMethods.GetWindow(targetHwnd, NativeMethods.GW_HWNDPREV);
            if (prev == companionHwnd)
            {
                alreadyPositioned = true;
                return IntPtr.Zero;
            }
            if (prev == IntPtr.Zero || prev == targetHwnd)
            {
                return NativeMethods.HWND_TOP;
            }
            // If prev is topmost while target is non-topmost, HWND_TOP places companion at top of non-topmost band
            // without ever promoting companion to WS_EX_TOPMOST.
            long prevEx = NativeMethods.GetWindowLongAuto(prev, NativeMethods.GWL_EXSTYLE);
            long targetEx = NativeMethods.GetWindowLongAuto(targetHwnd, NativeMethods.GWL_EXSTYLE);
            bool prevTopMost = (prevEx & NativeMethods.WS_EX_TOPMOST) != 0;
            bool targetTopMost = (targetEx & NativeMethods.WS_EX_TOPMOST) != 0;
            if (prevTopMost && !targetTopMost)
            {
                return NativeMethods.HWND_TOP;
            }
            return prev;
        }

        public static Dictionary<string, object> RectToDict(NativeMethods.RECT r)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d.Add("left", r.Left);
            d.Add("top", r.Top);
            d.Add("right", r.Right);
            d.Add("bottom", r.Bottom);
            d.Add("width", r.Width);
            d.Add("height", r.Height);
            return d;
        }

        public static bool FocusWindow(IntPtr hwnd, out bool usedAttachThreadInput)
        {
            usedAttachThreadInput = false;
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd))
            {
                return false;
            }
            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                Thread.Sleep(60);
            }
            if (NativeMethods.GetForegroundWindow() == hwnd)
            {
                return true;
            }
            NativeMethods.SetForegroundWindow(hwnd);
            if (NativeMethods.GetForegroundWindow() == hwnd)
            {
                return true;
            }

            // Fallback: AttachThreadInput only on explicit user-triggered commands
            uint curThread = NativeMethods.GetCurrentThreadId();
            IntPtr fgHwnd = NativeMethods.GetForegroundWindow();
            uint fgPid;
            uint fgThread = fgHwnd != IntPtr.Zero ? NativeMethods.GetWindowThreadProcessId(fgHwnd, out fgPid) : 0;
            uint targetPid;
            uint targetThread = NativeMethods.GetWindowThreadProcessId(hwnd, out targetPid);
            bool attachedFg = false;
            bool attachedTarget = false;
            try
            {
                if (fgThread != 0 && fgThread != curThread)
                {
                    attachedFg = NativeMethods.AttachThreadInput(curThread, fgThread, true);
                }
                if (targetThread != 0 && targetThread != curThread && targetThread != fgThread)
                {
                    attachedTarget = NativeMethods.AttachThreadInput(curThread, targetThread, true);
                }
                usedAttachThreadInput = attachedFg || attachedTarget;
                NativeMethods.BringWindowToTop(hwnd);
                NativeMethods.SetForegroundWindow(hwnd);
                NativeMethods.SetFocus(hwnd);
            }
            finally
            {
                if (attachedTarget)
                {
                    NativeMethods.AttachThreadInput(curThread, targetThread, false);
                }
                if (attachedFg)
                {
                    NativeMethods.AttachThreadInput(curThread, fgThread, false);
                }
            }
            Thread.Sleep(40);
            return NativeMethods.GetForegroundWindow() == hwnd;
        }

        public static List<Dictionary<string, object>> DiscoverWindows(SelectorConfig cfg)
        {
            List<Dictionary<string, object>> results = new List<Dictionary<string, object>>();
            int selfPid = Process.GetCurrentProcess().Id;
            Dictionary<int, string> pidNameCache = new Dictionary<int, string>();

            NativeMethods.EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                if (!NativeMethods.IsWindowVisible(hwnd))
                {
                    return true;
                }
                if (IsWindowCloaked(hwnd))
                {
                    return true;
                }
                uint pidUint;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pidUint);
                int pid = unchecked((int)pidUint);
                if (pid <= 0 || pid == selfPid)
                {
                    return true;
                }

                string procName;
                if (!pidNameCache.TryGetValue(pid, out procName))
                {
                    try
                    {
                        using (Process p = Process.GetProcessById(pid))
                        {
                            procName = p.ProcessName ?? string.Empty;
                        }
                    }
                    catch
                    {
                        procName = string.Empty;
                    }
                    pidNameCache[pid] = procName;
                }
                if (string.IsNullOrEmpty(procName))
                {
                    return true;
                }

                string procLower = procName.ToLowerInvariant();
                bool isGeminiProc = false;
                for (int i = 0; i < cfg.ProcessHints.Count; i++)
                {
                    string hint = cfg.ProcessHints[i].ToLowerInvariant();
                    if (hint.Length > 0 && procLower.Contains(hint))
                    {
                        isGeminiProc = true;
                        break;
                    }
                }
                bool isBrowser = false;
                for (int i = 0; i < cfg.BrowserProcesses.Count; i++)
                {
                    string b = cfg.BrowserProcesses[i].ToLowerInvariant();
                    if (b.Length > 0 && procLower == b)
                    {
                        isBrowser = true;
                        break;
                    }
                }

                string title = GetWindowTitle(hwnd);
                string titleLower = title.ToLowerInvariant();
                if (!isGeminiProc && !isBrowser)
                {
                    return true;
                }
                if (string.IsNullOrEmpty(title))
                {
                    return true;
                }

                string className = GetWindowClass(hwnd);
                bool usedDwm;
                NativeMethods.RECT bounds = GetVisibleBounds(hwnd, out usedDwm);
                bool isZoomed = NativeMethods.IsZoomed(hwnd);
                bool isIconic = NativeMethods.IsIconic(hwnd);
                NativeMethods.RECT sizeBounds = bounds;
                if (isIconic)
                {
                    NativeMethods.WINDOWPLACEMENT wp = new NativeMethods.WINDOWPLACEMENT();
                    wp.length = Marshal.SizeOf(typeof(NativeMethods.WINDOWPLACEMENT));
                    if (NativeMethods.GetWindowPlacement(hwnd, ref wp) && wp.rcNormalPosition.Width > 0 && wp.rcNormalPosition.Height > 0)
                    {
                        sizeBounds = wp.rcNormalPosition;
                    }
                }
                long style = NativeMethods.GetWindowLongAuto(hwnd, NativeMethods.GWL_STYLE);
                long exStyle = NativeMethods.GetWindowLongAuto(hwnd, NativeMethods.GWL_EXSTYLE);
                bool isResizable = (style & NativeMethods.WS_THICKFRAME) != 0;
                bool isToolWindow = (exStyle & NativeMethods.WS_EX_TOOLWINDOW) != 0;
                bool isTopMost = (exStyle & NativeMethods.WS_EX_TOPMOST) != 0;

                // Strictly filter out transient Alt+Space quick-overlay / Alt+G mini chat via resizable style + min area
                // (uses restored rcNormalPosition when minimized so minimized main Gemini windows still match)
                long area = (long)sizeBounds.Width * (long)sizeBounds.Height;
                bool meetsMainSize = sizeBounds.Width >= 480 && sizeBounds.Height >= 360 && area >= 200000;
                bool titleMentionsGemini = titleLower.Contains("gemini");
                bool isLikelyMainGemini = !isToolWindow && isResizable && meetsMainSize
                    && (isGeminiProc || (isBrowser && titleMentionsGemini));

                Dictionary<string, object> item = new Dictionary<string, object>();
                item.Add("hwnd", hwnd.ToInt64());
                item.Add("hwndHex", string.Format("0x{0:X}", hwnd.ToInt64()));
                item.Add("pid", pid);
                item.Add("title", title);
                item.Add("processName", procName);
                item.Add("className", className);
                item.Add("bounds", RectToDict(bounds));
                if (isIconic)
                {
                    item.Add("normalBounds", RectToDict(sizeBounds));
                }
                item.Add("usedDwmBounds", usedDwm);
                item.Add("dpi", (int)SafeGetDpiForWindow(hwnd));
                item.Add("isZoomed", isZoomed);
                item.Add("isIconic", isIconic);
                item.Add("isResizable", isResizable);
                item.Add("isToolWindow", isToolWindow);
                item.Add("isTopMost", isTopMost);
                item.Add("isGeminiProcess", isGeminiProc);
                item.Add("isBrowser", isBrowser);
                item.Add("isLikelyMainGemini", isLikelyMainGemini);
                results.Add(item);
                return true;
            }, IntPtr.Zero);

            results.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
            {
                bool aMain = (bool)a["isLikelyMainGemini"];
                bool bMain = (bool)b["isLikelyMainGemini"];
                if (aMain != bMain)
                {
                    return bMain.CompareTo(aMain);
                }
                bool aGem = (bool)a["isGeminiProcess"];
                bool bGem = (bool)b["isGeminiProcess"];
                if (aGem != bGem)
                {
                    return bGem.CompareTo(aGem);
                }
                Dictionary<string, object> aB = a.ContainsKey("normalBounds") ? (Dictionary<string, object>)a["normalBounds"] : (Dictionary<string, object>)a["bounds"];
                Dictionary<string, object> bB = b.ContainsKey("normalBounds") ? (Dictionary<string, object>)b["normalBounds"] : (Dictionary<string, object>)b["bounds"];
                long aArea = (long)(int)aB["width"] * (long)(int)aB["height"];
                long bArea = (long)(int)bB["width"] * (long)(int)bB["height"];
                return bArea.CompareTo(aArea);
            });

            return results;
        }
    }

    internal static class ClipboardHelper
    {
        private static readonly string[] ExclusionFormatNames = new string[] {
            "ExcludeClipboardContentFromMonitorProcessing",
            "CanIncludeInClipboardHistory",
            "CanUploadToCloudClipboard"
        };

        private static uint[] _exclusionFormats;

        public sealed class ClipboardSnapshot
        {
            public Dictionary<uint, byte[]> RawFormats;
            public string Text;
            public int SkippedFormatCount;

            public ClipboardSnapshot()
            {
                RawFormats = new Dictionary<uint, byte[]>();
                Text = null;
                SkippedFormatCount = 0;
            }
        }

        public static uint[] GetExclusionFormatIds()
        {
            if (_exclusionFormats == null)
            {
                _exclusionFormats = new uint[ExclusionFormatNames.Length];
                for (int i = 0; i < ExclusionFormatNames.Length; i++)
                {
                    _exclusionFormats[i] = NativeMethods.RegisterClipboardFormat(ExclusionFormatNames[i]);
                }
            }
            return _exclusionFormats;
        }

        private static bool OpenWithRetry(int attempts)
        {
            for (int i = 0; i < attempts; i++)
            {
                if (NativeMethods.OpenClipboard(IntPtr.Zero))
                {
                    return true;
                }
                Thread.Sleep(15);
            }
            return false;
        }

        private static bool IsExclusionFormat(uint fmt)
        {
            uint[] ids = GetExclusionFormatIds();
            for (int i = 0; i < ids.Length; i++)
            {
                if (ids[i] != 0 && ids[i] == fmt)
                {
                    return true;
                }
            }
            return false;
        }

        private static bool IsSafeHGlobalFormat(uint fmt)
        {
            // Standard text/memory formats safe to copy via GlobalLock/GlobalSize
            if (fmt == 1 /* CF_TEXT */ || fmt == 7 /* CF_OEMTEXT */ || fmt == 13 /* CF_UNICODETEXT */ || fmt == 16 /* CF_LOCALE */ || fmt == 15 /* CF_HDROP */)
            {
                return true;
            }
            if (fmt >= 0xC000 && !IsExclusionFormat(fmt))
            {
                StringBuilder sb = new StringBuilder(128);
                int len = NativeMethods.GetClipboardFormatName(fmt, sb, sb.Capacity);
                if (len > 0)
                {
                    string name = sb.ToString();
                    if (name == "HTML Format" || name == "Rich Text Format" || name == "CSV" || name == "UniformResourceLocatorW")
                    {
                        return true;
                    }
                }
            }
            return false;
        }

        private static bool SetDwordZeroFormat(uint fmt)
        {
            if (fmt == 0)
            {
                return false;
            }
            IntPtr hMem = NativeMethods.GlobalAlloc(NativeMethods.GMEM_MOVEABLE | NativeMethods.GMEM_ZEROINIT, new UIntPtr(4));
            if (hMem == IntPtr.Zero)
            {
                return false;
            }
            IntPtr ptr = NativeMethods.GlobalLock(hMem);
            if (ptr == IntPtr.Zero)
            {
                NativeMethods.GlobalFree(hMem);
                return false;
            }
            try
            {
                Marshal.WriteInt32(ptr, 0);
            }
            finally
            {
                NativeMethods.GlobalUnlock(hMem);
            }
            if (NativeMethods.SetClipboardData(fmt, hMem) == IntPtr.Zero)
            {
                NativeMethods.GlobalFree(hMem);
                return false;
            }
            return true;
        }

        private static bool SetRawBytesFormat(uint fmt, byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0)
            {
                return false;
            }
            IntPtr hMem = NativeMethods.GlobalAlloc(NativeMethods.GMEM_MOVEABLE, new UIntPtr((ulong)bytes.Length));
            if (hMem == IntPtr.Zero)
            {
                return false;
            }
            IntPtr ptr = NativeMethods.GlobalLock(hMem);
            if (ptr == IntPtr.Zero)
            {
                NativeMethods.GlobalFree(hMem);
                return false;
            }
            try
            {
                Marshal.Copy(bytes, 0, ptr, bytes.Length);
            }
            finally
            {
                NativeMethods.GlobalUnlock(hMem);
            }
            if (NativeMethods.SetClipboardData(fmt, hMem) == IntPtr.Zero)
            {
                NativeMethods.GlobalFree(hMem);
                return false;
            }
            return true;
        }

        public static ClipboardSnapshot CaptureSnapshot()
        {
            ClipboardSnapshot snap = new ClipboardSnapshot();
            if (!OpenWithRetry(10))
            {
                return snap;
            }
            try
            {
                uint fmt = 0;
                while ((fmt = NativeMethods.EnumClipboardFormats(fmt)) != 0)
                {
                    if (IsExclusionFormat(fmt))
                    {
                        continue;
                    }
                    if (!IsSafeHGlobalFormat(fmt))
                    {
                        snap.SkippedFormatCount++;
                        continue;
                    }
                    IntPtr hData = NativeMethods.GetClipboardData(fmt);
                    if (hData == IntPtr.Zero)
                    {
                        continue;
                    }
                    ulong size = NativeMethods.GlobalSize(hData).ToUInt64();
                    if (size == 0 || size > 16 * 1024 * 1024)
                    {
                        snap.SkippedFormatCount++;
                        continue;
                    }
                    IntPtr ptr = NativeMethods.GlobalLock(hData);
                    if (ptr == IntPtr.Zero)
                    {
                        continue;
                    }
                    try
                    {
                        byte[] buf = new byte[(int)size];
                        Marshal.Copy(ptr, buf, 0, buf.Length);
                        snap.RawFormats[fmt] = buf;
                        if (fmt == NativeMethods.CF_UNICODETEXT)
                        {
                            snap.Text = Marshal.PtrToStringUni(ptr);
                        }
                    }
                    finally
                    {
                        NativeMethods.GlobalUnlock(hData);
                    }
                }
            }
            finally
            {
                NativeMethods.CloseClipboard();
            }
            return snap;
        }

        public static bool SetUnicodeTextWithExclusion(string text)
        {
            if (!OpenWithRetry(10))
            {
                return false;
            }
            try
            {
                if (!NativeMethods.EmptyClipboard())
                {
                    return false;
                }
                string safeText = text ?? string.Empty;
                byte[] utf16 = Encoding.Unicode.GetBytes(safeText + "\0");
                if (!SetRawBytesFormat(NativeMethods.CF_UNICODETEXT, utf16))
                {
                    return false;
                }
                uint[] exclusions = GetExclusionFormatIds();
                for (int i = 0; i < exclusions.Length; i++)
                {
                    SetDwordZeroFormat(exclusions[i]);
                }
                return true;
            }
            finally
            {
                NativeMethods.CloseClipboard();
            }
        }

        public static bool ClearWithExclusion()
        {
            if (!OpenWithRetry(10))
            {
                return false;
            }
            try
            {
                if (!NativeMethods.EmptyClipboard())
                {
                    return false;
                }
                uint[] exclusions = GetExclusionFormatIds();
                for (int i = 0; i < exclusions.Length; i++)
                {
                    SetDwordZeroFormat(exclusions[i]);
                }
                return true;
            }
            finally
            {
                NativeMethods.CloseClipboard();
            }
        }

        public static string ReadUnicodeText()
        {
            if (!OpenWithRetry(10))
            {
                return null;
            }
            try
            {
                IntPtr hData = NativeMethods.GetClipboardData(NativeMethods.CF_UNICODETEXT);
                if (hData == IntPtr.Zero)
                {
                    return null;
                }
                IntPtr ptr = NativeMethods.GlobalLock(hData);
                if (ptr == IntPtr.Zero)
                {
                    return null;
                }
                try
                {
                    return Marshal.PtrToStringUni(ptr);
                }
                finally
                {
                    NativeMethods.GlobalUnlock(hData);
                }
            }
            finally
            {
                NativeMethods.CloseClipboard();
            }
        }

        public static bool RestoreSnapshot(ClipboardSnapshot snap)
        {
            if (snap == null)
            {
                return false;
            }
            if (!OpenWithRetry(10))
            {
                return false;
            }
            try
            {
                if (!NativeMethods.EmptyClipboard())
                {
                    return false;
                }
                foreach (KeyValuePair<uint, byte[]> kv in snap.RawFormats)
                {
                    SetRawBytesFormat(kv.Key, kv.Value);
                }
                // Exclude restored clipboard snapshot from Windows Clipboard History / monitors
                uint[] exclusions = GetExclusionFormatIds();
                for (int i = 0; i < exclusions.Length; i++)
                {
                    SetDwordZeroFormat(exclusions[i]);
                }
                return true;
            }
            finally
            {
                NativeMethods.CloseClipboard();
            }
        }

        public static void SendCtrlV()
        {
            // Uses virtual-key Ctrl+V only — NEVER KEYEVENTF_UNICODE.
            NativeMethods.INPUT[] inputs = new NativeMethods.INPUT[4];
            inputs[0].type = NativeMethods.INPUT_KEYBOARD;
            inputs[0].U.ki.wVk = NativeMethods.VK_CONTROL;

            inputs[1].type = NativeMethods.INPUT_KEYBOARD;
            inputs[1].U.ki.wVk = NativeMethods.VK_V;

            inputs[2].type = NativeMethods.INPUT_KEYBOARD;
            inputs[2].U.ki.wVk = NativeMethods.VK_V;
            inputs[2].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;

            inputs[3].type = NativeMethods.INPUT_KEYBOARD;
            inputs[3].U.ki.wVk = NativeMethods.VK_CONTROL;
            inputs[3].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;

            NativeMethods.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        public static void SendCtrlAAndBackspace()
        {
            NativeMethods.INPUT[] inputs = new NativeMethods.INPUT[6];
            inputs[0].type = NativeMethods.INPUT_KEYBOARD;
            inputs[0].U.ki.wVk = NativeMethods.VK_CONTROL;
            inputs[1].type = NativeMethods.INPUT_KEYBOARD;
            inputs[1].U.ki.wVk = 0x41; // 'A'
            inputs[2].type = NativeMethods.INPUT_KEYBOARD;
            inputs[2].U.ki.wVk = 0x41;
            inputs[2].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            inputs[3].type = NativeMethods.INPUT_KEYBOARD;
            inputs[3].U.ki.wVk = NativeMethods.VK_CONTROL;
            inputs[3].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            inputs[4].type = NativeMethods.INPUT_KEYBOARD;
            inputs[4].U.ki.wVk = 0x08; // VK_BACK
            inputs[5].type = NativeMethods.INPUT_KEYBOARD;
            inputs[5].U.ki.wVk = 0x08;
            inputs[5].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            NativeMethods.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        public static void SendAtKey()
        {
            // Uses virtual-key Shift+2 with small inter-event delays so Chromium + IME
            // reliably recognize '@' and open Gemini Desktop's @ Skills popup menu.
            NativeMethods.INPUT[] downShift = new NativeMethods.INPUT[1];
            downShift[0].type = NativeMethods.INPUT_KEYBOARD;
            downShift[0].U.ki.wVk = 0x10; // VK_SHIFT
            NativeMethods.SendInput(1, downShift, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
            Thread.Sleep(30);

            NativeMethods.INPUT[] downTwo = new NativeMethods.INPUT[1];
            downTwo[0].type = NativeMethods.INPUT_KEYBOARD;
            downTwo[0].U.ki.wVk = 0x32; // '2'
            NativeMethods.SendInput(1, downTwo, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
            Thread.Sleep(30);

            NativeMethods.INPUT[] upTwo = new NativeMethods.INPUT[1];
            upTwo[0].type = NativeMethods.INPUT_KEYBOARD;
            upTwo[0].U.ki.wVk = 0x32;
            upTwo[0].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            NativeMethods.SendInput(1, upTwo, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
            Thread.Sleep(30);

            NativeMethods.INPUT[] upShift = new NativeMethods.INPUT[1];
            upShift[0].type = NativeMethods.INPUT_KEYBOARD;
            upShift[0].U.ki.wVk = 0x10;
            upShift[0].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            NativeMethods.SendInput(1, upShift, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        public static void SendEnter(bool withCtrl)
        {
            int count = withCtrl ? 4 : 2;
            NativeMethods.INPUT[] inputs = new NativeMethods.INPUT[count];
            int idx = 0;
            if (withCtrl)
            {
                inputs[idx].type = NativeMethods.INPUT_KEYBOARD;
                inputs[idx].U.ki.wVk = NativeMethods.VK_CONTROL;
                idx++;
            }
            inputs[idx].type = NativeMethods.INPUT_KEYBOARD;
            inputs[idx].U.ki.wVk = NativeMethods.VK_RETURN;
            idx++;
            inputs[idx].type = NativeMethods.INPUT_KEYBOARD;
            inputs[idx].U.ki.wVk = NativeMethods.VK_RETURN;
            inputs[idx].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            idx++;
            if (withCtrl)
            {
                inputs[idx].type = NativeMethods.INPUT_KEYBOARD;
                inputs[idx].U.ki.wVk = NativeMethods.VK_CONTROL;
                inputs[idx].U.ki.dwFlags = NativeMethods.KEYEVENTF_KEYUP;
            }
            NativeMethods.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        public static void ClickAt(int x, int y)
        {
            NativeMethods.SetCursorPos(x, y);
            Thread.Sleep(25);
            NativeMethods.INPUT[] inputs = new NativeMethods.INPUT[2];
            inputs[0].type = NativeMethods.INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = NativeMethods.MOUSEEVENTF_LEFTDOWN;
            inputs[1].type = NativeMethods.INPUT_MOUSE;
            inputs[1].U.mi.dwFlags = NativeMethods.MOUSEEVENTF_LEFTUP;
            NativeMethods.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }
    }

    internal sealed class DockController
    {
        private readonly object _stateLock = new object();
        private IntPtr _targetHwnd = IntPtr.Zero;
        private IntPtr _companionHwnd = IntPtr.Zero;
        private string _preferredSide = "right";
        private string _actualSide = "right";
        private string _requestedMode = "dock";
        private string _effectiveMode = "detached";
        private string _lastReason = "init";
        private int _sidebarWidth = 400;
        private int _sidebarWidthPx = 0;
        private int _customHeightDip = 0;
        private int _customHeightPx = 0;
        private uint _sidebarSizeDpi = 96;
        private int _gap = 0;
        private bool _lastZoomed = false;
        private bool _inMoveSize = false;
        private bool _companionInMoveSize = false;
        private int _lastAppliedCompW = 0;
        private int _lastAppliedCompH = 0;
        private long _lastAppliedBoundsMs = 0;
        private long _lastCompSyncMs = 0;
        private int _lastEmittedSidebarWidth = 400;
        private int _lastEmittedCustomHeight = 0;
        private readonly Stopwatch _syncClock = Stopwatch.StartNew();
        private long _lastSyncMs = 0;
        private bool _companionHiddenByBridge = false;

        private Thread _hookThread;
        private ManualResetEvent _readyEvent = new ManualResetEvent(false);
        private Form _messageWindow;
        private System.Windows.Forms.Timer _pollTimer;
        private NativeMethods.WinEventDelegate _winEventProc;
        private List<IntPtr> _hooks = new List<IntPtr>();
        private bool _disposed = false;

        public DockController()
        {
            _winEventProc = new NativeMethods.WinEventDelegate(OnWinEvent);
            _hookThread = new Thread(RunHookLoop);
            _hookThread.SetApartmentState(ApartmentState.STA);
            _hookThread.IsBackground = true;
            _hookThread.Name = "GeminiWinBridge.HookThread";
            _hookThread.Start();
            _readyEvent.WaitOne(5000);
        }

        private void RunHookLoop()
        {
            _messageWindow = new Form();
            _messageWindow.ShowInTaskbar = false;
            _messageWindow.FormBorderStyle = FormBorderStyle.None;
            _messageWindow.StartPosition = FormStartPosition.Manual;
            _messageWindow.Location = new Point(-32000, -32000);
            _messageWindow.Size = new Size(1, 1);
            _messageWindow.Opacity = 0;
            IntPtr handle = _messageWindow.Handle;
            if (handle == IntPtr.Zero)
            {
                _readyEvent.Set();
                return;
            }

            _pollTimer = new System.Windows.Forms.Timer();
            _pollTimer.Interval = 750;
            _pollTimer.Tick += delegate(object sender, EventArgs e)
            {
                OnPollTick();
            };

            _readyEvent.Set();
            Application.Run();
        }

        private void InvokeOnHookThread(Action action)
        {
            if (_disposed || _messageWindow == null || !_messageWindow.IsHandleCreated)
            {
                return;
            }
            if (!_messageWindow.InvokeRequired)
            {
                action();
                return;
            }
            try
            {
                _messageWindow.Invoke(action);
            }
            catch
            {
            }
        }

        private void InstallHooksOnThread()
        {
            UninstallHooksOnThread();
            AddHook(NativeMethods.EVENT_SYSTEM_FOREGROUND, NativeMethods.EVENT_SYSTEM_FOREGROUND);
            AddHook(NativeMethods.EVENT_SYSTEM_MOVESIZESTART, NativeMethods.EVENT_SYSTEM_MOVESIZEEND);
            AddHook(NativeMethods.EVENT_SYSTEM_MINIMIZESTART, NativeMethods.EVENT_SYSTEM_MINIMIZEEND);
            AddHook(NativeMethods.EVENT_OBJECT_DESTROY, NativeMethods.EVENT_OBJECT_HIDE);
            AddHook(NativeMethods.EVENT_OBJECT_LOCATIONCHANGE, NativeMethods.EVENT_OBJECT_LOCATIONCHANGE);
            AddHook(NativeMethods.EVENT_OBJECT_CLOAKED, NativeMethods.EVENT_OBJECT_UNCLOAKED);
            if (_pollTimer != null)
            {
                _pollTimer.Start();
            }
        }

        private void AddHook(uint minEvent, uint maxEvent)
        {
            IntPtr h = NativeMethods.SetWinEventHook(
                minEvent,
                maxEvent,
                IntPtr.Zero,
                _winEventProc,
                0,
                0,
                NativeMethods.WINEVENT_OUTOFCONTEXT);
            if (h != IntPtr.Zero)
            {
                _hooks.Add(h);
            }
        }

        private void UninstallHooksOnThread()
        {
            if (_pollTimer != null)
            {
                _pollTimer.Stop();
            }
            for (int i = 0; i < _hooks.Count; i++)
            {
                NativeMethods.UnhookWinEvent(_hooks[i]);
            }
            _hooks.Clear();
        }

        private void OnWinEvent(
            IntPtr hWinEventHook,
            uint eventType,
            IntPtr hwnd,
            int idObject,
            int idChild,
            uint dwEventThread,
            uint dwmsEventTime)
        {
            IntPtr target = _targetHwnd;
            IntPtr companion = _companionHwnd;
            if (target == IntPtr.Zero)
            {
                return;
            }

            // Strictly filter EVENT_OBJECT_LOCATIONCHANGE to top-level target or companion window only.
            if (eventType == NativeMethods.EVENT_OBJECT_LOCATIONCHANGE)
            {
                if (idObject != 0 || idChild != 0)
                {
                    return;
                }
                if (hwnd == target)
                {
                    long nowMs = _syncClock.ElapsedMilliseconds;
                    if (nowMs - _lastSyncMs < 16 && !_inMoveSize)
                    {
                        return;
                    }
                    _lastSyncMs = nowMs;
                    SyncDockStateOnThread("location-change", true);
                    return;
                }
                if (companion != IntPtr.Zero && hwnd == companion)
                {
                    if (!_companionInMoveSize && _effectiveMode == "dock" && !_companionHiddenByBridge)
                    {
                        long nowCompMs = _syncClock.ElapsedMilliseconds;
                        if (nowCompMs - _lastCompSyncMs >= 150)
                        {
                            _lastCompSyncMs = nowCompMs;
                            CaptureCompanionUserSizeOnThread(true, false);
                        }
                    }
                    return;
                }
                return;
            }

            if (eventType == NativeMethods.EVENT_SYSTEM_FOREGROUND)
            {
                SyncDockStateOnThread("foreground-change", false);
                return;
            }

            if (companion != IntPtr.Zero && hwnd == companion && idObject == 0 && idChild == 0)
            {
                if (eventType == NativeMethods.EVENT_SYSTEM_MOVESIZESTART)
                {
                    _companionInMoveSize = true;
                    return;
                }
                if (eventType == NativeMethods.EVENT_SYSTEM_MOVESIZEEND)
                {
                    _companionInMoveSize = false;
                    CaptureCompanionUserSizeOnThread(true, true);
                    return;
                }
                return;
            }

            if (hwnd != target || idObject != 0 || idChild != 0)
            {
                return;
            }

            if (eventType == NativeMethods.EVENT_OBJECT_DESTROY)
            {
                HandleTargetLostOnThread("destroyed");
                return;
            }
            if (eventType == NativeMethods.EVENT_SYSTEM_MOVESIZESTART)
            {
                _inMoveSize = true;
                return;
            }
            if (eventType == NativeMethods.EVENT_SYSTEM_MOVESIZEEND)
            {
                _inMoveSize = false;
                SyncDockStateOnThread("movesize-end", true);
                return;
            }
            if (eventType == NativeMethods.EVENT_SYSTEM_MINIMIZESTART)
            {
                SyncDockStateOnThread("minimize-start", false);
                return;
            }
            if (eventType == NativeMethods.EVENT_SYSTEM_MINIMIZEEND)
            {
                SyncDockStateOnThread("minimize-end", true);
                return;
            }
            if (eventType == NativeMethods.EVENT_OBJECT_CLOAKED)
            {
                SyncDockStateOnThread("cloaked", false);
                return;
            }
            if (eventType == NativeMethods.EVENT_OBJECT_UNCLOAKED)
            {
                SyncDockStateOnThread("uncloaked", true);
                return;
            }
            if (eventType == NativeMethods.EVENT_OBJECT_HIDE)
            {
                SyncDockStateOnThread("hidden", false);
                return;
            }
        }

        private void OnPollTick()
        {
            if (_targetHwnd == IntPtr.Zero)
            {
                return;
            }
            if (!NativeMethods.IsWindow(_targetHwnd))
            {
                HandleTargetLostOnThread("invalid-hwnd");
                return;
            }
            CaptureCompanionUserSizeOnThread(true, false);
            SyncDockStateOnThread("poll", false);
        }

        private void HandleTargetLostOnThread(string reason)
        {
            IntPtr lostHwnd = _targetHwnd;
            IntPtr companion = _companionHwnd;
            _targetHwnd = IntPtr.Zero;
            _inMoveSize = false;
            UninstallHooksOnThread();

            if (companion != IntPtr.Zero && _companionHiddenByBridge && NativeMethods.IsWindow(companion))
            {
                NativeMethods.ShowWindow(companion, NativeMethods.SW_SHOWNOACTIVATE);
                _companionHiddenByBridge = false;
            }

            SetDockState("detached", reason, _actualSide, false);

            Dictionary<string, object> evt = new Dictionary<string, object>();
            evt.Add("event", "target-lost");
            evt.Add("targetHwnd", lostHwnd.ToInt64());
            evt.Add("reason", reason);
            JsonHelper.Emit(evt);
        }

        private void SetDockState(string mode, string reason, string actualSide, bool isZoomed)
        {
            bool changed;
            lock (_stateLock)
            {
                changed = mode != _effectiveMode
                    || reason != _lastReason
                    || actualSide != _actualSide
                    || _sidebarWidth != _lastEmittedSidebarWidth
                    || _customHeightDip != _lastEmittedCustomHeight;
                _effectiveMode = mode;
                _lastReason = reason;
                _actualSide = actualSide;
                _lastEmittedSidebarWidth = _sidebarWidth;
                _lastEmittedCustomHeight = _customHeightDip;
            }
            if (changed)
            {
                Dictionary<string, object> evt = new Dictionary<string, object>();
                evt.Add("event", "dock-state");
                evt.Add("mode", mode);
                evt.Add("requestedMode", _requestedMode);
                evt.Add("reason", reason);
                evt.Add("side", actualSide);
                evt.Add("sidebarWidth", _sidebarWidth);
                evt.Add("customHeight", _customHeightDip);
                evt.Add("targetHwnd", _targetHwnd.ToInt64());
                evt.Add("companionHwnd", _companionHwnd.ToInt64());
                evt.Add("isZoomed", isZoomed);
                JsonHelper.Emit(evt);
            }
        }

        private void ApplyCompanionBoundsOnThread(IntPtr companion, int cx, int cy, int cw, int ch, IntPtr insertAfter, uint extraFlags)
        {
            _lastAppliedCompW = cw;
            _lastAppliedCompH = ch;
            _lastAppliedBoundsMs = _syncClock.ElapsedMilliseconds;
            WindowUtils.SetVisibleWindowBounds(companion, cx, cy, cw, ch, insertAfter, extraFlags);
            bool usedDwm;
            NativeMethods.RECT actual = WindowUtils.GetVisibleBounds(companion, out usedDwm);
            if (actual.Width >= 80 && actual.Height >= 40)
            {
                _lastAppliedCompW = actual.Width;
                _lastAppliedCompH = actual.Height;
            }
        }

        private void CaptureCompanionUserSizeOnThread(bool emitStateIfChanged, bool bypassCooldown)
        {
            if (_effectiveMode != "dock" || _companionHiddenByBridge || _companionInMoveSize || _inMoveSize)
            {
                return;
            }
            if (_companionHwnd == IntPtr.Zero || !NativeMethods.IsWindow(_companionHwnd) || !NativeMethods.IsWindowVisible(_companionHwnd))
            {
                return;
            }
            if (NativeMethods.IsIconic(_companionHwnd) || NativeMethods.IsZoomed(_companionHwnd))
            {
                return;
            }
            if (_targetHwnd == IntPtr.Zero || !NativeMethods.IsWindow(_targetHwnd))
            {
                return;
            }
            if (!bypassCooldown && (_syncClock.ElapsedMilliseconds - _lastAppliedBoundsMs) < 120)
            {
                return;
            }

            bool usedDwmComp;
            NativeMethods.RECT cBounds = WindowUtils.GetVisibleBounds(_companionHwnd, out usedDwmComp);
            if (cBounds.Width < 220 || cBounds.Height < 180)
            {
                return;
            }

            bool widthChanged = _lastAppliedCompW <= 0 || Math.Abs(cBounds.Width - _lastAppliedCompW) > 4;
            bool heightChanged = _lastAppliedCompH <= 0 || Math.Abs(cBounds.Height - _lastAppliedCompH) > 4;
            if (!widthChanged && !heightChanged)
            {
                return;
            }

            uint dpi = WindowUtils.SafeGetDpiForWindow(_companionHwnd);
            if (widthChanged)
            {
                _sidebarWidth = Math.Max(220, Math.Min(3200, (int)Math.Round(cBounds.Width * 96.0 / dpi)));
                _sidebarWidthPx = cBounds.Width;
                _sidebarSizeDpi = dpi;
                _lastAppliedCompW = cBounds.Width;
            }
            if (heightChanged)
            {
                if (!NativeMethods.IsIconic(_targetHwnd) && NativeMethods.IsWindowVisible(_targetHwnd))
                {
                    bool usedDwmTarget;
                    NativeMethods.RECT tBounds = WindowUtils.GetVisibleBounds(_targetHwnd, out usedDwmTarget);
                    if (tBounds.Height >= 180 && Math.Abs(cBounds.Height - tBounds.Height) <= 12)
                    {
                        _customHeightDip = 0;
                        _customHeightPx = 0;
                    }
                    else
                    {
                        _customHeightDip = Math.Max(180, Math.Min(3200, (int)Math.Round(cBounds.Height * 96.0 / dpi)));
                        _customHeightPx = cBounds.Height;
                        _sidebarSizeDpi = dpi;
                    }
                }
                _lastAppliedCompH = cBounds.Height;
            }

            if (emitStateIfChanged)
            {
                SetDockState(_effectiveMode, _lastReason, _actualSide, NativeMethods.IsZoomed(_targetHwnd));
            }
        }

        private void SyncDockStateOnThread(string trigger, bool forceReposition)
        {
            IntPtr target = _targetHwnd;
            IntPtr companion = _companionHwnd;
            if (target == IntPtr.Zero || companion == IntPtr.Zero)
            {
                SetDockState("detached", "no-target", _actualSide, false);
                return;
            }
            if (!NativeMethods.IsWindow(target))
            {
                HandleTargetLostOnThread("invalid-hwnd");
                return;
            }
            if (!NativeMethods.IsWindow(companion))
            {
                UninstallHooksOnThread();
                _targetHwnd = IntPtr.Zero;
                _companionHwnd = IntPtr.Zero;
                SetDockState("detached", "companion-lost", _actualSide, false);
                return;
            }
            if (_requestedMode == "detached")
            {
                if (_companionHiddenByBridge)
                {
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_SHOWNOACTIVATE);
                    _companionHiddenByBridge = false;
                }
                SetDockState("detached", trigger, _actualSide, NativeMethods.IsZoomed(target));
                return;
            }

            if (_requestedMode == "hidden")
            {
                if (NativeMethods.IsWindowVisible(companion))
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_HIDE);
                    _companionHiddenByBridge = true;
                }
                SetDockState("hidden", "requested-hidden", _actualSide, NativeMethods.IsZoomed(target));
                return;
            }

            // Fullscreen game/video/presentation guard
            int qunsState;
            if (WindowUtils.IsFullscreenBusy(out qunsState))
            {
                if (NativeMethods.IsWindowVisible(companion))
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_HIDE);
                    _companionHiddenByBridge = true;
                }
                SetDockState("hidden", "fullscreen_busy:" + qunsState, _actualSide, NativeMethods.IsZoomed(target));
                return;
            }

            // Virtual desktop check
            bool vdSupported;
            if (!WindowUtils.IsWindowOnCurrentDesktop(target, out vdSupported))
            {
                if (NativeMethods.IsWindowVisible(companion))
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_HIDE);
                    _companionHiddenByBridge = true;
                }
                SetDockState("hidden", "other_virtual_desktop", _actualSide, NativeMethods.IsZoomed(target));
                return;
            }

            if (NativeMethods.IsIconic(target))
            {
                if (NativeMethods.IsWindowVisible(companion))
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_HIDE);
                    _companionHiddenByBridge = true;
                }
                SetDockState("hidden", "target_minimized", _actualSide, false);
                return;
            }

            if (!NativeMethods.IsWindowVisible(target))
            {
                if (NativeMethods.IsWindowVisible(companion))
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_HIDE);
                    _companionHiddenByBridge = true;
                }
                SetDockState("hidden", "target_hidden", _actualSide, false);
                return;
            }

            if (WindowUtils.IsWindowCloaked(target))
            {
                if (NativeMethods.IsWindowVisible(companion))
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                    NativeMethods.ShowWindow(companion, NativeMethods.SW_HIDE);
                    _companionHiddenByBridge = true;
                }
                SetDockState("hidden", "target_cloaked", _actualSide, false);
                return;
            }

            bool isZoomed = NativeMethods.IsZoomed(target);
            if (isZoomed != _lastZoomed)
            {
                _lastZoomed = isZoomed;
                Dictionary<string, object> zoomEvt = new Dictionary<string, object>();
                zoomEvt.Add("event", "target-maximized");
                zoomEvt.Add("targetHwnd", target.ToInt64());
                zoomEvt.Add("isZoomed", isZoomed);
                JsonHelper.Emit(zoomEvt);
            }

            bool wasHiddenByBridge = _companionHiddenByBridge;
            if (_companionHiddenByBridge)
            {
                NativeMethods.ShowWindow(companion, NativeMethods.SW_SHOWNOACTIVATE);
                _companionHiddenByBridge = false;
            }

            bool alreadySandwiched;
            IntPtr insertAfter = WindowUtils.GetSandwichInsertAfter(target, companion, out alreadySandwiched);

            bool shouldMove = forceReposition || trigger == "dock" || trigger == "set-mode" || trigger == "snap-together"
                || trigger == "minimize-end" || trigger == "uncloaked" || trigger == "location-change" || trigger == "movesize-end";

            if (_requestedMode == "pill" || (isZoomed && _requestedMode == "dock"))
            {
                if (_effectiveMode == "dock" && !wasHiddenByBridge)
                {
                    CaptureCompanionUserSizeOnThread(true, true);
                }
                if (shouldMove)
                {
                    uint dpi = WindowUtils.SafeGetDpiForWindow(target);
                    int pillW = Math.Max(140, (int)Math.Round(180.0 * dpi / 96.0));
                    int pillH = Math.Max(40, (int)Math.Round(48.0 * dpi / 96.0));
                    int margin = Math.Max(8, (int)Math.Round(16.0 * dpi / 96.0));

                    NativeMethods.RECT rcWork;
                    NativeMethods.RECT rcMonitor;
                    WindowUtils.GetMonitorWorkArea(target, out rcWork, out rcMonitor);
                    bool usedDwm;
                    NativeMethods.RECT tBounds = WindowUtils.GetVisibleBounds(target, out usedDwm);

                    int px = _preferredSide == "left"
                        ? Math.Max(rcWork.Left + margin, tBounds.Left + margin)
                        : Math.Min(rcWork.Right - pillW - margin, tBounds.Right - pillW - margin);
                    int py = Math.Max(rcWork.Top + margin, tBounds.Top + margin);

                    uint extra = alreadySandwiched ? NativeMethods.SWP_NOZORDER : 0;
                    ApplyCompanionBoundsOnThread(companion, px, py, pillW, pillH, insertAfter, extra);
                }
                else if (!alreadySandwiched)
                {
                    NativeMethods.SetWindowPos(
                        companion,
                        insertAfter,
                        0, 0, 0, 0,
                        NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER);
                }
                SetDockState("pill", isZoomed ? "target_maximized" : trigger, _preferredSide, isZoomed);
                return;
            }

            // Standard magnetic side dock with auto-flip inside MONITORINFO.rcWork
            if (shouldMove)
            {
                if (_companionInMoveSize)
                {
                    SetDockState("dock", trigger, _actualSide, isZoomed);
                    return;
                }
                if (!wasHiddenByBridge && _effectiveMode == "dock"
                    && trigger != "dock" && trigger != "snap-together" && trigger != "set-mode"
                    && trigger != "minimize-end" && trigger != "uncloaked")
                {
                    CaptureCompanionUserSizeOnThread(true, false);
                }

                NativeMethods.RECT rcWork;
                NativeMethods.RECT rcMonitor;
                WindowUtils.GetMonitorWorkArea(target, out rcWork, out rcMonitor);
                bool usedDwm;
                NativeMethods.RECT tBounds = WindowUtils.GetVisibleBounds(target, out usedDwm);
                uint dpi = WindowUtils.SafeGetDpiForWindow(target);
                int desiredW = (_sidebarWidthPx >= 220 && _sidebarSizeDpi == dpi)
                    ? _sidebarWidthPx
                    : Math.Max(220, (int)Math.Round(_sidebarWidth * dpi / 96.0));
                int gapPx = Math.Max(0, (int)Math.Round(_gap * dpi / 96.0));

                int availRight = rcWork.Right - (tBounds.Right + gapPx);
                int availLeft = (tBounds.Left - gapPx) - rcWork.Left;

                string chosenSide = _preferredSide;
                if (_preferredSide == "left")
                {
                    if (availLeft + 8 < desiredW && availRight > availLeft + 32)
                    {
                        chosenSide = "right";
                    }
                }
                else if (_preferredSide == "auto")
                {
                    chosenSide = availRight >= availLeft ? "right" : "left";
                }
                else
                {
                    if (availRight + 8 < desiredW && availLeft > availRight + 32)
                    {
                        chosenSide = "left";
                    }
                }

                int maxAvail = chosenSide == "left" ? availLeft : availRight;
                int finalW = maxAvail >= 220 ? Math.Min(desiredW, maxAvail) : desiredW;
                int cx = chosenSide == "left"
                    ? Math.Max(rcWork.Left, tBounds.Left - gapPx - finalW)
                    : Math.Min(rcWork.Right - finalW, tBounds.Right + gapPx);
                int cy = Math.Max(rcWork.Top, tBounds.Top);
                int desiredH = _customHeightDip > 0
                    ? ((_customHeightPx >= 180 && _sidebarSizeDpi == dpi)
                        ? _customHeightPx
                        : Math.Max(180, (int)Math.Round(_customHeightDip * dpi / 96.0)))
                    : tBounds.Height;
                int ch = Math.Min(desiredH, rcWork.Bottom - cy);
                ch = Math.Max(180, ch);

                uint extra = alreadySandwiched ? NativeMethods.SWP_NOZORDER : 0;
                ApplyCompanionBoundsOnThread(companion, cx, cy, finalW, ch, insertAfter, extra);
                SetDockState("dock", trigger, chosenSide, isZoomed);
                return;
            }
            else if (!alreadySandwiched)
            {
                NativeMethods.SetWindowPos(
                    companion,
                    insertAfter,
                    0, 0, 0, 0,
                    NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER);
            }
            SetDockState("dock", trigger, _actualSide, isZoomed);
        }

        public Dictionary<string, object> Dock(IntPtr targetHwnd, IntPtr companionHwnd, string side, int sidebarWidth, int gap, string mode)
        {
            if (targetHwnd == IntPtr.Zero || !NativeMethods.IsWindow(targetHwnd))
            {
                throw new InvalidOperationException("Invalid targetHwnd");
            }
            if (companionHwnd == IntPtr.Zero || !NativeMethods.IsWindow(companionHwnd))
            {
                throw new InvalidOperationException("Invalid companionHwnd");
            }
            if (targetHwnd == companionHwnd)
            {
                throw new InvalidOperationException("targetHwnd and companionHwnd must differ");
            }

            InvokeOnHookThread(delegate()
            {
                _targetHwnd = targetHwnd;
                _companionHwnd = companionHwnd;
                _preferredSide = (side == "left" || side == "auto") ? side : "right";
                _companionInMoveSize = false;
                _customHeightDip = 0;
                _customHeightPx = 0;
                _lastAppliedCompW = 0;
                _lastAppliedCompH = 0;
                if (sidebarWidth > 0)
                {
                    _sidebarWidth = Math.Max(220, Math.Min(3200, sidebarWidth));
                    _sidebarWidthPx = 0;
                }
                else if (NativeMethods.IsWindowVisible(companionHwnd)
                    && !NativeMethods.IsIconic(companionHwnd)
                    && !NativeMethods.IsZoomed(companionHwnd))
                {
                    bool usedDwmComp;
                    NativeMethods.RECT cBounds = WindowUtils.GetVisibleBounds(companionHwnd, out usedDwmComp);
                    if (cBounds.Width >= 220)
                    {
                        uint compDpi = WindowUtils.SafeGetDpiForWindow(companionHwnd);
                        _sidebarWidth = Math.Max(220, Math.Min(3200, (int)Math.Round(cBounds.Width * 96.0 / compDpi)));
                        _sidebarWidthPx = cBounds.Width;
                        _sidebarSizeDpi = compDpi;
                    }
                }
                _gap = Math.Max(0, Math.Min(64, gap));
                _requestedMode = NormalizeMode(mode, "dock");
                _lastZoomed = NativeMethods.IsZoomed(targetHwnd);
                InstallHooksOnThread();
                SyncDockStateOnThread("dock", true);
            });
            return GetStatus();
        }

        public Dictionary<string, object> Undock()
        {
            InvokeOnHookThread(delegate()
            {
                UninstallHooksOnThread();
                if (_companionHwnd != IntPtr.Zero && _companionHiddenByBridge && NativeMethods.IsWindow(_companionHwnd))
                {
                    NativeMethods.ShowWindow(_companionHwnd, NativeMethods.SW_SHOWNOACTIVATE);
                    _companionHiddenByBridge = false;
                }
                _targetHwnd = IntPtr.Zero;
                _companionHwnd = IntPtr.Zero;
                _companionInMoveSize = false;
                _lastAppliedCompW = 0;
                _lastAppliedCompH = 0;
                _requestedMode = "detached";
                SetDockState("detached", "undock", _actualSide, false);
            });
            return GetStatus();
        }

        public Dictionary<string, object> SetMode(string mode, string side, int sidebarWidth)
        {
            InvokeOnHookThread(delegate()
            {
                if (!string.IsNullOrEmpty(mode))
                {
                    _requestedMode = NormalizeMode(mode, _requestedMode);
                }
                if (side == "left" || side == "right" || side == "auto")
                {
                    _preferredSide = side;
                }
                if (sidebarWidth > 0)
                {
                    _sidebarWidth = Math.Max(220, Math.Min(3200, sidebarWidth));
                    _sidebarWidthPx = 0;
                }
                SyncDockStateOnThread("set-mode", true);
            });
            return GetStatus();
        }

        public Dictionary<string, object> SnapTogether(IntPtr targetHwnd, IntPtr companionHwnd, string side, int sidebarWidth, int gap, bool autoDock)
        {
            if (targetHwnd == IntPtr.Zero || !NativeMethods.IsWindow(targetHwnd))
            {
                throw new InvalidOperationException("Invalid targetHwnd");
            }
            if (companionHwnd == IntPtr.Zero || !NativeMethods.IsWindow(companionHwnd))
            {
                throw new InvalidOperationException("Invalid companionHwnd");
            }
            if (targetHwnd == companionHwnd)
            {
                throw new InvalidOperationException("targetHwnd and companionHwnd must differ");
            }

            Dictionary<string, object> layout = new Dictionary<string, object>();
            InvokeOnHookThread(delegate()
            {
                if (NativeMethods.IsIconic(targetHwnd) || NativeMethods.IsZoomed(targetHwnd))
                {
                    NativeMethods.ShowWindow(targetHwnd, NativeMethods.SW_RESTORE);
                }
                if (NativeMethods.IsIconic(companionHwnd) || NativeMethods.IsZoomed(companionHwnd))
                {
                    NativeMethods.ShowWindow(companionHwnd, NativeMethods.SW_RESTORE);
                }
                Thread.Sleep(50);

                NativeMethods.RECT rcWork;
                NativeMethods.RECT rcMonitor;
                WindowUtils.GetMonitorWorkArea(targetHwnd, out rcWork, out rcMonitor);
                uint dpi = WindowUtils.SafeGetDpiForWindow(targetHwnd);
                int clampedGap = Math.Max(0, Math.Min(32, gap));
                int gapPx = (int)Math.Round(clampedGap * dpi / 96.0);
                int workW = rcWork.Width;
                int workH = rcWork.Height;
                int sidePx = Math.Max(260, Math.Min(workW - 420 - gapPx, (int)Math.Round(sidebarWidth * dpi / 96.0)));
                int targetW = Math.Max(420, workW - sidePx - gapPx);
                string chosenSide = side == "left" ? "left" : "right";

                int targetX = chosenSide == "left" ? rcWork.Left + sidePx + gapPx : rcWork.Left;
                int compX = chosenSide == "left" ? rcWork.Left : rcWork.Left + targetW + gapPx;

                WindowUtils.SetVisibleWindowBounds(targetHwnd, targetX, rcWork.Top, targetW, workH, NativeMethods.HWND_TOP, 0);
                bool already;
                IntPtr insertAfter = WindowUtils.GetSandwichInsertAfter(targetHwnd, companionHwnd, out already);
                ApplyCompanionBoundsOnThread(
                    companionHwnd,
                    compX,
                    rcWork.Top,
                    sidePx,
                    workH,
                    insertAfter,
                    already ? NativeMethods.SWP_NOZORDER : 0);

                layout.Add("side", chosenSide);
                layout.Add("workArea", WindowUtils.RectToDict(rcWork));
                layout.Add("targetRect", new Dictionary<string, object> {
                    { "left", targetX }, { "top", rcWork.Top }, { "width", targetW }, { "height", workH }
                });
                layout.Add("companionRect", new Dictionary<string, object> {
                    { "left", compX }, { "top", rcWork.Top }, { "width", sidePx }, { "height", workH }
                });

                if (autoDock)
                {
                    _targetHwnd = targetHwnd;
                    _companionHwnd = companionHwnd;
                    _preferredSide = chosenSide;
                    _sidebarWidth = Math.Max(220, Math.Min(3200, sidebarWidth));
                    _sidebarWidthPx = sidePx;
                    _sidebarSizeDpi = dpi;
                    _customHeightDip = 0;
                    _customHeightPx = 0;
                    _companionInMoveSize = false;
                    _gap = clampedGap;
                    _requestedMode = "dock";
                    _lastZoomed = false;
                    InstallHooksOnThread();
                    SetDockState("dock", "snap-together", chosenSide, false);
                }
            });
            layout.Add("status", GetStatus());
            return layout;
        }

        public Dictionary<string, object> GetStatus()
        {
            lock (_stateLock)
            {
                Dictionary<string, object> d = new Dictionary<string, object>();
                d.Add("mode", _effectiveMode);
                d.Add("requestedMode", _requestedMode);
                d.Add("reason", _lastReason);
                d.Add("side", _actualSide);
                d.Add("preferredSide", _preferredSide);
                d.Add("sidebarWidth", _sidebarWidth);
                d.Add("customHeight", _customHeightDip);
                d.Add("gap", _gap);
                d.Add("targetHwnd", _targetHwnd.ToInt64());
                d.Add("companionHwnd", _companionHwnd.ToInt64());
                d.Add("hooksActive", _hooks.Count > 0);
                d.Add("isZoomed", _targetHwnd != IntPtr.Zero && NativeMethods.IsWindow(_targetHwnd) && NativeMethods.IsZoomed(_targetHwnd));
                return d;
            }
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }
            try
            {
                InvokeOnHookThread(delegate()
                {
                    UninstallHooksOnThread();
                    if (_companionHwnd != IntPtr.Zero && _companionHiddenByBridge && NativeMethods.IsWindow(_companionHwnd))
                    {
                        NativeMethods.ShowWindow(_companionHwnd, NativeMethods.SW_SHOWNOACTIVATE);
                        _companionHiddenByBridge = false;
                    }
                    _disposed = true;
                    Application.ExitThread();
                });
            }
            catch
            {
                _disposed = true;
            }
        }

        private static string NormalizeMode(string mode, string fallback)
        {
            if (mode == "dock" || mode == "pill" || mode == "hidden" || mode == "detached")
            {
                return mode;
            }
            return fallback;
        }
    }

    internal static class UiaAutomation
    {
        private sealed class ElementMatch
        {
            public AutomationElement Element;
            public string MatchedLabel;
            public bool ExactMatch;
            public double Top;
            public double Left;
            public int Order;
        }

        private sealed class ScanResult
        {
            public List<ElementMatch> Inputs;
            public List<ElementMatch> Sends;
            public List<ElementMatch> Stops;
            public List<ElementMatch> Copies;
            public List<ElementMatch> NewChats;
            public int NodesVisited;
            public bool TimedOut;

            public ScanResult()
            {
                Inputs = new List<ElementMatch>();
                Sends = new List<ElementMatch>();
                Stops = new List<ElementMatch>();
                Copies = new List<ElementMatch>();
                NewChats = new List<ElementMatch>();
                NodesVisited = 0;
                TimedOut = false;
            }
        }

        private static string MatchLabel(string name, string helpText, string autoId, List<string> labels, List<string> ids, out bool isExact)
        {
            isExact = false;
            if (!string.IsNullOrEmpty(autoId) && ids != null && ids.Count > 0)
            {
                for (int i = 0; i < ids.Count; i++)
                {
                    if (string.Equals(autoId, ids[i], StringComparison.OrdinalIgnoreCase))
                    {
                        isExact = true;
                        return "id:" + ids[i];
                    }
                }
            }
            string candidate = !string.IsNullOrEmpty(name) ? name.Trim() : (!string.IsNullOrEmpty(helpText) ? helpText.Trim() : string.Empty);
            if (candidate.Length == 0 || labels == null)
            {
                return null;
            }
            string candLower = candidate.ToLowerInvariant();
            for (int i = 0; i < labels.Count; i++)
            {
                string lbl = labels[i];
                if (candLower == lbl.ToLowerInvariant())
                {
                    isExact = true;
                    return lbl;
                }
            }
            for (int i = 0; i < labels.Count; i++)
            {
                string lbl = labels[i];
                if (lbl.Length >= 2 && candLower.Contains(lbl.ToLowerInvariant()))
                {
                    isExact = false;
                    return lbl;
                }
            }
            return null;
        }

        private static ScanResult ScanWindow(IntPtr hwnd, SelectorConfig cfg)
        {
            ScanResult scan = new ScanResult();
            AutomationElement root = AutomationElement.FromHandle(hwnd);
            if (root == null)
            {
                return scan;
            }

            Stopwatch sw = Stopwatch.StartNew();
            TreeWalker walker = TreeWalker.ControlViewWalker;
            Stack<KeyValuePair<AutomationElement, int>> stack = new Stack<KeyValuePair<AutomationElement, int>>();
            stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));
            int order = 0;

            while (stack.Count > 0)
            {
                if (scan.NodesVisited >= cfg.MaxNodes || sw.ElapsedMilliseconds >= cfg.MatchTimeoutMs)
                {
                    scan.TimedOut = true;
                    break;
                }
                KeyValuePair<AutomationElement, int> item = stack.Pop();
                AutomationElement el = item.Key;
                int depth = item.Value;
                scan.NodesVisited++;

                try
                {
                    AutomationElement.AutomationElementInformation info = el.Current;
                    if (!info.IsOffscreen)
                    {
                        ControlType ct = info.ControlType;
                        string name = info.Name ?? string.Empty;
                        string help = info.HelpText ?? string.Empty;
                        string autoId = info.AutomationId ?? string.Empty;

                        if (ct == ControlType.Edit || ct == ControlType.Document || ct == ControlType.ComboBox)
                        {
                            bool exact;
                            string matched = MatchLabel(name, help, autoId, cfg.InputLabels, cfg.InputIds, out exact);
                            if (matched != null)
                            {
                                AddMatch(scan.Inputs, el, info, matched, exact, order++);
                            }
                        }
                        if (ct == ControlType.Button || ct == ControlType.MenuItem || ct == ControlType.Hyperlink)
                        {
                            bool exact;
                            string matched = MatchLabel(name, help, autoId, cfg.SendLabels, cfg.SendIds, out exact);
                            if (matched != null)
                            {
                                AddMatch(scan.Sends, el, info, matched, exact, order++);
                            }
                            matched = MatchLabel(name, help, autoId, cfg.StopLabels, cfg.StopIds, out exact);
                            if (matched != null)
                            {
                                AddMatch(scan.Stops, el, info, matched, exact, order++);
                            }
                            matched = MatchLabel(name, help, autoId, cfg.CopyLabels, cfg.CopyIds, out exact);
                            if (matched != null)
                            {
                                AddMatch(scan.Copies, el, info, matched, exact, order++);
                            }
                            matched = MatchLabel(name, help, autoId, cfg.NewChatLabels, cfg.NewChatIds, out exact);
                            if (matched != null)
                            {
                                AddMatch(scan.NewChats, el, info, matched, exact, order++);
                            }
                        }
                    }

                    if (depth < cfg.MaxDepth)
                    {
                        AutomationElement child = walker.GetLastChild(el);
                        while (child != null)
                        {
                            stack.Push(new KeyValuePair<AutomationElement, int>(child, depth + 1));
                            child = walker.GetPreviousSibling(child);
                        }
                    }
                }
                catch
                {
                }
            }
            return scan;
        }

        private static void AddMatch(
            List<ElementMatch> list,
            AutomationElement el,
            AutomationElement.AutomationElementInformation info,
            string label,
            bool exact,
            int order)
        {
            double top = 0;
            double left = 0;
            try
            {
                System.Windows.Rect br = info.BoundingRectangle;
                if (!br.IsEmpty)
                {
                    top = br.Top;
                    left = br.Left;
                }
            }
            catch
            {
            }
            ElementMatch m = new ElementMatch();
            m.Element = el;
            m.MatchedLabel = label;
            m.ExactMatch = exact;
            m.Top = top;
            m.Left = left;
            m.Order = order;
            list.Add(m);
        }

        private static ElementMatch PickBestSingle(List<ElementMatch> list, bool preferBottom)
        {
            if (list.Count == 0)
            {
                return null;
            }
            ElementMatch best = list[0];
            for (int i = 1; i < list.Count; i++)
            {
                ElementMatch c = list[i];
                if (c.ExactMatch && !best.ExactMatch)
                {
                    best = c;
                    continue;
                }
                if (preferBottom && c.ExactMatch == best.ExactMatch)
                {
                    if (c.Top > best.Top + 4 || (Math.Abs(c.Top - best.Top) <= 4 && c.Order > best.Order))
                    {
                        best = c;
                    }
                }
            }
            return best;
        }

        private static bool TryInvoke(AutomationElement el)
        {
            object pattern;
            if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pattern))
            {
                ((InvokePattern)pattern).Invoke();
                return true;
            }
            return false;
        }

        public static Dictionary<string, object> ProbeUi(IntPtr hwnd, SelectorStore store)
        {
            Stopwatch sw = Stopwatch.StartNew();
            SelectorConfig cfg = store.GetConfig();
            ScanResult scan = ScanWindow(hwnd, cfg);
            sw.Stop();

            ElementMatch bestInput = PickBestSingle(scan.Inputs, true);
            ElementMatch bestSend = PickBestSingle(scan.Sends, true);
            ElementMatch bestStop = PickBestSingle(scan.Stops, true);
            ElementMatch bestCopy = PickBestSingle(scan.Copies, true);
            ElementMatch bestNew = PickBestSingle(scan.NewChats, false);

            Dictionary<string, object> matchedLabels = new Dictionary<string, object>();
            matchedLabels.Add("input", bestInput != null ? bestInput.MatchedLabel : null);
            matchedLabels.Add("send", bestSend != null ? bestSend.MatchedLabel : null);
            matchedLabels.Add("stop", bestStop != null ? bestStop.MatchedLabel : null);
            matchedLabels.Add("copy", bestCopy != null ? bestCopy.MatchedLabel : null);
            matchedLabels.Add("newChat", bestNew != null ? bestNew.MatchedLabel : null);

            Dictionary<string, object> matchedCounts = new Dictionary<string, object>();
            matchedCounts.Add("input", scan.Inputs.Count);
            matchedCounts.Add("send", scan.Sends.Count);
            matchedCounts.Add("stop", scan.Stops.Count);
            matchedCounts.Add("copy", scan.Copies.Count);
            matchedCounts.Add("newChat", scan.NewChats.Count);

            Dictionary<string, object> res = new Dictionary<string, object>();
            res.Add("inputFound", bestInput != null);
            res.Add("sendFound", bestSend != null);
            res.Add("stopFound", bestStop != null);
            res.Add("copyFound", bestCopy != null);
            res.Add("newChatFound", bestNew != null);
            res.Add("matchedLabels", matchedLabels);
            res.Add("matchedCounts", matchedCounts);
            res.Add("nodesVisited", scan.NodesVisited);
            res.Add("timedOut", scan.TimedOut);
            res.Add("selectorsPath", cfg.SourcePath);
            res.Add("elapsedMs", sw.ElapsedMilliseconds);
            return res;
        }

        private static bool TryInvokeAtMentionSkill(IntPtr hwnd, string skillName, bool allowMouseClick, out string matchedItemName)
        {
            matchedItemName = null;
            if (string.IsNullOrEmpty(skillName))
            {
                return false;
            }
            try
            {
                AutomationElement root = AutomationElement.FromHandle(hwnd);
                if (root == null) return false;
                Condition menuCond = new PropertyCondition(
                    AutomationElement.ControlTypeProperty,
                    ControlType.MenuItem);
                AutomationElementCollection items = root.FindAll(TreeScope.Descendants, menuCond);
                if (items == null) return false;

                string lowerSkill = skillName.ToLowerInvariant();
                foreach (AutomationElement item in items)
                {
                    if (item == null) continue;
                    string autoId = string.Empty;
                    string name = string.Empty;
                    try
                    {
                        autoId = item.Current.AutomationId ?? string.Empty;
                        name = item.Current.Name ?? string.Empty;
                    }
                    catch
                    {
                        continue;
                    }
                    if (!autoId.StartsWith("at-mentions-v2-item-", StringComparison.OrdinalIgnoreCase) &&
                        name.IndexOf(skillName, StringComparison.OrdinalIgnoreCase) < 0)
                    {
                        continue;
                    }
                    string lowerName = name.ToLowerInvariant();
                    if (lowerName.StartsWith(lowerSkill + ",", StringComparison.Ordinal) ||
                        lowerName.StartsWith(lowerSkill + " ", StringComparison.Ordinal) ||
                        string.Equals(lowerName, lowerSkill, StringComparison.Ordinal) ||
                        lowerName.Contains(lowerSkill))
                    {
                        matchedItemName = name;
                        if (TryInvoke(item))
                        {
                            return true;
                        }
                        if (allowMouseClick)
                        {
                            try
                            {
                                System.Windows.Rect br = item.Current.BoundingRectangle;
                                if (!br.IsEmpty && br.Width > 4 && br.Height > 4)
                                {
                                    ClipboardHelper.ClickAt((int)(br.Left + br.Width / 2), (int)(br.Top + br.Height / 2));
                                    return true;
                                }
                            }
                            catch
                            {
                            }
                        }
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static bool TryPasteChunk(IntPtr hwnd, string chunk, out bool restored, out int skippedFormats)
        {
            if (hwnd != IntPtr.Zero && NativeMethods.GetForegroundWindow() != hwnd)
            {
                restored = false;
                skippedFormats = 0;
                return false;
            }
            ClipboardHelper.ClipboardSnapshot snapshot = ClipboardHelper.CaptureSnapshot();
            skippedFormats = snapshot.SkippedFormatCount;
            bool ok = ClipboardHelper.SetUnicodeTextWithExclusion(chunk ?? string.Empty);
            if (!ok)
            {
                restored = ClipboardHelper.RestoreSnapshot(snapshot);
                return false;
            }
            try
            {
                Thread.Sleep(40);
                // Re-verify foreground right before Ctrl+V so a late focus change/reload never pastes into another app
                if (hwnd != IntPtr.Zero && NativeMethods.GetForegroundWindow() != hwnd)
                {
                    return false;
                }
                ClipboardHelper.SendCtrlV();
                // Mandatory 150ms sleep after Ctrl+V before restoring previous clipboard
                Thread.Sleep(150);
            }
            finally
            {
                restored = ClipboardHelper.RestoreSnapshot(snapshot);
            }
            return true;
        }

        private static string TryReadInputValue(ElementMatch input)
        {
            if (input == null || input.Element == null) return null;
            try
            {
                object patObj;
                if (input.Element.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                {
                    ValuePattern vp = patObj as ValuePattern;
                    if (vp != null) return vp.Current.Value ?? string.Empty;
                }
            }
            catch
            {
            }
            try
            {
                object tpObj;
                if (input.Element.TryGetCurrentPattern(TextPattern.Pattern, out tpObj))
                {
                    TextPattern tp = tpObj as TextPattern;
                    if (tp != null && tp.DocumentRange != null)
                    {
                        return tp.DocumentRange.GetText(512) ?? string.Empty;
                    }
                }
            }
            catch
            {
            }
            return null;
        }

        private static bool IsInputElementAlive(ElementMatch input)
        {
            if (input == null || input.Element == null) return false;
            try
            {
                if (input.Element.Current.IsOffscreen) return false;
                System.Windows.Rect br = input.Element.Current.BoundingRectangle;
                return !br.IsEmpty && br.Width > 20 && br.Height > 12;
            }
            catch
            {
                return false;
            }
        }

        private static ElementMatch WaitForStableInput(
            IntPtr hwnd,
            SelectorConfig cfg,
            ElementMatch current,
            int maxWaitMs,
            out bool reloaded,
            out ScanResult lastScan)
        {
            lastScan = null;
            if (IsInputElementAlive(current))
            {
                reloaded = false;
                return current;
            }
            reloaded = true;
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < maxWaitMs)
            {
                try
                {
                    lastScan = ScanWindow(hwnd, cfg);
                    ElementMatch fresh = PickBestSingle(lastScan.Inputs, true);
                    if (IsInputElementAlive(fresh))
                    {
                        Thread.Sleep(350);
                        if (IsInputElementAlive(fresh))
                        {
                            return fresh;
                        }
                    }
                }
                catch
                {
                }
                Thread.Sleep(250);
            }
            return null;
        }

        private static bool FocusAndClickLiveInput(
            IntPtr hwnd,
            SelectorConfig cfg,
            ref ElementMatch input,
            int maxWaitMs,
            ref bool pageReloaded)
        {
            bool dummyAttach;
            WindowUtils.FocusWindow(hwnd, out dummyAttach);
            bool didReload;
            ScanResult scan;
            input = WaitForStableInput(hwnd, cfg, input, maxWaitMs, out didReload, out scan);
            if (didReload) pageReloaded = true;
            if (input == null) return false;

            bool focusedInput = false;
            try
            {
                input.Element.SetFocus();
                focusedInput = true;
                Thread.Sleep(80);
            }
            catch
            {
            }
            if (ClickInputElement(input))
            {
                focusedInput = true;
            }
            // Wait briefly and check if the click itself woke an idle page and triggered a reload
            Thread.Sleep(260);
            if (!IsInputElementAlive(input))
            {
                pageReloaded = true;
                input = WaitForStableInput(hwnd, cfg, null, maxWaitMs, out didReload, out scan);
                if (input == null) return false;
                try
                {
                    input.Element.SetFocus();
                    focusedInput = true;
                    Thread.Sleep(80);
                }
                catch
                {
                }
                if (ClickInputElement(input))
                {
                    focusedInput = true;
                }
            }
            return focusedInput;
        }

        private static bool VerifyInputHasTextOrSendReady(
            IntPtr hwnd,
            SelectorConfig cfg,
            ElementMatch input,
            int waitMs,
            out ElementMatch enabledSendBtn,
            out int copyCountBeforeSubmit)
        {
            enabledSendBtn = null;
            copyCountBeforeSubmit = 0;
            Stopwatch sw = Stopwatch.StartNew();
            do
            {
                bool hasText = !IsInputBlank(input, null);
                try
                {
                    ScanResult s = ScanWindow(hwnd, cfg);
                    copyCountBeforeSubmit = s.Copies.Count;
                    ElementMatch candSend = PickBestSingle(s.Sends, true);
                    bool sendReady = false;
                    if (candSend != null && candSend.Element != null)
                    {
                        try
                        {
                            sendReady = candSend.Element.Current.IsEnabled;
                        }
                        catch
                        {
                        }
                    }
                    if (sendReady)
                    {
                        enabledSendBtn = candSend;
                        return true;
                    }
                    if (hasText)
                    {
                        return true;
                    }
                }
                catch
                {
                    if (hasText) return true;
                }
                if (sw.ElapsedMilliseconds >= waitMs) break;
                Thread.Sleep(150);
            }
            while (sw.ElapsedMilliseconds < waitMs);
            return false;
        }

        private static bool ClickInputElement(ElementMatch input)
        {
            if (input == null || input.Element == null) return false;
            try
            {
                System.Windows.Rect br = input.Element.Current.BoundingRectangle;
                if (!br.IsEmpty && br.Width > 4 && br.Height > 4)
                {
                    int x = (int)(br.Left + Math.Min(80.0, br.Width / 3.0));
                    int y = (int)(br.Top + br.Height / 2.0);
                    ClipboardHelper.ClickAt(x, y);
                    Thread.Sleep(140);
                    return true;
                }
            }
            catch
            {
            }
            return false;
        }

        private static void TryParseLeadingSkill(string fullText, out string skillName, out string remainderText)
        {
            skillName = null;
            remainderText = fullText ?? string.Empty;
            if (!string.IsNullOrEmpty(fullText) && fullText.StartsWith("@", StringComparison.Ordinal))
            {
                int spaceIdx = fullText.IndexOf(' ');
                if (spaceIdx > 1 && spaceIdx <= 66)
                {
                    string candidate = fullText.Substring(1, spaceIdx - 1);
                    bool valid = true;
                    for (int i = 0; i < candidate.Length; i++)
                    {
                        char ch = candidate[i];
                        bool okChar = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                                      (ch >= '0' && ch <= '9') || ch == '-' || ch == '_';
                        if (!okChar) { valid = false; break; }
                    }
                    if (valid)
                    {
                        skillName = candidate;
                        remainderText = fullText.Substring(spaceIdx + 1);
                    }
                }
            }
        }

        private static IntPtr MakeLParam(int x, int y)
        {
            int packed = (x & 0xFFFF) | ((y & 0xFFFF) << 16);
            return new IntPtr(packed);
        }

        private static bool TryScrollIntoView(ElementMatch input)
        {
            if (input == null || input.Element == null) return false;
            try
            {
                object patObj;
                if (input.Element.TryGetCurrentPattern(ScrollItemPattern.Pattern, out patObj))
                {
                    ScrollItemPattern sp = patObj as ScrollItemPattern;
                    if (sp != null)
                    {
                        sp.ScrollIntoView();
                        return true;
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        private static bool IsInputBlank(ElementMatch input, string baselineValue)
        {
            if (input == null || input.Element == null) return true;
            try
            {
                string cls = input.Element.Current.ClassName ?? string.Empty;
                if (cls.IndexOf("ql-blank", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }
            catch
            {
            }
            string val = TryReadInputValue(input);
            string trimmed = (val ?? string.Empty).Trim();
            if (trimmed.Length == 0)
            {
                return true;
            }
            if (!string.IsNullOrEmpty(baselineValue) &&
                string.Equals(trimmed, baselineValue.Trim(), StringComparison.Ordinal))
            {
                return true;
            }
            if (string.Equals(trimmed, "Ask a follow-up", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, "Ask Gemini", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, "Enter a prompt for Gemini", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, "Describe a task", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, "向 Gemini 提问", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(trimmed, "向 Gemini 提問", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            return false;
        }

        private static void PostUnicodeChars(IntPtr hwnd, string text)
        {
            if (string.IsNullOrEmpty(text)) return;
            IntPtr charLp = new IntPtr(1);
            for (int i = 0; i < text.Length; i++)
            {
                char ch = text[i];
                if (ch == '\r') continue;
                if (ch == '\n') ch = ' ';
                NativeMethods.PostMessage(hwnd, NativeMethods.WM_CHAR, new IntPtr((int)ch), charLp);
                if ((i & 7) == 7)
                {
                    Thread.Sleep(2);
                }
            }
        }

        private static void TryClearBackgroundInput(ElementMatch input)
        {
            if (input == null || input.Element == null) return;
            try
            {
                object patObj;
                if (input.Element.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                {
                    ValuePattern vp = patObj as ValuePattern;
                    if (vp != null && !vp.Current.IsReadOnly)
                    {
                        vp.SetValue(string.Empty);
                        Thread.Sleep(150);
                        TryScrollIntoView(input);
                        Thread.Sleep(150);
                    }
                }
            }
            catch
            {
            }
        }

        private static bool IsBackgroundInputUsable(ElementMatch input)
        {
            if (input == null || input.Element == null) return false;
            try
            {
                object patObj;
                if (!input.Element.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
                {
                    return false;
                }
                ValuePattern vp = patObj as ValuePattern;
                if (vp == null) return false;
                return !vp.Current.IsReadOnly;
            }
            catch
            {
                return false;
            }
        }

        private static string ExtractVerificationSnippet(string fullText)
        {
            string trimmed = (fullText ?? string.Empty).Trim();
            if (trimmed.Length == 0) return string.Empty;
            int tnIdx = trimmed.IndexOf("tn_", StringComparison.OrdinalIgnoreCase);
            if (tnIdx >= 0)
            {
                int end = tnIdx;
                int limit = Math.Min(trimmed.Length, tnIdx + 24);
                while (end < limit)
                {
                    char c = trimmed[end];
                    if (c == ' ' || c == '\t' || c == '\r' || c == '\n' ||
                        c == ')' || c == '）' || c == ',' || c == '，' ||
                        c == '；' || c == ';' || c == '。')
                    {
                        break;
                    }
                    end++;
                }
                if (end > tnIdx + 3)
                {
                    return trimmed.Substring(tnIdx, end - tnIdx);
                }
            }
            return trimmed.Substring(0, Math.Min(16, trimmed.Length));
        }

        private static bool VerifyBackgroundInputReady(
            IntPtr hwnd,
            SelectorConfig cfg,
            ElementMatch input,
            ValuePattern vp,
            string fullText,
            string baselineVal,
            string expectedSnippet,
            bool autoSend,
            int waitMs,
            out ElementMatch enabledSendBtn,
            out int copyCountBeforeSubmit)
        {
            enabledSendBtn = null;
            copyCountBeforeSubmit = 0;
            bool retriedSetValue = false;
            string trimmedFull = (fullText ?? string.Empty).Trim();
            int minAcceptableLen = Math.Min(12, trimmedFull.Length);
            Stopwatch sw = Stopwatch.StartNew();
            do
            {
                TryScrollIntoView(input);
                Thread.Sleep(140);
                bool notBlank = !IsInputBlank(input, baselineVal);
                bool textMatched = false;
                if (notBlank)
                {
                    if (string.IsNullOrEmpty(expectedSnippet))
                    {
                        textMatched = true;
                    }
                    else
                    {
                        string curVal = TryReadInputValue(input) ?? string.Empty;
                        if (curVal.IndexOf(expectedSnippet, StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            textMatched = true;
                        }
                        else if (minAcceptableLen > 0 && curVal.Trim().Length >= minAcceptableLen && !string.Equals(curVal.Trim(), (baselineVal ?? string.Empty).Trim(), StringComparison.Ordinal))
                        {
                            textMatched = true;
                        }
                    }
                }
                if (!textMatched && !retriedSetValue && vp != null && sw.ElapsedMilliseconds >= 1000)
                {
                    retriedSetValue = true;
                    try
                    {
                        vp.SetValue(fullText ?? string.Empty);
                    }
                    catch
                    {
                    }
                    Thread.Sleep(200);
                    TryScrollIntoView(input);
                    Thread.Sleep(150);
                }
                try
                {
                    ScanResult s = ScanWindow(hwnd, cfg);
                    copyCountBeforeSubmit = s.Copies.Count;
                    ElementMatch candSend = PickBestSingle(s.Sends, true);
                    bool sendReady = false;
                    if (candSend != null && candSend.Element != null)
                    {
                        try
                        {
                            sendReady = candSend.Element.Current.IsEnabled;
                        }
                        catch
                        {
                        }
                    }
                    if (sendReady)
                    {
                        enabledSendBtn = candSend;
                    }
                    if (textMatched && (!autoSend || sendReady))
                    {
                        return true;
                    }
                }
                catch
                {
                    if (textMatched && !autoSend) return true;
                }
                if (sw.ElapsedMilliseconds >= waitMs) break;
            }
            while (sw.ElapsedMilliseconds < waitMs);
            return false;
        }

        private static bool TryBackgroundPostMessageSend(
            IntPtr hwnd,
            string fullText,
            bool autoSend,
            string skillName,
            string remainderText,
            SelectorStore store,
            out Dictionary<string, object> result,
            out string failReason)
        {
            result = null;
            failReason = null;
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd) || NativeMethods.IsIconic(hwnd))
            {
                failReason = "window_invalid_or_minimized";
                return false;
            }
            if (NativeMethods.GetForegroundWindow() != hwnd)
            {
                // Empirical Electron 45 check: unfocused PostMessage with WM_ACTIVATE/WM_LBUTTONDOWN steals focus even with WS_EX_NOACTIVATE
                failReason = "postmsg_requires_unfocused_support";
                return false;
            }
            SelectorConfig cfg = store.GetConfig();
            ScanResult scan;
            try
            {
                scan = ScanWindow(hwnd, cfg);
            }
            catch
            {
                failReason = "scan_failed";
                return false;
            }
            ElementMatch input = PickBestSingle(scan.Inputs, true);
            if (!IsInputElementAlive(input))
            {
                failReason = "input_not_found";
                return false;
            }

            NativeMethods.POINT pt;
            try
            {
                System.Windows.Rect br = input.Element.Current.BoundingRectangle;
                pt.X = (int)(br.Left + Math.Min(80.0, br.Width / 3.0));
                pt.Y = (int)(br.Top + br.Height / 2.0);
                if (!NativeMethods.ScreenToClient(hwnd, ref pt))
                {
                    failReason = "screen_to_client_failed";
                    return false;
                }
            }
            catch
            {
                failReason = "bounds_unavailable";
                return false;
            }

            int copyCountBeforeSubmit = scan.Copies.Count;
            string baselineVal = TryReadInputValue(input);
            IntPtr lParam = MakeLParam(pt.X, pt.Y);
            bool skillChipTriggered = false;
            string skillChipMatchedName = null;

            // Wake Chromium Aura internally WITHOUT changing Z-order, foreground window, cursor, or clipboard
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_ACTIVATE, new IntPtr(NativeMethods.WA_ACTIVE), IntPtr.Zero);
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_SETFOCUS, IntPtr.Zero, IntPtr.Zero);
            Thread.Sleep(50);
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_MOUSEMOVE, IntPtr.Zero, lParam);
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_LBUTTONDOWN, new IntPtr(NativeMethods.MK_LBUTTON), lParam);
            Thread.Sleep(25);
            NativeMethods.PostMessage(hwnd, NativeMethods.WM_LBUTTONUP, IntPtr.Zero, lParam);
            Thread.Sleep(80);

            try
            {
                if (!string.IsNullOrEmpty(skillName))
                {
                    IntPtr lpAt = new IntPtr(1 | ((int)NativeMethods.MapVirtualKeyW(0x32, 0) << 16));
                    NativeMethods.PostMessage(hwnd, NativeMethods.WM_CHAR, new IntPtr((int)'@'), lpAt);
                    for (int attempt = 0; attempt < 4; attempt++)
                    {
                        Thread.Sleep(130);
                        if (TryInvokeAtMentionSkill(hwnd, skillName, false, out skillChipMatchedName))
                        {
                            skillChipTriggered = true;
                            Thread.Sleep(200);
                            break;
                        }
                    }

                    if (skillChipTriggered)
                    {
                        if (!string.IsNullOrEmpty(remainderText))
                        {
                            PostUnicodeChars(hwnd, " " + remainderText);
                        }
                    }
                    else
                    {
                        string curCheck = TryReadInputValue(input);
                        if (IsInputBlank(input, baselineVal) || (curCheck.IndexOf('@') < 0 && curCheck.IndexOf('＠') < 0))
                        {
                            failReason = "wm_char_ignored_unfocused";
                            return false;
                        }
                        PostUnicodeChars(hwnd, skillName + " " + remainderText);
                    }
                }
                else
                {
                    PostUnicodeChars(hwnd, fullText);
                    Thread.Sleep(120);
                    if (IsInputBlank(input, baselineVal))
                    {
                        failReason = "wm_char_ignored_unfocused";
                        return false;
                    }
                }

                Thread.Sleep(120);
                ElementMatch enabledSendBtn;
                bool ready = VerifyBackgroundInputReady(hwnd, cfg, input, null, fullText, baselineVal, ExtractVerificationSnippet(fullText), autoSend, 900, out enabledSendBtn, out copyCountBeforeSubmit);
                if (!ready)
                {
                    TryClearBackgroundInput(input);
                    failReason = IsInputBlank(input, baselineVal) ? "wm_char_ignored_unfocused" : "send_not_enabled";
                    return false;
                }

                string submitMethod = "uia-background-postmsg-set";
                if (autoSend)
                {
                    bool invoked = false;
                    try
                    {
                        invoked = TryInvoke(enabledSendBtn.Element);
                    }
                    catch
                    {
                        invoked = false;
                    }
                    if (!invoked)
                    {
                        NativeMethods.PostMessage(hwnd, NativeMethods.WM_KEYDOWN, new IntPtr((int)NativeMethods.VK_RETURN), IntPtr.Zero);
                        Thread.Sleep(20);
                        NativeMethods.PostMessage(hwnd, NativeMethods.WM_KEYUP, new IntPtr((int)NativeMethods.VK_RETURN), IntPtr.Zero);
                        submitMethod = "uia-background-postmsg-enter";
                    }
                    else
                    {
                        submitMethod = "uia-background-postmsg-send";
                    }

                    bool submitted = false;
                    Stopwatch sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 1200)
                    {
                        TryScrollIntoView(input);
                        Thread.Sleep(150);
                        if (IsInputBlank(input, baselineVal))
                        {
                            submitted = true;
                            break;
                        }
                        try
                        {
                            ScanResult afterScan = ScanWindow(hwnd, cfg);
                            if (afterScan.Stops.Count > 0)
                            {
                                submitted = true;
                                break;
                            }
                            ElementMatch afterSend = PickBestSingle(afterScan.Sends, true);
                            if (afterSend == null || !afterSend.Element.Current.IsEnabled)
                            {
                                submitted = true;
                                break;
                            }
                        }
                        catch
                        {
                        }
                    }
                    if (!submitted)
                    {
                        TryClearBackgroundInput(input);
                        failReason = "submit_not_confirmed";
                        return false;
                    }
                }

                Dictionary<string, object> okRes = new Dictionary<string, object>();
                okRes.Add("ok", true);
                okRes.Add("sendMode", "background-postmsg");
                okRes.Add("focusedTarget", false);
                okRes.Add("usedAttachThreadInput", false);
                okRes.Add("inputFound", true);
                okRes.Add("focusedInput", false);
                okRes.Add("pageReloaded", false);
                okRes.Add("copyCountBeforeSubmit", copyCountBeforeSubmit);
                okRes.Add("clipboardRestored", true);
                okRes.Add("skippedClipboardFormats", 0);
                okRes.Add("restoredPreviousForeground", false);
                okRes.Add("submitMethod", submitMethod);
                okRes.Add("chars", (fullText ?? string.Empty).Length);
                if (!string.IsNullOrEmpty(skillName))
                {
                    okRes.Add("skillName", skillName);
                    okRes.Add("skillChipTriggered", skillChipTriggered);
                    if (skillChipMatchedName != null) okRes.Add("skillChipMatchedName", skillChipMatchedName);
                }
                result = okRes;
                return true;
            }
            finally
            {
                if (NativeMethods.GetForegroundWindow() != hwnd)
                {
                    NativeMethods.PostMessage(hwnd, NativeMethods.WM_KILLFOCUS, IntPtr.Zero, IntPtr.Zero);
                    NativeMethods.PostMessage(hwnd, NativeMethods.WM_ACTIVATE, new IntPtr(NativeMethods.WA_INACTIVE), IntPtr.Zero);
                }
            }
        }

        private static bool TryBackgroundSendText(
            IntPtr hwnd,
            string fullText,
            bool autoSend,
            string skillName,
            SelectorStore store,
            out Dictionary<string, object> result,
            out string failReason)
        {
            result = null;
            failReason = null;
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd))
            {
                failReason = "window_invalid";
                return false;
            }
            bool isIconic = NativeMethods.IsIconic(hwnd);
            IntPtr prevFg = NativeMethods.GetForegroundWindow();
            IntPtr prevZ = NativeMethods.GetWindow(hwnd, NativeMethods.GW_HWNDPREV);
            bool useDisableGuard = !isIconic && prevFg != hwnd;
            bool disabledApplied = false;

            SelectorConfig cfg = store.GetConfig();
            ScanResult scan;
            try
            {
                scan = ScanWindow(hwnd, cfg);
            }
            catch
            {
                failReason = "scan_failed";
                return false;
            }
            ElementMatch input = PickBestSingle(scan.Inputs, true);
            if (!IsBackgroundInputUsable(input))
            {
                failReason = "input_not_found";
                return false;
            }
            object patObj;
            if (!input.Element.TryGetCurrentPattern(ValuePattern.Pattern, out patObj))
            {
                failReason = "no_value_pattern";
                return false;
            }
            ValuePattern vp = patObj as ValuePattern;
            if (vp == null)
            {
                failReason = "no_value_pattern";
                return false;
            }
            try
            {
                if (vp.Current.IsReadOnly)
                {
                    failReason = "value_readonly";
                    return false;
                }
            }
            catch
            {
                failReason = "value_readonly_check_failed";
                return false;
            }

            try
            {
                if (useDisableGuard)
                {
                    // Option A: empirically prevents un-minimized Chromium from raising Z-order during ValuePattern.SetValue
                    NativeMethods.EnableWindow(hwnd, false);
                    disabledApplied = true;
                }

                // Flush deferred Blink AX tree BEFORE reading baselineVal so prior-turn stale text is cleared
                TryScrollIntoView(input);
                Thread.Sleep(120);

                int copyCountBeforeSubmit = scan.Copies.Count;
                string baselineVal = TryReadInputValue(input);
                string expectedSnippet = ExtractVerificationSnippet(fullText);
                try
                {
                    vp.SetValue(fullText ?? string.Empty);
                }
                catch
                {
                    failReason = "set_value_threw";
                    return false;
                }

                // Crucial for Electron 45: ScrollIntoView flushes deferred Blink AX tree immediately
                Thread.Sleep(180);
                TryScrollIntoView(input);
                Thread.Sleep(180);

                ElementMatch enabledSendBtn;
                bool ready = VerifyBackgroundInputReady(hwnd, cfg, input, vp, fullText, baselineVal, expectedSnippet, autoSend, 3000, out enabledSendBtn, out copyCountBeforeSubmit);
                if (!ready)
                {
                    TryClearBackgroundInput(input);
                    failReason = IsInputBlank(input, baselineVal) ? "set_value_empty" : "send_not_enabled";
                    return false;
                }

                if (autoSend)
                {
                    bool invoked = false;
                    try
                    {
                        invoked = TryInvoke(enabledSendBtn.Element);
                    }
                    catch
                    {
                        invoked = false;
                    }
                    if (!invoked)
                    {
                        TryClearBackgroundInput(input);
                        failReason = "invoke_failed";
                        return false;
                    }

                    // Confirm background submit actually fired (editor cleared/blank, Stop button appeared, or Send disabled)
                    bool submitted = false;
                    bool retriedInvoke = false;
                    int pollIdx = 0;
                    Stopwatch sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 3500)
                    {
                        TryScrollIntoView(input);
                        Thread.Sleep(150);
                        pollIdx++;
                        if (IsInputBlank(input, baselineVal))
                        {
                            submitted = true;
                            break;
                        }
                        if (pollIdx % 2 == 0 || sw.ElapsedMilliseconds >= 400)
                        {
                            try
                            {
                                ScanResult afterScan = ScanWindow(hwnd, cfg);
                                if (afterScan.Stops.Count > 0)
                                {
                                    submitted = true;
                                    break;
                                }
                                ElementMatch afterSend = PickBestSingle(afterScan.Sends, true);
                                if (afterSend == null || !afterSend.Element.Current.IsEnabled)
                                {
                                    submitted = true;
                                    break;
                                }
                                if (!retriedInvoke && sw.ElapsedMilliseconds >= 1400 && afterSend != null && afterSend.Element.Current.IsEnabled)
                                {
                                    retriedInvoke = true;
                                    try { TryInvoke(afterSend.Element); } catch { }
                                }
                            }
                            catch
                            {
                            }
                        }
                    }
                    if (!submitted)
                    {
                        TryClearBackgroundInput(input);
                        failReason = "submit_not_confirmed";
                        return false;
                    }
                }

                bool zRaised = useDisableGuard && prevZ != IntPtr.Zero && prevZ != hwnd && NativeMethods.GetWindow(hwnd, NativeMethods.GW_HWNDPREV) != prevZ;
                bool stayedMinimized = NativeMethods.IsIconic(hwnd);

                Dictionary<string, object> bgRes = new Dictionary<string, object>();
                bgRes.Add("ok", true);
                bgRes.Add("sendMode", isIconic ? "background-uia-minimized" : (useDisableGuard ? (zRaised ? "foreground-restored" : "background-uia-no-raise") : "background-uia"));
                bgRes.Add("wasMinimized", isIconic);
                bgRes.Add("stayedMinimized", stayedMinimized);
                bgRes.Add("zOrderPreserved", !zRaised);
                bgRes.Add("focusedTarget", zRaised);
                bgRes.Add("usedAttachThreadInput", false);
                bgRes.Add("inputFound", true);
                bgRes.Add("focusedInput", false);
                bgRes.Add("pageReloaded", false);
                bgRes.Add("copyCountBeforeSubmit", copyCountBeforeSubmit);
                bgRes.Add("clipboardRestored", true);
                bgRes.Add("skippedClipboardFormats", 0);
                bgRes.Add("restoredPreviousForeground", false);
                bgRes.Add("submitMethod", autoSend ? "uia-background-send-button" : "uia-background-set-value");
                bgRes.Add("chars", (fullText ?? string.Empty).Length);
                if (!string.IsNullOrEmpty(skillName))
                {
                    bgRes.Add("skillName", skillName);
                    bgRes.Add("skillChipTriggered", true);
                }
                result = bgRes;
                return true;
            }
            finally
            {
                if (disabledApplied)
                {
                    try { NativeMethods.EnableWindow(hwnd, true); } catch { }
                }
                if (useDisableGuard)
                {
                    if (prevZ != IntPtr.Zero && prevZ != hwnd && NativeMethods.IsWindow(prevZ) && NativeMethods.GetWindow(hwnd, NativeMethods.GW_HWNDPREV) != prevZ)
                    {
                        try
                        {
                            NativeMethods.SetWindowPos(
                                hwnd,
                                prevZ,
                                0, 0, 0, 0,
                                NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER);
                        }
                        catch
                        {
                        }
                    }
                    if (prevFg != IntPtr.Zero && prevFg != hwnd && NativeMethods.IsWindow(prevFg) && NativeMethods.GetForegroundWindow() == hwnd)
                    {
                        try { NativeMethods.SetForegroundWindow(prevFg); } catch { }
                    }
                }
            }
        }

        public static Dictionary<string, object> SendText(
            IntPtr hwnd,
            string text,
            bool autoSend,
            bool useCtrlEnter,
            SelectorStore store)
        {
            string fullText = text ?? string.Empty;
            string skillName;
            string remainderText;
            TryParseLeadingSkill(fullText, out skillName, out remainderText);

            // Capture user's current foreground window, minimized state, & Gemini's Z-order BEFORE touching focus
            bool wasIconic = hwnd != IntPtr.Zero && NativeMethods.IsWindow(hwnd) && NativeMethods.IsIconic(hwnd);
            IntPtr prevFg = NativeMethods.GetForegroundWindow();
            IntPtr prevZ = (hwnd != IntPtr.Zero && NativeMethods.IsWindow(hwnd))
                ? NativeMethods.GetWindow(hwnd, NativeMethods.GW_HWNDPREV)
                : IntPtr.Zero;
            bool shouldRestore = prevFg != IntPtr.Zero && prevFg != hwnd && NativeMethods.IsWindow(prevFg);

            string bgPostMsgReason = null;
            string bgUiaReason = null;

            if (wasIconic || prevFg != hwnd)
            {
                // Silent background path FIRST for BOTH minimized and un-minimized-behind-windows (zero popup, zero raise)
                bgPostMsgReason = wasIconic ? "skipped_minimized" : "skipped_background_unfocused";
                Dictionary<string, object> bgRes;
                if (TryBackgroundSendText(hwnd, fullText, autoSend, skillName, store, out bgRes, out bgUiaReason))
                {
                    bgRes.Add("bgPostMsgReason", bgPostMsgReason);
                    return bgRes;
                }
            }
            else
            {
                // Gemini is already foreground: PostMessageW gets full @ skill chip cleanly
                Dictionary<string, object> bgPostRes;
                if (TryBackgroundPostMessageSend(hwnd, fullText, autoSend, skillName, remainderText, store, out bgPostRes, out bgPostMsgReason))
                {
                    return bgPostRes;
                }

                Dictionary<string, object> bgRes;
                if (TryBackgroundSendText(hwnd, fullText, autoSend, skillName, store, out bgRes, out bgUiaReason))
                {
                    bgRes.Add("bgPostMsgReason", bgPostMsgReason);
                    return bgRes;
                }
            }

            // Tier 2: Foreground paste/send fallback with immediate restoration of previous foreground & Z-order
            SelectorConfig cfg = store.GetConfig();
            try
            {
                bool usedAttach;
                bool focused = WindowUtils.FocusWindow(hwnd, out usedAttach);
                if (!focused)
                {
                    throw new InvalidOperationException("Failed to bring target window to foreground for paste");
                }
                // Give Chromium renderer time to complete window activation before scanning/input events
                Thread.Sleep(150);

                ScanResult scan = ScanWindow(hwnd, cfg);
                ElementMatch input = PickBestSingle(scan.Inputs, true);
                ElementMatch sendBtn = PickBestSingle(scan.Sends, true);

                bool pageReloaded = false;
                bool focusedInput = FocusAndClickLiveInput(hwnd, cfg, ref input, 7000, ref pageReloaded);
                if (input == null)
                {
                    Dictionary<string, object> notReady = new Dictionary<string, object>();
                    notReady.Add("ok", false);
                    notReady.Add("sendMode", shouldRestore ? "foreground-restored" : "foreground");
                    notReady.Add("restoredPreviousForeground", shouldRestore);
                    notReady.Add("focusedTarget", focused);
                    notReady.Add("usedAttachThreadInput", usedAttach);
                    notReady.Add("inputFound", false);
                    notReady.Add("focusedInput", false);
                    notReady.Add("pageReloaded", pageReloaded);
                    notReady.Add("error", "Gemini 输入框未就绪（页面可能仍在刷新或未打开对话界面），已取消粘贴。");
                    return notReady;
                }

                bool skillChipTriggered = false;
                string skillChipMatchedName = null;
                bool restored = false;
                int skippedFormats = 0;
                bool entryConfirmed = false;
                ElementMatch enabledSendBtn = null;
                int copyCountBeforeSubmit = scan.Copies.Count;

                for (int entryPass = 0; entryPass < 2; entryPass++)
                {
                    skillChipTriggered = false;
                    skillChipMatchedName = null;

                    if (entryPass > 0)
                    {
                        Thread.Sleep(400);
                        input = null;
                        focusedInput = FocusAndClickLiveInput(hwnd, cfg, ref input, 6000, ref pageReloaded);
                        if (input == null)
                        {
                            break;
                        }
                    }

                    if (!string.IsNullOrEmpty(skillName))
                    {
                        // First attempt: real Shift+2 keystroke opens Gemini's @ Skills dropdown reliably
                        ClipboardHelper.SendAtKey();
                        for (int attempt = 0; attempt < 8; attempt++)
                        {
                            Thread.Sleep(160);
                            if (TryInvokeAtMentionSkill(hwnd, skillName, true, out skillChipMatchedName))
                            {
                                skillChipTriggered = true;
                                Thread.Sleep(300);
                                break;
                            }
                        }

                        // Second attempt: re-validate live editor, clear any stray char, and retry real Shift+2
                        if (!skillChipTriggered)
                        {
                            if (!IsInputElementAlive(input))
                            {
                                focusedInput = FocusAndClickLiveInput(hwnd, cfg, ref input, 6000, ref pageReloaded);
                            }
                            if (input != null && IsInputElementAlive(input))
                            {
                                ClickInputElement(input);
                                ClipboardHelper.SendCtrlAAndBackspace();
                                Thread.Sleep(140);
                                ClipboardHelper.SendAtKey();
                                for (int attempt = 0; attempt < 8; attempt++)
                                {
                                    Thread.Sleep(160);
                                    if (TryInvokeAtMentionSkill(hwnd, skillName, true, out skillChipMatchedName))
                                    {
                                        skillChipTriggered = true;
                                        Thread.Sleep(300);
                                        break;
                                    }
                                }
                            }
                        }

                        if (skillChipTriggered)
                        {
                            if (!string.IsNullOrEmpty(remainderText))
                            {
                                bool remRestored;
                                int remSkipped;
                                TryPasteChunk(hwnd, " " + remainderText, out remRestored, out remSkipped);
                                restored = remRestored;
                                skippedFormats = remSkipped;
                            }
                        }
                        else
                        {
                            if (!IsInputElementAlive(input) || NativeMethods.GetForegroundWindow() != hwnd)
                            {
                                focusedInput = FocusAndClickLiveInput(hwnd, cfg, ref input, 6000, ref pageReloaded);
                            }
                            if (input != null && IsInputElementAlive(input))
                            {
                                // Clean up any partial '@' / fullwidth '＠' and ALWAYS preserve leading "@"
                                string curVal = TryReadInputValue(input);
                                if (!string.IsNullOrEmpty(curVal))
                                {
                                    ClipboardHelper.SendCtrlAAndBackspace();
                                    Thread.Sleep(100);
                                }
                                bool remRestored;
                                int remSkipped;
                                TryPasteChunk(hwnd, "@" + skillName + " " + remainderText, out remRestored, out remSkipped);
                                restored = remRestored;
                                skippedFormats = remSkipped;
                            }
                        }
                    }
                    else
                    {
                        if (!TryPasteChunk(hwnd, fullText, out restored, out skippedFormats))
                        {
                            if (entryPass == 0)
                            {
                                continue;
                            }
                            throw new InvalidOperationException("Failed to write CF_UNICODETEXT to clipboard");
                        }
                    }

                    entryConfirmed = VerifyInputHasTextOrSendReady(
                        hwnd,
                        cfg,
                        input,
                        900,
                        out enabledSendBtn,
                        out copyCountBeforeSubmit);
                    if (entryConfirmed)
                    {
                        break;
                    }
                }

                if (!entryConfirmed)
                {
                    Dictionary<string, object> failedEntry = new Dictionary<string, object>();
                    failedEntry.Add("ok", false);
                    failedEntry.Add("sendMode", shouldRestore ? "foreground-restored" : "foreground");
                    failedEntry.Add("restoredPreviousForeground", shouldRestore);
                    failedEntry.Add("focusedTarget", focused);
                    failedEntry.Add("usedAttachThreadInput", usedAttach);
                    failedEntry.Add("inputFound", input != null);
                    failedEntry.Add("focusedInput", focusedInput);
                    failedEntry.Add("pageReloaded", pageReloaded);
                    failedEntry.Add("copyCountBeforeSubmit", copyCountBeforeSubmit);
                    failedEntry.Add("error", "Gemini 页面可能刚刷新导致输入未写入输入框，已中止自动发送以避免误操作，请确认页面就绪后重试。");
                    return failedEntry;
                }

                string submitMethod = "none";
                if (autoSend)
                {
                    Thread.Sleep(80);
                    bool invoked = false;
                    if (enabledSendBtn != null)
                    {
                        try
                        {
                            if (enabledSendBtn.Element.Current.IsEnabled)
                            {
                                invoked = TryInvoke(enabledSendBtn.Element);
                                if (invoked)
                                {
                                    submitMethod = "uia-send-button";
                                }
                            }
                        }
                        catch
                        {
                        }
                    }
                    if (!invoked && sendBtn != null)
                    {
                        try
                        {
                            if (sendBtn.Element.Current.IsEnabled)
                            {
                                invoked = TryInvoke(sendBtn.Element);
                                if (invoked)
                                {
                                    submitMethod = "uia-send-button";
                                }
                            }
                        }
                        catch
                        {
                        }
                    }
                    if (!invoked)
                    {
                        // Re-scan quickly in case Send button only became enabled after paste
                        try
                        {
                            ScanResult afterScan = ScanWindow(hwnd, cfg);
                            ElementMatch afterSend = PickBestSingle(afterScan.Sends, true);
                            if (afterSend != null && afterSend.Element.Current.IsEnabled && TryInvoke(afterSend.Element))
                            {
                                invoked = true;
                                submitMethod = "uia-send-button-rescan";
                            }
                        }
                        catch
                        {
                        }
                    }
                    if (!invoked && NativeMethods.GetForegroundWindow() == hwnd)
                    {
                        ClipboardHelper.SendEnter(useCtrlEnter);
                        submitMethod = useCtrlEnter ? "ctrl-enter" : "enter";
                    }
                }

                Dictionary<string, object> res = new Dictionary<string, object>();
                res.Add("ok", true);
                res.Add("sendMode", shouldRestore ? "foreground-restored" : "foreground");
                res.Add("bgPostMsgReason", bgPostMsgReason);
                res.Add("bgUiaReason", bgUiaReason);
                res.Add("restoredPreviousForeground", shouldRestore);
                res.Add("focusedTarget", focused);
                res.Add("usedAttachThreadInput", usedAttach);
                res.Add("inputFound", input != null);
                res.Add("focusedInput", focusedInput);
                res.Add("pageReloaded", pageReloaded);
                res.Add("copyCountBeforeSubmit", copyCountBeforeSubmit);
                res.Add("clipboardRestored", restored);
                res.Add("skippedClipboardFormats", skippedFormats);
                res.Add("submitMethod", submitMethod);
                res.Add("chars", fullText.Length);
                if (!string.IsNullOrEmpty(skillName))
                {
                    res.Add("skillName", skillName);
                    res.Add("skillChipTriggered", skillChipTriggered);
                    if (skillChipMatchedName != null) res.Add("skillChipMatchedName", skillChipMatchedName);
                }
                return res;
            }
            finally
            {
                if (wasIconic && hwnd != IntPtr.Zero && NativeMethods.IsWindow(hwnd))
                {
                    try
                    {
                        NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOWMINNOACTIVE);
                    }
                    catch
                    {
                    }
                }
                if (shouldRestore)
                {
                    try
                    {
                        IntPtr insertAfter = (prevZ != IntPtr.Zero && prevZ != hwnd && NativeMethods.IsWindow(prevZ))
                            ? prevZ
                            : prevFg;
                        NativeMethods.SetWindowPos(
                            hwnd,
                            insertAfter,
                            0, 0, 0, 0,
                            NativeMethods.SWP_NOMOVE | NativeMethods.SWP_NOSIZE | NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOOWNERZORDER);
                    }
                    catch
                    {
                    }
                    try
                    {
                        bool restoreAttach;
                        WindowUtils.FocusWindow(prevFg, out restoreAttach);
                    }
                    catch
                    {
                    }
                }
            }
        }

        public static Dictionary<string, object> ReadReply(IntPtr hwnd, SelectorStore store)
        {
            SelectorConfig cfg = store.GetConfig();
            ScanResult scan = ScanWindow(hwnd, cfg);
            ElementMatch copyBtn = PickBestSingle(scan.Copies, true);

            if (copyBtn != null)
            {
                ClipboardHelper.ClipboardSnapshot snapshot = ClipboardHelper.CaptureSnapshot();
                string copiedText = null;
                bool invoked = false;
                bool restored = false;
                try
                {
                    uint beforeSeq = NativeMethods.GetClipboardSequenceNumber();
                    ClipboardHelper.ClearWithExclusion();
                    uint clearedSeq = NativeMethods.GetClipboardSequenceNumber();
                    invoked = TryInvoke(copyBtn.Element);
                    if (invoked)
                    {
                        Stopwatch sw = Stopwatch.StartNew();
                        while (sw.ElapsedMilliseconds < 1200)
                        {
                            uint curSeq = NativeMethods.GetClipboardSequenceNumber();
                            if (curSeq != clearedSeq && curSeq != beforeSeq)
                            {
                                string txt = ClipboardHelper.ReadUnicodeText();
                                if (!string.IsNullOrEmpty(txt))
                                {
                                    copiedText = txt;
                                    break;
                                }
                            }
                            Thread.Sleep(50);
                        }
                    }
                }
                finally
                {
                    restored = ClipboardHelper.RestoreSnapshot(snapshot);
                }

                if (!string.IsNullOrEmpty(copiedText))
                {
                    Dictionary<string, object> copyRes = new Dictionary<string, object>();
                    copyRes.Add("ok", true);
                    copyRes.Add("text", copiedText);
                    copyRes.Add("method", "uia-copy-button");
                    copyRes.Add("matchedLabel", copyBtn.MatchedLabel);
                    copyRes.Add("clipboardRestored", restored);
                    return copyRes;
                }
            }

            // Fallback: walk UIA text elements and return the last substantive block
            string fallbackText = ReadLastTextBlockFallback(hwnd, cfg);
            Dictionary<string, object> fb = new Dictionary<string, object>();
            fb.Add("ok", !string.IsNullOrEmpty(fallbackText));
            fb.Add("text", fallbackText ?? string.Empty);
            fb.Add("method", "uia-text-fallback");
            fb.Add("copyButtonFound", copyBtn != null);
            return fb;
        }

        private static string ReadLastTextBlockFallback(IntPtr hwnd, SelectorConfig cfg)
        {
            AutomationElement root = AutomationElement.FromHandle(hwnd);
            if (root == null)
            {
                return null;
            }
            Stopwatch sw = Stopwatch.StartNew();
            TreeWalker walker = TreeWalker.ControlViewWalker;
            Stack<KeyValuePair<AutomationElement, int>> stack = new Stack<KeyValuePair<AutomationElement, int>>();
            stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));

            int visited = 0;
            List<string> candidates = new List<string>();
            while (stack.Count > 0 && visited < cfg.MaxNodes && sw.ElapsedMilliseconds < cfg.MatchTimeoutMs)
            {
                KeyValuePair<AutomationElement, int> item = stack.Pop();
                AutomationElement el = item.Key;
                int depth = item.Value;
                visited++;
                try
                {
                    AutomationElement.AutomationElementInformation info = el.Current;
                    if (!info.IsOffscreen && (info.ControlType == ControlType.Text || info.ControlType == ControlType.Document))
                    {
                        string name = (info.Name ?? string.Empty).Trim();
                        if (name.Length >= 8)
                        {
                            candidates.Add(name);
                        }
                    }
                    if (depth < cfg.MaxDepth)
                    {
                        AutomationElement child = walker.GetLastChild(el);
                        while (child != null)
                        {
                            stack.Push(new KeyValuePair<AutomationElement, int>(child, depth + 1));
                            child = walker.GetPreviousSibling(child);
                        }
                    }
                }
                catch
                {
                }
            }
            if (candidates.Count == 0)
            {
                return null;
            }
            // Prefer the last substantive text block
            return candidates[candidates.Count - 1];
        }

        public static Dictionary<string, object> InvokeAction(IntPtr hwnd, string kind, SelectorStore store)
        {
            SelectorConfig cfg = store.GetConfig();
            ScanResult scan = ScanWindow(hwnd, cfg);
            ElementMatch match = null;
            if (kind == "stop")
            {
                match = PickBestSingle(scan.Stops, true);
            }
            else if (kind == "new-chat")
            {
                match = PickBestSingle(scan.NewChats, false);
            }
            if (match == null)
            {
                Dictionary<string, object> missing = new Dictionary<string, object>();
                missing.Add("ok", false);
                missing.Add("found", false);
                missing.Add("action", kind);
                missing.Add("error", "Matching UIA control not found");
                return missing;
            }
            bool invoked = TryInvoke(match.Element);
            Dictionary<string, object> res = new Dictionary<string, object>();
            res.Add("ok", invoked);
            res.Add("found", true);
            res.Add("action", kind);
            res.Add("matchedLabel", match.MatchedLabel);
            return res;
        }
    }

    internal static class Program
    {
        private const string BridgeVersion = "1.0.0";

        private static Dictionary<string, object> RunSelfTest(SelectorStore store)
        {
            Dictionary<string, object> checks = new Dictionary<string, object>();
            checks.Add("dpiAwareness", WindowUtils.DpiAwarenessMode);

            int qunsState;
            bool fsBusy = WindowUtils.IsFullscreenBusy(out qunsState);
            checks.Add("shQueryUserNotificationState", qunsState);
            checks.Add("fullscreenBusy", fsBusy);

            string vdmErr;
            bool vdmOk = WindowUtils.EnsureVirtualDesktopManager(out vdmErr);
            checks.Add("virtualDesktopManagerAvailable", vdmOk);
            if (!vdmOk && !string.IsNullOrEmpty(vdmErr))
            {
                checks.Add("virtualDesktopManagerError", vdmErr);
            }

            bool uiaOk = false;
            try
            {
                uiaOk = AutomationElement.RootElement != null;
            }
            catch
            {
                uiaOk = false;
            }
            checks.Add("uiAutomationRootAvailable", uiaOk);

            uint[] exIds = ClipboardHelper.GetExclusionFormatIds();
            checks.Add("clipboardExclusionFormatsRegistered", exIds.Length == 3 && exIds[0] != 0 && exIds[1] != 0 && exIds[2] != 0);

            bool hookOk = false;
            try
            {
                NativeMethods.WinEventDelegate dummy = delegate(IntPtr h, uint e, IntPtr hw, int o, int c, uint t, uint tm) { };
                IntPtr hook = NativeMethods.SetWinEventHook(
                    NativeMethods.EVENT_SYSTEM_FOREGROUND,
                    NativeMethods.EVENT_SYSTEM_FOREGROUND,
                    IntPtr.Zero,
                    dummy,
                    0,
                    0,
                    NativeMethods.WINEVENT_OUTOFCONTEXT);
                if (hook != IntPtr.Zero)
                {
                    hookOk = NativeMethods.UnhookWinEvent(hook);
                }
            }
            catch
            {
                hookOk = false;
            }
            checks.Add("winEventHookSelfCheck", hookOk);

            SelectorConfig cfg = store.GetConfig();
            checks.Add("selectorsSourcePath", cfg.SourcePath);
            checks.Add("selectorsInputLabels", cfg.InputLabels.Count);
            checks.Add("selectorsSendLabels", cfg.SendLabels.Count);
            checks.Add("selectorsStopLabels", cfg.StopLabels.Count);
            checks.Add("selectorsCopyLabels", cfg.CopyLabels.Count);
            checks.Add("selectorsNewChatLabels", cfg.NewChatLabels.Count);

            List<Dictionary<string, object>> windows = WindowUtils.DiscoverWindows(cfg);
            int likelyCount = 0;
            for (int i = 0; i < windows.Count; i++)
            {
                if ((bool)windows[i]["isLikelyMainGemini"])
                {
                    likelyCount++;
                }
            }
            checks.Add("discoveredWindowCount", windows.Count);
            checks.Add("likelyMainGeminiCount", likelyCount);

            bool allCoreOk = uiaOk && hookOk && (bool)checks["clipboardExclusionFormatsRegistered"];
            Dictionary<string, object> result = new Dictionary<string, object>();
            result.Add("ok", allCoreOk);
            result.Add("version", BridgeVersion);
            result.Add("dotnetRuntime", Environment.Version.ToString());
            result.Add("is64BitProcess", Environment.Is64BitProcess);
            result.Add("safety", new Dictionary<string, object> {
                { "usesSetParent", false },
                { "usesCrossProcessOwner", false },
                { "usesPermanentTopMost", false },
                { "usesKeyeventfUnicode", false },
                { "usesWinVExclusionFormats", true }
            });
            result.Add("checks", checks);
            return result;
        }

        private static Dictionary<string, object> HandleCommand(
            Dictionary<string, object> req,
            DockController dock,
            SelectorStore store,
            out bool shouldExit)
        {
            shouldExit = false;
            string cmd = JsonHelper.GetString(req, "cmd", JsonHelper.GetString(req, "command", string.Empty)).Trim().ToLowerInvariant();
            if (cmd == "exit" || cmd == "quit")
            {
                shouldExit = true;
                return new Dictionary<string, object> { { "ok", true }, { "cmd", cmd } };
            }
            if (cmd == "ping")
            {
                return new Dictionary<string, object> { { "ok", true }, { "version", BridgeVersion }, { "pong", true } };
            }
            if (cmd == "selftest")
            {
                return RunSelfTest(store);
            }
            if (cmd == "reload-selectors")
            {
                return new Dictionary<string, object> { { "ok", true }, { "selectors", store.ForceReload() } };
            }
            if (cmd == "list-windows")
            {
                List<Dictionary<string, object>> wins = WindowUtils.DiscoverWindows(store.GetConfig());
                return new Dictionary<string, object> { { "ok", true }, { "windows", wins }, { "count", wins.Count } };
            }
            if (cmd == "dock-status")
            {
                return new Dictionary<string, object> { { "ok", true }, { "status", dock.GetStatus() } };
            }
            if (cmd == "dock")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                IntPtr companion = JsonHelper.GetHwnd(req, "companionHwnd");
                string side = JsonHelper.GetString(req, "side", "right");
                int width = JsonHelper.GetInt(req, "sidebarWidth", 0);
                int gap = JsonHelper.GetInt(req, "gap", 0);
                string mode = JsonHelper.GetString(req, "mode", "dock");
                Dictionary<string, object> status = dock.Dock(target, companion, side, width, gap, mode);
                return new Dictionary<string, object> { { "ok", true }, { "status", status } };
            }
            if (cmd == "undock")
            {
                Dictionary<string, object> status = dock.Undock();
                return new Dictionary<string, object> { { "ok", true }, { "status", status } };
            }
            if (cmd == "set-mode")
            {
                string mode = JsonHelper.GetString(req, "mode", string.Empty);
                string side = JsonHelper.GetString(req, "side", string.Empty);
                int width = JsonHelper.GetInt(req, "sidebarWidth", 0);
                Dictionary<string, object> status = dock.SetMode(mode, side, width);
                return new Dictionary<string, object> { { "ok", true }, { "status", status } };
            }
            if (cmd == "snap-together")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                IntPtr companion = JsonHelper.GetHwnd(req, "companionHwnd");
                string side = JsonHelper.GetString(req, "side", "right");
                int width = JsonHelper.GetInt(req, "sidebarWidth", 400);
                int gap = JsonHelper.GetInt(req, "gap", 0);
                bool autoDock = JsonHelper.GetBool(req, "autoDock", true);
                Dictionary<string, object> layout = dock.SnapTogether(target, companion, side, width, gap, autoDock);
                return new Dictionary<string, object> { { "ok", true }, { "layout", layout } };
            }
            if (cmd == "focus-target")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                bool usedAttach;
                bool ok = WindowUtils.FocusWindow(target, out usedAttach);
                return new Dictionary<string, object> {
                    { "ok", ok },
                    { "focused", ok },
                    { "usedAttachThreadInput", usedAttach },
                    { "targetHwnd", target.ToInt64() }
                };
            }
            if (cmd == "probe-ui")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                if (target == IntPtr.Zero || !NativeMethods.IsWindow(target))
                {
                    throw new InvalidOperationException("Invalid targetHwnd");
                }
                Dictionary<string, object> probe = UiaAutomation.ProbeUi(target, store);
                probe.Add("ok", true);
                return probe;
            }
            if (cmd == "send-text")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                if (target == IntPtr.Zero || !NativeMethods.IsWindow(target))
                {
                    throw new InvalidOperationException("Invalid targetHwnd");
                }
                string text = JsonHelper.GetString(req, "text", string.Empty);
                bool autoSend = JsonHelper.GetBool(req, "autoSend", true);
                bool useCtrlEnter = JsonHelper.GetBool(req, "useCtrlEnter", false);
                return UiaAutomation.SendText(target, text, autoSend, useCtrlEnter, store);
            }
            if (cmd == "read-reply")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                if (target == IntPtr.Zero || !NativeMethods.IsWindow(target))
                {
                    throw new InvalidOperationException("Invalid targetHwnd");
                }
                return UiaAutomation.ReadReply(target, store);
            }
            if (cmd == "stop-generation")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                if (target == IntPtr.Zero || !NativeMethods.IsWindow(target))
                {
                    throw new InvalidOperationException("Invalid targetHwnd");
                }
                return UiaAutomation.InvokeAction(target, "stop", store);
            }
            if (cmd == "new-chat")
            {
                IntPtr target = JsonHelper.GetHwnd(req, "targetHwnd");
                if (target == IntPtr.Zero || !NativeMethods.IsWindow(target))
                {
                    throw new InvalidOperationException("Invalid targetHwnd");
                }
                return UiaAutomation.InvokeAction(target, "new-chat", store);
            }
            throw new InvalidOperationException("Unknown command: " + cmd);
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);
            WindowUtils.InitDpiAwareness();

            bool runSelfTest = false;
            bool runListWindows = false;
            string selectorsPath = null;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--selftest")
                {
                    runSelfTest = true;
                }
                else if (a == "--list-windows")
                {
                    runListWindows = true;
                }
                else if (a == "--selectors" && i + 1 < args.Length)
                {
                    selectorsPath = args[++i];
                }
            }

            SelectorStore store = new SelectorStore(selectorsPath);

            if (runSelfTest)
            {
                Dictionary<string, object> result = RunSelfTest(store);
                JsonHelper.Emit(result);
                return (bool)result["ok"] ? 0 : 1;
            }
            if (runListWindows)
            {
                List<Dictionary<string, object>> wins = WindowUtils.DiscoverWindows(store.GetConfig());
                JsonHelper.Emit(new Dictionary<string, object> {
                    { "ok", true },
                    { "windows", wins },
                    { "count", wins.Count }
                });
                return 0;
            }

            DockController dock = new DockController();
            try
            {
                JsonHelper.Emit(new Dictionary<string, object> {
                    { "event", "ready" },
                    { "version", BridgeVersion },
                    { "dpiAwareness", WindowUtils.DpiAwarenessMode },
                    { "selectorsPath", store.GetConfig().SourcePath }
                });

                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    string trimmed = line.Trim().TrimStart('\uFEFF').Trim();
                    if (trimmed.Length == 0)
                    {
                        continue;
                    }
                    object reqId = null;
                    try
                    {
                        Dictionary<string, object> req = JsonHelper.DeserializeDict(trimmed);
                        if (req == null)
                        {
                            JsonHelper.Emit(new Dictionary<string, object> {
                                { "ok", false },
                                { "error", "Expected JSON object" }
                            });
                            continue;
                        }
                        if (req.ContainsKey("id"))
                        {
                            reqId = req["id"];
                        }
                        bool shouldExit;
                        Dictionary<string, object> resp = HandleCommand(req, dock, store, out shouldExit);
                        if (reqId != null && !resp.ContainsKey("id"))
                        {
                            resp.Add("id", reqId);
                        }
                        JsonHelper.Emit(resp);
                        if (shouldExit)
                        {
                            break;
                        }
                    }
                    catch (Exception ex)
                    {
                        Dictionary<string, object> err = new Dictionary<string, object>();
                        if (reqId != null)
                        {
                            err.Add("id", reqId);
                        }
                        err.Add("ok", false);
                        err.Add("error", ex.Message);
                        JsonHelper.Emit(err);
                    }
                }
            }
            finally
            {
                dock.Dispose();
            }
            return 0;
        }
    }
}
