// Design sandbox. Never access a live session, fetch standings or submit a verdict.
import { demoTask } from '../src/features/checking/demoTasks.ts';
import { demoTournamentId } from '../src/shared/tournament.ts';

import beta1 from '../src/features/checking/sheets/beta-1.jpg';
import beta2 from '../src/features/checking/sheets/beta-2.jpg';
import alpha2 from '../src/features/checking/sheets/alpha-2.jpg';

const sheets = { beta: [beta1, beta2], alpha: [null, alpha2] };
const icons = {
  results: '<path d="M4 20v-9h5v9M9 20V4h6v16M15 20v-6h5v6M2 20h20"/>',
  review: '<path d="M19 11v9H4V5h9M10 14l1-4 8-8 3 3-8 8z"/>',
  appeals: '<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5"/>',
  expand:'<path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/>',
  shrink:'<path d="M9 4v5H4m11-5v5h5M9 20v-5H4m11 5v-5h5"/>',
  reset: '<path d="M4 4v6h6M4 10a8.3 8.3 0 1 1 1 7"/>',
  check:'<path d="m5 12 4.5 4.5L19 7"/>', cross:'<path d="m6 6 12 12M6 18 18 6"/>',
  down:'<path d="m6 9 6 6 6-6"/>', back:'<path d="M19 12H5m7-7-7 7 7 7"/>',
  right:'<path d="m9 6 6 6-6 6"/>',
  zoom:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6M10 7v6m-3-3h6"/>',
};
const icon = name => '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">' + icons[name] + '</svg>';
const tasks = ['acdc6594-8ac1-5f18-bb65-def577a79950', '11bf5e9e-d65b-5d67-b25f-ada9c2cfbcff']
  .map(id => demoTask(demoTournamentId, id));
