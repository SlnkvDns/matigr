import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'http://127.0.0.1:5174';
const fixture = JSON.parse(await readFile(new URL('../.local/showcase-data/manifest.json', import.meta.url)));
const { tournamentId } = fixture.tournament;
for (let attempt = 0; attempt < 30; attempt++) {
  if (await fetch(base).then(r => r.ok, () => false)) break;
  await delay(1000);
}
const session = await fetch(base + '/dev/v1/session/select', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ testSubjectId: 'jury-a' }),
});
assert.equal(session.status, 200);
const { accessToken } = await session.json();
const ids = new Set();
let cursor;
do {
  const params = new URLSearchParams({ tournamentId, queue: 'general' });
  if (cursor) params.set('cursor', cursor);
  const queue = await fetch(base + '/api/v1/checking/queues?' + params, {
    headers: { Authorization: 'Bearer ' + accessToken },
  });
  assert.equal(queue.status, 200);
  const page = await queue.json();
  for (const item of page.items) {
    assert.ok(!ids.has(item.checkId));
    ids.add(item.checkId);
  }
  cursor = page.nextCursor;
} while (cursor);
assert.equal(ids.size, fixture.solutions.length);
const standings = await fetch(base + '/api/v1/results/tournaments/' + tournamentId + '/standings');
assert.equal(standings.status, 200);
const { teams, tasks } = await standings.json();
assert.equal(teams.length, fixture.teams.length);
assert.equal(tasks.length, fixture.tasks.length);
assert.ok(teams.every(team => team.cells.every(cell => cell.status !== 'Published')));
console.log('Работ в очереди: ' + ids.size + '. Опубликованных оценок нет.');
