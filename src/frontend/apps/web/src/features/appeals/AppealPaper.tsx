import { useEffect, useState } from 'react';
import { useSession } from '../../shared/auth/SessionContext';
import { AnswerSheet } from '../checking/AnswerSheet';
import { demoTask } from '../checking/demoTasks';
import { readTeamResults } from '../results/TeamResults';
import type { TournamentLabels } from '../results/standings';

type Props = {
  tournament: string;
  team: string;
  resultId: string;
  version: string;
  standings: TournamentLabels | undefined;
};

export function AppealPaper({ tournament, team, resultId, version, standings }: Props) {
  const { session } = useSession();
  const [taskId, setTaskId] = useState<string>();
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    async function load() {
      const workspace = session.workspace();
      const base = '/me/tournaments/' + encodeURIComponent(tournament);
      const mine = await workspace.client('/api/v1/results').get<unknown>(base + '/results', { signal });
      if (signal.aborted) return;
      const result = readTeamResults(mine.data, tournament).results.find(r =>
        r.resultId === resultId && r.resultVersion === version);
      if (!result) { setFailed(true); return; }
      setTaskId(result.taskId);
      const material = await workspace.client('/api/v1/checking').text(
        base + '/tasks/' + encodeURIComponent(result.taskId) + '/material', { signal });
      if (signal.aborted) return;
      if (material.data?.trim()) setText(material.data);
      else setFailed(true);
    }
    void load().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [session, tournament, resultId, version, attempt]);

  const task = import.meta.env.DEV && taskId && demoTask(tournament, taskId);
  const name = standings?.tasks.find(t => t.taskId === taskId)?.name;
  return <div className="appeal-paper">
    {taskId && <div>
      <h3>{name ?? 'Задача'}</h3>
      {task && <p>{task.statement}</p>}
    </div>}
    <div>
      <h3>Ваш бланк</h3>
      {failed ? <>
        <p role="status">Не удалось загрузить бланк. Апелляцию можно подать без просмотра.</p>
        <button className="appeals-button appeals-secondary" onClick={() => {
          setFailed(false);
          setAttempt(n => n + 1);
        }}>Загрузить бланк ещё раз</button>
      </> : taskId && text
        ? <AnswerSheet paper={{ tournamentId: tournament, teamId: team, taskId }} text={text}/>
        : <p role="status">Загружаем бланк…</p>}
    </div>
  </div>;
}
