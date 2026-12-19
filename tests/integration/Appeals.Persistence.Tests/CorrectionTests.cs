using Matigr.Appeals.Application;
using Matigr.Appeals.Domain;
using Matigr.Appeals.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Appeals.Persistence.Tests;

public partial class StorageTests
{
    private sealed class CorrectionClient(AppealsDbContext db) : ICorrectionClient
    {
        public readonly List<Guid> Calls = [];
        public bool Lost;
        public Task CorrectAsync(Guid tournament, Guid actor, Guid operation, CorrectionItem[] items, CancellationToken ct)
        {
            Assert.Null(db.Database.CurrentTransaction);
            Calls.Add(operation);
            if (Lost) throw new AppealOperationException(503, "ResultsUnavailable");
            return Task.CompletedTask;
        }
    }

    private sealed class ConcurrentBasis(PublishedBasis basis, Func<Task> change) : IResultsBasis
    {
        public async Task<PublishedBasis> GetAsync(Guid result, long expectedVersion, CancellationToken ct)
        {
            await change();
            return basis;
        }
    }

    [Fact]
    public async Task Correction_during_basis_read_rejects_stale_submission_and_subsequent_appeal_blocks_corrections()
    {
        var seed = await NewAppeal();
        var jury = new AppealActor(Guid.NewGuid(), ["Jury"], [seed.TournamentId], null);
        var team = new AppealActor(Guid.NewGuid(), ["Team"], [seed.TournamentId], seed.TeamId);
        await using var db = fixture.Open();
        await using var other = fixture.Open();
        var client = new CorrectionClient(other);
        var gate = new CorrectionGate(other, client);
        var item = new CorrectionItem(seed.ResultId, seed.BasePublicationId, "Incorrect");
        var operation = Guid.NewGuid();
        var reader = new ConcurrentBasis(Published(seed), () => gate.CorrectAsync(jury, seed.TournamentId, operation, [item], default));
        var error = await Assert.ThrowsAsync<AppealOperationException>(() =>
            new AppealSubmission(db, reader).SubmitAsync(team, seed.ResultId, 1, "stale", default));
        Assert.Equal("ResultVersionConflict", error.Code);
        Assert.False(await db.Appeals.AnyAsync(x => x.ResultId == seed.ResultId));
        var updated = Published(seed) with { ResultVersion = 2, PublicationId = Guid.NewGuid(), Outcome = Outcome.Incorrect };
        await new AppealSubmission(db, new BasisReader(db, updated)).SubmitAsync(team, seed.ResultId, 2, "fresh", default);
        await gate.CorrectAsync(jury, seed.TournamentId, operation, [item], default);
        var blocked = await Assert.ThrowsAsync<AppealOperationException>(() =>
            gate.CorrectAsync(jury, seed.TournamentId, Guid.NewGuid(), [item], default));
        Assert.Equal("AppealExists", blocked.Code);
        Assert.Single(client.Calls);
    }

    [Fact]
    public async Task Lost_response_blocks_only_the_reserved_result_until_recovery_with_the_same_key()
    {
        var seed = await NewAppeal();
        var jury = new AppealActor(Guid.NewGuid(), ["Jury"], [seed.TournamentId], null);
        var operation = Guid.NewGuid();
        var item = new CorrectionItem(seed.ResultId, seed.BasePublicationId, "Incorrect");
        await using (var first = fixture.Open())
        {
            var gate = new CorrectionGate(first, new CorrectionClient(first) { Lost = true });
            await Assert.ThrowsAsync<AppealOperationException>(() =>
                gate.CorrectAsync(jury, seed.TournamentId, operation, [item], default));
        }
        await using var db = fixture.Open();
        var client = new CorrectionClient(db);
        var retry = new CorrectionGate(db, client);
        var pending = await Assert.ThrowsAsync<AppealOperationException>(() =>
            CorrectionGate.GenerationAsync(db, seed.ResultId, default));
        Assert.Equal("CorrectionPending", pending.Code);
        Assert.Equal(0, await CorrectionGate.GenerationAsync(db, Guid.NewGuid(), default));
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE correction_journal SET retry_at=now() WHERE operation_id={operation}");
        Assert.True(await retry.RecoverAsync(default));
        Assert.Equal(1, await CorrectionGate.GenerationAsync(db, seed.ResultId, default));
        Assert.Equal(operation, Assert.Single(client.Calls));
        var conflict = await Assert.ThrowsAsync<AppealOperationException>(() =>
            retry.CorrectAsync(jury, seed.TournamentId, operation, [item with { Outcome = "Correct" }], default));
        Assert.Equal("IdempotencyConflict", conflict.Code);
    }
}
