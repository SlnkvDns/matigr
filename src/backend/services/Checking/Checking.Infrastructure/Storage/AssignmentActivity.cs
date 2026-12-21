using Matigr.Checking.Application;
using Matigr.Checking.Application.Identity;
using Matigr.Checking.Domain;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Matigr.Checking.Infrastructure.Storage;

public record ActivityReply(double IdleSeconds);
public interface IAssignmentActivity
{
    Task<ActivityReply> TouchAsync(AuthenticatedSubject subject, Guid assignment, string action, CancellationToken ct);
}

internal sealed partial class CheckingWork : IAssignmentActivity
{
    private static readonly TimeSpan Warning = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(6);

    public async Task<ActivityReply> TouchAsync(AuthenticatedSubject subject, Guid assignment, string action, CancellationToken ct)
    {
        if (action is not ("status" or "activity" or "confirm")) throw new CheckingOperationException(400, "InvalidRequest");
        var reviewer = Reviewer(subject);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var a = (await db.Assignments.FromSqlInterpolated($"""
            SELECT * FROM assignments WHERE assignment_id={assignment} AND reviewer_id={reviewer}
            AND state='Active' FOR UPDATE
            """).ToListAsync(ct)).SingleOrDefault() ?? throw new CheckingOperationException(409, "AssignmentExpired");
        await Scope(subject, a.TournamentId, a.Role == ReviewerRole.Senior ? "senior" : "general", ct);
        var now = clock.GetUtcNow();
        var idle = now - (a.LastActivityAt ?? a.StartedAt);
        if (idle >= Timeout) throw new CheckingOperationException(409, "AssignmentExpired");
        if (action == "confirm" || action == "activity" && idle < Warning)
        {
            a.LastActivityAt = now;
            await db.SaveChangesAsync(ct);
            idle = TimeSpan.Zero;
        }
        await tx.CommitAsync(ct);
        return new(idle.TotalSeconds);
    }

    // Older builds routed timeouts to senior review. Only recover checks whose latest
    // transition was an expiry. Explicit refusals and subsequent assignments stay intact.
    internal async Task RecoverExpiredAppealsAsync(CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var rows = await db.Checks.FromSqlRaw("""
            SELECT c.* FROM checks c JOIN check_history h ON h.check_id=c.check_id AND h.version=c.version
            WHERE c.kind='Appeal' AND c.state='SeniorQueued' AND h.transition_type='Expired'
            ORDER BY h.occurred_at, c.check_id FOR UPDATE OF c
            """).ToListAsync(ct);
        foreach (var row in rows)
        {
            var assignment = await (from h in db.CheckHistory join a in db.Assignments on h.AssignmentId equals a.AssignmentId
                where h.CheckId == row.CheckId && h.Version == row.Version && h.TransitionType == "Expired"
                    && a.State == AssignmentState.Expired select a).SingleAsync(ct);
            var now = clock.GetUtcNow();
            row.State = CheckState.AppealQueued;
            row.EscalationId = null;
            db.CheckHistory.Add(new() { HistoryId = Guid.NewGuid(), CheckId = row.CheckId, Version = row.Version + 1,
                TransitionType = "ReturnedToAppeals", AssignmentId = assignment.AssignmentId,
                FromState = CheckState.SeniorQueued, ToState = row.State, OccurredAt = now });
            await db.SaveChangesAsync(ct);
            var source = await db.SolutionReferences.SingleAsync(s => s.SolutionId == row.SolutionId, ct);
            TransitionFact(row, source, assignment, now, Id(Guid.NewGuid()));
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    internal async Task ExpireAsync(CancellationToken ct)
    {
        var before = clock.GetUtcNow() - Timeout;
        var ids = await db.Assignments.AsNoTracking().Where(a => a.State == AssignmentState.Active &&
            (a.LastActivityAt ?? a.StartedAt) <= before).Select(a => a.AssignmentId).Take(100).ToListAsync(ct);
        foreach (var id in ids)
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var row = (await db.Checks.FromSqlInterpolated($"SELECT * FROM checks WHERE current_assignment_id={id} FOR UPDATE SKIP LOCKED")
                .ToListAsync(ct)).SingleOrDefault();
            if (row is null) continue;
            var a = (await db.Assignments.FromSqlInterpolated($"SELECT * FROM assignments WHERE assignment_id={id} FOR UPDATE")
                .ToListAsync(ct)).Single();
            var now = clock.GetUtcNow();
            if (a.State != AssignmentState.Active || now - (a.LastActivityAt ?? a.StartedAt) < Timeout) continue;
            var from = row.State;
            if (row.Kind == CheckKind.Appeal) row.EscalationId = null;
            row.State = row.Kind == CheckKind.Appeal ? CheckState.AppealQueued
                : row.EscalationId is null ? CheckState.Queued : CheckState.SeniorQueued;
            if (row.State == CheckState.Queued) row.QueuePriority = (now - DateTimeOffset.UnixEpoch).Ticks / TimeSpan.TicksPerMicrosecond;
            row.CurrentAssignmentId = null;
            a.State = AssignmentState.Expired;
            a.EndedAt = now;
            db.CheckHistory.Add(new() { HistoryId = Guid.NewGuid(), CheckId = row.CheckId, Version = row.Version + 1,
                TransitionType = "Expired", AssignmentId = id, EscalationId = row.EscalationId,
                FromState = from, ToState = row.State, OccurredAt = now });
            await db.SaveChangesAsync(ct);
            if (row.Kind == CheckKind.Appeal)
            {
                var source = await db.SolutionReferences.SingleAsync(s => s.SolutionId == row.SolutionId, ct);
                TransitionFact(row, source, a, now, Id(Guid.NewGuid()));
                await db.SaveChangesAsync(ct);
            }
            await tx.CommitAsync(ct);
        }
    }
}

public sealed class AssignmentExpiryWorker(IServiceScopeFactory scopes, ILogger<AssignmentExpiryWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var recovered = false;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var work = scope.ServiceProvider.GetRequiredService<CheckingWork>();
                if (!recovered)
                {
                    await work.RecoverExpiredAppealsAsync(stoppingToken);
                    recovered = true;
                }
                await work.ExpireAsync(stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(e, "Could not release inactive assignments");
            }
        }
    }
}
