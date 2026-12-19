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
const grades = JSON.parse(await readFile(new URL('../.local/showcase-data/grades.json', import.meta.url)));
assert.equal(grades.length, 1080);
const waiting = fixture.solutions.slice(grades.length);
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
    assert.equal(item.solutionId, waiting[ids.size].solutionId);
    ids.add(item.checkId);
  }
  cursor = page.nextCursor;
} while (cursor);
assert.equal(ids.size, 120);
const deadline = Date.now() + 180_000;
let teams, tasks;
while (true) {
  const standings = await fetch(base + '/api/v1/results/tournaments/' + tournamentId + '/standings');
  assert.equal(standings.status, 200);
  ({ teams, tasks } = await standings.json());
  const published = teams.flatMap(team => team.cells).filter(cell => cell.status === 'Published').length;
  if (published === grades.length) break;
  assert.ok(Date.now() < deadline, 'Опубликовано ' + published + ' из ' + grades.length);
  await delay(1000);
}
assert.equal(teams.length, fixture.teams.length);
assert.equal(tasks.length, fixture.tasks.length);
assert.ok(new Set(teams.map(team => team.total)).size >= 5);
const outcomes = new Map(grades.map(g => [g.solutionId, g.outcome]));
const byTeam = new Map(teams.map(t => [t.teamId, t]));
assert.deepEqual(fixture.teams.slice(0, 3).map(team => byTeam.get(team.teamId).total), ['40', '30', '20']);
assert.deepEqual(waiting.slice(0, 6).map(item => item.solutionId),
  JSON.parse(await readFile(new URL('../infra/fixtures/manifest.json', import.meta.url))).solutions.map(item => item.solutionId));
for (const solution of fixture.solutions) {
  const index = tasks.findIndex(t => t.taskId === solution.taskId);
  const cell = byTeam.get(solution.teamId).cells[index];
  const outcome = outcomes.get(solution.solutionId);
  if (!outcome) assert.equal(cell.status, 'Pending');
  else assert.equal(cell.score, outcome === 'Correct' ? fixture.tasks[index].points : '0');
}
const alpha = await fetch(base + '/dev/v1/session/select', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ testSubjectId: 'team-alpha' }),
});
assert.equal(alpha.status, 200);
const mine = await fetch(base + '/api/v1/results/me/tournaments/' + tournamentId + '/results', {
  headers: { Authorization: 'Bearer ' + (await alpha.json()).accessToken },
});
assert.equal(mine.status, 200);
const appeal = (await mine.json()).results.find(r => r.taskId === fixture.tasks[2].taskId);
assert.equal(appeal.outcome, 'Incorrect');
assert.ok(appeal.resultId && appeal.resultVersion);
console.log('Опубликовано: ' + grades.length + '. В очереди: ' + ids.size + '. Для апелляции: Альфа, задача 3.');
