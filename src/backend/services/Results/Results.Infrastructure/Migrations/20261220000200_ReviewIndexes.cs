using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Matigr.Results.Infrastructure.Migrations;

[DbContext(typeof(ResultsDbContext))]
[Migration("20261220000200_ReviewIndexes")]
public sealed class ReviewIndexes : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        CREATE INDEX ix_publication_check ON result_publications ((snapshot->'source'->>'checkId'));
        CREATE INDEX ix_publication_correction ON result_publications ((snapshot->>'correctionId'))
            WHERE snapshot->>'correctionId' IS NOT NULL;
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        DROP INDEX ix_publication_check;
        DROP INDEX ix_publication_correction;
        """);
}
