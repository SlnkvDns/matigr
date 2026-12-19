using System.Text.Json;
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

    // The journal is append-only apart from finalisation. An unfinished HTTP call
    // has an unknown outcome and must block admission even after a process restart.
    internal static async Task<long> GenerationAsync(AppealsDbContext db, Guid id, CancellationToken ct)
    {
        var generation = await db.Database.SqlQuery<long>($"""
            SELECT CASE WHEN bool_or(state='Pending') THEN -1 ELSE count(*) END AS "Value"
            FROM correction_journal WHERE result_ids @> ARRAY[{id}]
            """).SingleAsync(ct);
        if (generation < 0) throw new AppealOperationException(503, "CorrectionPending");
        return generation;
    }

    private sealed record Reservation(Guid Tournament, Guid Operation, Guid Actor, string Payload, string State);

    public Task<Guid[]> BlockedAsync(Guid tournament, Guid[] results, CancellationToken ct) =>
        db.Appeals.Where(a => a.TournamentId == tournament && results.Contains(a.ResultId)).Select(a => a.ResultId).ToArrayAsync(ct);

    public async Task CorrectAsync(AppealActor actor, Guid tournament, Guid operation, CorrectionItem[] items, CancellationToken ct)
    {
        if (!actor.Has("Jury", tournament) && !actor.Has("Senior", tournament)) throw new AppealOperationException(403, "Forbidden");
        if (operation == Guid.Empty || items is not { Length: > 0 and <= 500 } ||
            items.Any(x => x is null || x.ResultId == Guid.Empty || x.PublicationId == Guid.Empty ||
                x.Outcome is not ("Correct" or "Incorrect")) || items.DistinctBy(x => x.ResultId).Count() != items.Length)
            throw new AppealOperationException(400, "InvalidRequest");
        var sorted = items.OrderBy(i => i.ResultId).ToArray();
        var request = new Reservation(tournament, operation, actor.SubjectId, JsonSerializer.Serialize(sorted), "Pending");
        var state = await ReserveAsync(request, sorted.Select(i => i.ResultId).ToArray(), ct);
        if (state == "Applied") return;
        if (state == "Conflict" || !await DeliverAsync(request, ct))
            throw new AppealOperationException(409, "ResultVersionConflict");
    }

    private async Task<string> ReserveAsync(Reservation request, Guid[] ids, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var key = $"correction/{request.Tournament:D}/{request.Operation:D}";
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({key},0))", ct);
        var prior = await db.Database.SqlQuery<Reservation>($"""
            SELECT tournament_id AS "Tournament", operation_id AS "Operation", actor_id AS "Actor",
                   payload AS "Payload", state AS "State"
            FROM correction_journal WHERE tournament_id={request.Tournament} AND operation_id={request.Operation}
            """).SingleOrDefaultAsync(ct);
        if (prior is not null)
        {
            if (prior.Actor != request.Actor || prior.Payload != request.Payload)
                throw new AppealOperationException(409, "IdempotencyConflict");
            return prior.State;
        }
        foreach (var id in ids) await LockAsync(db, id, ct);
        if (await db.Appeals.AnyAsync(a => a.TournamentId == request.Tournament && ids.Contains(a.ResultId), ct))
            throw new AppealOperationException(409, "AppealExists");
        if (await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS (SELECT 1 FROM correction_journal WHERE state='Pending' AND result_ids && {ids}) AS "Value"
            """).SingleAsync(ct))
            throw new AppealOperationException(409, "CorrectionPending");
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO correction_journal(tournament_id, operation_id, actor_id, result_ids, payload, state)
            VALUES ({request.Tournament},{request.Operation},{request.Actor},{ids},{request.Payload},'Pending')
            """, ct);
        await tx.CommitAsync(ct);
        return "Pending";
    }

    private async Task<bool> DeliverAsync(Reservation request, CancellationToken ct)
    {
        var applied = true;
        try
        {
            await client.CorrectAsync(request.Tournament, request.Actor, request.Operation,
                JsonSerializer.Deserialize<CorrectionItem[]>(request.Payload)!, ct);
        }
        catch (AppealOperationException ex) when (ex.Status == 409) { applied = false; }
        var state = applied ? "Applied" : "Conflict";
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE correction_journal SET state={state}
            WHERE tournament_id={request.Tournament} AND operation_id={request.Operation} AND state='Pending'
            """, ct);
        return applied;
    }

    public async Task<bool> RecoverAsync(CancellationToken ct)
    {
        var pending = await db.Database.SqlQueryRaw<Reservation>("""
            UPDATE correction_journal SET retry_at=now()+interval '30 seconds'
            WHERE (tournament_id,operation_id) IN (
                SELECT tournament_id,operation_id FROM correction_journal
                WHERE state='Pending' AND retry_at<=now() ORDER BY retry_at LIMIT 1 FOR UPDATE SKIP LOCKED)
            RETURNING tournament_id AS "Tournament", operation_id AS "Operation", actor_id AS "Actor",
                      payload AS "Payload", state AS "State"
            """).ToListAsync(ct);
        if (pending.Count == 0) return false;
        await DeliverAsync(pending.Single(), ct);
        return true;
    }
}
