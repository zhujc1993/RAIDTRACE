import { createReplay } from './map.mjs';
import { analyze } from './rules.mjs';
import { sample } from './sample.mjs';
import { buildRecap } from './recap.mjs';
import { renderMechanicTracks } from './timeline.mjs';

const $ = id => document.getElementById(id);
const iconPaths = {
  import:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  chevron:'<path d="m9 18 6-6-6-6"/>', down:'<path d="m6 9 6 6 6-6"/>',
  flag:'<path d="M4 21V4c5-4 11 4 16 0v11c-5 4-11-4-16 0"/>',
  users:'<circle cx="9" cy="8" r="3"/><path d="M2 21v-2a7 7 0 0 1 14 0v2m0-16a3 3 0 0 1 0 6m3 4c2 1 3 3 3 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  crosshair:'<circle cx="12" cy="12" r="8"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>',
  layers:'<path d="m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  expand:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  close:'<path d="M6 6l12 12M18 6 6 18"/>',
  play:'<path d="m6 3 14 9-14 9z"/>', pause:'<path d="M6 4h4v16H6zm8 0h4v16h-4z"/>',
  back:'<path d="m11 7-5 5 5 5m7-10-5 5 5 5"/>',forward:'<path d="m6 7 5 5-5 5m7-10 5 5-5 5"/>',
  activity:'<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  link:'<path d="m10 14 4-4m-5 6-2 2a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 10a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-2 2" transform="translate(1 -1) scale(.93)"/>',
  file:'<path d="M14 2H5v20h14V7zm0 0v6h5M8 13h8m-8 4h6"/>',
  skull:'<path d="M7 16a8 8 0 1 1 10 0v4H7zM10 17v3m4-3v3"/><circle cx="9" cy="11" r="1"/><circle cx="15" cy="11" r="1"/>',
  bolt:'<path d="M13 2 4 14h7l-1 8 10-13h-7z"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  reset:'<path d="M3 5v5h5M3 10a9 9 0 1 1 1 8"/>'
};
const icon = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${iconPaths[name] || ''}</svg>`;
document.querySelectorAll('[data-icon]').forEach(node => node.outerHTML = icon(node.dataset.icon));
const map = createReplay($('map'));
const mirrorKey='raid-review.map.mirror';
try { $('mirror').checked=localStorage.getItem(mirrorKey)==='true'; } catch {}
function applyMirror() {
  map.setMirror?.($('mirror').checked);
}
$('mirror').onchange=()=>{
  try { localStorage.setItem(mirrorKey,String($('mirror').checked)); } catch {}
  applyMirror();
};
const layers = { names: false, hp: false, targets: true, markers: true };
const state = { data: null, findings: [], stats: [], seconds: 0, duration: 0, playing: false, selectedId: null,
  tab:'overview', activeFinding:null, report:null, source:'', operation:0 };
const pageSize = 80;
const feed = { rows:[], start:0, current:-1, follow:true, preferred:null, elements:new Map() };
const classColors = { Warrior:'#e5ac84',Paladin:'#f58cba',Hunter:'#a6d479',Rogue:'#fff06d',Priest:'#f1f3ff',
  DeathKnight:'#ff7483',Shaman:'#64a3ff',Mage:'#67d9ee',Warlock:'#bfa1ef',Monk:'#47e7ad',Druid:'#ff9e5b',
  DemonHunter:'#d08ce4',Evoker:'#66c5a7' };
const difficulty = { 1:'弹性', 2:'随机', 3:'普通', 4:'英雄', 5:'史诗', 14:'普通', 15:'英雄', 16:'史诗', 17:'随机' };
const formatTime = value => {
  const seconds = Math.max(0, Math.floor(value));
  return `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
};
const isDeath = finding => /死亡|阵亡|death/i.test(finding.category);
const shortNumber = value => new Intl.NumberFormat('zh-CN',{ notation:'compact', maximumFractionDigits:1 }).format(value || 0);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const iconBox = (name, cls) => {
  const box = el('span',cls);
  box.innerHTML = icon(name);
  return box;
};
const setMessage = (node, text='') => { node.textContent = text; node.hidden = !text; };