const teams = {
  gamma: { name: 'Гамма', letter: 'γ', color: '#4260ee' },
  alpha: { name: 'Альфа', letter: 'α', color: '#df612f' },
  beta: { name: 'Бета', letter: 'β', color: '#118574' },
};
const sections = { results: 'Таблица', review: 'Проверка', appeals: 'Апелляции' };
const themes = [...document.querySelectorAll('.picker a')];
const root = document.querySelector('#preview');
const dialog = document.querySelector('dialog');
document.querySelector('#reset').innerHTML = icon('reset');
const initial = () => ({
  scores: { gamma: [10, 20], alpha: [10, 0], beta: [null, null] },
  page: 'results', detail: '', history: [], statement: false, expanded: false, appeal: false, resolved: false,
});
let state = initial();
let theme;
function emblem(id) {
  const shape = {
    gamma: '<path d="M2 6 16 0l14 6-14 6zm0 4 14 6 14-6v6l-14 6-14-6zm0 10 14 6 14-6v6l-14 6-14-6z"/>',
    alpha: '<path d="M16 1 31 29h-7L16 14l-8 15H1zm0 19 5 9H11z"/>',
    beta: '<path d="M15 1a15 15 0 0 0 0 30zm3 0h4a7 7 0 1 1 0 14h-4zm0 16h4a7 7 0 1 1 0 14h-4z"/>',
  };
  if (theme === 'paper') return '<i class="letter" aria-hidden="true">'+teams[id].letter+'</i>';
  return '<svg class="emblem" aria-hidden="true" viewBox="0 0 32 32" fill="'+teams[id].color+'">'+shape[id]+'</svg>';
}
function brand() {
  const marks = {
    contour:'<path d="M1 27 9 5h6L7 27zm10 0L19 5h6l6 22h-7l-3.8-13L16 27z"/>',
    paper:'<path fill="none" stroke="currentColor" stroke-width="2" d="M2 27 19 4l11 23H2Zm17-23v23m0-5h5v5M8 19l22 8"/>',
    pulse:'<path d="M1 28 9 4h6L7 28zm9 0 8-24h6l-8 24zm9 0 8-24h5l-8 24z"/>',
  };
  return '<button class="brand" data-page="results"><svg viewBox="0 0 32 32" aria-hidden="true">'+marks[theme]+'</svg>Матигр</button>';
}
function header() {
  return '<header>'+brand()+'<nav aria-label="Навигация">'+Object.entries(sections).map(([id,title]) =>
    '<button data-page="'+id+'" '+(state.page===id?'aria-current="page"':'')+'>'+icon(id)+title+
      (id==='appeals' && !state.resolved?'<span class="count">1</span>':'')+'</button>').join('')+
    '</nav><span class="profile"><i>Ж</i>Жюри 1</span></header>';
}
function diagram() {
  // A geometric construction from the same 12 points, rendered in blue ink.
  const chords = Array.from({length: 4}, (_, i) =>
    '<path transform="rotate('+(i*30)+')" d="M0 -43 37.24 21 -37.24 21Z"/>');
  return '<svg class="figure" viewBox="-60 -52 120 104" aria-hidden="true"><circle r="43"/>'+chords.join('')+
    '<circle r="21.5"/><path d="M-55 0H55M0-51V51" stroke-dasharray="2 3"/></svg>';
}
function heading(title, right = '') {
  return '<div class="heading"><h1>'+title+'</h1>'+right+'</div>';
}
const total = id => state.scores[id].reduce((sum, points) => sum + (points ?? 0), 0);
function mark(score) {
  if (score === null) return '<span class="pending" aria-label="Ожидает проверки">—</span>';
  return '<span class="score '+(score?'correct':'wrong')+'">'+icon(score?'check':'cross')+score+'</span>';
}
function results() {
  const ids = Object.keys(teams).sort((a,b) => total(b)-total(a));
  const totals = [...new Set(ids.map(total))];
  const checked = Object.values(state.scores).flat().filter(x => x !== null).length;
  const label = state.expanded ? 'Свернуть табло' : 'Развернуть табло';
  const expand = '<button class="square" data-act="expand" title="'+label+'" aria-label="'+label+'">'+
    icon(state.expanded?'shrink':'expand')+'</button>';
  const progress = '<div class="progress"><span>Проверено '+checked+' из 6</span><meter min="0" max="6" value="'+checked+'" aria-label="Проверено работ"></meter></div>';
  return heading('Турнирная таблица', (theme==='paper'?diagram():'') + '<div class="tools">'+progress+expand+'</div>')+
    '<div class="board"><table aria-label="Турнирная таблица"><thead><tr><th>Место</th><th>Команда</th>'+
    tasks.map((_,i)=>'<th><span class="long">Задача </span><span class="short">№</span>'+(i+1)+'</th>').join('')+
    '<th>Сумма</th></tr></thead><tbody>'+ids.map(id=>{
      const rank = totals.indexOf(total(id))+1;
      const open = state.detail===id;
      return '<tr class="'+(rank===1 && total(id)?'lead':'')+'"><td><span class="rank">'+rank+'</span></td>'+
        '<th scope="row"><button class="team" data-team="'+id+'" aria-expanded="'+open+'">'+emblem(id)+teams[id].name+icon(open?'down':'right')+'</button>'+
        (theme==='pulse'?'<div class="track"><span style="width:'+total(id)/30*100+'%"></span></div>':'')+'</th>'+
        state.scores[id].map(score=>'<td>'+mark(score)+'</td>').join('')+'<td class="total">'+total(id)+'</td></tr>'+
        (open?'<tr class="breakdown"><td colspan="5">'+state.scores[id].map((score,i)=>
          '<span>Задача '+(i+1)+' · '+(score===null?'Ожидает проверки':score?'Правильно':'Неправильно')+'</span>').join('')+'</td></tr>':'');
    }).join('')+'</tbody></table></div><div class="legend"><span>— &nbsp; Ожидает проверки</span>'+
    (totals.length<ids.length?'<span>Равные суммы делят место</span>':'')+'</div>';
}
function paper(id,i) {
  const task = tasks[i];
  return '<div class="work"><button class="sheet" data-act="zoom" aria-label="Увеличить бланк">'+
    '<img width="1774" height="887" src="'+sheets[id][i]+'" alt="Бланк команды '+teams[id].name+'"><span>'+icon('zoom')+'</span></button>'+
    '<div class="answer"><h2>Задача '+(i+1)+'</h2><p class="by">'+emblem(id)+teams[id].name+'</p>'+
    '<details '+(state.statement?'open':'')+'><summary>Условие задачи '+icon('down')+'</summary><p>'+task.statement+'</p></details>'+
    '<p class="key">Правильный ответ</p><p class="value">'+task.answer+'</p>'+
    '<div class="actions"><button class="positive" data-act="yes">'+icon('check')+'Правильно</button>'+
    '<button class="negative" data-act="no">'+icon('cross')+'Неправильно</button></div></div></div>';
}
function review() {
  const i = state.scores.beta.indexOf(null);
  return heading('Проверка',state.history.length?'<button class="secondary" data-act="undo">'+icon('back')+'К предыдущей</button>':'')+
    (i===-1?'<div class="empty"><h2>Все работы проверены</h2><button class="positive" data-page="results">К таблице</button></div>':paper('beta',i));
}
function appeals() {
  return heading('Апелляции',state.appeal?'<button class="secondary" data-act="list">'+icon('back')+'К списку</button>':'')+
    (state.appeal ? paper('alpha',1) :
      '<section class="appeal"><div class="by">'+emblem('alpha')+'Альфа</div><span>Задача 2</span><span class="status">'+
      (state.resolved?'Закрыта':'На рассмотрении')+'</span><button class="secondary" data-act="appeal">'+
      (state.resolved?'Посмотреть':'Перепроверить')+icon('right')+'</button></section>');
}
function render() {
  const choice = themes.find(a=>a.hash===location.hash) ?? themes[0];
  theme = choice.hash.slice(1);
  themes.forEach(a => a.setAttribute('aria-current',String(a===choice)));
  document.body.className = theme + (state.expanded?' wide':'');
  document.title = choice.textContent+' · '+sections[state.page]+' · Матигр';
  root.innerHTML = header()+'<main>'+({results,review,appeals})[state.page]()+'</main>';
  if (state.appeal && state.resolved && state.page==='appeals') {
    root.querySelector('.actions').textContent = 'Итоговая оценка · '+(state.scores.alpha[1]?'Правильно':'Неправильно');
  }
  root.querySelector('details')?.addEventListener('toggle', e => {
    if (e.target.isConnected) state.statement = e.target.open;
  });
}
document.addEventListener('click', e=>{
  const button = e.target.closest('button');
  if (!button) return;
  const {act, page, team} = button.dataset;
  if (button.id==='reset') state = initial();
  else if (page) { state.page=page; state.expanded=false; state.appeal=false; }
  else if (team) state.detail=state.detail===team?'':team;
  else if (act==='expand') state.expanded=!state.expanded;
  else if (act==='list') state.appeal=false;
  else if (act==='appeal') state.appeal=true;
  else if (act==='zoom') {
    dialog.querySelector('img').src=root.querySelector('.sheet img').src;
    dialog.showModal(); return;
  } else if (act==='close') { dialog.close(); return; }
  else if (act==='undo') state.scores.beta[state.history.pop()]=null;
  else if (act==='yes'||act==='no') {
    if (state.page==='appeals') {
      state.scores.alpha[1]=act==='yes'?20:0;
      state.resolved=true; state.appeal=false;
    } else {
      const i=state.scores.beta.indexOf(null);
      state.scores.beta[i]=act==='yes'?[10,20][i]:0;
      state.history.push(i);
    }
  }
  render();
  if (team) root.querySelector('[data-team="'+team+'"]').focus({preventScroll:true});
  if (page || act==='undo' || act==='yes' || act==='no') window.scrollTo(0,0);
});
window.addEventListener('hashchange',render);
document.addEventListener('keydown',e=>{ if(e.key==='Escape' && state.expanded) { state.expanded=false; render(); } });
render();
