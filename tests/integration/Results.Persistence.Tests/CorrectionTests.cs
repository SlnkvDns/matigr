using Matigr.Results.Application;
using Matigr.Results.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Results.Persistence.Tests;

public partial class StorageTests
{
    [Fact]
    public async Task Scoped_versions_and_replay_still_work_after_a_second_correction()
    {
        var e = await NewEvaluation();
        await using var db = fixture.Open();
        await new ApplyEvaluation(db).InitialAsync(e, Guid.NewGuid(), "review");
        db.ChangeTracker.Clear();
        var gate = new ReviewCorrections(db);
        var t = e.Key.TournamentId;
        var first = Assert.Single(await gate.VersionsAsync(t, [e.CheckId], default));
        Assert.Empty(await gate.VersionsAsync(t, [Guid.NewGuid()], default));
        Assert.Empty(await gate.VersionsAsync(Guid.NewGuid(), [e.CheckId], default));
        var batch = new RevisionBatch(t, Guid.NewGuid(), Guid.NewGuid(),
            [new(first.ResultId, first.PublicationId, "Incorrect")]);
        await gate.CorrectAsync(batch, default);
        var revised = (await gate.VersionsAsync(t, [e.CheckId], default))[0];
        Assert.Equal("Incorrect", revised.Outcome);
        await gate.CorrectAsync(batch with { OperationId = Guid.NewGuid(),
            Items = [new(first.ResultId, revised.PublicationId, "Correct")] }, default);
        Assert.Equal(1, await gate.CorrectAsync(batch, default));
        await Assert.ThrowsAsync<ResultReadException>(() => gate.CorrectAsync(batch with { ActorId = Guid.NewGuid() }, default));
        var history = await gate.VersionsAsync(t, [e.CheckId], default);
        Assert.Equal(3, history.Length);
        Assert.Equal("Correct", history[0].Outcome);
    }
}
