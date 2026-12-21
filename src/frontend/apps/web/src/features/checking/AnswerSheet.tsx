import { useRef, useState } from 'react';
import { demoTask, isDemoMaterialPlaceholder } from './demoTasks';

type Paper = { tournamentId: string; taskId: string; teamId: string };

export function AnswerSheet({ paper, text, correctAnswer }: { paper: Paper; text: string; correctAnswer?: string | undefined }) {
  const [unavailable, setUnavailable] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const task = import.meta.env.DEV && demoTask(paper.tournamentId, paper.taskId);
  const answer = correctAnswer && <p className="checking-answer"><strong>Правильный ответ</strong> {correctAnswer}</p>;
  if (task && paper.taskId.startsWith('abcd0000-')) {
    const match = /^Демо-бланк № (\d+)\n(.+) = (\d+)$/.exec(text.trim());
    if (match) return <><div aria-label="Материал решения" className="demo-paper">
      № {match[1]}<p>{match[2]} = {match[3]}</p><div><b>Ответ</b> {match[3]}</div>
    </div>{answer}</>;
  }
  if (!task || !isDemoMaterialPlaceholder(text)) {
    return <><pre aria-label="Материал решения">{text}</pre>{answer}</>;
  }
  const first = paper.taskId.startsWith('acdc');
  const team = paper.teamId.startsWith('abcd0000-') ? Number(paper.teamId.slice(-3)) % 3 : paper.teamId.startsWith('dd00') ? 1 : paper.teamId.startsWith('7c49') ? 2 : 0;
  const lines = first ? [
    ['n = 5k + 2,    5k ≡ 2 (mod 7)', 'k = 6 + 7m   ⇒   n = 32 + 35m', '10 ≤ n ≤ 99   ⇒   m = 0 или 1', 'Ответ: 32 и 67'],
    ['Проверим n = 32', '32 = 5 · 6 + 2', '32 = 7 · 4 + 4', 'Ответ: 32'],
    ['n = 7k + 4,   7k + 4 ≡ 2 (mod 5)', '2k ≡ 3 (mod 5)   ⇒   k = 4 + 5t', 'n = 32 + 35t. При t = 2 уже 102.', 'Ответ: 32 и 67'],
  ][team]! : [
    ['Каждое число запишем как 2ᵏ · m, где m нечётно.', 'm ∈ {1, 3, 5, …, 19}. Всего 10 вариантов.', 'У двух из 11 чисел нечётная часть одинакова.', 'Тогда 2ᵇ · m делится на 2ᵃ · m при b > a.', 'Ответ: 2ᵇ · m делится на 2ᵃ · m при b > a.'],
    ['Разобьём числа на цепочки m, 2m, 4m, …', 'Начала цепочек — нечётные числа от 1 до 19.', 'Цепочек 10, поэтому два числа из 11 в одной.', 'Большее кратно меньшему. Что и требовалось.', 'Ответ: Большее кратно меньшему.'],
    ['Среди 11 чисел есть два соседних.', 'Например, 5 и 6.', 'Одно из них чётное, значит делится на другое.', 'Ответ: Одно число делится на другое.'],
  ][team]!;
  const file = ['alpha', 'beta', 'gamma'][team] + '-' + (first ? 1 : 2);
  const src = new URL(`./sheets/${file}.jpg`, import.meta.url).href;
  if (unavailable === src) return <><div aria-label="Материал решения">
    <p>Фото не загрузилось. Текст с бланка</p><pre>{lines.join('\n')}</pre>
    <button onClick={() => setUnavailable(undefined)}>Загрузить фото ещё раз</button>
  </div>{answer}</>;
  const sheet = <img className="answer-sheet" src={src} width="1774" height="887"
    alt="Бланк ответа команды" onError={() => setUnavailable(src)} />;
  return <div aria-label="Материал решения">
    <button className="sheet-preview" aria-label="Увеличить бланк" onClick={() => dialog.current?.showModal()}>{sheet}</button>
    {answer}
    <details key={src}><summary>Текст с бланка</summary><pre>{lines.join('\n')}</pre></details>
    <dialog ref={dialog} className="sheet-dialog">
      <button onClick={() => dialog.current?.close()}>Закрыть</button>{sheet}
    </dialog>
  </div>;
}
