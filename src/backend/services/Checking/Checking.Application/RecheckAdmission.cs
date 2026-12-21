using Matigr.Checking.Domain;

namespace Matigr.Checking.Application;

public sealed record ExistingRecheck(Guid CheckId, Guid SolutionId, AppealBasis Basis, bool Returned = false);
public sealed record RecheckAdmissionDecision(string? Rejection = null, ExistingRecheck? Existing = null, ExistingRecheck? Returning = null);

public interface IRecheckEligibility
{
    Task<bool> HasReviewerScopeAsync(Guid reviewer, Guid tournament, CancellationToken ct);
    Task<ExistingRecheck?> FindExistingAsync(Guid appeal, CancellationToken ct);
    Task<bool> IsReviewerBusyAsync(Guid reviewer, CancellationToken ct);
}

public sealed class RecheckAdmission(IRecheckEligibility eligibility)
{
    public async Task<RecheckAdmissionDecision> DecideAsync(RecheckRequest request, SolutionReference source,
        Guid baseSolution, CheckKind baseKind, CheckOutcome? baseOutcome, CancellationToken ct)
    {
        if (source.TournamentId != request.TournamentId || source.TeamId != request.TeamId || source.TaskId != request.TaskId
            || source.MaterialVersionId != request.MaterialVersionId || baseSolution != request.SolutionId
            || baseKind != CheckKind.Initial || (request.ExpectedResultVersion == 1 && baseOutcome != request.BaseOutcome))
            return new("BasisMismatch");
        if (!await eligibility.HasReviewerScopeAsync(request.RequestedReviewerId, request.TournamentId, ct))
            return new("ReviewerScopeConflict");
        var existing = await eligibility.FindExistingAsync(request.AppealId, ct);
        if (existing is not null)
        {
            var basis = existing.Basis;
            if (existing.SolutionId != request.SolutionId || basis.BaseCheckId != request.BaseCheckId || basis.ResultId != request.ResultId
                || basis.BasePublicationId != request.PublicationId || basis.ExpectedResultVersion != request.ExpectedResultVersion
                || (!existing.Returned && basis.SelectedReviewerId != request.RequestedReviewerId) || basis.BaseOutcome != request.BaseOutcome)
                return new("AppealBasisConflict");
            if (!existing.Returned) return new(Existing: existing);
        }
        return await eligibility.IsReviewerBusyAsync(request.RequestedReviewerId, ct) ? new("ReviewerBusy") : new(Returning: existing);
    }

    public static Check Assign(RecheckRequest request, SolutionReference source, Check baseCheck, long revision, DateTimeOffset now, Guid? checkId = null)
    {
        var basis = new AppealBasis(request.AppealId, request.RequestId, request.ResultId, request.ExpectedResultVersion,
            request.BaseCheckId, request.PublicationId, request.RequestedReviewerId, request.BaseOutcome);
        return Check.CreateAppeal(checkId ?? Guid.NewGuid(), source, revision, basis, baseCheck, Guid.NewGuid(),
            new(request.RequestedReviewerId, request.TournamentId, ReviewerRole.Reviewer), now);
    }
}
