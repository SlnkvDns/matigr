import { useEffect, useState } from 'react';
import { useSession } from '../../shared/auth/SessionContext';
import { AnswerSheet } from '../checking/AnswerSheet';
import { demoTask } from '../checking/demoTasks';
import { readTeamResults } from '../results/TeamResults';
import type { TournamentLabels } from '../results/standings';

type Selection = { tournament: string; resultId: string; version: string };
type Result = ReturnType<typeof readTeamResults>['results'][number];

export function useAppealResult({ tournament, resultId, version }: Selection, enabled: boolean) {
  const { session } = useSession();
  const [result, setResult] = useState<Result>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const workspace = session.workspace();
    const abort = new AbortController();
    const { signal } = abort;
    void workspace.client('/api/v1/results').get<unknown>(
      '/me/tournaments/' + encodeURIComponent(tournament) + '/results', { signal })
      .then(({ data }) => {
        if (signal.aborted) return;
        const selected = readTeamResults(data, tournament).results.find(r => r.resultId === resultId);
        if (!selected || selected.resultVersion !== version) { setFailed(true); return; }
        setResult(selected);
      }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [session, tournament, resultId, version, enabled, attempt]);
  return { result, failed, reload: () => { setFailed(false); setAttempt(n => n + 1); } };
}

type Props = {
  tournament: string;
  team: string;
  taskId: string;
  standings: TournamentLabels | undefined;
};

export function AppealPaper({ tournament, team, taskId, standings }: Props) {
  const { session } = useSession();
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    async function load() {
      const workspace = session.workspace();
      const base = '/me/tournaments/' + encodeURIComponent(tournament);
      const material = await workspace.client('/api/v1/checking').text(
        base + '/tasks/' + encodeURIComponent(taskId) + '/material', { signal });
      if (signal.aborted) return;
      if (material.data?.trim()) setText(material.data);
      else setFailed(true);
    }
    void load().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [session, tournament, taskId, attempt]);

  const task = import.meta.env.DEV && demoTask(tournament, taskId);
  const name = standings?.tasks.find(t => t.taskId === taskId)?.name;
  return <div className="appeal-paper">
    <div>
      <h3>{name ?? 'Задача'}</h3>
      {task && <p>{task.statement}</p>}
    </div>
    <div>
      <h3>Ваш бланк</h3>
      {failed ? <>
        <p role="status">Не удалось загрузить бланк. Апелляцию можно подать без просмотра.</p>
        <button className="appeals-button appeals-secondary" onClick={() => {
          setFailed(false);
          setAttempt(n => n + 1);
        }}>Загрузить бланк ещё раз</button>
      </> : text
        ? <AnswerSheet paper={{ tournamentId: tournament, teamId: team, taskId }} text={text}/>
        : <p role="status">Загружаем бланк…</p>}
    </div>
  </div>;
}
