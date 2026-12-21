using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace Matigr.Checking.Infrastructure.Storage.Migrations;

[DbContext(typeof(CheckingDbContext))]
[Migration("20261221000200_GeneralQueuePriority")]
public sealed class GeneralQueuePriority : Migration
{
    protected override void Up(MigrationBuilder migration) => migration.Sql("""
        ALTER TABLE checks ADD COLUMN queue_priority bigint NOT NULL DEFAULT 0;
        UPDATE checks c SET queue_priority = (extract(epoch FROM h.occurred_at) * 1000000)::bigint
        FROM check_history h WHERE c.state = 'Queued' AND c.check_id = h.check_id
            AND c.version = h.version AND h.transition_type = 'Expired';
        CREATE INDEX ix_checks_queue_order ON checks (state, tournament_id, queue_priority DESC, created_at, check_id);
        DROP INDEX "IX_checks_state_tournament_id_created_at_check_id";
        """);

    protected override void Down(MigrationBuilder migration) => migration.Sql("""
        CREATE INDEX "IX_checks_state_tournament_id_created_at_check_id" ON checks (state, tournament_id, created_at, check_id);
        ALTER TABLE checks DROP COLUMN queue_priority;
        """);
}
