using Matigr.Results.Application;
using Microsoft.EntityFrameworkCore;

namespace Matigr.Results.Infrastructure;

public sealed record TeamLabel(string TeamId, string Name);

public sealed record TournamentLabels(string TournamentId, StandingTask[] Tasks, TeamLabel[] Teams)
{
    public static async Task<TournamentLabels> ReadAsync(ResultsDbContext db, Guid tournament, CancellationToken ct)
    {
        // Keep both lists consistent without joining every team to every task.
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead, ct);
        var labels = await db.Snapshots.AsNoTracking().AsSplitQuery().Where(s => s.TournamentId == tournament)
            .Select(s => new TournamentLabels(s.TournamentId.ToString(),
                db.Tasks.Where(t => t.TournamentId == s.TournamentId).OrderBy(t => t.Order)
                    .Select(t => new StandingTask(t.TaskId.ToString(), t.Name)).ToArray(),
                db.Teams.Where(t => t.TournamentId == s.TournamentId).OrderBy(t => t.Name).ThenBy(t => t.TeamId)
                    .Select(t => new TeamLabel(t.TeamId.ToString(), t.Name)).ToArray()))
            .SingleOrDefaultAsync(ct);
        await tx.CommitAsync(ct);
        return labels ?? throw new ResultReadException(404, "TournamentNotFound");
    }
}
