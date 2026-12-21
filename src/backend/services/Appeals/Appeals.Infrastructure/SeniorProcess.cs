using System.Text.Json;
using Matigr.Appeals.Domain;
using Matigr.Transport;
namespace Matigr.Appeals.Infrastructure;
internal sealed partial class AppealProcess
{
    private static Appeal ApplySenior(string? name, JsonElement p, JsonElement envelope, Appeal before)
    {
        if (name != "matigr.checking.recheck-escalated") throw new InvalidMessageException("UnknownProcessMessage");
        var b = before.Basis; var selected = before.Attempt!; var version = Version(envelope, "aggregateVersion");
        if (Id(p, "resultId") != b.ResultId || Version(p, "expectedResultVersion") != b.ResultVersion || Id(p, "tournamentId") != b.TournamentId
            || Id(p, "teamId") != b.TeamId || Id(p, "taskId") != b.TaskId || Id(p, "selectedReviewerId") != selected.ReviewerId
            || version < 2) throw new InvalidMessageException("EscalationCorrelationConflict");
        // A selected recheck starts assigned at v1. Each return to the senior queue
        // follows an assignment. A delayed event can skip intervening assignments.
        var released = Id(p, "releasedReviewerId");
        var assignment = Id(p, "releasedAssignmentId");
        if (version < 4 && released != selected.ReviewerId) throw new InvalidMessageException("EscalationCorrelationConflict");
        if (before.Progress is { } known && version - 1 == known.CheckVersion
            && (known.AssignmentId != assignment || known.ReviewerId != released))
            throw new InvalidMessageException("ReleasedAssignmentConflict");
        return before.Observe(new(selected.RequestId, Id(p, "checkId"), selected.ReviewerId, version, null, null, Id(p, "escalationId")), AppealState.AwaitingSeniorReview);
    }
}
