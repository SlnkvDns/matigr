using Matigr.Appeals.Infrastructure;
using static Matigr.Appeals.Api.AppealEndpoints;

namespace Matigr.Appeals.Api;

internal static class ReviewEndpoints
{
    internal static void MapReviewCorrections(this WebApplication app)
    {
        const string path = "/api/v1/appeals/tournaments/{tournamentId:guid}/review-corrections";
        app.MapGet(path, async (Guid tournamentId, HttpContext ctx, CorrectionGate gate) =>
        {
            var actor = await AppealsIdentity.Verify(ctx, app.Configuration);
            if (actor is null) return Error(ctx, 401, "Unauthorized");
            if (!actor.Has("Jury", tournamentId) && !actor.Has("Senior", tournamentId)) return Error(ctx, 403, "Forbidden");
            return Results.Ok(await gate.BlockedAsync(tournamentId, ctx.RequestAborted));
        });
        app.MapPost(path, async (Guid tournamentId, HttpContext ctx, CorrectionItem[] items, CorrectionGate gate) =>
        {
            var actor = await AppealsIdentity.Verify(ctx, app.Configuration);
            if (actor is null) return Error(ctx, 401, "Unauthorized");
            if (!Guid.TryParse(Key(ctx), out var operation)) return Error(ctx, 400, "InvalidRequest");
            await gate.CorrectAsync(actor, tournamentId, operation, items, ctx.RequestAborted);
            return Results.Ok(new { changed = items.Length });
        });
    }
}
