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
            // A selected appeal cannot be assigned to an arbitrary ordinary reviewer.
            var escalate = row.Kind == CheckKind.Appeal && from == CheckState.Assigned;
            if (escalate) row.EscalationId = Guid.NewGuid();
            row.State = row.EscalationId is null ? CheckState.Queued : CheckState.SeniorQueued;
            row.CurrentAssignmentId = null;
            a.State = AssignmentState.Expired;
            a.EndedAt = now;
            db.CheckHistory.Add(new() { HistoryId = Guid.NewGuid(), CheckId = row.CheckId, Version = row.Version + 1,
                TransitionType = "Expired", AssignmentId = id, EscalationId = row.EscalationId,
                FromState = from, ToState = row.State, OccurredAt = now });
            await db.SaveChangesAsync(ct);
            // Releasing a senior assignment also changes the visible appeal back to SeniorQueued.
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
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<CheckingWork>().ExpireAsync(stoppingToken);
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(e, "Could not release inactive assignments");
            }
        }
    }
}
