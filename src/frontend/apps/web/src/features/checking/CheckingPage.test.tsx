import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProvider, PrivateSessionBoundary, useSession } from '../../shared/auth/SessionContext';
import { credential, deferred, jsonResponse } from '../../shared/auth/test-support';
import { CheckingPage } from './CheckingPage';

afterEach(() => vi.unstubAllGlobals());
function Login() {
  const { session } = useSession();
  return <button onClick={() => void session.select('jury')}>Войти</button>;
}
const demoTournament = '0344e06b-4ea1-582e-bd91-e832719773f2';
const demoTaskOne = 'acdc6594-8ac1-5f18-bb65-def577a79950';
const textResponse = (text: string) => new Response(text, { headers: { 'Content-Type': 'text/plain' } });
function placeholder(taskNumber: number) {
  return textResponse(`Подготовленное принятое решение.\nКоманда: Альфа\nЗадача ${taskNumber}\nМатериал тестового профиля Matigr v1; доступен только назначенному жюри.\n`);
}
async function setup({ paged = false, state = 'Assigned', lost = false, task = { tournamentId: 'tournament', taskId: 'task' },
  readMaterial = () => textResponse('<script>escaped</script>'), waitForMaterial = true }: {
  paged?: boolean; state?: string; lost?: boolean; task?: { tournamentId: string; taskId: string };
  readMaterial?: () => Response | Promise<Response>; waitForMaterial?: boolean;
} = {}) {
  let assigned = true;
  const posts: RequestInit[] = [];
  const assignment = { check: { checkId: 'check', kind: 'Initial', ...task, teamId: 'team', state, version: '2' }, assignmentId: 'assignment', capability: 'private-secret' };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      posts.push(init);
      assigned = false;
      if (lost && posts.length === 1) throw new TypeError('lost reply');
      return jsonResponse({ state: 'Completed' });
    }
    if (url.endsWith('/material')) return readMaterial();
    if (url.includes('/queues?')) return jsonResponse({ items: [], nextCursor: paged ? 'next' : null });
    if (!assigned) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(assignment), { headers: { 'Content-Type': 'application/json', ETag: '"2"' } });
  });
  vi.stubGlobal('fetch', fetcher);
  render(<SessionProvider provider={{ choices: [], select: async () => credential() }}><Login /><PrivateSessionBoundary><CheckingPage /></PrivateSessionBoundary></SessionProvider>);
  fireEvent.click(screen.getByText('Войти'));
  await screen.findByText(state === 'SeniorAssigned' ? 'Назначена вам из очереди старшего жюри' : 'Назначена вам');
  if (waitForMaterial) await screen.findByLabelText('Материал решения');
  return { posts, fetcher };
}

it.each([
  [demoTaskOne, 1, /двузначные натуральные числа/, '32 и 67'],
  ['11bf5e9e-d65b-5d67-b25f-ada9c2cfbcff', 2, /Из чисел от 1 до 20/, 'нечётная часть'],
])('shows the matching condition and example after receiving the legacy demo material for task %s', async (taskId, number, statement, example) => {
  const { fetcher } = await setup({ task: { tournamentId: demoTournament, taskId }, readMaterial: () => placeholder(number) });
  expect(screen.getByRole('heading', { name: 'Учебное условие' })).toBeVisible();
  expect(screen.getByText(statement)).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Учебный пример решения' })).toBeVisible();
  expect(screen.getByLabelText('Материал решения')).toHaveTextContent(example);
  expect(screen.getByLabelText('Материал решения')).not.toHaveTextContent('Команда: Альфа');
  const photo = screen.getByRole('img', { name: 'Бланк ответа команды' });
  expect(photo.getAttribute('src')).toContain(`/sheets/alpha-${number}.jpg`);
  fireEvent.click(screen.getByText('Скрыть условие'));
  expect(screen.queryByText(statement)).toBeNull();
  expect(screen.getByText('Правильный ответ').parentElement).toHaveTextContent(number === 1 ? '32 и 67' : 'Большее число кратно меньшему');
  expect(photo).toBeVisible();
  expect(photo.closest('button')!.nextElementSibling).toHaveTextContent('Правильный ответ');
  expect(fetcher.mock.calls.some(([url, init]) =>
    url.endsWith('/checks/check/material') && new Headers(init.headers).has('Authorization'))).toBe(true);
});

