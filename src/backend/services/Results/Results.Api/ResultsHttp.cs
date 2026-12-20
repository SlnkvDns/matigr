using HttpResults = Microsoft.AspNetCore.Http.Results;
using Matigr.Results.Application;
using Matigr.Results.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using Npgsql;

namespace Matigr.Results.Api;

public static class ResultsHttp
{
    private static IResult Problem(HttpContext context, int status, string code) => HttpResults.Problem(statusCode: status,
        title: "Operation unavailable", extensions: new Dictionary<string, object?> { ["code"] = code, ["correlationId"] = context.TraceIdentifier });
    public static void MapResultReads(this WebApplication app)
    {
        app.MapGet("/api/v1/results/tournaments/{tournamentId:guid}/reviews", (Guid tournamentId, Guid[] checkId, HttpContext context,
            ReviewCorrections reviews, IConfiguration config, CancellationToken ct) => Guard(context, async () => {
            context.Response.Headers.CacheControl = "private, no-store";
            var user = await ResultsIdentity.Verify(context, config, false);
            if (user is null) return Problem(context, 401, "Unauthorized");
            if (!(user.IsInRole("Jury") || user.IsInRole("Senior")) || !user.HasClaim("tournament_id", tournamentId.ToString("D")))
                return Problem(context, 403, "Forbidden");
            return HttpResults.Ok(await reviews.VersionsAsync(tournamentId, checkId, ct));
        }));
        app.MapPost("/internal/v1/results/review-corrections", (RevisionBatch batch, HttpContext context,
            ReviewCorrections reviews, IConfiguration config, CancellationToken ct) => Guard(context, async () => {
            context.Response.Headers.CacheControl = "private, no-store";
            if (await ResultsIdentity.Verify(context, config, true) is null) return Problem(context, 401, "Unauthorized");
            return HttpResults.Ok(new { changed = await reviews.CorrectAsync(batch, ct) });
        }));
        app.MapGet("/api/v1/results/tournaments/{tournamentId}/labels", (string tournamentId, HttpContext context,
            ResultsDbContext db, CancellationToken ct) => Guard(context, async () => {
            if (!Guid.TryParse(tournamentId, out var tournament)) return Problem(context, 404, "TournamentNotFound");
            var labels = await TournamentLabels.ReadAsync(db, tournament, ct);
            return HttpResults.Ok(labels);
        }));
        app.MapGet("/api/v1/results/tournaments/{tournamentId}/standings", (string tournamentId, HttpContext context, StandingsCache cache, CancellationToken ct) => Guard(context, async () => {
            if (!Guid.TryParse(tournamentId, out var tournament)) return Problem(context, 404, "TournamentNotFound");
            var headers = context.Request.GetTypedHeaders();
            var validators = headers.IfNoneMatch;
            bool Matches(EntityTagHeaderValue value) => validators.Any(candidate => candidate == EntityTagHeaderValue.Any
                || candidate.Compare(value, useStrongComparison: false));
            var recent = validators.Count > 0 && headers.CacheControl is { NoCache: false, NoStore: false, MaxAge: { } age }
                && age >= TimeSpan.FromSeconds(1) ? cache.RecentlyVerified(tournament) : null;
            var view = recent is not null && Matches(new EntityTagHeaderValue(FormattableString.Invariant($"\"{recent.Version}\"")))
                ? recent : await cache.ReadAsync(tournament, ct);
            var tag = new EntityTagHeaderValue(FormattableString.Invariant($"\"{view.Version}\""));
            context.Response.GetTypedHeaders().ETag = tag;
            context.Response.Headers.CacheControl = "public, max-age=0, must-revalidate";
            if (Matches(tag))
                return HttpResults.StatusCode(StatusCodes.Status304NotModified);
            return HttpResults.Bytes(view.Json, "application/json");
        }));
        app.MapGet("/api/v1/results/me/tournaments/{tournamentId}/results", (string tournamentId, HttpContext context, ITeamResults reads, IConfiguration config, CancellationToken ct) => Guard(context, async () => {
            context.Response.Headers.CacheControl = "private, no-store";
            var user = await ResultsIdentity.Verify(context, config, false);
            if (user is null) { context.Response.Headers.WWWAuthenticate = "Bearer"; return Problem(context, 401, "Unauthorized"); }
            if (!Guid.TryParse(tournamentId, out var tournament) || !user.IsInRole("Team")
                || !user.HasClaim("tournament_id", tournament.ToString("D")) || !Guid.TryParse(user.FindFirst("team_id")?.Value, out var team))
                return Problem(context, 403, "Forbidden");
            return HttpResults.Ok(await reads.TeamAsync(tournament, team, ct));
        }));
        app.MapGet("/internal/v1/results/{resultId}/appeal-basis", (string resultId, HttpContext context, IPublishedAppealBases reads, IConfiguration config, CancellationToken ct) => Guard(context, async () => {
            context.Response.Headers.CacheControl = "private, no-store";
            var service = await ResultsIdentity.Verify(context, config, true);
            if (service is null) { context.Response.Headers.WWWAuthenticate = "Bearer"; return Problem(context, 401, "Unauthorized"); }
            var query = context.Request.Query;
            if (!Guid.TryParse(resultId, out var result)) return Problem(context, 404, "PublishedResultNotFound");
            if (query.Count != 1 || query["expectedResultVersion"].Count != 1
                || !System.Text.RegularExpressions.Regex.IsMatch(query["expectedResultVersion"].ToString(), "^[1-9][0-9]*$")
                || !long.TryParse(query["expectedResultVersion"], out var version)) return Problem(context, 409, "ResultVersionConflict");
            return HttpResults.Ok(await reads.BasisAsync(result, version, ct));
        }));
    }
    private static async Task<IResult> Guard(HttpContext context, Func<Task<IResult>> action)
    {
        try { return await action(); }
        catch (ResultReadException e) { return Problem(context, e.Status, e.Code); }
        catch (Exception e) when (e is NpgsqlException or DbUpdateException or IOException or System.Security.Cryptography.CryptographicException)
        { return Problem(context, 503, "DependencyUnavailable"); }
    }
}
