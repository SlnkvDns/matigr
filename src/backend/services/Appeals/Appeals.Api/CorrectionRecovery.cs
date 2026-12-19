using Matigr.Appeals.Infrastructure;

namespace Matigr.Appeals.Api;

internal sealed class CorrectionRecovery(IServiceScopeFactory scopes, ILogger<CorrectionRecovery> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var gate = scope.ServiceProvider.GetRequiredService<CorrectionGate>();
                while (await gate.RecoverAsync(stoppingToken)) stoppingToken.ThrowIfCancellationRequested();
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                log.LogWarning(e, "Could not reconcile pending review corrections");
            }
        }
    }
}