it('uses demo presentation only for the designated tournament and the original placeholder text', async () => {
  await setup({ task: { tournamentId: 'another-tournament', taskId: demoTaskOne }, readMaterial: () => placeholder(1) });
  expect(screen.queryByRole('heading', { name: 'Учебное условие' })).toBeNull();
  expect(screen.getByLabelText('Материал решения')).toHaveTextContent('Команда: Альфа');
});

it('keeps the submitted solution if the demo task has real material', async () => {
  await setup({ task: { tournamentId: demoTournament, taskId: demoTaskOne }, readMaterial: () => textResponse('Текст участника.') });
  expect(screen.getByRole('heading', { name: 'Решение команды' })).toBeVisible();
  expect(screen.getByLabelText('Материал решения')).toHaveTextContent('Текст участника.');
});

it('loads the solution automatically, shows no verdict during a failed read, and allows retry or transfer', async () => {
  const delayed = deferred<Response>();
  const readMaterial = vi.fn().mockReturnValueOnce(delayed.promise).mockImplementation(() => textResponse('Решение загружено.'));
  const { posts } = await setup({ readMaterial, waitForMaterial: false });
  expect(await screen.findByText('Загружаем решение…')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Правильно' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Неправильно' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Передать старшему' })).toBeEnabled();
  await act(async () => delayed.resolve(new Response(null, { status: 503 })));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Правильно' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку решения' }));
  expect(await screen.findByLabelText('Материал решения')).toHaveTextContent('Решение загружено.');
  expect(screen.getByRole('button', { name: 'Правильно' })).toBeEnabled();
  expect(posts).toHaveLength(0);
});

it('reads only owner material as escaped text and completes with server ETag/capability', async () => {
  const { posts } = await setup();
  expect(screen.queryByRole('button', { name: 'Очередь старшего жюри' })).toBeNull();
  expect(await screen.findByLabelText('Материал решения')).toHaveTextContent('<script>escaped</script>');
  expect(document.querySelector('script')).toBeNull();
  fireEvent.click(screen.getByText('Правильно'));
  await screen.findByText('Вердикт сохранён. Результаты обновляются автоматически.');
  await waitFor(() => expect(screen.getByText('Взять следующую')).toBeEnabled());
  expect(new Headers(posts[0]!.headers).get('If-Match')).toBe('"2"');
  expect(JSON.parse(posts[0]!.body as string)).toEqual({ assignmentId: 'assignment', capability: 'private-secret', outcome: 'Correct' });
  expect(document.body.textContent).not.toContain('private-secret');
  expect(screen.queryByLabelText('Материал решения')).toBeNull();
});

it('leaves the queue available after transfer when automatic assignment is disabled', async () => {
  const { posts } = await setup({ task: { tournamentId: 'tournament-1', taskId: 'task' } });
  fireEvent.click(screen.getByLabelText('Следующая работа автоматически'));
  fireEvent.click(screen.getByText('Передать старшему'));
  await screen.findByText('Проверка передана в очередь старшего.');
  await waitFor(() => expect(screen.getByText('Взять следующую')).toBeEnabled());
  expect(posts).toHaveLength(1);
});
it('defaults to claiming senior work when signing in on the checking page', async () => {
  const queues: string[] = [];
  const claims: unknown[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/me/assignment')) return new Response(null, { status: 204 });
    if (url.includes('/queues?')) {
      queues.push(new URL(url, location.href).searchParams.get('queue')!);
      return jsonResponse({ items: [] });
    }
    if (url.endsWith('/assignments/next')) claims.push(JSON.parse(String(init.body)));
    return jsonResponse({});
  });
  const user = credential('senior');
  render(<SessionProvider provider={{ choices: [], select: async () => ({
    ...user, profile: { ...user.profile, roles: ['Senior'] },
  }) }}><Login /><PrivateSessionBoundary><CheckingPage /></PrivateSessionBoundary></SessionProvider>);
  fireEvent.click(screen.getByText('Войти'));
  await screen.findByText('Очередь пуста.');
  expect(queues).toEqual(['senior']);
  const picker = screen.getByRole('group', { name: 'Выбор очереди' });
  expect(within(picker).getAllByRole('button').map(button => button.textContent))
    .toEqual(['Общая очередь', 'Очередь старшего жюри']);
  expect(screen.getByRole('heading', { name: 'Очередь старшего жюри' })).toBeVisible();
  fireEvent.click(screen.getByText('Взять следующую'));
  await waitFor(() => expect(queues).toEqual(['senior', 'senior']));
  expect(claims).toEqual([{ tournamentId: 'tournament-1', queue: 'senior' }]);
});

