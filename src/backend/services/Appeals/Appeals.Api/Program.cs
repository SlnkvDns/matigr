using Matigr.Appeals.Application;
using Matigr.Appeals.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Matigr.Appeals.Api;
using Matigr.Transport;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAppealsInfrastructure(builder.Configuration);
builder.Services.AddAppealSubmissions();
builder.Services.AddScoped<CorrectionGate>();
builder.Services.AddHostedService<CorrectionRecovery>();
var app = builder.Build();

var migrateOnly = builder.Configuration.GetValue<bool>("Storage:MigrateOnly");
if (migrateOnly && !app.Environment.IsEnvironment("Local")) throw new InvalidOperationException("Local database bootstrap requires Local.");
if (app.Environment.IsEnvironment("Local") && app.Configuration.GetValue("Storage:ApplyMigrations", true))
{
    var manifestPath = builder.Configuration["Fixtures:ManifestPath"]
        ?? throw new InvalidOperationException("Fixtures:ManifestPath is required in Local environment.");
    await using var scope = app.Services.CreateAsyncScope();
    var database = scope.ServiceProvider.GetRequiredService<AppealsDbContext>();
    await database.Database.MigrateAsync();
    await scope.ServiceProvider.GetRequiredService<AppealsFixtureWindowSeeder>()
        .EnsureOpenFixtureAsync(manifestPath, CancellationToken.None);
}
if (migrateOnly)
{
    await LocalDatabaseRoles.GrantRuntimeAsync(app.Configuration, "Appeals");
    return;
}

if (await TransportOperations.RunAsync(app.Services, app.Configuration)) return;
app.MapGet("/health/live", () => Results.Ok(new { status = "Alive" })).AllowAnonymous();
app.MapAppealCommands();
app.MapReviewCorrections();
app.MapAppealSubmissions();
app.MapAppealWork();
app.MapGet("/health/ready", async (IAppealsReadiness readiness, CancellationToken cancellationToken) =>
{
    var state = await readiness.ProbeAsync(cancellationToken);
    if (state.Broker is { } broker) return Results.Json(new { status = state.Ready ? "Ready" : "Unavailable", state.Database, broker }, statusCode: state.Ready ? 200 : 503);
    return Results.Json(new { status = state.Ready ? "Ready" : "Unavailable", state.Database },
        statusCode: state.Ready ? 200 : 503);
}).AllowAnonymous();
app.MapFallback(() => Results.NotFound());
app.Run();

public partial class Program;
