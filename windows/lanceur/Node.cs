using System;
using System.Diagnostics;
using System.IO;

internal static class Node
{
    public static ProcessStartInfo StartInfo(string application, string arguments)
    {
        var installedNode = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
        return new ProcessStartInfo(File.Exists(installedNode) ? installedNode : "node.exe", arguments)
        {
            WorkingDirectory = application,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
    }
}