it('lets a senior review both queues and keeps the open paper until the verdict', async () => {
  const actions: string[] = [];
  let assigned = '';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/assignments/next')) {
      assigned = JSON.parse(String(init.body)).queue;
      actions.push('claim ' + assigned);
      return jsonResponse({});
    }
    if (url.endsWith('/complete')) {
      actions.push('complete ' + assigned);
      assigned = '';
      return jsonResponse({});
    }
    if (url.endsWith('/me/assignment')) {
      if (!assigned) return new Response(null, { status: 204 });
      return Response.json({
        assignmentId: assigned, capability: 'test',
        check: { checkId: assigned, teamId: 'team', taskId: 'task', tournamentId: 'tournament-1',
          kind: 'Initial', state: assigned === 'senior' ? 'SeniorAssigned' : 'Assigned' },
      }, { headers: { ETag: '"1"' } });
    }
    if (url.includes('/queues?')) {
      const queue = new URL(url, location.href).searchParams.get('queue');
      return jsonResponse({ items: [{ checkId: queue, taskId: '1', teamId: queue + '-team', kind: queue === 'senior' ? 'Appeal' : 'Initial' }] });
    }
    if (url.endsWith('/material')) return textResponse('Бланк ' + assigned);
    return jsonResponse({});
  });
  const user = credential('senior');
  render(<SessionProvider provider={{ choices: [], select: async () => ({
    ...user, profile: { ...user.profile, roles: ['Senior'] },
  }) }}><Login /><PrivateSessionBoundary><CheckingPage /></PrivateSessionBoundary></SessionProvider>);
  fireEvent.click(screen.getByText('Войти'));
  expect(await screen.findByText(/senior-team/)).toHaveTextContent('Апелляция · Задача 1');
  fireEvent.click(screen.getByRole('button', { name: 'Общая очередь' }));
  await screen.findByText(/general-team/);
  expect(screen.queryByText(/senior-team/)).toBeNull();
  fireEvent.click(screen.getByText('Взять следующую'));
  await screen.findByText('Бланк general');
  fireEvent.click(screen.getByRole('button', { name: 'Очередь старшего жюри' }));
  await screen.findByText(/senior-team/);
  expect(await screen.findByText('Бланк general')).toBeVisible();
  expect(screen.getByText('Взять следующую')).toBeDisabled();
  fireEvent.click(screen.getByText('Правильно'));
  await screen.findByText('Бланк senior');
  expect(screen.queryByText('Передать старшему')).toBeNull();
  fireEvent.click(screen.getByLabelText('Следующая работа автоматически'));
  fireEvent.click(screen.getByText('Неправильно'));
  await screen.findByText('У вас нет незавершённой проверки.');
  expect(actions).toEqual(['claim general', 'complete general', 'claim senior', 'complete senior']);
});

it('senior assignment cannot refuse again', async () => {
  await setup({ state: 'SeniorAssigned' });
  expect(screen.queryByText('Передать старшему')).toBeNull();
  expect(screen.getByText('Неправильно')).toBeEnabled();
});
it('ambiguous reply prevents a new action and explicit retry keeps key/payload/version', async () => {
  const { posts } = await setup({ lost: true });
  fireEvent.click(screen.getByText('Правильно'));
  fireEvent.click(await screen.findByText('Повторить прежний запрос'));
  await screen.findByText('Вердикт сохранён. Результаты обновляются автоматически.');
  expect(posts).toHaveLength(2);
  expect(posts[0]!.body).toEqual(posts[1]!.body);
  expect(new Headers(posts[0]!.headers).get('Idempotency-Key')).toEqual(new Headers(posts[1]!.headers).get('Idempotency-Key'));
});

