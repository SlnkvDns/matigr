import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Only invoked after recreating the disposable showcase. Never use the regular API.
const base = 'http://127.0.0.1:5201';
const fixture = JSON.parse(await readFile('.local/showcase-data/manifest.json'));
const grades = JSON.parse(await readFile('.local/showcase-data/grades.json'));
const { tournamentId } = fixture.tournament;
const session = await fetch(base + '/dev/v1/session/select', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ testSubjectId: 'jury-b' }),
});
assert.equal(session.status, 200);
const { accessToken } = await session.json();
async function post(path, body, etag) {
  const response = await fetch(base + '/api/v1/checking' + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken,
      'Idempotency-Key': randomUUID(), ...(etag ? { 'If-Match': etag } : {}) },
  });
  assert.equal(response.status, 200, path + ' HTTP ' + response.status);
  return response;
}
console.log('Готовлю стартовые результаты через API жюри…');
for (const [i, grade] of grades.entries()) {
  const next = await post('/me/assignments/next', { tournamentId, queue: 'general' });
  const { check, assignmentId, capability } = await next.json();
  const solution = fixture.solutions[i];
  assert.equal(solution.solutionId, grade.solutionId);
  assert.equal(check.teamId, solution.teamId);
  assert.equal(check.taskId, solution.taskId);
  const completed = await post('/checks/' + check.checkId + '/complete',
    { assignmentId, capability, outcome: grade.outcome }, next.headers.get('etag'));
  await completed.arrayBuffer();
  if ((i+1)%180 === 0) console.log('Проверено ' + (i+1) + ' из ' + grades.length);
}
