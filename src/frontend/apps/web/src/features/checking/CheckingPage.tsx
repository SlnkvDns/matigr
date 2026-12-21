import { useEffect, useRef, useState } from 'react';
import type { components } from '../../shared/api/generated/checking';
import { ApiError, ApiProtocolError } from '../../shared/api/http';
import { useSession } from '../../shared/auth/SessionContext';
import { ApiProblemNotice } from '../../shared/ui/ApiProblemNotice';
import { Page } from '../../shared/ui/Page';
import { useStandingsLabels } from '../results/useStandingsLabels';
import { demoTask, isDemoMaterialPlaceholder } from './demoTasks';
import { TaskDetails } from './TaskDetails';
import { AnswerSheet } from './AnswerSheet';
import { ReviewHistory } from './ReviewHistory';
import { Presence } from './Presence';
import './checking.css';

type Assignment = components['schemas']['MyAssignment'];
type Queue = components['schemas']['QueuePage'];
type Pending = { path: string; body: unknown; key: string; etag?: string };
type Material = { status: 'ready'; text: string } | { status: 'failed'; error: unknown };

export function CheckingPage() {
  const { snapshot, session } = useSession();
  const profile = snapshot.profile;
  const permitted = profile?.roles.some(r => r === 'Jury' || r === 'Senior');
  const [tournament, setTournament] = useState(profile?.tournamentIds[0] ?? '');
  const standings = useStandingsLabels(permitted ? tournament : '');
  const senior = profile?.roles.includes('Senior');
  const [selectedQueue, setSelectedQueue] = useState<'general' | 'senior'>('senior');
  const queue = senior ? selectedQueue : 'general';
  const [mode, setMode] = useState<'work' | 'previous' | 'history'>('work');
  const [automatic, setAutomatic] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [pageCursor, setPageCursor] = useState<string>();
  const [page, setPage] = useState<Queue>();
  const [current, setCurrent] = useState<Assignment>();
  const task = import.meta.env.DEV && current ? demoTask(current.check.tournamentId, current.check.taskId) : undefined;
  const [etag, setEtag] = useState<string>();
  const [material, setMaterial] = useState<Material>();
  const example = import.meta.env.DEV && task && material?.status === 'ready' && isDemoMaterialPlaceholder(material.text);
  const [error, setError] = useState<unknown>();
  const [reading, setReading] = useState(false);
  const [commanding, setCommanding] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const busy = reading || commanding;
  const [pending, setPending] = useState<Pending>();
  const [notice, setNotice] = useState('');
  const active = useRef(true);
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const abort = useRef<AbortController | undefined>(undefined);
  const channel = useRef<BroadcastChannel | undefined>(undefined);
  useEffect(() => { if (!tournament && profile?.tournamentIds[0]) setTournament(profile.tournamentIds[0]); }, [profile, tournament]);

  async function load(cursor?: string, paging = false) {
    const revision = ++sequence.current;
    abort.current?.abort(); const cancellation = new AbortController(); abort.current = cancellation;
    const isCurrent = () => active.current && !cancellation.signal.aborted && revision === sequence.current;
    setReading(true); setLoaded(false); setError(undefined); setMaterial(undefined);
    try {
      const client = session.workspace().client('/api/v1/checking');
      const assignment = await client.get<Assignment>('/me/assignment', { signal: cancellation.signal });
      const available = await client.get<Queue>(`/queues?${new URLSearchParams({ tournamentId: tournament, queue, ...(cursor ? { cursor } : {}) })}`, { signal: cancellation.signal });
      if (!isCurrent()) return;
      setCurrent(assignment.data); setEtag(assignment.etag ?? undefined); setPage(available.data); setPageCursor(cursor); setLoaded(true);
      if (paging && assignment.data && current && material?.status === 'ready'
        && assignment.data.assignmentId === current.assignmentId && assignment.data.check.checkId === current.check.checkId
        && assignment.data.check.tournamentId === current.check.tournamentId && assignment.data.check.version === current.check.version
        && assignment.data.capability === current.capability && etag && assignment.etag === etag) {
        setMaterial(material);
      } else if (assignment.data) {
        void client.text(`/checks/${encodeURIComponent(assignment.data.check.checkId)}/material`, { signal: cancellation.signal })
          .then(({ data }) => {
            if (data === undefined) throw new ApiProtocolError();
            if (isCurrent()) setMaterial({ status: 'ready', text: data });
          })
          .catch(error => { if (isCurrent()) setMaterial({ status: 'failed', error }); });
      }
    } catch (e) { if (isCurrent()) setError(e); }
    finally { if (isCurrent()) setReading(false); }
  }
  useEffect(() => {
    active.current = true;
    if (permitted && tournament) void load();
    if (permitted && tournament) {
      const refresh = () => { void load(); };
      const visible = () => { if (document.visibilityState === 'visible') refresh(); };
      window.addEventListener('focus', refresh); window.addEventListener('online', refresh); window.addEventListener('pageshow', refresh);
      document.addEventListener('visibilitychange', visible);
      if (typeof BroadcastChannel !== 'undefined') {
        const updates = new BroadcastChannel('matigr-checking-changed'); channel.current = updates;
        updates.onmessage = event => { if (event.data?.type === 'changed') refresh(); };
      }
      return () => {
        active.current = false; ++sequence.current; abort.current?.abort();
        window.removeEventListener('focus', refresh); window.removeEventListener('online', refresh); window.removeEventListener('pageshow', refresh);
        document.removeEventListener('visibilitychange', visible); channel.current?.close(); channel.current = undefined;
      };
    }
    return () => { active.current = false; ++sequence.current; abort.current?.abort(); };
  }, [tournament, queue, permitted]);

  async function command(operation: Pending) {
    if (inFlight.current) return;
    inFlight.current = true; setCommanding(true); setError(undefined); setPending(operation);
    try {
      await session.workspace().client('/api/v1/checking').command(operation.path, operation.body,
        { idempotencyKey: operation.key, ...(operation.etag ? { ifMatch: operation.etag } : {}) });
      if (!active.current) return;
      setPending(undefined); setNotice(operation.path.endsWith('/refuse') ? 'Проверка передана в очередь старшего.'
        : operation.path.endsWith('/complete') ? 'Вердикт сохранён. Результаты обновляются автоматически.' : 'Запрос назначения выполнен.');
      const finished = operation.path.endsWith('/complete') || operation.path.endsWith('/refuse');
      if (finished && automatic && current?.check.kind === 'Initial'
        && mode === 'work' && !document.hidden && current.check.tournamentId === tournament) {
        const next = { path: '/me/assignments/next', key: crypto.randomUUID(),
          body: { tournamentId: tournament, queue } };
        setPending(next);
        setCurrent(undefined); setMaterial(undefined);
        await session.workspace().client('/api/v1/checking').command(next.path, next.body, { idempotencyKey: next.key });
        if (!active.current) return;
        setPending(undefined);
      }
      channel.current?.postMessage({ type: 'changed' });
      await load();
    } catch (e) {
      if (!active.current) return;
      if (e instanceof ApiError && e.status < 500) setPending(undefined);
      if (e instanceof ApiError && (e.status === 409 || e.status === 412)) await load();
      if (active.current) setError(e);
    } finally { inFlight.current = false; if (active.current) setCommanding(false); }
  }
  function verdict(outcome?: 'Correct' | 'Incorrect') {
    if (!current || !etag || !loaded || (outcome && material?.status !== 'ready')) return;
    void command({ path: `/checks/${encodeURIComponent(current.check.checkId)}/${outcome ? 'complete' : 'refuse'}`,
      body: { assignmentId: current.assignmentId, capability: current.capability, ...(outcome ? { outcome } : {}) },
      key: crypto.randomUUID(), etag });
  }
  const previousButton = <button className="previous-work" disabled={commanding || !!pending}
    onClick={() => setMode('previous')}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2"/></svg>
    Предыдущая работа
  </button>;
  return <Page title="Проверка решений" description="Рабочее место жюри для проверки решений команд.">
    {!permitted ? <p>Для проверки войдите как член жюри.</p> : <div className="checking-work">
      {current?.startedAt && <Presence id={current.assignmentId} key={current.assignmentId} expired={() => {
        setCurrent(undefined); setMaterial(undefined); setPending(undefined);
        setNotice(current.check.kind === 'Appeal'
          ? 'Время перепроверки истекло. Апелляция возвращается в начало общей очереди апелляций.'
          : 'Назначение завершено. Обновляем очередь.');
        window.setTimeout(() => { if (active.current) void load(); }, 2300);
      }}/>}
      {mode !== 'previous' && <nav className="review-tabs" aria-label="Режим проверки">
        {(['work','history'] as const).map((value, i) => <button key={value} disabled={commanding || !!pending}
          aria-pressed={mode === value} onClick={() => setMode(value)}>{['Текущая работа', 'История проверок'][i]}</button>)}
      </nav>}
      {mode !== 'work' ? <ReviewHistory key={mode} tournament={tournament} standings={standings} previous={mode === 'previous'}
        onReturn={message => {
          if (message) setNotice(message);
          setMode('work');
        }}/> : <>
      <div className="checking-controls">
        {profile!.tournamentIds.length > 1 && <label>Турнир <select value={tournament} disabled={busy || !!pending} onChange={e => setTournament(e.target.value)}>
          {profile!.tournamentIds.map(id => <option key={id} value={id}>{id}</option>)}
        </select></label>}
        {senior && <div className="review-tabs" role="group" aria-label="Выбор очереди">
          {(['general', 'senior'] as const).map(value => <button key={value} aria-pressed={queue === value}
            disabled={busy || !!pending} onClick={() => {
              if (value === queue) return;
              setPage(undefined);
              setPageCursor(undefined);
              setSelectedQueue(value);
            }}>{value === 'senior' ? 'Очередь старшего жюри' : 'Общая очередь'}</button>)}
        </div>}
        <label className="checking-auto"><input type="checkbox" checked={automatic} disabled={busy || !!pending}
          onChange={event => setAutomatic(event.target.checked)}/> Следующая работа автоматически</label>
        <button disabled={busy} onClick={() => void load()}>Обновить</button>
      </div>
      {error !== undefined && <ApiProblemNotice error={error} />}
      {pending && !busy && <button onClick={() => void command(pending)}>Повторить прежний запрос</button>}
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Загрузка…</p>}
      <section aria-label="Текущая проверка">{!current && <h2>Ваша проверка</h2>}
        {current ? <>
          <div className="review-line"><h2>{standings?.tasks.find(task => task.taskId === current.check.taskId)?.name ?? `Задача ${current.check.taskId}`}</h2>
          <p>Команда: {standings?.teams.find(team => team.teamId === current.check.teamId)?.name ?? current.check.teamId}</p></div>
          <TaskDetails task={task} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)}
            status={current.check.kind === 'Appeal' ? 'Ваша перепроверка по апелляции'
              : current.check.state === 'SeniorAssigned' ? 'Назначена вам из очереди старшего жюри'
              : senior ? 'Назначена вам из общей очереди' : 'Назначена вам'}/>
          {loaded && <div className="checking-solution">
            <h3>{example ? 'Учебный пример решения' : 'Решение команды'}</h3>
            {material === undefined && <p role="status">Загружаем решение…</p>}
            {material?.status === 'failed' && <>
              <ApiProblemNotice error={material.error} />
              <button disabled={busy || !!pending} onClick={() => void load()}>Повторить загрузку решения</button>
            </>}
            {material?.status === 'ready' && <AnswerSheet correctAnswer={task ? task.answer : undefined} paper={current.check} text={material.text}/>}
          </div>}
          <div className="checking-actions">
            {loaded && material?.status === 'ready' && <>
              <button className="checking-verdict yes" disabled={busy || !!pending} onClick={() => verdict('Correct')}>Правильно</button>
              <button className="checking-verdict no" disabled={busy || !!pending} onClick={() => verdict('Incorrect')}>Неправильно</button>
            </>}
            <div className="review-shortcuts">
              {previousButton}
              {current.check.state === 'Assigned' && <button className="checking-transfer" disabled={busy || !!pending || !loaded} onClick={() => verdict()}>Передать старшему</button>}
            </div>
          </div>
        </> : <div className="review-line"><p>{loaded ? 'У вас нет незавершённой проверки.' : 'Назначение уточняется.'}</p>{previousButton}</div>}
      </section>
      <section aria-label="Очередь проверок"><div className="review-line"><h2>{queue === 'senior' ? 'Очередь старшего жюри' : 'Общая очередь'}</h2>
        <button className="review-primary" disabled={busy || !!current || !!pending || !loaded} onClick={() => void command({ path: '/me/assignments/next',
          body: { tournamentId: tournament, queue }, key: crypto.randomUUID() })}>Взять следующую</button>
        </div>
        <p>После пяти минут бездействия появится напоминание. Если за минуту не ответить, работа вернётся в очередь.</p>
        <ul key={pageCursor} className="queue-list">{page?.items.map(item => <li key={item.checkId}>
          {item.kind === 'Appeal' && <strong>Апелляция · </strong>}
          {standings?.tasks.find(task => task.taskId === item.taskId)?.name ?? `Задача ${item.taskId}`} · {standings?.teams.find(team => team.teamId === item.teamId)?.name ?? item.teamId}
        </li>)}</ul>
        {page?.items.length === 0 && <p>Очередь пуста.</p>}
        {pageCursor && <button disabled={busy || !!pending} onClick={() => void load(undefined, true)}>К началу очереди</button>}
        {page?.nextCursor && <button disabled={busy || !!pending} onClick={() => void load(page.nextCursor!, true)}>Следующая страница</button>}

      </section></> }
    </div>}
  </Page>;
}