it('online recovery ignores an old assignment response that arrives after the newer empty read', async () => {
  const old = deferred<Response>(); let reads = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me/assignment')) { ++reads; return reads === 1 ? old.promise : new Response(null, { status: 204 }); }
    return jsonResponse({ items: [], nextCursor: null });
  }));
  render(<SessionProvider provider={{ choices: [], select: async () => credential() }}><Login /><PrivateSessionBoundary><CheckingPage /></PrivateSessionBoundary></SessionProvider>);
  fireEvent.click(screen.getByText('Войти')); await waitFor(() => expect(reads).toBe(1));
  fireEvent(window, new Event('online')); await screen.findByText('У вас нет незавершённой проверки.');
  old.resolve(jsonResponse({ check: { checkId: 'old', state: 'Assigned', taskId: 'stale', teamId: 'team' }, assignmentId: 'old', capability: 'secret' }));
  await waitFor(() => expect(screen.getByText('Взять следующую')).toBeEnabled());
  expect(screen.queryByText('Назначена вам')).toBeNull(); expect(document.body.textContent).not.toContain('stale');
});

it('another tab invalidates current work and late material cannot return to the page', async () => {
  class Channel {
    static instances: Channel[] = []; onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() { Channel.instances.push(this); }
    postMessage = vi.fn(); close = vi.fn();
  }
  vi.stubGlobal('BroadcastChannel', Channel);
  const material = deferred<Response>();
  const { fetcher } = await setup({ readMaterial: () => material.promise, waitForMaterial: false });
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/material')) return material.promise;
    if (url.endsWith('/me/assignment')) return new Response(null, { status: 204 });
    return jsonResponse({ items: [], nextCursor: null });
  });
  Channel.instances.at(-1)!.onmessage?.(new MessageEvent('message', { data: { type: 'changed' } }));
  await screen.findByText('У вас нет незавершённой проверки.');
  await act(async () => material.resolve(textResponse('late private bytes')));
  await waitFor(() => expect(screen.getByText('Взять следующую')).toBeEnabled());
  expect(screen.queryByLabelText('Материал решения')).toBeNull(); expect(document.body.textContent).not.toContain('late private bytes');
});

it('412 reconciles assignment without resubmitting a verdict under a new key', async () => {
  const { fetcher } = await setup(); let posts = 0;
  fetcher.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') { ++posts; return new Response(JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 412, code: 'CheckVersionConflict', correlationId: 'ref' }), { status: 412, headers: { 'Content-Type': 'application/problem+json' } }); }
    if (_url.endsWith('/me/assignment')) return new Response(null, { status: 204 });
    return jsonResponse({ items: [], nextCursor: null });
  });
  fireEvent.click(screen.getByText('Правильно')); await screen.findByRole('alert');
  await screen.findByText('У вас нет незавершённой проверки.'); expect(posts).toBe(1);
  expect(screen.queryByText('Повторить прежний запрос')).toBeNull();
});

it.each([
  ['Правильно', 'complete'],
  ['Передать старшему', 'refuse'],
])('opens the next paper automatically and keeps the statement hidden after %s', async (action, endpoint) => {
  let index = 0;
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      calls.push(url);
      if (url.endsWith('/next')) index++;
      return jsonResponse({});
    }
    if (url.includes('/queues?')) return jsonResponse({ items: [] });
    if (url.endsWith('/material')) return placeholder(1);
    if (url.endsWith('/me/assignment')) return new Response(JSON.stringify({
      check: { checkId: 'check' + index, kind: 'Initial', taskId: demoTaskOne, state: 'Assigned',
        teamId: 'team' + index, tournamentId: demoTournament },
      assignmentId: 'a' + index, capability: 'test',
    }), { headers: { 'Content-Type': 'application/json', ETag: '"2"' } });
    return jsonResponse({});
  }));
  render(<SessionProvider provider={{ choices: [], select: async () => {
    const user = credential(); return { ...user, profile: { ...user.profile, tournamentIds: [demoTournament] } };
  } }}><Login /><PrivateSessionBoundary><CheckingPage /></PrivateSessionBoundary></SessionProvider>);
  fireEvent.click(screen.getByText('Войти'));
  await screen.findByRole('button', { name: 'Увеличить бланк' });
  fireEvent.click(screen.getByText('Скрыть условие'));
  fireEvent.click(screen.getByText(action));
  await screen.findByText(/Команда: team1/);
  expect(screen.getByText('Показать условие')).toBeVisible();
  expect(calls).toEqual([`/api/v1/checking/checks/check0/${endpoint}`, '/api/v1/checking/me/assignments/next']);
});

