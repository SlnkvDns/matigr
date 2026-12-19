using Matigr.Checking.Infrastructure.Storage;

namespace Checking.Persistence.Tests;

public partial class StorageTests
{
    [Fact]
    public async Task Previous_is_personal_and_history_filters_before_paging()
    {
        var tournament = Guid.NewGuid();
        var reviewer = Guid.NewGuid();
        var other = Guid.NewGuid();
        await SeedScope(reviewer, tournament);
        await SeedScope(other, tournament);
        foreach (var id in new[] { reviewer, other })
        {
            await Seed(tournament);
            await using var writer = fixture.Open();
            var actor = Actor(id, tournament);
            var work = Work(writer);
            var a = (await work.TakeNextAsync(actor, tournament, "general", "claim", "trace", default)).Assignment!;
            await work.TransitionAsync(actor, Guid.Parse(a.Check.CheckId), Guid.Parse(a.AssignmentId), a.Capability,
                "Correct", 2, "finish", "trace", default);
        }
        await using var db = fixture.Open();
        var service = Work(db);
        var me = Actor(reviewer, tournament);
        var all = new HistoryQuery(false, null, null, null, null);
        var rows = await service.HistoryAsync(me, tournament, all, default);
        Assert.Equal(2, rows.Length);
        Assert.Equal(reviewer, Assert.Single(await service.HistoryAsync(me, tournament, all with { Previous = true }, default)).ReviewerId);
        Assert.Equal(other, Assert.Single(await service.HistoryAsync(me, tournament, all with { ReviewerId = other }, default)).ReviewerId);
        Assert.Empty(await service.HistoryAsync(me, tournament, all with { TaskId = Guid.NewGuid() }, default));
        var tail = await service.HistoryAsync(me, tournament, all with { Before = Guid.Parse(rows[0].Check.CheckId) }, default);
        Assert.Equal(rows[1].Check.CheckId, Assert.Single(tail).Check.CheckId);
    }
}