function validate(data) {
  const fight = data?.fight;
  if (!fight || typeof fight.name !== 'string' || !Number.isInteger(fight.id) ||
      !Number.isFinite(fight.startTime) || !Number.isFinite(fight.endTime) || fight.endTime <= fight.startTime)
    throw new Error('战斗信息不完整，请检查 fight 的场次、名称和起止时间。');
  if (!Array.isArray(data.actors) || !data.actors.every(a => Number.isInteger(a?.id) && typeof a.name === 'string' && typeof a.type === 'string') ||
      !Array.isArray(data.abilities) || !data.abilities.every(a => Number.isInteger(a?.gameID) && typeof a.name === 'string') ||
      !Array.isArray(data.events) || !data.events.every(e => Number.isFinite(e?.timestamp) && typeof e.type === 'string') ||
      (fight.friendlyPlayers != null && !Array.isArray(fight.friendlyPlayers)))
    throw new Error('报告中的 actors、abilities 或 events 格式不正确。');
  if (data.events.length > 1000000) throw new Error('单场最多支持 1,000,000 条事件。');
  return { ...data, events:data.events.filter(e => e.timestamp >= fight.startTime &&
    e.timestamp <= fight.endTime && (e.fight == null || Number(e.fight) === fight.id)) };
}

function fightLabel(fight) {
  const duration = fight.durationSeconds ?? (fight.endTime-fight.startTime)/1000;
  const attempt = fight.attempt ? `第 ${fight.attempt} 次尝试 · ` : '';
  const mode = fight.summaryOnly ? ' · 摘要' : fight.cached ? ' · 本地回放' : '';
  return `${attempt}#${fight.id} · ${fight.name} · ${formatTime(duration)}${mode}`;
}
function fillPulls(fights, id) {
  $('pull').replaceChildren(...fights.map(fight => {
    const option = el('option', null, fightLabel(fight));
    option.value = fight.id;
    return option;
  }));
  $('pull').value = id;
  $('pull').disabled = fights.length < 2;
}

function load(data, source, report=null) {
  data = validate(data);
  $('pull-summary').hidden=true;
  $('replay-workspace').hidden=false;
  $('roster-count').parentElement.hidden=false;
  state.activeFightId=data.fight.id;
  const analysis = analyze(data);
  const { findings, stats, spatialDrops } = analysis;
  const recap = buildRecap(data,analysis);
  const outcomes=recap.outcomes || [];
  const outcomeFindings=outcomes.map(event=>({
    t:event.t,category:event.category,label:event.label,severity:event.severity,
    detail:[event.players.map(p=>p.name).join('、'),event.result].filter(Boolean).join(' · '),
    actorId:event.players[0]?.id, recapEvent:event
  }));
  const positions = map.load(data,spatialDrops,report?.code);
  applyMirror();
  const entityEvents=positions.encounterEntities?.events ?? [];
  const duplicateEntity=(f)=>entityEvents.some(e=>Math.abs(e.t-f.t)<0.12 && (
    (e.category==='战斗复活' && (f.category==='战斗复活'||f.rule==='resurrect') && e.actorId===f.actorId) ||
    (e.label==='灵魂顺劈清除' && f.rule==='ghost-sever' && f.label.includes('清除')) ||
    (e.label==='追上目标' && f.rule==='ghost-contact' && f.actorId===e.actorId)
  ));
  pause();
  state.data = data;
  state.report = report;
  state.source = source;
  state.findings = [...findings.filter(f=>!duplicateEntity(f)),...outcomeFindings.filter(f=>!duplicateEntity(f)),...entityEvents].sort((a,b) => a.t-b.t);
  state.deaths=state.findings.filter(isDeath);
  state.lastStatus=null;
  state.stats = stats;
  state.duration = (data.fight.endTime-data.fight.startTime)/1000;
  state.seconds=0;
  feed.follow=$('follow').checked=true;
  feed.preferred=null;
  state.selectedId = state.activeFinding = null;
  const fight = data.fight;
  $('source').textContent = source;
  $('report-title').textContent = data.title || '未命名战报';
  $('encounter-name').textContent = fight.name;
  $('result').textContent = fight.kill === true ? '已击杀' : fight.kill === false ? '未击杀' : '结果未知';
  $('result').className = `result ${fight.kill === true ? 'kill' : fight.kill === false ? '' : 'neutral'}`;
  $('difficulty').textContent = difficulty[fight.difficulty] || (fight.difficulty ? `难度 ${fight.difficulty}` : '难度未知');
  $('roster-count').textContent = `${stats.length} 人`;
  $('duration').textContent = $('total').textContent = formatTime(state.duration);
  $('seek').max = state.duration;
  $('analysis-count').textContent = `${state.findings.length} 条记录`;
  $('mechanic-total').textContent = state.findings.filter(f => !isDeath(f)).length;
  const categories = new Set(state.findings.filter(f => !isDeath(f)).map(f => f.category));
  $('category').replaceChildren(new Option('全部机制',''),...Array.from(categories,name => new Option(name,name)));
  $('death-total').textContent = stats.reduce((sum, actor) => sum + actor.deaths,0);
  $('no-coords').hidden = positions?.actorsWithPositions !== 0;
  $('selected').hidden = true;
  fillPulls(report?.fights || [fight], fight.id);
  renderTimeline();
  renderRecap(recap);
  renderMechanicTracks($('mechanic-tracks'),state.findings,state.duration,t=>{pause();seek(t);},data);
  selectTab('overview');
  seek(0);
  setMessage($('notice'));
}

