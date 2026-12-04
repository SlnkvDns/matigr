using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Matigr.Results.Infrastructure;

internal sealed class StandingsReconciliation(StandingsCache cache, ILogger<StandingsReconciliation> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(10);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(Interval, stoppingToken);
            try
            {
                await cache.ReconcileAsync(stoppingToken);
            }
            catch (Exception e) when (e is NpgsqlException or TimeoutException or IOException
                or InvalidOperationException { InnerException: NpgsqlException or TimeoutException })
            {
                logger.LogWarning("Results snapshot version check failed. Retrying on the next pass.");
            }
        }
    }
}
