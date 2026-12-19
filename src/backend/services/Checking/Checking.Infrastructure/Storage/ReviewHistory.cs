using Matigr.Checking.Application;
using Matigr.Checking.Application.Identity;
using Matigr.Checking.Domain;
using Microsoft.EntityFrameworkCore;

namespace Matigr.Checking.Infrastructure.Storage;

public record ReviewEntry(CheckView Check, Guid ReviewerId, DateTimeOffset CompletedAt);
public record HistoryQuery(bool Previous, Guid? TaskId, Guid? TeamId, Guid? ReviewerId, Guid? Before);
public interface IReviewHistory
{
    Task<ReviewEntry[]> HistoryAsync(AuthenticatedSubject subject, Guid tournament, HistoryQuery query, CancellationToken ct);
    Task<Stream> ArchivedAsync(AuthenticatedSubject subject, Guid checkId, CancellationToken ct);
}

internal sealed partial class CheckingWork : IReviewHistory
{
    public async Task<ReviewEntry[]> HistoryAsync(AuthenticatedSubject subject, Guid tournament, HistoryQuery query, CancellationToken ct)
    {
        await Scope(subject, tournament, null, ct);
        var checks = db.Checks.AsNoTracking().Where(c => c.TournamentId == tournament && c.State == CheckState.Completed);
        var reviewer = query.Previous ? Reviewer(subject) : query.ReviewerId;
        if (query.Before is Guid cursor)
        {
            var date = await checks.Where(c => c.CheckId == cursor).Select(c => c.CompletedAt).SingleOrDefaultAsync(ct)
                ?? throw new CheckingOperationException(400, "InvalidRequest");
            checks = checks.Where(c => c.CompletedAt < date || (c.CompletedAt == date && c.CheckId.CompareTo(cursor) > 0));
        }
        var rows = await (from c in checks
            join s in db.SolutionReferences on c.SolutionId equals s.SolutionId
            join a in db.Assignments on c.CurrentAssignmentId equals a.AssignmentId
            where (reviewer == null || a.ReviewerId == reviewer)
               && (query.TeamId == null || s.TeamId == query.TeamId)
               && (query.TaskId == null || s.TaskId == query.TaskId)
            orderby c.CompletedAt descending, c.CheckId
            select new { Check = c, Solution = s, a.ReviewerId }).Take(query.Previous ? 1 : 50).ToListAsync(ct);
        return rows.Select(x => new ReviewEntry(View(x.Check, x.Solution), x.ReviewerId, x.Check.CompletedAt!.Value)).ToArray();
    }

    public async Task<Stream> ArchivedAsync(AuthenticatedSubject subject, Guid checkId, CancellationToken ct)
    {
        var c = await db.Checks.AsNoTracking().SingleOrDefaultAsync(x => x.CheckId == checkId && x.State == CheckState.Completed, ct)
            ?? throw new CheckingOperationException(404, "CheckNotFound");
        await Scope(subject, c.TournamentId, null, ct);
        var source = await db.SolutionReferences.AsNoTracking().SingleAsync(x => x.SolutionId == c.SolutionId, ct);
        return await materials.OpenAsync(Snapshot(source), ct);
    }
}
