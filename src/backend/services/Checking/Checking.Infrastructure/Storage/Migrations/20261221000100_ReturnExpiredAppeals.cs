using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Matigr.Checking.Infrastructure.Storage.Migrations;

[DbContext(typeof(CheckingDbContext))]
[Migration("20261221000100_ReturnExpiredAppeals")]
public sealed class ReturnExpiredAppeals : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE checks DROP CONSTRAINT ck_check_state, ADD CONSTRAINT ck_check_state CHECK (state IN ('Queued','Assigned','SeniorQueued','SeniorAssigned','Completed') OR (state = 'AppealQueued' AND kind = 'Appeal' AND escalation_id IS NULL));
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE checks DROP CONSTRAINT ck_check_state, ADD CONSTRAINT ck_check_state CHECK (state IN ('Queued','Assigned','SeniorQueued','SeniorAssigned','Completed'));
        """);
}