function renderTimeline() {
  const bins = Array(120).fill(0);
  const { duration, data, findings } = state;
  const start = data.fight.startTime;
  for (const event of data.events) {
    if (event.type === 'position') continue;
    const bin = Math.floor((event.timestamp-start)/(1000*duration)*bins.length);
    if (bin>=0 && bin<=bins.length) bins[Math.min(bin,bins.length-1)]++;
  }
  const maximum = Math.log1p(Math.max(1,...bins));
  $('activity').replaceChildren(...bins.map(count => {
    const bar = el('i');
    bar.style.height = `${count ? 12 + 88 * Math.log1p(count)/maximum : 0}%`;
    return bar;
  }));
  // Consolidate dense logs to one marker per display bin, preserving death markers.
  const marks = new Map();
  for (const finding of findings) {
    const bin = Math.max(0,Math.min(999,Math.round(999*finding.t/duration)));
    if (!marks.has(bin) || isDeath(finding)) marks.set(bin,finding);
  }
  $('pins').replaceChildren(...Array.from(marks, ([bin, finding]) => {
    const pin = el('i',isDeath(finding)?'death':'');
    pin.style.left = `${bin/10}%`;
    return pin;
  }));
  $('ticks').replaceChildren(...Array.from({length:5},(_,i) => el('span',null,formatTime(duration*i/4))));
}

