import { useEffect } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { AppealsPage } from './AppealsPage';
import { readTeamViews, readList, readView } from './appeals';
import { SessionProvider, PrivateSessionBoundary, useSession } from '../../shared/auth/SessionContext';
import { credential, deferred, jsonResponse } from '../../shared/auth/test-support';

const view = () => ({ appealId: 'a', tournamentId: 't', teamId: 'team', taskId: 'task', state: 'Registered', version: '1',
  resultId: 'r', resultVersion: '1', baseCheckId: 'check', basePublicationId: 'p', baseOutcome: 'Incorrect', submittedAt: '2026-10-24T00:00:00Z' });
it('protected refresh preserves a newer Closed publication when the server later returns an older process snapshot', async () => {
  let old = false;
  setup(vi.fn(async url => {
    const d = old ? view() : { ...view(), state: 'Closed', version: '9007199254740993', finalPublicationId: 'final-publication' };
    return jsonResponse(String(url).includes('/me/views?') ? { tournamentId: 't', items: [d] } : d);
  }));
  await screen.findByText('Итог перепроверки опубликован в результатах команды.'); old = true;
  fireEvent.click(screen.getByText('Обновить мои апелляции'));
  await waitFor(() => expect(screen.getByText('Обновить мои апелляции')).toBeEnabled());
  expect(screen.getByText('Итог перепроверки опубликован в результатах команды.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Подать апелляцию' })).toBeNull();
});
function summary(v = view()) { const { resultId: _r, resultVersion: _v, baseCheckId: _c, basePublicationId: _p, baseOutcome: _o, ...s } = v; return s; }
function setup(fetcher: typeof fetch, version = '1', tournament = 't') {
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (url === '/api/v1/results/me/tournaments/t/results') return Promise.resolve(jsonResponse({
      tournamentId: 't', results: [{ resultId: 'r', resultVersion: version, taskId: 'task', publicationId: 'p',
        outcome: 'Incorrect', score: '0', appealAvailabilityHint: 'NotAuthoritative' }],
    }));
    if (url === '/api/v1/checking/me/tournaments/t/tasks/task/material') return Promise.resolve(new Response('Бланк'));
    return fetcher(url, init);
  });
  function Main() {
    const { session } = useSession(); useEffect(() => { void session.select('team'); }, [session]);
    return <><button onClick={() => session.signOut()}>Logout</button><PrivateSessionBoundary><AppealsPage /></PrivateSessionBoundary></>;
  }
  return render(<SessionProvider provider={{ choices: [], select: async () => ({ ...credential('team'), profile: {
    ...credential('team').profile, roles: ['Team'], tournamentIds: [tournament], teamId: 'team' } }) }}>
    <MemoryRouter initialEntries={[`/appeals?tournamentId=${tournament}&resultId=r&expectedResultVersion=${version}`]}><Main /></MemoryRouter></SessionProvider>);
}
it('completes a six-second initial read without cancelling it and keeps submission enabled during refresh', async () => {
  vi.useFakeTimers();
  let reads = 0;
  try {
    await act(async () => {
      setup(vi.fn(async url => {
        if (!String(url).includes('/me/views?')) return jsonResponse({});
        reads++;
        await new Promise(resolve => setTimeout(resolve, 6000));
        return jsonResponse({ tournamentId: 't', items: [] });
      }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); window.dispatchEvent(new Event('focus')); });
    expect(reads).toBe(1);
    const submit = screen.getByRole('button', { name: 'Подать апелляцию' });
    expect(submit).toBeDisabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(submit).toBeEnabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
    expect(reads).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Обновить мои апелляции' }));
    expect(reads).toBe(2);
    expect(submit).toBeEnabled();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  } finally { vi.useRealTimers(); }
});
it('double click sends one operation; uncertain response retries original body/key and Registered never auto-claims', async () => {
  const uncertain = deferred<Response>(); let submitted = false; const posts: RequestInit[] = [];
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') { posts.push(init); if (posts.length === 1) return uncertain.promise; submitted = true; return jsonResponse(view(), 201); }
    if (String(url).includes('/me/views?')) return jsonResponse({ tournamentId: 't', items: submitted ? [view()] : [] });
    return jsonResponse(view());
  });
  setup(fetcher);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Подать апелляцию' })).toBeEnabled());
  const button = screen.getByRole('button', { name: 'Подать апелляцию' }); fireEvent.click(button); fireEvent.click(button);
  expect(posts).toHaveLength(1);
  await act(async () => uncertain.reject(new TypeError('lost response')));
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить подачу' }));
  await screen.findByText(/Апелляция подана/);
  expect(posts).toHaveLength(2); expect(posts[0]!.body).toBe(posts[1]!.body);
  expect(new Headers(posts[0]!.headers).get('Idempotency-Key')).toBe(new Headers(posts[1]!.headers).get('Idempotency-Key'));
  expect(fetcher.mock.calls.every(([url]) => !String(url).includes('/checking') && !String(url).includes('/claim'))).toBe(true);
});
it('an existing appeal hides the form even when a new result version is selected', async () => {
  const fetcher = vi.fn(async (url: RequestInfo | URL) => jsonResponse(String(url).includes('/me/views?') ? { tournamentId: 't', items: [view()] } : view()));
  setup(fetcher, '9007199254740993');
  await screen.findByText(/По каждой задаче можно обратиться один раз/);
  expect(screen.queryByRole('button', { name: 'Подать апелляцию' })).toBeNull();
});
it('switching subject clears pending action and late successful response cannot restore private content', async () => {
  const pending = deferred<Response>();
  setup(vi.fn(async (_url, init) => init?.method === 'POST' ? pending.promise : jsonResponse({ tournamentId: 't', items: [] })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Подать апелляцию' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Подать апелляцию' })); fireEvent.click(screen.getByText('Logout'));
  expect(screen.queryByRole('region', { name: 'Мои апелляции' })).toBeNull();
  await act(async () => pending.resolve(jsonResponse(view(), 201)));
  expect(screen.queryByText(/Апелляция подана/)).toBeNull();
});
it.each(['WindowClosed', 'ResultVersionConflict', 'AlreadyAppealed', 'ResultsUnavailable'])('shows server admission error %s without automatic rebasing or a new key', async code => {
  let duplicate = false;
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') { duplicate = code === 'AlreadyAppealed'; return new Response(JSON.stringify({ type: 'about:blank', title: 'Error', status: code === 'ResultsUnavailable' ? 503 : 409,
      code, correlationId: 'safe-reference' }), { status: code === 'ResultsUnavailable' ? 503 : 409, headers: { 'Content-Type': 'application/problem+json' } }); }
    return jsonResponse(String(url).includes('/me/views?') ? { tournamentId: 't', items: duplicate ? [view()] : [] } : view());
  });
  setup(fetcher); await waitFor(() => expect(screen.getByRole('button', { name: 'Подать апелляцию' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Подать апелляцию' })); await screen.findByRole('alert');
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  if (code === 'AlreadyAppealed') await screen.findByText(/По каждой задаче можно обратиться один раз/);
  if (code === 'WindowClosed') expect(screen.getByRole('button', { name: 'Повторить подачу' })).toBeDisabled();
});
it('rejects foreign-team list and extra private fields in views', () => {
  expect(() => readList({ tournamentId: 't', items: [{ ...summary(), teamId: 'foreign' }] }, 't', 'team')).toThrow();
  expect(() => readView({ ...view(), capability: 'secret' }, 't')).toThrow();
});

it('loads ten team cards with a single private read and a compact public directory', async () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ ...view(), appealId: String(i), taskId: 'task' + i }));
  const fetcher = vi.fn(async url => jsonResponse(String(url).endsWith('/labels')
    ? { tournamentId: 't', teams: [], tasks: [] } : { tournamentId: 't', items }));
  setup(fetcher);
  await screen.findByText(/По каждой задаче можно обратиться один раз/);
  expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([
    '/api/v1/appeals/me/views?tournamentId=t', '/api/v1/results/tournaments/t/labels',
  ]);
  expect(() => readTeamViews({ tournamentId: 't', items: [view(), view()] }, 't', 'team')).toThrow();
  expect(() => readTeamViews({ tournamentId: 't', items }, 't', 'another')).toThrow();
});

