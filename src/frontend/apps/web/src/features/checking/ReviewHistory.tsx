import { useEffect, useState } from 'react';
import { useSession } from '../../shared/auth/SessionContext';
import type { operations as Checking } from '../../shared/api/generated/checking';
import type { operations as Results } from '../../shared/api/generated/results';
import type { Standings } from '../results/standings';
import { demoTask } from './demoTasks';
import { AnswerSheet } from './AnswerSheet';
import { ApiError } from '../../shared/api/http';

type Outcome = 'Correct' | 'Incorrect';
type Entry = Checking['getReviewHistory']['responses'][200]['content']['application/json'][number];
type Version = Results['getReviewVersions']['responses'][200]['content']['application/json'][number];
type Row = Entry & { versions: Version[]; blocked: boolean; outcome: Outcome };
type Edit = { changes: Change[]; key: string };
type Change = { row: Row; outcome: Outcome };
const label = (outcome: Outcome) => outcome === 'Correct' ? 'Правильно' : 'Неправильно';
const time = (stamp: string) => new Date(stamp).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const reviewers: Record<string, string> = {
  '6b8e3a04-ab14-5bdd-92cc-4a767e67f29b': 'Жюри 1',
  '1c703f94-47b3-5f22-9d09-3c9d641c4322': 'Жюри 2',
  '6adf74af-fc84-5afb-8708-0db40939d2ff': 'Старший жюри',
};
const author = (id: string) => reviewers[id] ?? id;

function Archive({ row }: { row: Row }) {
  const { session } = useSession();
  const task = import.meta.env.DEV && demoTask(row.check.tournamentId, row.check.taskId);
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    session.workspace().client('/api/v1/checking').text('/history/' + row.check.checkId + '/material', { signal: abort.signal })
      .then(reply => setText(reply.data)).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [session, row.check.checkId]);
  return <div className="checking-solution">
    {task && <p className="checking-answer"><strong>Правильный ответ</strong> {task.answer}</p>}
    {failed ? <p role="alert">Бланк недоступен.</p> : text === undefined ? 'Загрузка…' : <AnswerSheet paper={row.check} text={text}/>}
    <details>
      <summary>История оценки</summary>
      <p>Оценка при проверке · {author(row.reviewerId)} · {time(row.completedAt)} · {label(row.check.outcome!)}</p>
      {row.versions.filter(v => v.correctedBy).map(v => <p key={v.publicationId}>
        Исправление · {author(v.correctedBy!)} · {time(v.publishedAt)} · {label(v.outcome)}</p>)}
    </details>
  </div>;
}

