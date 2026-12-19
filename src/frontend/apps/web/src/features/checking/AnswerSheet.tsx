import { useId, useRef } from 'react';
import { demoTask, isDemoMaterialPlaceholder } from './demoTasks';

type Paper = { tournamentId: string; taskId: string; teamId: string };

export function AnswerSheet({ paper, text }: { paper: Paper; text: string }) {
  const pattern = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const task = import.meta.env.DEV && isDemoMaterialPlaceholder(text) && demoTask(paper.tournamentId, paper.taskId);
  if (!task) return <pre aria-label="Материал решения">{text}</pre>;
  const first = paper.taskId.startsWith('acdc');
  const team = paper.teamId.startsWith('dd00') ? 1 : paper.teamId.startsWith('7c49') ? 2 : 0;
  const lines = first ? [
    ['n = 5k + 2,    5k ≡ 2 (mod 7)', 'k = 6 + 7m   ⇒   n = 32 + 35m', '10 ≤ n ≤ 99   ⇒   m = 0 или 1', 'Ответ: 32 и 67'],
    ['Проверим n = 32', '32 = 5 · 6 + 2', '32 = 7 · 4 + 4', 'Ответ: 32'],
    ['n = 7k + 4,   7k + 4 ≡ 2 (mod 5)', '2k ≡ 3 (mod 5)   ⇒   k = 4 + 5t', 'n = 32 + 35t. При t = 2 уже 102.', 'Ответ: 32 и 67'],
  ][team]! : [
    ['Каждое число запишем как 2ᵏ · m, где m нечётно.', 'm ∈ {1, 3, 5, …, 19}. Всего 10 вариантов.', 'У двух из 11 чисел нечётная часть одинакова.', 'Тогда 2ᵇ · m делится на 2ᵃ · m при b > a.'],
    ['Разобьём числа на цепочки m, 2m, 4m, …', 'Начала цепочек — нечётные числа от 1 до 19.', 'Цепочек 10, поэтому два числа из 11 в одной.', 'Большее кратно меньшему. Что и требовалось.'],
    ['Среди 11 чисел есть два соседних.', 'Например, 5 и 6.', 'Одно из них чётное, значит делится на другое.'],
  ][team]!;
  const sheet = (id: string) => <svg className="answer-sheet" role="img" aria-label="Бланк ответа команды" viewBox="0 0 760 278">
    <defs><pattern id={id} width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M20 0H0V20" fill="none" stroke="#bfd3de" strokeWidth="1.1" />
    </pattern></defs>
    <rect width="760" height="278" fill="#fffdf7"/>
    <g fill="#415662" fontSize="14" fontWeight="600" letterSpacing="1.3">
      <text x="25" y="33">МАТИГР   /   БЛАНК РЕШЕНИЯ</text>
      <text x="487" y="33">ЗАДАЧА  0{first ? 1 : 2}</text>
      <text x="642" y="33">№ 0{team + 1}–0{first ? 1 : 2}</text>
    </g>
    <rect x="20" y="52" width="720" height="206" fill={`url(#${id})`} stroke="#9eb5bf"/>
    <path d="M58 52V258" stroke="#de9992"/>
    <g fill={['#213e88','#324492','#173578'][team]} fontFamily="'Bradley Hand', 'Segoe Print', 'Times New Roman', serif"
      fontStyle="italic" fontSize="25" transform={`rotate(${team === 1 ? .35 : -.4} 380 139)`}>
      {lines.map((line, i) => <text key={i} x={76 + (i % 2) * 5} y={96 + 45 * i}>{line}</text>)}
    </g>
  </svg>;
  return <div aria-label="Материал решения">
    <button className="sheet-preview" aria-label="Увеличить бланк" onClick={() => dialog.current?.showModal()}>{sheet(pattern)}</button>
    <details><summary>Текст с бланка</summary><pre>{lines.join('\n')}</pre></details>
    <dialog ref={dialog} className="sheet-dialog">
      <button onClick={() => dialog.current?.close()}>Закрыть</button>{sheet(pattern + '-full')}
    </dialog>
  </div>;
}
