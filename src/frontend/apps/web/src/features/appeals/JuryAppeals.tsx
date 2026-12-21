import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { components as checking } from '../../shared/api/generated/checking';
import { ApiError, ApiProtocolError } from '../../shared/api/http';
import { useSession } from '../../shared/auth/SessionContext';
import { tournamentLocation } from '../../shared/tournament';
import { ApiProblemNotice } from '../../shared/ui/ApiProblemNotice';
import { appealName, exactVersion, readInProgress, readQueue, readView, reviewLabel, scheduleAppealRefresh, states } from './appeals';
import type { AppealSummary, AppealView } from './appeals';
import type { TournamentLabels } from '../results/standings';

const submittedAt = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

export function JuryAppeals({ tournament, standings }: { tournament: string; standings?: TournamentLabels | undefined }) {
  const [query] = useSearchParams();
  const checkingLocation = tournamentLocation('/checking', query.get('tournamentId'));
  const { session, snapshot } = useSession();
  const [page, setPage] = useState<(ReturnType<typeof readQueue> & { cursor: string | undefined })>();
  const [active, setActive] = useState<AppealView[]>([]);
  const [ownCheck, setOwnCheck] = useState<checking['schemas']['AssignedCheckView']>();
  const [selection, setSelection] = useState<AppealSummary>();
  const [detail, setDetail] = useState<{ view: AppealView; own: boolean }>(); const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(false); const [sending, setSending] = useState(false); const [retry, setRetry] = useState(false);
  const [readingDetail, setReadingDetail] = useState(false);
  const selectionHeading = useRef<HTMLHeadingElement>(null);
  const accepted = useRef<{ appealId: string; version: string } | undefined>(undefined);
  const pending = useRef<{ appealId: string; version: string; key: string } | undefined>(undefined); const inFlight = useRef(false);
  const queueSequence = useRef(0); const detailSequence = useRef(0);
  const queueAbort = useRef<AbortController | undefined>(undefined); const detailAbort = useRef<AbortController | undefined>(undefined); const commandAbort = useRef<AbortController | undefined>(undefined);
  async function loadQueue(preserve = false, cursor?: string) {
    const generation = ++queueSequence.current; queueAbort.current?.abort(); const abort = new AbortController(); queueAbort.current = abort;
    setLoading(true); if (!preserve) setError(undefined);
    const { signal } = abort;
    const workspace = session.workspace();
    const base = '/tournaments/' + encodeURIComponent(tournament);
    const params = new URLSearchParams({ state: 'Registered', ...(cursor ? { cursor } : {}) });
    const appeals = workspace.client('/api/v1/appeals');
    const current = () => generation === queueSequence.current && !signal.aborted;
    const reads = await Promise.allSettled([
      appeals.get<unknown>(base + '?' + params, { signal }).then(({ data }) => {
        if (current()) setPage({ ...readQueue(data, tournament), cursor });
      }),
      appeals.get<unknown>(base + '/in-progress', { signal }).then(({ data }) => {
        if (current()) setActive(readInProgress(data, tournament));
      }),
      workspace.client('/api/v1/checking').get<checking['schemas']['MyAssignment']>('/me/assignment', { signal })
        .then(({ data }) => {
          if (!current()) return;
          const check = data?.check;
          setOwnCheck(check?.kind === 'Appeal' && check.tournamentId === tournament &&
            data?.reviewerId === snapshot.profile?.subjectId ? check : undefined);
        }),
    ]);
    if (!current()) return;
    const failed = reads.find(read => read.status === 'rejected');
    if (failed) setError(failed.reason);
    setLoading(false);
  }
  async function loadDetail(id: string) {
    if (detailAbort.current) return;
    const generation = detailSequence.current; const abort = new AbortController(); detailAbort.current = abort;
    setReadingDetail(true);
    try {
      const response = await session.workspace().client('/api/v1/appeals').get<unknown>(`/${encodeURIComponent(id)}`, { signal: abort.signal });
      const view = readView(response.data, tournament); if (view.appealId !== id) throw new ApiProtocolError();
      if (accepted.current?.appealId === id && BigInt(view.version) < BigInt(accepted.current.version)) return;
      let own = false;
      if (view.checkId && (view.state === 'RecheckPending' || view.state === 'AwaitingSeniorReview')) {
        const current = await session.workspace().client('/api/v1/checking').get<checking['schemas']['MyAssignment']>('/me/assignment', { signal: abort.signal });
        own = current.data?.check.checkId === view.checkId && current.data?.reviewerId === snapshot.profile?.subjectId;
      }
      if (generation !== detailSequence.current || abort.signal.aborted) return;
      if (view.state === 'Registered' && !view.recheckRequestId && accepted.current?.appealId === id) {
        accepted.current = undefined;
        setSelection(undefined); setDetail(undefined); setOwnCheck(undefined);
        void loadQueue(true);
        return;
      }
      setDetail(old => old?.view.appealId === id && BigInt(old.view.version) > BigInt(view.version) ? old : { view, own });
    } catch (e) { if (generation === detailSequence.current && !abort.signal.aborted) setError(e); }
    finally { if (detailAbort.current === abort) { detailAbort.current = undefined; setReadingDetail(false); } }
  }
  useEffect(() => {
    setPage(undefined); setSelection(undefined); setDetail(undefined); accepted.current = undefined;
    pending.current = undefined; inFlight.current = false; setSending(false); setRetry(false); setReadingDetail(false);
    if (tournament) void loadQueue();
    return () => { ++queueSequence.current; ++detailSequence.current; queueAbort.current?.abort(); detailAbort.current?.abort(); detailAbort.current = undefined; commandAbort.current?.abort(); };
  }, [tournament]);
  useEffect(() => {
    if (!tournament || loading || sending) return;
    const refresh = () => {
      if (!document.hidden && !inFlight.current) void loadQueue(true, page?.cursor);
    };
    const timer = window.setTimeout(refresh, 5000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [tournament, loading, sending, page]);
  useEffect(() => {
    if (!selection) return;
    const refresh = () => { if (!inFlight.current && !pending.current) void loadDetail(selection.appealId); };
    window.addEventListener('focus', refresh); window.addEventListener('online', refresh);
    return () => { window.removeEventListener('focus', refresh); window.removeEventListener('online', refresh); };
  }, [selection?.appealId, tournament]);
  const selectedState = detail?.view.state ?? selection?.state;
  useEffect(() => {
    if (!selection || sending || retry || readingDetail || selectedState === 'Registered' || selectedState === 'Closed' || selectedState === 'NeedsResolution') return;
    return scheduleAppealRefresh(() => loadDetail(selection.appealId));
  }, [selection?.appealId, tournament, selectedState, sending, retry, readingDetail]);
  useEffect(() => { selectionHeading.current?.focus(); }, [selection?.appealId]);
  async function claim(item: AppealSummary) {
    if (inFlight.current) return; inFlight.current = true; setSending(true); setError(undefined);
    const operation = pending.current ?? { appealId: item.appealId, version: item.version, key: crypto.randomUUID() };
    pending.current = operation;
    ++detailSequence.current; detailAbort.current?.abort(); detailAbort.current = undefined; setReadingDetail(false);
    setSelection(item); setDetail(undefined);
    const abort = new AbortController(); commandAbort.current = abort;
    try {
      const response = await session.workspace().client('/api/v1/appeals').command<{ appealId: string; state: string; version: string }>(`/${encodeURIComponent(operation.appealId)}/claim`, undefined,
        { idempotencyKey: operation.key, ifMatch: `"${operation.version}"`, signal: abort.signal });
      if (abort.signal.aborted) return;
      if (response.status !== 202 || response.data?.appealId !== operation.appealId || response.data.state !== 'AcceptedAwaitingRecheck' || !exactVersion(response.data.version)) throw new ApiProtocolError();
      accepted.current = { appealId: operation.appealId, version: response.data.version };
      setSelection({ ...item, state: 'AcceptedAwaitingRecheck', version: response.data.version });
      pending.current = undefined; setRetry(false);
      await Promise.all([loadDetail(operation.appealId), loadQueue(true)]);
    } catch (e) {
      if (abort.signal.aborted) return; setError(e); setRetry(true);
      if (e instanceof ApiError && [409, 412].includes(e.status)) { pending.current = undefined; setRetry(false); await Promise.all([loadDetail(operation.appealId), loadQueue(true)]); }
    } finally { if (!abort.signal.aborted) { inFlight.current = false; setSending(false); } }
  }
  const selected = detail?.view ?? selection;
  const awaiting = selected?.state === 'AcceptedAwaitingRecheck';
  const busy = detail?.view.state === 'Registered' && accepted.current?.appealId === detail.view.appealId;
  const blocked = sending || retry || awaiting || detail?.own || !!ownCheck;
  const mine = ownCheck && !(selected && selected.taskId === ownCheck.taskId && selected.teamId === ownCheck.teamId)
    ? ownCheck : undefined;
  const others = active.filter(item => item.appealId !== selected?.appealId &&
    !(ownCheck && ownCheck.teamId === item.teamId && ownCheck.taskId === item.taskId));
  const senior = snapshot.profile?.roles.includes('Senior');
  const seniorQueue = <Link className="appeals-button appeals-secondary" to={checkingLocation}>К очереди старшего жюри</Link>;
  const queue = page?.items.filter(item =>
    !others.some(a => a.appealId === item.appealId) &&
    !(mine && mine.teamId === item.teamId && mine.taskId === item.taskId) &&
    (item.appealId !== selected?.appealId || (!busy && !sending && !retry && selected?.state === 'Registered')));
  const selectionMessage = sending ? 'Запрашиваем назначение…'
    : retry ? 'Пока неизвестно, принято ли назначение.'
    : detail?.own ? 'Перепроверка назначена вам.'
    : busy ? 'Апелляция вернулась в очередь. Если у вас есть текущая проверка, завершите её перед повторным выбором.'
    : detail ? reviewLabel(detail.view)
    : selected && states[selected.state];
  return <div className="appeals-workspace">
    {error !== undefined && <ApiProblemNotice error={error} />}
    {selected && <section aria-label="Выбранная апелляция" className="appeals-panel appeals-selection">
      <div className="appeals-panel-heading">
        <div><h2 ref={selectionHeading} tabIndex={-1}>Выбранная апелляция</h2><p className="appeals-item-name">{appealName(selected, standings)}</p></div>
        <button className="appeals-button appeals-secondary" disabled={sending || retry} onClick={() => void loadDetail(selected.appealId)}>Обновить статус</button>
      </div>
      <div role="status" className="appeals-feedback">
        {selectionMessage}
        {awaiting && !sending && !retry && <p>Запрос принят. Кнопка перехода появится, когда назначение подтвердится.</p>}
        {selected.state === 'AwaitingResultApplication' && <p>Вердикт сохранён. Итог появится в таблице после публикации.</p>}
        {selected.state === 'Closed' && <p>Итог перепроверки опубликован.</p>}
        {selected.state === 'NeedsResolution' && <p>Итог не удалось применить. Апелляция требует разбора.</p>}
      </div>
      <div className="appeals-actions">
        {retry && <button className="appeals-button" disabled={sending} onClick={() => void claim(selected)}>Повторить запрос</button>}
        {detail?.own && <Link className="appeals-button" to={checkingLocation}>Открыть перепроверку</Link>}
        {senior && detail?.view.reviewState === 'SeniorQueued' && seniorQueue}
        {busy && <>
          <Link className="appeals-button appeals-secondary" to={checkingLocation}>К текущей проверке</Link>
          <button className="appeals-button" disabled={blocked} onClick={() => void claim(selected)}>Взять снова</button>
        </>}
      </div>
    </section>}
    {(mine || others.length > 0) && <section aria-label="В работе" className="appeals-panel">
      <h2>В работе</h2>
      <ul className="appeals-list">
        {mine && <li>
          <div><strong className="appeals-item-name">{appealName(mine, standings)}</strong>
            <p>Перепроверка назначена вам.</p></div>
          <Link className="appeals-button" to={checkingLocation}>Открыть перепроверку</Link>
        </li>}
        {others.map(item => <li key={item.appealId}>
          <div><strong className="appeals-item-name">{appealName(item, standings)}</strong>
            <p>{reviewLabel(item)}</p></div>
          {senior && item.reviewState === 'SeniorQueued' && seniorQueue}
        </li>)}
      </ul>
    </section>}
    <section aria-label="Очередь апелляций" className="appeals-panel">
      <div className="appeals-panel-heading">
        <div><h2>Очередь апелляций</h2><p>Возьмите одну апелляцию, чтобы лично перепроверить решение.</p></div>
        <button className="appeals-button appeals-secondary" disabled={loading || sending} onClick={() => void loadQueue(false, page?.cursor)}>Обновить очередь</button>
      </div>
      {loading && !page && <p role="status" className="appeals-empty">Загрузка очереди…</p>}
      {queue?.length === 0 && <p className="appeals-empty">Свободных апелляций пока нет.</p>}
      <ul key={page?.cursor} className="appeals-list">{queue?.map(item => <li key={item.appealId}>
        <div><strong className="appeals-item-name">{appealName(item, standings)}</strong>
          <time dateTime={item.submittedAt}>Подана {submittedAt.format(new Date(item.submittedAt))}</time></div>
        <button className="appeals-button" disabled={blocked} onClick={() => void claim(item)}>Взять на перепроверку</button>
      </li>)}</ul>
      {(page?.cursor || page?.nextCursor) && <div className="appeals-actions">
        {page.cursor && <button className="appeals-button appeals-secondary" disabled={loading || sending}
          onClick={() => void loadQueue()}>К началу очереди</button>}
        {page.nextCursor && <button className="appeals-button appeals-secondary" disabled={loading || sending}
          onClick={() => void loadQueue(false, page.nextCursor)}>Следующая страница</button>}
      </div>}
    </section>
  </div>;
}