export function ReviewHistory({ tournament, standings, previous }: {
  tournament: string; standings?: Standings | undefined; previous: boolean;
}) {
  const { session, snapshot } = useSession();
  const [rows, setRows] = useState<Row[]>();
  const [task, setTask] = useState('');
  const [team, setTeam] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [grade, setGrade] = useState('');
  const [expanded, setExpanded] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<Edit>();
  const [retry, setRetry] = useState<Edit>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const gate = '/tournaments/' + tournament + '/review-corrections';
  useEffect(() => {
    const abort = new AbortController();
    const options = { signal: abort.signal };
    const ws = session.workspace();
    let timer: number;
    async function read() {
      try {
        const [history, results, locks] = await Promise.all([
          ws.client('/api/v1/checking').get<Entry[]>('/history?tournamentId=' + tournament, options),
          ws.client('/api/v1/results').get<Version[]>('/tournaments/' + tournament + '/reviews', options),
          ws.client('/api/v1/appeals').get<string[]>(gate, options),
        ]);
        if (!history.data || !results.data || !locks.data) throw new Error();
        const blocked = new Set(locks.data);
        const versions = new Map<string, Version[]>();
        for (const v of results.data) {
          const list = versions.get(v.checkId) ?? [];
          list.push(v); versions.set(v.checkId, list);
        }
        const entries = history.data.map(entry => {
          const reviews = versions.get(entry.check.checkId) ?? [];
          return { ...entry, versions: reviews, blocked: entry.check.kind === 'Appeal' || blocked.has(reviews[0]?.resultId ?? ''),
            outcome: reviews[0]?.outcome ?? entry.check.outcome! };
        });
        if (abort.signal.aborted) return;
        setRows(entries);
        setRefreshing(false);
        if (entries.some(r => !r.blocked && !r.versions.length)) timer = window.setTimeout(read, 2000);
      } catch {
        if (!abort.signal.aborted) {
          setLoadFailed(true);
          setMessage('Не удалось загрузить историю. Обновите список.');
        }
      }
    }
    void read();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [session, tournament, gate, reload]);
  const name = (row: Row) => (standings?.tasks.find(t => t.taskId === row.check.taskId)?.name ?? row.check.taskId)
    + ' · ' + (standings?.teams.find(t => t.teamId === row.check.teamId)?.name ?? row.check.teamId);
  const shown = previous ? rows?.filter(r => r.reviewerId === snapshot.profile?.subjectId).slice(0, 1)
    : rows?.filter(r => (!task || task === r.check.taskId) && (!team || team === r.check.teamId)
      && (!reviewer || reviewer === r.reviewerId) && (!grade || grade === r.outcome));
  const eligible = shown?.filter(r => !r.blocked && r.versions.length) ?? [];
  function planBatch(selected: Row[], outcome?: Outcome) {
    const changes = selected.filter(row => row.outcome !== outcome).map(row => ({
      row, outcome: outcome ?? (row.outcome === 'Correct' ? 'Incorrect' : 'Correct') as Outcome,
    }));
    setMessage('');
    setPreview({ changes, key: crypto.randomUUID() });
  }
  function refresh() {
    setRetry(undefined);
    setPreview(undefined);
    setLoadFailed(false);
    setRefreshing(true);
    setReload(x => x + 1);
  }
  async function save(edit: Edit) {
    if (busy) return;
    setBusy(true);
    setRetry(undefined);
    setMessage('');
    try {
      await session.workspace().client('/api/v1/appeals').command(gate, edit.changes.map(({ row, outcome }) => ({
        resultId: row.versions[0]!.resultId, publicationId: row.versions[0]!.publicationId, outcome,
      })), { idempotencyKey: edit.key });
      const first = edit.changes[0]!;
      setMessage(edit.changes.length === 1
        ? name(first.row) + ' · Оценка изменена на «' + label(first.outcome) + '».'
        : 'Исправлено оценок: ' + edit.changes.length + '. Таблица обновлена.');
      refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        refresh();
        setMessage('Появилась апелляция или изменилась оценка. Проверьте обновлённый список.');
      } else {
        setRetry(edit);
        setMessage('Не удалось подтвердить сохранение. Повторите запрос или обновите список.');
      }
    } finally { setBusy(false); }
  }
  const locked = loadFailed || busy || refreshing || !!retry;

  return <section className="review-history" aria-label={previous ? 'Предыдущая работа' : 'История проверок'}>
    {message && <p className="review-status" role="status">{message}</p>}
    {retry && <button onClick={() => void save(retry)}>Повторить сохранение</button>}
    {(retry || loadFailed) && <button onClick={() => { setMessage(''); refresh(); }}>Обновить историю</button>}
    <fieldset disabled={locked || !!preview}>
      {!previous && <div className="checking-controls">
        <label>Задача<select value={task} onChange={e => setTask(e.target.value)}><option value="">Все задачи</option>
          {standings?.tasks.map(t => <option key={t.taskId} value={t.taskId}>{t.name}</option>)}</select></label>
        <label>Команда<select value={team} onChange={e => setTeam(e.target.value)}><option value="">Все команды</option>
          {standings?.teams.map(t => <option key={t.teamId} value={t.teamId}>{t.name}</option>)}</select></label>
        <label>Проверяющий<select value={reviewer} onChange={e => setReviewer(e.target.value)}><option value="">Все жюри</option>
          {[...new Set(rows?.map(r => r.reviewerId))].map(id => <option key={id} value={id}>{author(id)}</option>)}</select></label>
        <label>Оценка<select value={grade} onChange={e => setGrade(e.target.value)}><option value="">Все оценки</option>
          <option value="Correct">Правильно</option><option value="Incorrect">Неправильно</option></select></label>
        {!loadFailed && !retry && <button onClick={() => { setMessage(''); refresh(); }}>Обновить историю</button>}
      </div>}
    </fieldset>
    {!shown && !message && <p>Загрузка…</p>}
    {shown?.length === 0 && <p>{previous ? 'У вас пока нет завершённых проверок.' : 'Проверок не найдено.'}</p>}
    {!previous && !!shown?.length && <div className="review-batch">
      {preview ? <div>
        <strong>Работы для исправления ({preview.changes.length})</strong>
        <ul>{preview.changes.map(({ row, outcome }) => <li key={row.check.checkId}>{name(row)} · {label(row.outcome)} → <strong>{label(outcome)}</strong></li>)}</ul>
        <p>После сохранения баллы и места команд пересчитаются.</p>
        <div className="checking-actions">
          <button className="review-primary" disabled={locked} onClick={() => void save(preview)}>Сохранить оценки ({preview.changes.length})</button>
          <button disabled={locked} onClick={() => setPreview(undefined)}>Отмена</button>
        </div>
      </div> : <>
        <strong>Можно исправить {eligible.length} из {shown.length}</strong>
        {eligible.length > 500 && <p>Выберите до 500 работ с помощью фильтров.</p>}
        {eligible.length > 1 && eligible.length <= 500 && <details>
          <summary>Изменить несколько оценок</summary>
          <div className="checking-actions">{(['Correct', 'Incorrect'] as const).map(value =>
            <button key={value} disabled={locked || !eligible.some(r => r.outcome !== value)}
              onClick={() => planBatch(eligible, value)}>Всем «{label(value)}»</button>)}
            <button disabled={locked} onClick={() => planBatch(eligible)}>Поменять оценки на обратные</button>
          </div>
        </details>}
      </>}
    </div>}
    {shown?.map(row => <article key={row.check.checkId}>
      <div className="review-line"><div><strong>{name(row)}</strong>
        <div className="review-meta">{row.check.kind === 'Appeal' ? 'Перепроверка' : 'Первичная проверка'} · {author(row.reviewerId)} · {time(row.completedAt)}{row.versions.length > 1 && ' · Исправлено'}</div></div>
        <div className="checking-actions">
          <span className={'review-grade ' + row.outcome}>{label(row.outcome)}</span>
          {!previous && <button aria-expanded={expanded === row.check.checkId} onClick={() => setExpanded(expanded === row.check.checkId ? '' : row.check.checkId)}>
            {expanded === row.check.checkId ? 'Свернуть' : 'Показать бланк'}</button>}
          {row.blocked ? <strong>Подана апелляция · правки закрыты</strong> : row.versions.length === 0 ? 'Публикация…' :
            <button disabled={locked || !!preview} onClick={() => void save({
              key: crypto.randomUUID(), changes: [{ row, outcome: row.outcome === 'Correct' ? 'Incorrect' : 'Correct' }],
            })}>Исправить на «{label(row.outcome === 'Correct' ? 'Incorrect' : 'Correct')}»</button>}
        </div></div>
      {(previous || expanded === row.check.checkId) && <Archive row={row}/>}
    </article>)}
  </section>;
}