it('corrects the previous grade in place and keeps the current assignment', async () => {
  const { fetcher } = await setup();
  const changes: unknown[] = [];
  fetcher.mockImplementation(async (url, init) => {
    if (init.method === 'POST') { changes.push(JSON.parse(String(init.body))); return jsonResponse({ changed: 1 }); }
    if (url.endsWith('/material')) return textResponse('Решение участника');
    if (url.includes('/history?')) return jsonResponse([{
      check: { checkId: 'old', kind: 'Initial', tournamentId: demoTournament, taskId: demoTaskOne, teamId: 'team', outcome: 'Incorrect' },
      completedAt: '2026-10-23T04:00:00Z', reviewerId: 'subject-jury-a',
    }]);
    if (url.includes('/reviews?')) return jsonResponse([{
      checkId: 'old', publicationId: 'p', resultId: 'r', outcome: changes.length ? 'Correct' : 'Incorrect',
    }]);
    return jsonResponse([]);
  });
  const controls = screen.getByRole('button', { name: 'Правильно' }).parentElement!;
  const back = within(controls).getByRole('button', { name: 'Предыдущая работа' });
  fireEvent.click(back);
  const paper = await screen.findByText('Решение участника');
  expect(screen.getByText(/двузначные натуральные числа/)).toBeVisible();
  fireEvent.click(screen.getByText('Скрыть условие'));
  expect(screen.queryByText(/двузначные натуральные числа/)).toBeNull();
  expect(screen.getByText('Правильный ответ').parentElement).toHaveTextContent('32 и 67');
  expect(paper).toBeVisible();
  expect(paper.nextElementSibling).toHaveTextContent('Правильный ответ');
  expect(screen.getByText('Текущая оценка: Неправильно')).toBeVisible();
  fireEvent.click(screen.getByText('Показать условие'));
  expect(screen.getByText(/двузначные натуральные числа/)).toBeVisible();
  const urls = fetcher.mock.calls.map(([url]) => url);
  expect(urls.some(url => url.includes('&previous=true'))).toBe(true);
  expect(urls.some(url => url.endsWith('/reviews?checkId=old'))).toBe(true);
  expect(urls.some(url => url.endsWith('/review-corrections?resultId=r'))).toBe(true);
  fireEvent.click(screen.getByText('Исправить на «Правильно»'));
  expect(await screen.findByText(/Оценка исправлена на «Правильно»/)).toBeVisible();
  expect(paper).not.toBeInTheDocument();
  expect(changes).toEqual([[{ resultId: 'r', publicationId: 'p', outcome: 'Correct' }]]);
  expect(screen.getByText('Назначена вам')).toBeVisible();
  expect(screen.getByText('<script>escaped</script>')).toBeVisible();
  fireEvent.click(screen.getByText('Предыдущая работа'));
  expect(await screen.findByText('Исправить на «Неправильно»')).toBeEnabled();
  expect(screen.getByText('Текущая оценка: Правильно')).toBeVisible();
  fireEvent.click(screen.getByText('К текущей работе →'));
  expect(screen.getByText('Назначена вам')).toBeVisible();
  expect(changes).toHaveLength(1);
});

