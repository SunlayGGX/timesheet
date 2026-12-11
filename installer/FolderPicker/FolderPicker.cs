using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using WixToolset.Dtf.WindowsInstaller;

public static class FolderPicker
{
    // The Windows folder dialog for the property named by FOLDER_PICK (INSTALLFOLDER or DATAFOLDER), opened on the
    // nearest existing folder of its value. Cancel leaves the property as it is.
    [CustomAction]
    public static ActionResult PickFolder(Session session)
    {
        string name = session["FOLDER_PICK"], picked = null;
        var start = Existing(session[name]);
        var owner = GetForegroundWindow(); // the setup dialog whose Change... button was just clicked
        var t = new Thread(() => picked = Show(owner, start)); // the dialog needs a single-threaded apartment
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        if (picked != null) session[name] = picked.TrimEnd('\\') + "\\";
        return ActionResult.Success;
    }

    static string Existing(string path)
    {
        try
        {
            for (var d = path?.TrimEnd('\\'); !string.IsNullOrEmpty(d); d = Path.GetDirectoryName(d))
                if (Directory.Exists(d)) return d;
        }
        catch (ArgumentException) { } // not a valid path: open the dialog on its default folder
        return null;
    }

    static string Show(IntPtr owner, string start)
    {
        var dlg = (IFileDialog)new FileOpenDialog();
        try
        {
            dlg.GetOptions(out var opts);
            dlg.SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM);
            if (start != null && SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IShellItem).GUID, out var folder) == 0)
                dlg.SetFolder(folder);
            if (dlg.Show(owner) != 0) return null; // cancelled
            dlg.GetResult(out var item);
            item.GetDisplayName(SIGDN_FILESYSPATH, out var p);
            try { return Marshal.PtrToStringUni(p); } finally { Marshal.FreeCoTaskMem(p); }
        }
        finally { Marshal.ReleaseComObject(dlg); }
    }

    const uint FOS_PICKFOLDERS = 0x20, FOS_FORCEFILESYSTEM = 0x40, SIGDN_FILESYSPATH = 0x80058000;

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    static extern int SHCreateItemFromParsingName(string path, IntPtr bc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem item);

    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog { }

    // Only the methods used, and every one before them: COM calls go by position in the interface.
    [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr specs);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem item);
        void SetFolder(IShellItem item);
        void GetFolder(out IShellItem item);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName(out IntPtr name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }

    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem
    {
        void BindToHandler(IntPtr bc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint sigdn, out IntPtr name);
    }
}
