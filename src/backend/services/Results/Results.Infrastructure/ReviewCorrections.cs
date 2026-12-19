using System.Text.Json;
using Matigr.Results.Application;
using Matigr.Results.Domain;
using Microsoft.EntityFrameworkCore;

namespace Matigr.Results.Infrastructure;

public sealed record RevisionTarget(Guid ResultId, Guid PublicationId, string Outcome);
public sealed record RevisionBatch(Guid TournamentId, Guid ActorId, Guid OperationId, RevisionTarget[] Items);
public sealed record ReviewVersion(Guid ResultId, Guid PublicationId, Guid CheckId, string Outcome,
    Guid? CorrectedBy, DateTimeOffset PublishedAt, Guid? CorrectionId);

public sealed class ReviewCorrections(ResultsDbContext db)
{
    private static ResultPublication Read(string json) =>
        JsonSerializer.Deserialize<ResultPublication>(json, ApplyEvaluation.Json)!;

    public async Task<ReviewVersion[]> VersionsAsync(Guid tournament, CancellationToken ct)
    {
        var versions = await (from p in db.Publications.AsNoTracking()
            join r in db.Results on p.ResultId equals r.ResultId
            where r.TournamentId == tournament orderby p.ResultVersion descending
            select p.Snapshot).ToListAsync(ct);
        return versions.Select(Read).Select(p => new ReviewVersion(p.ResultId, p.PublicationId, p.Source.CheckId,
            p.Source.Outcome.ToString(), p.CorrectedBy, p.PublishedAt, p.CorrectionId)).ToArray();
    }

    public async Task<int> CorrectAsync(RevisionBatch batch, CancellationToken ct)
    {
        if (batch.ActorId == Guid.Empty || batch.OperationId == Guid.Empty || batch.Items is not { Length: > 0 and <= 500 }
            || batch.Items.Any(x => x is null || x.Outcome is not ("Correct" or "Incorrect"))
            || batch.Items.DistinctBy(x => x.ResultId).Count() != batch.Items.Length)
            throw new ResultReadException(400, "InvalidRequest");
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var mutex = $"review-corrections/{batch.TournamentId:D}";
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({mutex},0))", ct);
        var versions = await VersionsAsync(batch.TournamentId, ct);
        var previous = versions.Where(x => x.CorrectionId == batch.OperationId).ToArray();
        if (previous.Length > 0)
        {
            if (previous.Length != batch.Items.Length || !batch.Items.All(i => previous.Any(p =>
                p.CorrectedBy == batch.ActorId && p.ResultId == i.ResultId && p.Outcome == i.Outcome &&
                versions.Where(v => v.ResultId == i.ResultId).SkipWhile(v => v != p).Skip(1).FirstOrDefault()?.PublicationId == i.PublicationId)))
                throw new ResultReadException(409, "IdempotencyConflict");
            return previous.Length;
        }
        var ids = batch.Items.Select(i => i.ResultId).ToArray();
        var rows = await db.Results.Where(r => r.TournamentId == batch.TournamentId && ids.Contains(r.ResultId))
            .ToDictionaryAsync(r => r.ResultId, ct);
        var now = DateTimeOffset.UtcNow;
        foreach (var item in batch.Items)
        {
            if (!rows.TryGetValue(item.ResultId, out var row) || row.PublicationId != item.PublicationId || row.Outcome == item.Outcome)
                throw new ResultReadException(409, "ResultVersionConflict");
            var old = Read(row.Publication);
            if (old.Source.Kind != EvaluationKind.Initial) throw new ResultReadException(409, "AppealExists");
            var outcome = Enum.Parse<Outcome>(item.Outcome);
            var revised = old with { PublicationId = Guid.NewGuid(), ResultVersion = checked(old.ResultVersion + 1),
                Source = old.Source with { Outcome = outcome }, Score = old.Rule.Score(outcome), PublishedAt = now,
                CorrectedBy = batch.ActorId, CorrectionId = batch.OperationId };
            row.PublicationId = revised.PublicationId;
            row.ResultVersion = revised.ResultVersion;
            row.Score = revised.Score;
            row.Outcome = item.Outcome;
            row.Publication = JsonSerializer.Serialize(revised, ApplyEvaluation.Json);
            db.Publications.Add(new() { ResultId = row.ResultId, PublicationId = row.PublicationId,
                ResultVersion = row.ResultVersion, Snapshot = row.Publication });
        }
        await db.SaveChangesAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE tournament_snapshots SET version=version+1, updated_at=greatest(updated_at,{now})
            WHERE tournament_id={batch.TournamentId}
            """, ct);
        await tx.CommitAsync(ct);
        return rows.Count;
    }
}