const demo = '0344e06b-4ea1-582e-bd91-e832719773f2';
function preview(taskId: string, material: () => Response | Promise<Response>, version = '1', outcome = 'Incorrect') {
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith('/labels')) return jsonResponse({ tournamentId: demo, teams: [], tasks: [{ taskId, name: 'Задача турнира' }] });
    if (path.includes('/me/views?')) return jsonResponse({ tournamentId: demo, items: [] });
    if (path.endsWith('/results')) return jsonResponse({ tournamentId: demo, results: [{
      resultId: 'r', resultVersion: '1', taskId, publicationId: 'p', outcome, score: '0',
      appealAvailabilityHint: 'NotAuthoritative',
    }] });
    if (path.endsWith('/material') && init?.method === 'GET') return material();
    throw new Error('Unexpected request');
  });
  setup(fetcher, version, demo);
  return fetcher;
}

it('shows the submitted answer and statement before submission, without the jury answer', async () => {
  const task = 'abcd0000-0000-4000-8000-000000000500';
  const fetcher = preview(task, () => new Response('Демо-бланк № 3\n50 · (1 + 100) = 5000'));
  expect(await screen.findByText(/Найдите сумму целых чисел/)).toBeVisible();
  expect(await screen.findByLabelText('Материал решения')).toHaveTextContent('5000');
  expect(document.body).not.toHaveTextContent('5050');
  expect(document.body).not.toHaveTextContent('Правильный ответ');
  expect(screen.getByRole('button', { name: 'Подать апелляцию' })).toBeEnabled();
  expect(fetcher.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  const request = fetcher.mock.calls.find(([url]) => url === '/api/v1/checking/me/tournaments/' + demo + '/tasks/' + task + '/material');
  expect(new Headers(request?.[1]?.headers).has('Authorization')).toBe(true);
  fireEvent.click(screen.getByText('Logout'));
  expect(screen.queryByLabelText('Материал решения')).toBeNull();
});

it('keeps the task visible during a paper failure and retries the original photo', async () => {
  const material = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('Подготовленное принятое решение.\nКоманда: Альфа\nЗадача 1\nМатериал тестового профиля Matigr v1; доступен только назначенному жюри.'));
  preview('acdc6594-8ac1-5f18-bb65-def577a79950', material);
  const retry = await screen.findByText('Загрузить бланк ещё раз');
  expect(screen.getByText(/двузначные натуральные числа/)).toBeVisible();
  fireEvent.click(retry);
  expect(await screen.findByRole('img', { name: 'Бланк ответа команды' })).toBeVisible();
  expect(screen.queryByText('Правильный ответ')).toBeNull();
});

it('does not request a paper for a mismatched result version', async () => {
  const material = vi.fn();
  preview('task', material, '2');
  await screen.findByText('Проверить оценку ещё раз');
  expect(screen.queryByRole('button', { name: 'Подать апелляцию' })).toBeNull();
  expect(material).not.toHaveBeenCalled();
});

it('blocks direct links to correct results before loading the paper or submitting', async () => {
  const material = vi.fn();
  const fetcher = preview('task', material, '1', 'Correct');
  await screen.findByText('Задача решена правильно. Апелляция недоступна.');
  expect(screen.queryByRole('button', { name: 'Подать апелляцию' })).toBeNull();
  expect(material).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
});

it('removes submission after the server rejects an already correct result', async () => {
  setup(async (_, init) => init?.method === 'POST'
    ? new Response(JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 409,
      code: 'ResultAlreadyCorrect', correlationId: 'ref' }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } })
    : jsonResponse({ tournamentId: 't', items: [] }));
  const submit = await screen.findByRole('button', { name: 'Подать апелляцию' });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  await screen.findByText('Задача решена правильно. Апелляция недоступна.');
  expect(screen.queryByRole('button', { name: /Подать апелляцию|Повторить подачу/ })).toBeNull();
});