function seek(seconds) {
  state.seconds = Math.max(0,Math.min(seconds,state.duration));
  const clock = formatTime(state.seconds);
  $('current').textContent = $('map-time').textContent = clock;
  $('seek').value = state.seconds;
  $('seek').setAttribute('aria-valuetext',clock);
  $('cursor').style.left = `calc(${100*state.seconds/state.duration}% - ${state.seconds===state.duration ? 2 : 0}px)`;
  map.draw(state.seconds,{ ...layers,selectedId:state.selectedId });
  updateNow();
  syncFeed();
}
function updateNow() {
  const time=state.seconds;
  const frame=Math.floor(time*10);
  if(state.lastStatus===frame)return;
  state.lastStatus=frame;
  $('now-clock').textContent=formatTime(time);
  const status=map.getStatus?.(time);
  if(status) {
    for(const color of ['green','purple']) {
      const ground=status.ground[color],carried=status.carried[color];
      $(color+'-ground').textContent=ground;
      $(color+'-carried').textContent=carried;
      $(color+'-total').textContent=ground+carried;
    }
    $('orb-estimate').hidden=!status.estimated;
    $('orb-estimate').textContent=status.estimated?`地上含 ${status.estimated} 个推算球，地图以暗色显示。`:'';
    const next=status.next;
    $('next-sever').textContent=next?`${next.name} → ${next.target} · ${Math.ceil(next.seconds)} 秒`:'本场没有后续记录';
    const bossHealth=new Map();
    for (const b of status.bosses) if (!bossHealth.has(b.name) || b.pct!=null) bossHealth.set(b.name,b.pct);
    $('now-bosses').textContent=[...bossHealth].map(([name,pct])=>`${name} ${pct==null?'—':pct+'%'}`).join('　');
  }
  const death=state.deaths.findLast(f=>f.t<=time);
  const button=$('death-now');
  button.disabled=!death;
  button.textContent=death?`${formatTime(death.t)}　${death.label}`:'尚无死亡';
  button.title=death?.detail || '';
}
$('death-now').onclick=()=>{
  const death=state.deaths.findLast(f=>f.t<=state.seconds);
  if(!death)return;
  pause();
  selectTab('deaths');
  selectActor(death.actorId);
  feed.preferred=death;
  seek(death.t);
};
let frame=0, lastTime=0;
function pause() {
  state.playing = false;
  cancelAnimationFrame(frame);
  $('play').innerHTML = icon('play');
  $('play').title = '播放（空格）';
  $('play').setAttribute('aria-label','播放');
  $('map-state').textContent = '已暂停';
}
function play() {
  if (state.playing) { pause(); return; }
  if (state.seconds >= state.duration) seek(0);
  state.playing = true;
  $('play').innerHTML = icon('pause');
  $('play').title = '暂停（空格）';
  $('play').setAttribute('aria-label','暂停');
  $('map-state').textContent = '播放中';
  lastTime = performance.now();
  function tick(now) {
    seek(state.seconds + (now-lastTime)/1000 * Number($('speed').value));
    lastTime = now;
    if (state.seconds >= state.duration) pause();
    else frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);
}
function selectActor(id) {
  state.selectedId = id ?? null;
  const actor = state.data.actors.find(a => a.id === id);
  const badge = $('selected');
  badge.hidden = !actor;
  if (actor) badge.replaceChildren(document.createTextNode(actor.name), iconBox('close',''));
  $('entries').querySelectorAll('[data-player]').forEach(row => row.classList.toggle('active',Number(row.dataset.player) === id));
  seek(state.seconds);
}
map.onSelect = id => { selectActor(id); selectTab('players'); };
$('selected').onclick = () => selectActor(null);
function recapRow(event) {
  const row = el('button',`recap-row ${event.severity || ''}`);
  row.type='button';
  row.title=`定位至 ${formatTime(event.t)}`;
  row.dataset.time=event.t;
  const text=el('span','recap-content');
  text.append(el('strong','recap-skill',event.label));
  const badge=event.label.includes(event.category) || ['首次死亡','幽暗炸弹'].includes(event.label) ? '' : event.category;
  if (badge) text.append(el('span','recap-badge',badge));
  for (const [index,player] of event.players.entries()) {
    if (index) text.append(document.createTextNode('、'));
    const name=el('span','recap-player',player.name);
    name.style.color=classColors[player.subType] || 'var(--blue)';
    text.append(name);
  }
  if (event.result) text.append(el('span','recap-result',event.result));
  row.append(el('time',null,formatTime(event.t)),text);
  row.onclick=()=>{
    pause();
    feed.follow=$('follow').checked=true;
    selectTab('overview');
    selectActor(event.players[0]?.id);
    const candidates=feed.rows.filter(f=>Math.abs(f.t-event.t)<.001);
    feed.preferred=candidates.find(f=>f.recapEvent===event) ||
      candidates.find(f=>f.actorId===event.players[0]?.id && f.category===event.category) ||
      candidates.find(f=>f.category===event.category) || null;
    seek(event.t);
    document.querySelectorAll('.recap-row').forEach(node=>node.classList.toggle('chosen',node===row));
  };
  return row;
}
function renderRecap(recap) {
  $('first-death').replaceChildren(recap.firstDeath ? recapRow(recap.firstDeath) : el('span','recap-clear','未记录玩家死亡'));
  const issueBox=$('first-issues');
  issueBox.replaceChildren(...recap.issues.map(recapRow));
  if (recap.clear.length) issueBox.append(el('p','recap-clear',recap.clear.join('；')));
  if (recap.unknown.length) issueBox.append(el('p','recap-unknown',`${recap.unknown.join('、')}：证据不足`));
  if (!issueBox.childElementCount) issueBox.append(el('span','recap-unknown','没有可判定的机制记录'));
  const results=recap.outcomes || [];
  const selected=new Set(recap.issues.map(r=>r.category));
  const samples=[];
  for (const r of results) {
    if (!selected.has(r.category)) { samples.push(r);selected.add(r.category); }
  }
  const outcomeBox=$('mechanic-outcomes');
  $('outcome-group').hidden=!results.length;
  outcomeBox.replaceChildren();
  if (!results.length)return;
  const preview=el('div');
  preview.append(...samples.map(recapRow));
  const all=el('details','outcome-details');
  all.append(el('summary',null,`完整记录（${results.length}）`),...results.map(recapRow));
  all.addEventListener('toggle',()=>{preview.hidden=all.open;});
  outcomeBox.append(preview,all);
}
function findingRow(finding) {
  const death = isDeath(finding);
  const row = el('button','entry');
  row.classList.toggle('active', state.activeFinding === finding);
  row.title = `定位至 ${formatTime(finding.t)}`;
  const tag = el('span','entry-body');
  tag.append(el('strong',null,finding.label),el('small',null,finding.detail || finding.category));
  row.append(iconBox(death?'skull':'bolt',`entry-icon ${death?'death':finding.severity}`), tag, el('time',null,formatTime(finding.t)));
  row.onclick = () => {
    state.activeFinding = finding;
    pause();
    $('entries').querySelector('.entry.active')?.classList.remove('active');
    row.classList.add('active');
    selectActor(finding.actorId ?? null);
    feed.preferred = finding;
    seek(finding.t);
  };
  return row;
}
function manualPage(offset) {
  feed.follow=$('follow').checked=false;
  const maxStart=Math.floor((feed.rows.length-1)/pageSize)*pageSize;
  feed.start=Math.min(maxStart,Math.max(0,feed.start+offset));
  paintFeed();
  $('entries').scrollTop=0;
  syncFeed(true);
}
function paintFeed() {
  const list=$('entries');
  feed.elements.clear();
  const nodes=[];
  if(feed.start>0) {
    const earlier=el('button','more','前一组事件');
    earlier.onclick=()=>manualPage(-pageSize);
    nodes.push(earlier);
  }
  const end=Math.min(feed.start+pageSize,feed.rows.length);
  for(let i=feed.start;i<end;i++) {
    const row=findingRow(feed.rows[i]);
    row.dataset.eventIndex=i;
    feed.elements.set(i,row);
    nodes.push(row);
  }
  if(end<feed.rows.length) {
    const later=el('button','more','后一组事件');
    later.onclick=()=>manualPage(pageSize);
    nodes.push(later);
  }
  if(!nodes.length) nodes.push(el('p','empty','本场没有匹配的事件。'));
  list.replaceChildren(...nodes);
}
function syncFeed(force=false) {
  if(state.tab==='players' || !feed.rows.length)return;
  let lo=0,hi=feed.rows.length;
  while(lo<hi) {
    const middle=(lo+hi)>>>1;
    if(feed.rows[middle].t<=state.seconds)lo=middle+1;
    else hi=middle;
  }
  let current=lo-1;
  if(feed.preferred && current>=0 && feed.rows[current].t===feed.preferred.t) {
    const selected=feed.rows.lastIndexOf(feed.preferred,current);
    if(selected>=0)current=selected;
  } else feed.preferred=null;
  if(!force && current===feed.current)return;
  const previous=feed.elements.get(feed.current);
  if(previous) { previous.classList.remove('current'); previous.removeAttribute('aria-current'); }
  feed.current=current;
  if(feed.follow && current>=0 && !feed.elements.has(current)) {
    feed.start=Math.floor(current/pageSize)*pageSize;
    paintFeed();
  }
  if(feed.follow && current===-1 && feed.start!==0) { feed.start=0; paintFeed(); }
  const row=feed.elements.get(current);
  if(!row) { if(feed.follow && current===-1)$('entries').scrollTop=0; return; }
  row.classList.add('current');
  row.setAttribute('aria-current','time');
  if(feed.follow) {
    const list=$('entries');
    const top=row.offsetTop;
    const overflow=top+row.offsetHeight-list.scrollTop-list.clientHeight;
    if(top<list.scrollTop || overflow>0) list.scrollTop=Math.max(0,top-list.clientHeight*.32);
  }
}
function playerRow(actor) {
  const row = el('button','player-row');
  row.dataset.player = actor.id;
  row.classList.toggle('active',state.selectedId===actor.id);
  const body = el('span','entry-body');
  body.append(el('strong',null,actor.name),el('small',null,`输出 ${shortNumber(actor.damageDone)} · 承伤 ${shortNumber(actor.damageTaken)} · 死亡 ${actor.deaths}`));
  row.append(iconBox('user','player-icon'),body);
  row.onclick = () => selectActor(state.selectedId === actor.id ? null : actor.id);
  return row;
}
function renderEntries() {
  const players = state.tab === 'players';
  const entries = players ? state.stats : state.findings.filter(finding => {
    if (state.tab === 'overview') return true;
    if (state.tab === 'deaths') return isDeath(finding);
    return !isDeath(finding) && (!$('category').value || $('category').value === finding.category);
  });
  $('category-filter').hidden = state.tab !== 'mechanics';
  $('list-title').textContent = {overview:'关键事件',mechanics:'机制记录',deaths:'死亡记录',players:'参战成员'}[state.tab];
  $('list-count').textContent = `${entries.length} ${players?'人':'条'}`;
  const list = $('entries');
  $('follow-control').hidden=players;
  feed.rows=players?[]:entries;
  feed.start=0;
  feed.current=-1;
  feed.preferred=null;
  if(players) {
    list.replaceChildren(...entries.map(playerRow));
    if(!entries.length)list.append(el('p','empty','没有可用的成员记录。'));
  } else {
    paintFeed();
    syncFeed(true);
  }
}
function selectTab(tab) {
  state.tab = tab;
  document.querySelectorAll('[data-tab]').forEach(button => {
    const selected = button.dataset.tab===tab;
    button.setAttribute('aria-selected',String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  $('analysis-body').setAttribute('aria-labelledby',`tab-${tab}`);
  renderEntries();
  if(tab==='players')$('entries').scrollTop=0;
}
const tabs = Array.from(document.querySelectorAll('[data-tab]'));
tabs.forEach((button,i) => {
  button.onclick = () => selectTab(button.dataset.tab);
  button.onkeydown = event => {
    if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key==='Home' ? 0 : event.key==='End' ? tabs.length-1 :
      (i+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    tabs[next].focus();
    tabs[next].click();
  };
});
$('play').onclick = play;
$('category').onchange = () => renderEntries();
$('follow').onchange = () => { feed.follow=$('follow').checked; syncFeed(true); };
$('reset-view').onclick = () => map.reset();
$('back').onclick = () => seek(state.seconds-5);
$('forward').onclick = () => seek(state.seconds+5);
$('seek').oninput = e => seek(Number(e.target.value));
document.querySelectorAll('[data-layer]').forEach(input => {
  input.checked = layers[input.dataset.layer];
  input.onchange = () => { layers[input.dataset.layer] = input.checked; seek(state.seconds); };
});
const replay = document.querySelector('.replay');
$('fullscreen').onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else if (replay.classList.contains('full-window')) replay.classList.remove('full-window');
  else {
    try { await replay.requestFullscreen(); }
    catch { replay.classList.add('full-window'); }
  }
};
document.addEventListener('keydown',event => {
  if (event.key==='Escape') replay.classList.remove('full-window');
  if ($('replay-workspace').hidden || $('import-dialog').open || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest('input,select,textarea,button,[contenteditable=true]')) return;
  if (event.code==='Space') { event.preventDefault(); play(); }
  if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
    event.preventDefault(); seek(state.seconds+(event.key==='ArrowLeft'?-5:5));
  }
});
document.addEventListener('visibilitychange',() => { if (document.hidden) pause(); });

function parseReference(input) {
  const text = input.trim();
  const validCode = /^(?:a:)?[a-zA-Z0-9]{16}$/;
  if (validCode.test(text)) return { code:text, fight:null };
  let url;
  try { url = new URL(text.includes('://') ? text : `https://${text}`); }
  catch { throw new Error('请输入 WCL 报告链接或 16 位报告代码。'); }
  const hash = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('r') || url.searchParams.get('code') || decodeURIComponent(url.pathname.match(/\/reports\/([^/]+)/)?.[1] || '');
  const parsedFight = url.searchParams.get('f') || url.searchParams.get('fight') || hash.get('fight');
  const fight = parsedFight === '0' ? null : parsedFight;
  if (!validCode.test(code)) throw new Error('没有识别到有效的 WCL 报告代码。');
  if (fight && !/^[1-9]\d*$|^last$/.test(fight)) throw new Error('战斗场次应为正整数或 last。');
  return { code, fight };
}
async function api(endpoint,params={}) {
  const response = await fetch(`/api/${endpoint}?${new URLSearchParams(params)}`);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || `请求失败（${response.status}）`),{code:result.code});
  return result;
}
function clearRef() {
  const url = new URL(location.href);
  for (const key of ['r','f','fight','code','t']) url.searchParams.delete(key);
  if (url.hash.includes('fight=')) url.hash='';
  history.replaceState(null,'',url);
}
function updateRef(code,id,at) {
  const url=new URL(location.href);
  for (const key of ['code','fight','t']) url.searchParams.delete(key);
  url.searchParams.set('r',code);
  url.searchParams.set('f',id);
  if (Number.isFinite(at)) url.searchParams.set('t',String(at));
  url.hash='';
  history.replaceState(null,'',url);
}
const dialog=$('import-dialog');
let pendingReport=null;
function clearPendingReport() {
  pendingReport=null;
  $('fight-picker').hidden=true;
  $('report-fights').replaceChildren();
}
function busy(value) {
  $('fetch-report').disabled=value;
  $('pull').disabled=value || !state.report || state.report.fights.length<2;
}
async function fetchRemote(ref,existing=null) {
  const op=++state.operation;
  busy(true);
  const target=dialog.open ? $('import-message') : $('notice');
  setMessage(target,'正在读取报告…');
  try {
    const report = existing || { ...await api('report',{code:ref.code}), code:ref.code };
    if (op!==state.operation) return;
    if (!Array.isArray(report.fights) || !report.fights.length) throw new Error('报告中没有可读取的战斗。');
    if (!ref.fight && report.fights.length > 1) {
      pendingReport=report;
      if (!dialog.open) dialog.showModal();
      $('report-input').value=ref.code;
      const select=$('report-fights');
      select.replaceChildren(new Option('请选择战斗',''),...report.fights.map(f =>
        new Option(fightLabel(f),f.id)));
      $('fight-picker').hidden=false;
      setMessage($('notice'));
      setMessage($('import-message'),`${report.title}，共 ${report.fights.length} 场。`);
      select.focus();
      return;
    }
    const selected = ref.fight === 'last' ? report.fights.at(-1) :
      ref.fight ? report.fights.find(f => String(f.id)===String(ref.fight)) : report.fights[0];
    if (!selected) throw new Error(`这份报告中未找到第 ${ref.fight} 场战斗。`);
    if (selected.summaryOnly) {
      pause();
      state.report=report;
      state.activeFightId=selected.id;
      state.source='WCL 场次摘要';
      $('source').textContent=state.source;
      $('report-title').textContent=report.title;
      $('encounter-name').textContent=selected.name;
      $('result').textContent=selected.kill ? '已击杀' : '未击杀';
      $('result').className=selected.kill?'result kill':'result';
      $('difficulty').textContent=difficulty[selected.difficulty]??'难度未知';
      $('duration').textContent=formatTime(selected.durationSeconds);
      $('roster-count').parentElement.hidden=true;
      $('replay-workspace').hidden=true;
      $('pull-summary').hidden=false;
      const code=encodeURIComponent(ref.code);
      $('pull-wcl').href=`https://cn.warcraftlogs.com/reports/${code}?fight=${selected.id}`;
      $('pull-reference').href=`https://hexweaver.win/coiled-altar/?r=${code}&f=${selected.id}`;
      $('pull-reference').hidden=selected.encounterID!==3429;
      fillPulls(report.fights,selected.id);
      updateRef(ref.code,selected.id);
      setMessage($('notice'));
      dialog.close();
      return;
    }
    pause();
    setMessage(target,`正在读取第 ${selected.id} 场战斗…`);
    const data = await api('fight',{code:ref.code,fight:selected.id});
    if (op!==state.operation) return;
    if (data?.fight?.id !== selected.id) throw new Error('返回的场次与所选战斗不一致，请重新读取。');
    load(data,data.localSnapshot ? 'WCL 实战快照' : 'WCL 报告',report);
    if (Number.isFinite(ref.at)) seek(ref.at);
    updateRef(ref.code,selected.id,Number.isFinite(ref.at) ? state.seconds : null);
    dialog.close();
  } catch (error) {
    if (op!==state.operation) return;
    if (['not_configured','credentials_rejected'].includes(error.code)) {
      if (!dialog.open) { $('report-input').value=location.href; dialog.showModal(); }
      $('wcl-connection').open=true;
      setMessage($('import-message'),error.code==='not_configured'?'首次在线读取，请先连接 Warcraft Logs。':error.message);
    } else setMessage(dialog.open ? $('import-message') : $('notice'),`${error.message} 当前显示${state.source}。`);
    $('pull').value=state.activeFightId;
  } finally { if (op===state.operation) busy(false); }
}
$('open-import').onclick = () => { pause(); setMessage($('import-message')); dialog.showModal(); $('report-input').focus(); };
$('close-dialog').onclick = () => dialog.close();
dialog.addEventListener('click',e => { if (e.target===dialog) {
  const box=dialog.getBoundingClientRect();
  if (e.clientX<box.left || e.clientX>box.right || e.clientY<box.top || e.clientY>box.bottom) dialog.close();
}});
dialog.addEventListener('close',() => { $('client-secret').value=''; state.operation++; clearPendingReport(); busy(false); });
$('report-input').oninput=()=>{state.operation++;clearPendingReport();busy(false);};
$('report-fights').onchange=()=>{
  const id=$('report-fights').value;
  if (pendingReport && id) fetchRemote({code:pendingReport.code,fight:id},pendingReport);
};
$('report-form').onsubmit = event => {
  event.preventDefault();
  try { clearPendingReport(); fetchRemote(parseReference($('report-input').value)); }
  catch (error) { setMessage($('import-message'),error.message); }
};
$('pull').onchange = () => { if (state.report) fetchRemote({ code:state.report.code, fight:$('pull').value },state.report); };
$('pick-file').onclick = () => $('file').click();
$('file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const op=++state.operation;
  busy(false);
  try {
    if (file.size>96*1024*1024) throw new Error('文件过大，请选择 96 MB 以内的单场报告。');
    const text=await file.text();
    if (op!==state.operation) return;
    const data=JSON.parse(text);
    load(data, data.synthetic ? '本地演示数据' : '本地报告');
    clearRef();
    dialog.close();
  } catch (error) {
    if (op===state.operation) setMessage($('import-message'),error instanceof SyntaxError?'文件不是有效的 JSON。':error.message);
  } finally { event.target.value=''; }
};
$('restore-demo').onclick = () => { ++state.operation; load(sample,'演示数据'); clearRef(); dialog.close(); };
load(sample,'演示数据');
$('connect-form').onsubmit=async event=>{
  event.preventDefault();
  const button=$('connect-wcl'); button.disabled=true;
  const op=++state.operation;
  let payload=JSON.stringify({clientId:$('client-id').value.trim(),clientSecret:$('client-secret').value.trim()});
  $('client-secret').value='';
  setMessage($('connect-message'),'正在验证…');
  try {
    const response=await fetch('/api/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:payload});
    const result=await response.json();
    if (!response.ok) throw new Error(result.error || '连接失败。');
    $('api-state').textContent='已连接 Warcraft Logs。';
    $('wcl-connection').open=false;
    setMessage($('connect-message'));
    if(op===state.operation && dialog.open && $('report-input').value.trim()) {
      clearPendingReport(); await fetchRemote(parseReference($('report-input').value));
    }
  } catch(error) { $('wcl-connection').open=true; setMessage($('connect-message'),error.message); }
  finally {payload='';button.disabled=false;}
};
api('status').then(status => {
  $('api-state').textContent=status.configured ? '本地 WCL 接口已配置。' : '首次在线导入需要连接 Warcraft Logs。';
}).catch(() => { $('api-state').textContent='本地 WCL 接口不可用，可导入 JSON。'; });
const initial = new URL(location.href);
if (initial.searchParams.has('r') || initial.searchParams.has('code')) {
  try { fetchRemote({...parseReference(location.href), at:initial.searchParams.has('t') ? Number(initial.searchParams.get('t')) : undefined}); }
  catch (error) { setMessage($('notice'),`${error.message} 当前显示演示数据。`); }
}