it('previews only unprotected rows and sends exact publication versions after confirmation', async () => {
  const { fetcher } = await setup();
  const changes: unknown[] = [];
  fetcher.mockImplementation(async (url, init) => {
    if (init.method === 'POST') { changes.push(JSON.parse(String(init.body))); return jsonResponse({ changed: 1 }); }
    if (url.includes('/history?')) return jsonResponse([1, 2, 3, 4].map(id => ({
      check: { checkId: 'c' + id, kind: 'Initial', taskId: 'task', teamId: 'team' + id, outcome: 'Correct' },
      completedAt: '2026-10-23T04:00:00Z', reviewerId: 'other-reviewer',
    })));
    if (url.includes('/reviews?')) return jsonResponse([1, 2, 3, 4].map(id => ({
      checkId: 'c' + id, publicationId: 'p' + id, resultId: 'r' + id, outcome: id === 3 ? 'Incorrect' : 'Correct',
    })));
    if (url.includes('/review-corrections?')) return jsonResponse(['r1']);
    return jsonResponse({});
  });
  fireEvent.click(screen.getByText('История проверок'));
  expect(await screen.findByText(/Подана апелляция/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Оценка'), { target: { value: 'Correct' } });
  expect(screen.getByText('Можно исправить 2 из 3')).toBeVisible();
  fireEvent.click(screen.getByText('Изменить несколько оценок'));
  fireEvent.click(screen.getByText('Поменять оценки на обратные'));
  expect(screen.getByLabelText('Оценка')).toBeDisabled();
  fireEvent.click(screen.getByText('Отмена'));
  expect(screen.getByLabelText('Оценка')).toHaveValue('Correct');
  fireEvent.click(screen.getByText('Изменить несколько оценок'));
  fireEvent.click(screen.getByText('Поменять оценки на обратные'));
  expect(changes).toHaveLength(0);
  fireEvent.click(screen.getByText('Сохранить оценки (2)'));
  await screen.findByText(/Исправлено оценок/);
  expect(changes).toEqual([[{ resultId: 'r2', publicationId: 'p2', outcome: 'Incorrect' },
    { resultId: 'r4', publicationId: 'p4', outcome: 'Incorrect' }]]);
});

it('requires explicit presence confirmation after five idle minutes without a visible countdown', async () => {
  const { fetcher } = await setup();
  const events: string[] = [];
  fetcher.mockImplementation(async (url: string) => {
    if (url.includes('/activity?')) {
      const action = url.split('action=')[1]!;
      events.push(action);
      return jsonResponse({ idleSeconds: action === 'confirm' ? 0 : 300 });
    }
    if (url.includes('/queues?')) return jsonResponse({ items: [] });
    if (url.endsWith('/material')) return textResponse('Бланк');
    return jsonResponse({ check: { checkId: 'check', state: 'Assigned', taskId: 'task', teamId: 'team' },
      assignmentId: 'a', startedAt: new Date().toISOString() });
  });
  fireEvent.click(screen.getByText('Обновить'));
  const question = await screen.findByRole('dialog');
  expect(question).toHaveTextContent('Вы ещё здесь?');
  fireEvent.pointerMove(window);
  expect(events).toEqual(['status']);
  fireEvent.click(screen.getByText('Я здесь, продолжить'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(events).toEqual(['status', 'confirm']);
});

it('loads the next history page on demand and refreshes just the corrected check', async () => {
  const { fetcher } = await setup();
  const reads: string[] = [];
  let corrected = false;
  fetcher.mockImplementation(async (url, init) => {
    if (init.method === 'POST') { corrected = true; return jsonResponse({ changed: 1 }); }
    reads.push(url);
    const params = new URL(url, 'http://localhost').searchParams;
    if (url.includes('/history?')) {
      const ids = params.has('before') ? ['last'] : Array.from({ length: 50 }, (_, i) => String(i));
      return jsonResponse(ids.map(id => ({
        check: { checkId: id, kind: 'Initial', taskId: 'task', teamId: 'team-' + id, outcome: 'Correct' },
        completedAt: '2026-10-23T04:00:00Z', reviewerId: 'jury',
      })));
    }
    if (url.includes('/reviews?')) return jsonResponse(params.getAll('checkId').map(id => ({
      checkId: id, publicationId: 'p' + id, resultId: 'r' + id,
      outcome: corrected && id === 'last' ? 'Incorrect' : 'Correct',
    })));
    return jsonResponse([]);
  });
  fireEvent.click(screen.getByText('История проверок'));
  fireEvent.click(await screen.findByText('Загрузить ещё работы'));
  await screen.findByText('task · team-last');
  expect(reads.some(url => url.endsWith('&before=49'))).toBe(true);
  expect(reads.some(url => url.endsWith('/reviews?checkId=last'))).toBe(true);
  reads.length = 0;
  fireEvent.click(screen.getAllByText('Исправить на «Неправильно»').at(-1)!);
  await screen.findByText('Исправить на «Правильно»');
  expect(screen.getByText('task · team-0')).toBeVisible();
  expect(reads.map(url => url.split('/').at(-1))).toEqual(['reviews?checkId=last', 'review-corrections?resultId=rlast']);
});

it('checks ownership on every queue page and reuses material only for the same assignment', async () => {
  const { fetcher } = await setup({ paged: true });
  fetcher.mockClear();
  fireEvent.click(screen.getByText('Следующая страница'));
  await screen.findByText('К началу очереди');
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/checking/me/assignment', expect.stringContaining('/queues?')]);
  expect(screen.getByLabelText('Материал решения')).toBeVisible();
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  fireEvent.click(screen.getByText('К началу очереди'));
  await waitFor(() => expect(screen.queryByText('К началу очереди')).toBeNull());
  expect(screen.queryByLabelText('Материал решения')).toBeNull();
});
