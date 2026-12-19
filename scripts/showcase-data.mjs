import { readFile, mkdir, writeFile, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { loadFixtures } from './fixtures.mjs';

const out = '.local/showcase-data';
const { manifest: m } = await loadFixtures('infra/fixtures');
const extra = JSON.parse(await readFile('src/frontend/apps/web/src/features/checking/showcase.json'));
const digest = text => createHash('sha256').update(text).digest('hex');
const id = n => 'abcd0000-0000-4000-8000-' + String(n).padStart(12, '0');
await mkdir(out, { recursive: true });
await cp('infra/fixtures/materials', out + '/materials', { recursive: true });
for (let n = 4; n <= 150; n++) {
  m.teams.push({ teamId: id(n), name: 'Команда ' + String(n).padStart(3, '0') });
}
extra.forEach((_, i) => m.tasks.push({ ...m.tasks[0], taskId: id(500+i), order: i+3, name: 'Задача ' + (i+3) }));
// Checking imports this list in order. Keep the six photos first in the ungraded tail.
const pending = m.solutions.splice(0);
const grades = [];
// Keep different starting scores for the three playable teams and a correct answer on Alpha #3.
const solved = [[3, 4, 5, 7, 8], [4, 6, 8], [3, 5]];
for (const [index, team] of m.teams.entries()) {
  for (const task of m.tasks) {
    if (index < 3 && task.order <= 2) continue;
    const n = m.solutions.length + pending.length + 1;
    const materialFile = 'materials/solution-' + n + '.txt';
    const example = extra[task.order-3];
    const sample = parseInt(digest(team.teamId + task.taskId).slice(0, 4), 16) / 65536;
    const correct = solved[index]?.includes(task.order) ?? (example
      ? sample < 0.3 + (index % 10) / 14
      : (index+1)%3 !== task.order);
    const text = example
      ? 'Демо-бланк № ' + task.order + '\n' + example[2] + ' = ' + example[correct ? 1 : 3]
      : 'Подготовленное принятое решение.\nКоманда: ' + team.name + '\n' + task.name + '\nМатериал тестового профиля Matigr v1; доступен только назначенному жюри.';
    await writeFile(out + '/' + materialFile, text);
    const waiting = task.order === 8 && index >= 36;
    const solutionId = id(10000+n);
    if (!waiting) {
      // A deliberately missed correct answer for the appeal demonstration.
      const missed = index === 0 && task.order === 3;
      grades.push({ solutionId, outcome: correct && !missed ? 'Correct' : 'Incorrect' });
    }
    (waiting ? pending : m.solutions).push({ ...pending[0], solutionId, materialVersionId: id(20000+n),
      teamId: team.teamId, taskId: task.taskId, materialFile, materialRef: 'prepared:solution-' + n,
      materialSha256: digest(text), acceptedAt: new Date(Date.UTC(2026,9,23,4,0,n)).toISOString().replace('.000','') });
  }
}
m.solutions.push(...pending);
await writeFile(out + '/grades.json', JSON.stringify(grades));
const json = JSON.stringify(m);
await writeFile(out + '/manifest.json', json);
await writeFile(out + '/manifest.sha256', digest(json));
await loadFixtures(out);
