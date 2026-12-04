using System.Net.WebSockets;
using System.Text.Json;
using Matigr.Results.Application;
using Matigr.Results.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Results.Persistence.Tests;

public partial class StorageTests
{
    private sealed class HandshakeBarrier(DatabaseFixture database) : ISnapshotVersions
    {
        private int first;
        public TaskCompletionSource Captured { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task<string> CurrentAsync(Guid tournament, CancellationToken ct)
        {
            await using var db = database.Open();
            var version = await new SnapshotVersions(db).CurrentAsync(tournament, ct);
            if (Interlocked.Exchange(ref first, 1) == 0)
            {
                Captured.TrySetResult();
                await Release.Task.WaitAsync(TimeSpan.FromSeconds(15), ct);
            }
            return version;
        }
    }

    [Fact]
    public async Task Real_database_commit_during_handshake_and_later_publications_reach_two_replicas()
    {
        var first = await NewEvaluation(); var second = await SecondTask(first); var gate = new HandshakeBarrier(fixture);
        WebApplicationFactory<Program> Host(bool barrier) => new WebApplicationFactory<Program>().WithWebHostBuilder(b => {
            b.UseEnvironment("Test");
            b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> {
                ["ConnectionStrings:Results"] = fixture.Connection, ["Storage:ApplyMigrations"] = "false" }));
            if (barrier) b.ConfigureServices(s => s.AddSingleton<ISnapshotVersions>(gate));
        });
        await using var one = Host(true); await using var two = Host(false);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(40));
        var path = new Uri($"ws://localhost/api/v1/results/tournaments/{first.Key.TournamentId}/standings/events");
        var clientOne = one.Server.CreateWebSocketClient(); var clientTwo = two.Server.CreateWebSocketClient();
        async Task<string?> Version(WebSocket socket)
        {
            using var frame = await ReadStandingsFrame(socket, stop.Token);
            Assert.Equal(new[] { "snapshotVersion", "tasks", "teams", "tournamentId" }, frame.RootElement.EnumerateObject().Select(x => x.Name).Order().ToArray());
            return frame.RootElement.GetProperty("snapshotVersion").GetString();
        }
        var pending = clientOne.ConnectAsync(path, stop.Token);
        await gate.Captured.Task.WaitAsync(stop.Token);
        try { await using var db = fixture.Open(); await new ApplyEvaluation(db).InitialAsync(first, Guid.NewGuid(), "during-handshake"); }
        finally { gate.Release.TrySetResult(); }
        using (var initial = await pending)
        using (var replica = await clientTwo.ConnectAsync(path, stop.Token))
        {
            Assert.Equal("1", await Version(initial));
            Assert.Equal("1", await Version(replica));
            // No HTTP read occurs between the write and either WebSocket message.
            await using var db = fixture.Open(); await new ApplyEvaluation(db).InitialAsync(second, Guid.NewGuid(), "two-live-replicas");
            Assert.Equal("2", await Version(initial)); Assert.Equal("2", await Version(replica));
        }
        var offline = first with { CheckId = Guid.NewGuid(), SolutionId = Guid.NewGuid(), MaterialVersionId = Guid.NewGuid(), Key = first.Key with { TeamId = Guid.NewGuid() } };
        await using (var db = fixture.Open())
        {
            db.Teams.Add(new() { TournamentId = first.Key.TournamentId, TeamId = offline.Key.TeamId, Name = "Offline commit" });
            await db.SaveChangesAsync();
            await new ApplyEvaluation(db).InitialAsync(offline, Guid.NewGuid(), "no-viewers");
        }
        using var reconnected = await clientTwo.ConnectAsync(path, stop.Token);
        using var latest = await ReadStandingsFrame(reconnected, stop.Token);
        Assert.Equal("3", latest.RootElement.GetProperty("snapshotVersion").GetString());
        Assert.Equal("30", latest.RootElement.GetProperty("teams")[0].GetProperty("total").GetString());
    }

    [Fact]
    public async Task Open_websocket_receives_new_publication_while_the_listener_cannot_reconnect()
    {
        var first = await NewEvaluation();
        var second = await SecondTask(first);
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = stop.Token;
        await using var db = fixture.Open();
        await new ApplyEvaluation(db).InitialAsync(first, Guid.NewGuid(), "before-listener-failure", ct);

        // Give LISTEN its own login so the fault does not affect the normal query and write connections.
        var login = $"listener_{Guid.NewGuid():N}";
        var password = Guid.NewGuid().ToString("N");
        var listener = new NpgsqlConnectionStringBuilder(fixture.Connection) { Username = login, Password = password };
        await using var control = new NpgsqlConnection(fixture.Connection);
        await control.OpenAsync(ct);
        await using var command = control.CreateCommand();
        command.CommandText = $"CREATE ROLE {login} LOGIN PASSWORD '{password}'";
        await command.ExecuteNonQueryAsync(ct);
        try
        {
            await using var host = new WebApplicationFactory<Program>().WithWebHostBuilder(builder => {
                builder.UseEnvironment("Test");
                builder.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> {
                    ["ConnectionStrings:Results"] = listener.ConnectionString, ["Storage:ApplyMigrations"] = "false" }));
                builder.ConfigureServices(services => services.ConfigureDbContext<ResultsDbContext>(options => options.UseNpgsql(fixture.Connection)));
            });
            var path = new Uri($"ws://localhost/api/v1/results/tournaments/{first.Key.TournamentId}/standings/events");
            using var socket = await host.Server.CreateWebSocketClient().ConnectAsync(path, ct);
            using var initial = await ReadStandingsFrame(socket, ct);
            Assert.Equal("1", initial.RootElement.GetProperty("snapshotVersion").GetString());
            Assert.Equal("10", initial.RootElement.GetProperty("teams")[0].GetProperty("total").GetString());

            command.CommandText = $"SELECT pid FROM pg_stat_activity WHERE usename = '{login}' AND state = 'idle' AND query = 'LISTEN matigr_standings'";
            object? pid;
            while ((pid = await command.ExecuteScalarAsync(ct)) is null)
                await Task.Delay(TimeSpan.FromMilliseconds(50), ct);
            command.CommandText = $"ALTER ROLE {login} NOLOGIN";
            await command.ExecuteNonQueryAsync(ct);
            command.CommandText = "SELECT pg_terminate_backend(@pid, 5000)";
            command.Parameters.AddWithValue("pid", Assert.IsType<int>(pid));
            Assert.Equal(true, await command.ExecuteScalarAsync(ct));

            // A GET or a new connection would refresh the cache, so use only the original socket after the commit.
            await using var writer = fixture.Open();
            await new ApplyEvaluation(writer).InitialAsync(second, Guid.NewGuid(), "while-listener-cannot-reconnect", ct);
            using var updated = await ReadStandingsFrame(socket, ct);
            Assert.Equal("2", updated.RootElement.GetProperty("snapshotVersion").GetString());
            Assert.Equal("30", updated.RootElement.GetProperty("teams")[0].GetProperty("total").GetString());
        }
        finally
        {
            command.Parameters.Clear();
            command.CommandText = $"DROP ROLE {login}";
            await command.ExecuteNonQueryAsync();
        }
    }

    private static async Task<JsonDocument> ReadStandingsFrame(WebSocket socket, CancellationToken ct)
    {
        var buffer = new byte[2048];
        using var body = new MemoryStream();
        ValueWebSocketReceiveResult frame;
        do
        {
            frame = await socket.ReceiveAsync(buffer.AsMemory(), ct);
            Assert.Equal(WebSocketMessageType.Text, frame.MessageType);
            body.Write(buffer, 0, frame.Count);
        } while (!frame.EndOfMessage);
        return JsonDocument.Parse(body.ToArray());
    }
}
