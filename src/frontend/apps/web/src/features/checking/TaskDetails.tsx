import type { demoTask } from './demoTasks';

type Props = {
  task: ReturnType<typeof demoTask>;
  status?: string;
  collapsed: boolean;
  onToggle: () => void;
};

export function TaskDetails({ task, status, collapsed, onToggle }: Props) {
  return <>
    <div className="review-line review-meta">
      {status && <span>{status}</span>}
      {task && <button aria-expanded={!collapsed} onClick={onToggle}>
        {collapsed ? 'Показать условие' : 'Скрыть условие'}
      </button>}
    </div>
    {task && !collapsed && <div className="checking-statement">
      <h3>Учебное условие</h3>
      <p>{task.statement}</p>
    </div>}
    {task && <p className="checking-answer"><strong>Правильный ответ</strong> {task.answer}</p>}
  </>;
}
