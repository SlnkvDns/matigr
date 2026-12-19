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

    public async Task<ReviewVersion[]> VersionsAsync(Guid tournament, Guid[] checks, CancellationToken ct)
    {
        if (checks.Length is < 1 or > 50) throw new ResultReadException(400, "InvalidRequest");
        var ids = checks.Select(x => x.ToString("D")).ToArray();
        var versions = await db.Database.SqlQuery<string>($"""
            SELECT p.snapshot::text AS "Value" FROM result_publications p
            JOIN team_task_results r USING (result_id)
            WHERE r.tournament_id={tournament} AND (p.snapshot->'source'->>'checkId')=ANY({ids})
            ORDER BY p.result_version DESC
            """).ToListAsync(ct);
        return versions.Select(Read).Select(p => new ReviewVersion(p.ResultId, p.PublicationId, p.Source.CheckId,
            p.Source.Outcome.ToString(), p.CorrectedBy, p.PublishedAt, p.CorrectionId)).ToArray();
    }

    private sealed record AppliedItem(Guid ResultId, Guid PublicationId, Guid Actor, string Snapshot);

    public async Task<int> CorrectAsync(RevisionBatch batch, CancellationToken ct)
    {
        if (batch.ActorId == Guid.Empty || batch.OperationId == Guid.Empty || batch.Items is not { Length: > 0 and <= 500 }
            || batch.Items.Any(x => x is null || x.Outcome is not ("Correct" or "Incorrect"))
            || batch.Items.DistinctBy(x => x.ResultId).Count() != batch.Items.Length)
            throw new ResultReadException(400, "InvalidRequest");
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var mutex = $"review-corrections/{batch.TournamentId:D}/{batch.OperationId:D}";
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({mutex},0))", ct);
        var operation = batch.OperationId.ToString("D");
        var previous = await db.Database.SqlQuery<AppliedItem>($"""
            SELECT p.result_id AS "ResultId", base.publication_id AS "PublicationId",
                   (p.snapshot->>'correctedBy')::uuid AS "Actor", p.snapshot::text AS "Snapshot"
            FROM result_publications p
            JOIN team_task_results r USING (result_id)
            JOIN result_publications base ON base.result_id=p.result_id AND base.result_version=p.result_version-1
            WHERE r.tournament_id={batch.TournamentId} AND p.snapshot->>'correctionId'={operation}
            """).ToDictionaryAsync(p => p.ResultId, ct);
        if (previous.Count > 0)
        {
            if (previous.Count != batch.Items.Length || !batch.Items.All(i => previous.TryGetValue(i.ResultId, out var p)
                && p.Actor == batch.ActorId && p.PublicationId == i.PublicationId && Read(p.Snapshot).Source.Outcome.ToString() == i.Outcome))
                throw new ResultReadException(409, "IdempotencyConflict");
            return previous.Count;
        }
        var ids = batch.Items.Select(i => i.ResultId).ToArray();
        var rows = await db.Results.FromSqlInterpolated($"""
            SELECT * FROM team_task_results WHERE tournament_id={batch.TournamentId} AND result_id=ANY({ids})
            ORDER BY result_id FOR UPDATE
            """).ToDictionaryAsync(r => r.ResultId, ct);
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
