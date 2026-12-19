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
    <p>Оценка при проверке · {author(row.reviewerId)} · {time(row.completedAt)} · {label(row.check.outcome!)}</p>
    {row.versions.filter(v => v.correctedBy).map(v => <p key={v.publicationId}>
      Исправление · {author(v.correctedBy!)} · {time(v.publishedAt)} · {label(v.outcome)}</p>)}
  </div>;
}

export function ReviewHistory({ tournament, standings, previous, close }: {
  tournament: string; standings?: Standings | undefined; previous: boolean; close: () => void;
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
  const [preview, setPreview] = useState<{ changes: Change[]; key: string }>();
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
        if (entries.some(r => !r.blocked && !r.versions.length)) timer = window.setTimeout(read, 2000);
      } catch {
        if (!abort.signal.aborted) setMessage('Не удалось загрузить историю. Обновите список.');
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
  function plan(selected: Row[], outcome?: Outcome) {
    const changes = selected.filter(row => row.outcome !== outcome).map(row => ({
      row, outcome: outcome ?? (row.outcome === 'Correct' ? 'Incorrect' : 'Correct') as Outcome,
    }));
    setMessage('');
    setPreview({ changes, key: crypto.randomUUID() });
  }
  async function save() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await session.workspace().client('/api/v1/appeals').command(gate, preview.changes.map(({ row, outcome }) => ({
        resultId: row.versions[0]!.resultId, publicationId: row.versions[0]!.publicationId, outcome,
      })), { idempotencyKey: preview.key });
      setMessage('Исправлено оценок: ' + preview.changes.length + '. Таблица обновлена.');
      setRows(undefined); setPreview(undefined); setReload(x => x + 1);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setPreview(undefined); setRows(undefined); setReload(x => x + 1);
        setMessage('Появилась апелляция или изменилась оценка. Проверьте обновлённый список.');
      } else setMessage('Не удалось подтвердить сохранение. Повторите запрос или обновите список.');
    } finally { setBusy(false); }
  }
  return <section className="review-history">
    <div className="review-line"><h2>{previous ? 'Предыдущая проверка' : 'История проверок'}</h2>
      <button disabled={busy} onClick={close}>К текущей работе</button></div>
    {message && <p role="status">{message}</p>}
    {preview ? <>
      <h3>Подтвердите изменения · {preview.changes.length}</h3>
      <p>Баллы и места всех команд будут пересчитаны.</p>
      {preview.changes.map(({ row, outcome }) => <p key={row.check.checkId}>{name(row)} · {label(row.outcome)} → <strong>{label(outcome)}</strong></p>)}
      <div className="checking-actions"><button className="review-primary" disabled={busy} onClick={() => void save()}>Подтвердить исправление</button>
        <button disabled={busy} onClick={() => setPreview(undefined)}>Отмена</button></div>
    </> : <>
      <div className="checking-controls">{!previous && <>
        <label>Задача<select value={task} onChange={e => setTask(e.target.value)}><option value="">Все задачи</option>
          {standings?.tasks.map(t => <option key={t.taskId} value={t.taskId}>{t.name}</option>)}</select></label>
        <label>Команда<select value={team} onChange={e => setTeam(e.target.value)}><option value="">Все команды</option>
          {standings?.teams.map(t => <option key={t.teamId} value={t.teamId}>{t.name}</option>)}</select></label>
        <label>Проверяющий<select value={reviewer} onChange={e => setReviewer(e.target.value)}><option value="">Все жюри</option>
          {[...new Set(rows?.map(r => r.reviewerId))].map(id => <option key={id} value={id}>{author(id)}</option>)}</select></label>
        <label>Оценка<select value={grade} onChange={e => setGrade(e.target.value)}><option value="">Все оценки</option>
          <option value="Correct">Правильно</option><option value="Incorrect">Неправильно</option></select></label>
      </>}
      <button onClick={() => { setMessage(''); setReload(x => x + 1); }}>Обновить историю</button></div>
      {!shown && !message && <p>Загрузка…</p>}
      {shown?.length === 0 && <p>{previous ? 'У вас пока нет завершённых проверок.' : 'Проверок не найдено.'}</p>}
      {!previous && !!shown?.length && <div className="review-batch">
        <strong>Можно исправить {eligible.length} из {shown.length}</strong>
        {eligible.length > 500 && <p>Выберите до 500 работ с помощью фильтров.</p>}
        <div className="checking-actions">{(['Correct', 'Incorrect'] as const).map(value =>
          <button key={value} disabled={eligible.length > 500 || !eligible.some(r => r.outcome !== value)} onClick={() => plan(eligible, value)}>Всем «{label(value)}»</button>)}
          <button disabled={!eligible.length || eligible.length > 500} onClick={() => plan(eligible)}>Поменять оценки на обратные</button></div>
        </div>}
      {shown?.map(row => <article key={row.check.checkId}>
        <div className="review-line"><div><strong>{name(row)}</strong> · {label(row.outcome)}
          <div className="review-meta">{row.check.kind === 'Appeal' ? 'Перепроверка' : 'Первичная проверка'} · {author(row.reviewerId)} · {time(row.completedAt)}{row.versions.length > 1 && ' · Исправлено'}</div></div>
          <div className="checking-actions">
            {!previous && <button onClick={() => setExpanded(expanded === row.check.checkId ? '' : row.check.checkId)}>
              {expanded === row.check.checkId ? 'Свернуть' : 'Бланк и изменения'}</button>}
            {row.blocked ? <strong>Подана апелляция · правки закрыты</strong> : row.versions.length === 0 ? 'Публикация…' :
              <button onClick={() => plan([row])}>Изменить на «{label(row.outcome === 'Correct' ? 'Incorrect' : 'Correct')}»</button>}
          </div></div>
        {(previous || expanded === row.check.checkId) && <Archive row={row}/>}
      </article>)}
    </>}
  </section>;
}
