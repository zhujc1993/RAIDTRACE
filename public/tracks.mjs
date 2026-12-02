import {sourceResources, targetResources} from './resources.mjs';

export const bossName = actor => {
  if (actor.gameID === 257911 || /^zul['’]jan$/i.test(actor.name)) return '祖尔詹';
  if (actor.gameID === 259854 || /^(?:hex lord )?malacrass$/i.test(actor.name)) return '玛拉卡斯';
  return '';
};

export function lastIndex(rows, t) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function buildTracks(data) {
  const roster = new Set(data.fight.friendlyPlayers || []);
  const actors = new Map(data.actors.filter(a =>
    bossName(a) || (a.type === 'Player' && (!roster.size || roster.has(a.id)))).map(a => [a.id, a]));
  const yard = data.coordinateUnitsPerYard ?? (data.synthetic ? 1 : 100);
  const tracks = new Map(), states = new Map(), marks = new Map();
  function append(group, id, row) {
    if (!actors.has(id)) return;
    if (!group.has(id)) group.set(id, []);
    group.get(id).push(row);
  }
  function record(id, sample, t) {
    if (!actors.has(id) || !sample || !Number.isFinite(sample.x) || !Number.isFinite(sample.y)) return;
    if (!data.synthetic && !sample.x && !sample.y) return;
    const hp = sample.maxHitPoints > 0 ? Math.min(1, Math.max(0, sample.hitPoints / sample.maxHitPoints)) : null;
    append(tracks, id, {x:sample.x, y:sample.y, t, hp, facing:sample.facing, floor:sample.mapID});
  }
  for (const e of data.events) {
    const t = (e.timestamp - data.fight.startTime) / 1000;
    record(e.sourceID, sourceResources(e), t);
    record(e.targetID, targetResources(e), t);
    if (e.type === 'death' || e.type === 'resurrect') append(states,e.targetID,{t,dead:e.type==='death'});
    if (e.targetMarker != null) append(marks,e.targetID,{t,mark:e.targetMarker});
    if (e.sourceMarker != null) append(marks,e.sourceID,{t,mark:e.sourceMarker});
  }
  let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
  for (const [id, raw] of tracks) {
    // Snapshot rate varies with combat activity. Keep the final sample per 80 ms bin.
    const seq = [];
    for (const p of raw.sort((a,b)=>a.t-b.t)) {
      if (seq.length && Math.floor(seq.at(-1).t/.08) === Math.floor(p.t/.08)) seq[seq.length-1] = p;
      else seq.push(p);
    }
    // Reject an isolated excursion that returns immediately to its original location.
    const clean = seq.filter((p,i) => {
      const a=seq[i-1], b=seq[i+1];
      if (!a || !b || b.t-a.t>.65) return true;
      return !(Math.hypot(p.x-a.x,p.y-a.y)>8*yard && Math.hypot(b.x-a.x,b.y-a.y)<2*yard);
    });
    tracks.set(id,clean);
    for (const p of clean) {
      xmin=Math.min(xmin,p.x);xmax=Math.max(xmax,p.x);
      ymin=Math.min(ymin,p.y);ymax=Math.max(ymax,p.y);
    }
  }
  for (const map of [states,marks]) for (const seq of map.values()) seq.sort((a,b)=>a.t-b.t);
  return {tracks,actors,states,marks,yard,xmin,xmax,ymin,ymax};
}

export function trackAt(seq,t,boss,yard) {
  if (!seq?.length) return null;
  const i=lastIndex(seq,t);
  if (i<0) return seq[0].t<.3 ? {...seq[0],alpha:.75,stale:false} : null;
  const p=seq[i],q=seq[i+1],age=t-p.t;
  const sparse=!q || q.t-p.t>(boss?8:4) || (p.floor!=null&&q.floor!=null&&p.floor!==q.floor);
  if (sparse) {
    if (!boss && age>4) return null;
    return {...p,stale:age>3,alpha:age>3?.5:1};
  }
  const span=q.t-p.t, distance=Math.hypot(q.x-p.x,q.y-p.y)/yard;
  const frac=span>0?age/span:0;
  if (distance>14 && distance/Math.max(span,.01)>35) {
    // A teleport is a change of location; never sweep across everyone in between.
    const ref = frac<.5?p:q;
    return {...ref,alpha:Math.abs(frac-.5)*2,stale:false};
  }
  return {...p,x:p.x+(q.x-p.x)*frac,y:p.y+(q.y-p.y)*frac,alpha:1,stale:false};
}
