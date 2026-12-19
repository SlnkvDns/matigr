import { useEffect, useRef, useState } from 'react';
import { useSession } from '../../shared/auth/SessionContext';
import { ApiError } from '../../shared/api/http';

export function Presence({ id, expired }: { id: string; expired: () => void }) {
  const { session } = useSession();
  const [warning, setWarning] = useState(false);
  const [offline, setOffline] = useState(false);
  const confirm = useRef<() => void>(() => {});
  const onExpiry = useRef(expired);
  onExpiry.current = expired;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (typeof element.showModal !== 'function') element.toggleAttribute('open', warning);
    else if (warning && !element.open) element.showModal();
    else if (!warning && element.open) element.close();
  }, [warning]);
  useEffect(() => {
    const client = session.workspace().client('/api/v1/checking');
    const cancel = new AbortController();
    let timer: number, trailing: number, last = 0, revision = 0, asked = false;
    async function report(action: 'status' | 'activity' | 'confirm') {
      const current = ++revision;
      try {
        const { data } = await client.command<{ idleSeconds: number }>(`/me/assignments/${id}/activity?action=${action}`, {},
          { idempotencyKey: crypto.randomUUID(), signal: cancel.signal });
        if (cancel.signal.aborted || current !== revision || !data) return;
        asked = data.idleSeconds >= 300;
        setOffline(false); setWarning(asked);
        clearTimeout(timer);
        timer = window.setTimeout(() => void report('status'),
          Math.max(100, ((asked ? 360 : 300) - data.idleSeconds) * 1000));
      } catch (e) {
        if (cancel.signal.aborted || current !== revision) return;
        clearTimeout(timer);
        if (e instanceof ApiError && e.status === 409) {
          setWarning(false); onExpiry.current();
        } else {
          setOffline(true);
          timer = window.setTimeout(() => void report('status'), 5000);
        }
      }
    }
    function activity() {
      if (asked || document.hidden) return;
      clearTimeout(trailing);
      const send = () => { last = Date.now(); void report('activity'); };
      if (Date.now() - last >= 10000) send();
      else trailing = window.setTimeout(send, 700);
    }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove', 'pointermove'];
    const resume = () => { if (!document.hidden) void report('status'); };
    confirm.current = () => void report('confirm');
    void report('status');
    events.forEach(event => window.addEventListener(event, activity, { passive: true }));
    document.addEventListener('visibilitychange', resume);
    return () => {
      cancel.abort(); clearTimeout(timer); clearTimeout(trailing);
      events.forEach(event => window.removeEventListener(event, activity));
      document.removeEventListener('visibilitychange', resume);
    };
  }, [id, session]);
  return <>
    {offline && <p role="alert">Нет связи с сервером. Назначение может вернуться в очередь.</p>}
    <dialog className="review-dialog" ref={dialog} onCancel={e => e.preventDefault()}>
      <h2>Вы ещё здесь?</h2>
      <p>Подтвердите присутствие в течение минуты, иначе работа вернётся в очередь.</p>
      {offline && <p>Связь потеряна. Повторите подтверждение.</p>}
      <button className="review-primary" onClick={() => confirm.current()}>Я здесь, продолжить</button>
    </dialog>
  </>;
}
