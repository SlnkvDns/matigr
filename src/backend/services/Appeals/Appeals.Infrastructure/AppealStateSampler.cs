using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Matigr.Appeals.Infrastructure;

internal sealed class AppealStateSampler(IConfiguration configuration, ILogger<AppealStateSampler> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var connectionString = configuration.GetConnectionString("Appeals");
        if (string.IsNullOrWhiteSpace(connectionString)) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        do
        {
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(3));
                await using var connection = new NpgsqlConnection(connectionString);
                await connection.OpenAsync(timeout.Token);
                await using var states = new NpgsqlCommand("SELECT state,count(*) FROM appeals GROUP BY state", connection);
                await using var reader = await states.ExecuteReaderAsync(timeout.Token);
                var counts = new Dictionary<string, long>();
                while (await reader.ReadAsync(timeout.Token)) counts[reader.GetString(0)] = reader.GetInt64(1);
                AppealsMetrics.Counts(counts);
            }
            catch (Exception e) when (e is NpgsqlException or OperationCanceledException or TimeoutException)
            {
                if (!stoppingToken.IsCancellationRequested)
                    logger.LogWarning("Appeal state metrics unavailable. Keeping the last successful sample.");
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
