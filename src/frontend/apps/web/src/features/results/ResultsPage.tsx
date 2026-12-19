import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router';
import { demoTournamentId } from '../../shared/tournament';
import { ApiProblemNotice } from '../../shared/ui/ApiProblemNotice';
import { Page } from '../../shared/ui/Page';
import { StandingsController } from './StandingsController';
import './results.css';
import { useSession } from '../../shared/auth/SessionContext';
import { TeamResults } from './TeamResults';

function teamMark(id: string) {
  const seed = Array.from(id).reduce((n, ch) => (31 * n + ch.charCodeAt(0)) >>> 0, 0);
  return <span aria-hidden="true" className={'team-icon shape-' + seed%3}
    style={{ color: 'hsl(' + (seed*137)%360 + ' 54% 43%)' }} />;
}

export function ResultsPage() {
  const [search, setSearch] = useState('');
  const [pending, setPending] = useState(false);
  const [wide, setWide] = useState(false);
  const { snapshot: auth } = useSession();
  const [query, setQuery] = useSearchParams();
  const tournament = query.get('tournamentId') ?? import.meta.env.VITE_TOURNAMENT_ID
    ?? (import.meta.env.DEV ? demoTournamentId : '');
  const [draft, setDraft] = useState(tournament);
  const controller = useMemo(() => new StandingsController(tournament), [tournament]);
  const { snapshot, error, loading, connection } = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  useEffect(() => {
    setSearch(''); setPending(false);
    setDraft(tournament); controller.start(); return () => controller.stop();
  }, [tournament, controller]);
  const teams = snapshot?.teams.filter(team =>
    team.name.toLowerCase().includes(search.trim().toLowerCase()) &&
    (!pending || team.cells.some(c => c.status === 'Pending'))) ?? [];
  const count = snapshot?.teams.reduce((sum, t) => sum + t.cells.filter(c => c.status === 'Published').length, 0) ?? 0;
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setWide(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  return (
    <Page title="Турнирная таблица" description="Результаты команд и баллы по задачам — в одном месте.">
      <div className={wide ? "board wide" : "board"}>
      <div className="tools">
      <details open={!tournament || undefined}><summary>Турнир</summary><p>Таблица доступна всем, без входа.</p>
      <form className="results-controls" onSubmit={e => { e.preventDefault(); setQuery({ tournamentId: draft.trim() }); }}>
        <label>Идентификатор турнира <input value={draft} onChange={e => setDraft(e.target.value)} /></label>
        <button disabled={!draft.trim()} type="submit">Показать таблицу</button>
      </form></details>
      <input type="search" aria-label="Поиск команды" placeholder="Найти команду" value={search} onChange={e => setSearch(e.target.value)} />
      <label><input type="checkbox" checked={pending} onChange={e => setPending(e.target.checked)} /> Ждут проверки</label>
      {tournament && <button disabled={loading} onClick={() => void controller.refresh()} title="Обновить таблицу" aria-label="Обновить таблицу"><span className="sr">Обновить таблицу</span><span aria-hidden="true">↻</span></button>}
      <button onClick={() => setWide(!wide)} aria-label={wide ? 'Свернуть таблицу' : 'Развернуть таблицу'}>{wide ? 'Свернуть' : '⛶'}</button>
      </div>
      {snapshot && <div className="counts" aria-live="polite"><span>Команды · {teams.length} из {snapshot.teams.length}</span>
        <span>Проверено {count} из {snapshot.tasks.length * snapshot.teams.length}</span></div>}
      {tournament && connection === 'degraded' && <p role="status">Связь нестабильна. Проверяем обновления; доступна последняя полученная версия.</p>}
      {loading && <p role="status">Загрузка результатов…</p>}
      {error !== undefined && <ApiProblemNotice error={error} />}
      {snapshot && <div className="standings-scroll" key={tournament + search + pending} role="region" aria-label="Результаты команд" tabIndex={0}>
        <table className="standings"><caption className="sr">Опубликованные результаты</caption>
          <thead><tr><th scope="col">Место</th><th scope="col">Команда</th>{snapshot.tasks.map(task => <th scope="col" aria-label={task.name} key={task.taskId}><span className="task-name">{task.name}</span>
            <span className="task-short" aria-hidden="true">{task.name.replace(/^Задача /, '№')}</span></th>)}<th scope="col">Сумма</th></tr></thead>
          <tbody>{teams.map(team => <tr key={team.teamId} className={team.teamId === auth.profile?.teamId ? "mine" : ""}><td>{team.rank}</td><th scope="row">{teamMark(team.teamId)}{team.name}</th>
            {team.cells.map((cell, i) => <td key={snapshot.tasks[i]!.taskId}>{cell.status === 'Pending' ? <span aria-label="Ожидает результата">—</span> : <span className={cell.score === "0" ? "miss" : "hit"}>{cell.score}</span>}</td>)}
            <td>{team.total}</td></tr>)}</tbody>
        </table>
        {!teams.length && <p>Нет подходящих команд. <button onClick={() => {setPending(false); setSearch('');}}>Сбросить фильтры</button></p>}
      </div>}
      {snapshot && <p>«—» означает, что результат ещё ожидается. Равные суммы делят место.</p>}
      </div>
      <TeamResults tournament={tournament} snapshotVersion={snapshot?.snapshotVersion} tasks={snapshot?.tasks} />
    </Page>
  );
}
