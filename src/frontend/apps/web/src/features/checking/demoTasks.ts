import extra from './showcase.json';
import { demoTournamentId } from '../../shared/tournament';

const tasks: Readonly<Partial<Record<string, { statement: string; answer: string }>>> = {
  ...Object.fromEntries(extra.map(([statement, answer], i) => [
    'abcd0000-0000-4000-8000-' + String(500+i).padStart(12, '0'), { statement, answer },
  ])),
  'acdc6594-8ac1-5f18-bb65-def577a79950': {
    answer: '32 и 67',
    statement: 'Найдите все двузначные натуральные числа, которые при делении на 5 дают остаток 2, а при делении на 7 — остаток 4. Обоснуйте, что других чисел нет.',
  },
  '11bf5e9e-d65b-5d67-b25f-ada9c2cfbcff': {
    answer: 'У двух из 11 чисел совпадает нечётная часть, ведь возможны только 10 нечётных частей. Большее число кратно меньшему.',
    statement: 'Из чисел от 1 до 20 выбрали 11 различных. Докажите, что среди выбранных найдутся два числа, одно из которых делится на другое.',
  },
};

const legacyMaterial = /^Подготовленное принятое решение\.\r?\nКоманда: (?:Альфа|Бета|Гамма|Команда [0-9]{3})\r?\nЗадача [12]\r?\nМатериал тестового профиля Matigr v1; доступен только назначенному жюри\.$/u;

export function demoTask(tournamentId: string, taskId: string) {
  return tournamentId === demoTournamentId && Object.hasOwn(tasks, taskId) ? tasks[taskId] : undefined;
}

export function isDemoMaterialPlaceholder(text: string) {
  return legacyMaterial.test(text.trim());
}
