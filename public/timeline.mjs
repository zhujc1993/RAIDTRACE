const lanes = [
  ['毒液 / 顺劈', '#9dd38c', ['deluge', 'sever-cast', 'orb-loose']],
  ['断头斧', '#f3b775', ['axe-impact', 'execute', 'widow-kiss']],
  ['幽暗炸弹', '#bb9df4', ['bomb-cast', 'bomb-splash']],
  ['幽灵', '#81c1eb', ['dread-cast', 'ghost-contact', 'resonance']],
  ['永恒夜幕', '#d69ac6', ['nightfall-start', 'nightfall-interrupt']],
  ['阶段', '#d5c194', ['phase-malacrass', 'phase-intermission', 'phase-final']],
  ['死亡', '#f48291', ['death']],
];
const time = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export function renderMechanicTracks(root, findings, duration, jump) {
  if (!root) return;
  root.replaceChildren();
  for (const [name, color, rules] of lanes) {
    const events = findings.filter(f => rules.includes(f.rule)).sort((a,b)=>a.t-b.t);
    if (!events.length) continue;
    const line = document.createElement('div');
    line.className = 'mt-line';
    line.style.setProperty('--track-color', color);
    const label = document.createElement('span');
    label.textContent = name;
    const axis = document.createElement('div');
    axis.className = 'mt-axis';
    // Nearby hits within one screen column can share a marker. Keep their names in its tooltip.
    const clusters = [];
    for (const f of events) {
      const last = clusters.at(-1);
      if (last && f.t-last[0].t < duration*.018) last.push(f);
      else clusters.push([f]);
    }
    for (const group of clusters) {
      const first=group[0], pin=document.createElement('button');
      pin.type='button';
      pin.className='mt-pin'+(group.some(f=>f.severity==='danger'||f.severity==='warn')?' mt-impact':'');
      pin.style.left=`${Math.min(99,Math.max(1,100*first.t/duration))}%`;
      pin.title=group.map(f=>`${time(f.t)} ${f.label}`).join('\n');
      pin.setAttribute('aria-label',pin.title);
      pin.onclick=()=>jump(first.t);
      axis.append(pin);
    }
    line.append(label,axis);root.append(line);
  }
}
