using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Matigr.Appeals.Infrastructure.Migrations;

[DbContext(typeof(AppealsDbContext))]
[Migration("20261220000100_CorrectionJournal")]
public sealed class CorrectionJournal : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE TABLE correction_journal (
            tournament_id uuid NOT NULL, operation_id uuid NOT NULL, actor_id uuid NOT NULL,
            result_ids uuid[] NOT NULL, payload text NOT NULL,
            state text NOT NULL CHECK (state IN ('Pending','Applied','Conflict')),
            retry_at timestamptz NOT NULL DEFAULT (now() + interval '30 seconds'),
            PRIMARY KEY (tournament_id, operation_id)
        );
        CREATE INDEX ix_corrections_results ON correction_journal USING gin (result_ids);
        CREATE INDEX ix_corrections_retry ON correction_journal (retry_at) WHERE state='Pending';
        CREATE INDEX ix_appeals_tournament_result ON appeals (tournament_id, result_id);
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        DROP INDEX ix_appeals_tournament_result;
        DROP TABLE correction_journal;
        """);
}
