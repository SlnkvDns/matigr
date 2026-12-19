using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Matigr.Checking.Infrastructure.Storage.Migrations;

[DbContext(typeof(CheckingDbContext))]
[Migration("20261219090000_AssignmentActivity")]
public sealed class AssignmentActivity : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE assignments ADD COLUMN last_activity_at timestamptz;
        UPDATE assignments SET last_activity_at = now() WHERE state = 'Active';
        ALTER TABLE assignments DROP CONSTRAINT ck_assignment_state_time,
          ADD CONSTRAINT ck_assignment_state_time CHECK (
            (state = 'Active' AND ended_at IS NULL) OR
            (state IN ('Completed','Refused','Expired') AND ended_at IS NOT NULL AND ended_at >= started_at));
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE assignments DROP COLUMN last_activity_at;
        ALTER TABLE assignments DROP CONSTRAINT ck_assignment_state_time,
          ADD CONSTRAINT ck_assignment_state_time CHECK (
            (state = 'Active' AND ended_at IS NULL) OR
            (state IN ('Completed','Refused') AND ended_at IS NOT NULL AND ended_at >= started_at));
        """);
}
