using Matigr.Checking.Application;
using Matigr.Checking.Application.Identity;
using Matigr.Checking.Domain;
using Microsoft.EntityFrameworkCore;

namespace Matigr.Checking.Infrastructure.Storage;

public record ReviewEntry(CheckView Check, Guid ReviewerId, DateTimeOffset CompletedAt);
public interface IReviewHistory
{
    Task<ReviewEntry[]> HistoryAsync(AuthenticatedSubject subject, Guid tournament, CancellationToken ct);
    Task<Stream> ArchivedAsync(AuthenticatedSubject subject, Guid checkId, CancellationToken ct);
}

internal sealed partial class CheckingWork : IReviewHistory
{
    public async Task<ReviewEntry[]> HistoryAsync(AuthenticatedSubject subject, Guid tournament, CancellationToken ct)
    {
        await Scope(subject, tournament, null, ct);
        var rows = await (from c in db.Checks.AsNoTracking()
            join s in db.SolutionReferences on c.SolutionId equals s.SolutionId
            join a in db.Assignments on c.CurrentAssignmentId equals a.AssignmentId
            where c.TournamentId == tournament && c.State == CheckState.Completed
            orderby c.CompletedAt descending, c.CheckId
            select new { Check = c, Solution = s, a.ReviewerId }).ToListAsync(ct);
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
