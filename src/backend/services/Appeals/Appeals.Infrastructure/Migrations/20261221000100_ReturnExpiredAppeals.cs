using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Matigr.Appeals.Infrastructure.Migrations;

[DbContext(typeof(AppealsDbContext))]
[Migration("20261221000100_ReturnExpiredAppeals")]
public sealed class ReturnExpiredAppeals : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE appeals ADD COLUMN returned_at timestamptz;
        ALTER TABLE selection_attempts DROP CONSTRAINT ck_attempt_state, ADD CONSTRAINT ck_attempt_state CHECK (state IN ('Pending','Assigned','RejectedBusy','RejectedConflict','Expired'));
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE selection_attempts DROP CONSTRAINT ck_attempt_state, ADD CONSTRAINT ck_attempt_state CHECK (state IN ('Pending','Assigned','RejectedBusy','RejectedConflict'));
        ALTER TABLE appeals DROP COLUMN returned_at;
        """);
}
