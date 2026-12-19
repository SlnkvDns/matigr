using Matigr.Appeals.Application;
using Microsoft.EntityFrameworkCore;

namespace Matigr.Appeals.Infrastructure;

public sealed record CorrectionItem(Guid ResultId, Guid PublicationId, string Outcome);
public interface ICorrectionClient
{
    Task CorrectAsync(Guid tournament, Guid actor, Guid operation, CorrectionItem[] items, CancellationToken ct);
}

public sealed class CorrectionGate(AppealsDbContext db, ICorrectionClient client)
{
    internal static Task<int> LockAsync(AppealsDbContext db, Guid id, CancellationToken ct)
    {
        var key = $"review-result/{id:D}";
        return db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({key},0))", ct);
    }

    public Task<Guid[]> BlockedAsync(Guid tournament, CancellationToken ct) =>
        db.Appeals.Where(a => a.TournamentId == tournament).Select(a => a.ResultId).ToArrayAsync(ct);

    public async Task CorrectAsync(AppealActor actor, Guid tournament, Guid operation, CorrectionItem[] items, CancellationToken ct)
    {
        if (!actor.Has("Jury", tournament) && !actor.Has("Senior", tournament)) throw new AppealOperationException(403, "Forbidden");
        if (operation == Guid.Empty || items is not { Length: > 0 and <= 500 } ||
            items.Any(x => x is null || x.ResultId == Guid.Empty || x.PublicationId == Guid.Empty ||
                x.Outcome is not ("Correct" or "Incorrect")) || items.DistinctBy(x => x.ResultId).Count() != items.Length)
            throw new AppealOperationException(400, "InvalidRequest");
        var ids = items.Select(x => x.ResultId).Order().ToArray();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        foreach (var id in ids) await LockAsync(db, id, ct);
        if (await db.Appeals.AnyAsync(a => a.TournamentId == tournament && ids.Contains(a.ResultId), ct))
            throw new AppealOperationException(409, "AppealExists");
        await client.CorrectAsync(tournament, actor.SubjectId, operation, items, ct);
        await tx.CommitAsync(ct);
    }
}
