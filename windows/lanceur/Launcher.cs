using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("CapFacture")]
[assembly: AssemblyFileVersion("1.2.0.0")]

internal static class Launcher
{
    private const string MutexName = "Local\\CapFacture.Windows.Launcher";
    private static readonly string Root = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CapFacture");
    private static readonly string PortFile = Path.Combine(Root, "adresse.txt");
    private static readonly Regex LocalAddress = new Regex(@"^http://127\.0\.0\.1:[0-9]{1,5}/$");

    [STAThread]
    private static void Main()
    {
        try
        {
            bool firstInstance;
            using (var mutex = new Mutex(true, MutexName, out firstInstance))
            {
                if (!firstInstance)
                {
                    Reopen(mutex);
                    return;
                }

                RunOwned(mutex);
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "CapFacture — démarrage", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static void Reopen(Mutex mutex)
    {
        for (var attempt = 0; attempt < 40; attempt++)
        {
            try
            {
                if (mutex.WaitOne(0))
                {
                    RunOwned(mutex);
                    return;
                }
            }
            catch (AbandonedMutexException)
            {
                RunOwned(mutex);
                return;
            }

            if (File.Exists(PortFile))
            {
                var address = File.ReadAllText(PortFile).Trim();
                if (LocalAddress.IsMatch(address) && IsReachable(address))
                {
                    OpenBrowser(address);
                    return;
                }
            }

            Thread.Sleep(250);
        }

        throw new InvalidOperationException("CapFacture ne répond pas. Ferme CapFacture dans le Gestionnaire des tâches, puis relance-le.");
    }

    private static void RunOwned(Mutex mutex)
    {
        try { Run(); }
        finally { mutex.ReleaseMutex(); }
    }

    private static void Run()
    {
        Directory.CreateDirectory(Root);
        if (File.Exists(PortFile)) File.Delete(PortFile);

        var application = AppDomain.CurrentDomain.BaseDirectory;
        var startInfo = Node.StartInfo(application, "windows-server.js");
        startInfo.EnvironmentVariables["CAPFACTURE_DATA"] = Path.Combine(Root, "Donnees");

        using (var server = Process.Start(startInfo))
        {
            var diagnostics = server.StandardError.ReadToEndAsync();
            try
            {
                var startup = server.StandardOutput.ReadLineAsync();
                if (!startup.Wait(TimeSpan.FromSeconds(15)))
                    throw new InvalidOperationException("Le serveur de CapFacture a mis plus de 15 secondes à démarrer.");

                var address = startup.Result ?? "";
                if (!LocalAddress.IsMatch(address) || !IsReachable(address))
                {
                    var detail = diagnostics.IsCompleted ? diagnostics.Result.Trim() : "";
                    throw new InvalidOperationException("Le serveur de CapFacture n’a pas pu démarrer.\n\n" + detail);
                }

                File.WriteAllText(PortFile, address);
                OpenBrowser(address);
                var remainingOutput = server.StandardOutput.ReadToEndAsync();
                server.WaitForExit();
                Task.WaitAll(diagnostics, remainingOutput);
                if (server.ExitCode != 0)
                    throw new InvalidOperationException("Le serveur de CapFacture s’est arrêté.\n\n" + diagnostics.Result.Trim());
            }
            finally
            {
                if (!server.HasExited) server.Kill();
                if (File.Exists(PortFile)) File.Delete(PortFile);
            }
        }
    }

    private static bool IsReachable(string address)
    {
        try
        {
            var request = WebRequest.CreateHttp(address);
            request.Proxy = null;
            request.Timeout = 500;
            using (var response = (HttpWebResponse)request.GetResponse())
                return response.StatusCode == HttpStatusCode.OK;
        }
        catch (WebException) { return false; }
    }

    private static void OpenBrowser(string address)
    {
        try { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
        catch (Exception)
        {
            Clipboard.SetText(address);
            MessageBox.Show("CapFacture fonctionne à cette adresse. Elle a été copiée pour que tu puisses la coller dans Chrome ou Edge.\n\n" + address,
                "CapFacture", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
    }
}
