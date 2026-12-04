using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 2) return 2;
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        var view = new WebView2 { FlowDirection = FlowDirection.LeftToRight };
        var window = new Window { Title = "שומר עיניים · בדיקת WebView2", Content = view, Width = 900, Height = 650 };
        window.Loaded += async (_, _) =>
        {
            int exitCode = 1;
            try
            {
                await Run(view, Path.GetFullPath(args[0]), new Uri(args[1])).WaitAsync(TimeSpan.FromSeconds(100));
                exitCode = 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error);
            }
            finally
            {
                view.Dispose();
                app.Shutdown(exitCode);
            }
        };
        return app.Run(window);
    }

    private static async Task Run(WebView2 view, string extension, Uri fixture)
    {
        if (!fixture.IsLoopback || fixture.Scheme != "http") throw new ArgumentException("Expected an HTTP loopback fixture.");
        var timer = Stopwatch.StartNew();
        var profile = Path.Combine(Path.GetTempPath(), "shomer-webview2-" + Guid.NewGuid().ToString("N"));
        var environment = await CoreWebView2Environment.CreateAsync(null, profile,
            new CoreWebView2EnvironmentOptions { AreBrowserExtensionsEnabled = true });
        await view.EnsureCoreWebView2Async(environment);
        var core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.IsWebMessageEnabled = false;
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.DownloadStarting += (_, e) => e.Cancel = true;
        core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        core.ProcessFailed += (_, e) => Console.Error.WriteLine($"process failure: {e.ProcessFailedKind}");

        Console.WriteLine($"runtime={environment.BrowserVersionString}");
        var installed = await core.Profile.AddBrowserExtensionAsync(extension);
        if (!installed.IsEnabled) throw new InvalidOperationException("Extension disabled.");
        Console.WriteLine($"extension={installed.Id}; installationElapsedMs={timer.ElapsedMilliseconds}");

        string probe = $"chrome-extension://{installed.Id}/webview2-probe.html";
        core.NavigationStarting += (_, e) => e.Cancel = e.Uri != probe && e.Uri != fixture.AbsoluteUri;
        await Navigate(core, probe);
        using var report = await Poll(core, "document.documentElement.dataset.result ?? null");
        Console.WriteLine($"extensionReport={report.RootElement.GetRawText()}");
        if (!report.RootElement.TryGetProperty("ok", out var ok) || !ok.GetBoolean())
            throw new InvalidOperationException("Model or extension API probe failed.");

        await Navigate(core, fixture.AbsoluteUri);
        using var result = await Poll(core, """
            (() => {
              const image = document.querySelector('#fixture');
              if (!image?.hasAttribute('data-shomer-ok') || !image.complete ||
                  image.naturalWidth !== 300 || !image.currentSrc.startsWith('data:image/')) return null;
              return JSON.stringify({ approved: true, width: image.naturalWidth });
            })()
            """);
        Console.WriteLine($"contentScriptReport={result.RootElement.GetRawText()}; elapsedMs={timer.ElapsedMilliseconds}");
    }

    private static async Task Navigate(CoreWebView2 core, string address)
    {
        var finished = new TaskCompletionSource<CoreWebView2NavigationCompletedEventArgs>();
        void Complete(object? sender, CoreWebView2NavigationCompletedEventArgs args) => finished.TrySetResult(args);
        core.NavigationCompleted += Complete;
        try
        {
            core.Navigate(address);
            var result = await finished.Task.WaitAsync(TimeSpan.FromSeconds(20));
            if (!result.IsSuccess) throw new InvalidOperationException($"Navigation failed: {result.WebErrorStatus}");
        }
        finally { core.NavigationCompleted -= Complete; }
    }

    private static async Task<JsonDocument> Poll(CoreWebView2 core, string expression)
    {
        var timer = Stopwatch.StartNew();
        while (timer.Elapsed < TimeSpan.FromSeconds(45))
        {
            var raw = await core.ExecuteScriptAsync(expression);
            var result = JsonSerializer.Deserialize<string?>(raw);
            if (result is not null) return JsonDocument.Parse(result);
            await Task.Delay(200);
        }
        throw new TimeoutException("Timed out waiting for the page probe.");
    }
}
