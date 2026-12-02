import {sourceResources,targetResources} from './resources.mjs';
import {groundOrbPositions} from './ground-orbs.mjs';
const green = 'volatile venom', purple = 'mutagenic venom';
const color = skill => skill === purple ? '紫球' : '绿球';
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const sameFloor = (a, b) => a.floor == null || b.floor == null || a.floor === b.floor;

function insideCone(origin, aim, drop, range) {
  if (!origin || !aim || !sameFloor(origin, aim) || !sameFloor(origin, drop) ||
      !sameFloor(aim, drop) || distance(origin, aim) < 3) return 'unknown';
  const r = distance(origin, drop);
  if (r > range + 2) return 'outside';
  if (r < 2) return 'unknown';
  const dx = aim.x - origin.x, dy = aim.y - origin.y;
  const projection = ((drop.x - origin.x) * dx + (drop.y - origin.y) * dy) / (r * Math.hypot(dx, dy));
  const angle = Math.acos(Math.max(-1, Math.min(1, projection)));
  const edge = Math.sin(33 * Math.PI / 180 - angle) * r;
  if (angle > Math.PI / 2 || edge < -2) return 'outside';
  return edge > 2 && r < range - 2 ? 'inside' : 'unknown';
}

/** Geometry only associates fresh positions with reported mechanics. */
export function analyzeOrbPositions({ data, events, spellName, players, kind, name, note }) {
  const units = Number(data.coordinateUnitsPerYard ?? (data.synthetic ? 1 : 100));
  if (!Number.isFinite(units) || units <= 0) return [];
  const observed=groundOrbPositions(data,events,name,note);
  if(observed)return observed;
  const records = [];
  const relative = ts => (ts - (data.fight?.startTime ?? 0)) / 1000;
  const fightEnd = relative(data.fight?.endTime ?? events.at(-1)?.timestamp ?? 0);
  function close(o, ts, reason = 'uncertain') {
    o.record.end = relative(ts);
    o.record.reason = reason;
    return false;
  }
  const deathTimes = new Map(), dead = new Set(), carrier = new Map(), positions = new Map();
  for (const e of events) if (e.type === 'death') {
    const id = Number(e.targetID);
    if (!deathTimes.has(id)) deathTimes.set(id, []);
    deathTimes.get(id).push(e.timestamp);
  }
  function record(id, p, e) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        (!data.synthetic && p.x === 0 && p.y === 0)) return;
    positions.set(id, { x: p.x / units, y: p.y / units, t: e.timestamp,
      floor: p.mapID ?? p.mapId ?? e.mapID ?? e.mapId });
  }
  function fresh(id, t) {
    const p = positions.get(id);
    return p && t - p.t <= 800 ? p : undefined;
  }
  let pending = [];
  function pickup(s, point, ts, target) {
    if (!point) { pending = pending.filter(o => (o.s !== s && s !== purple) || close(o, ts)); return; }
    const nearby = pending.filter(o => o.s === s && sameFloor(o, point) && distance(o, point) <= 2);
    if (nearby.length === 1) note('orb-raised', ts, 'orbs', `${name(target)} 疑似接起${color(s)}`,
      `拾取位置距上次落点约 ${distance(nearby[0], point).toFixed(1)} 码。`, 'info', target);
    pending = pending.filter(o => {
      if (!sameFloor(o, point)) return true;
      // Nearby purple carries can detonate other orbs. Leaving a margin covers
      // both the six-yard and eight-yard versions of that mechanic.
      if (distance(o, point) > (s === purple ? 10 : 4) || (s !== purple && o.s !== s)) return true;
      return close(o, ts, nearby.length === 1 && nearby[0] === o ? 'likely-pickup' : 'uncertain');
    });
  }
  for (const e of events) {
    const ts = e.timestamp, type = e.type, src = Number(e.sourceID), dst = Number(e.targetID);
    const s = spellName(e).toLowerCase();
    record(src, sourceResources(e), e);
    record(dst, targetResources(e), e);
    if (type === 'death') {
      dead.add(dst); carrier.delete(dst);
      pending = pending.filter(o => o.owner !== dst || close(o, ts));
      if (kind.get(dst) === 'orb') {
        const p = fresh(dst, ts);
        pending = pending.filter(o => (p && (!sameFloor(o, p) || distance(o, p) > 4)) || close(o, ts));
      }
    }
    if (type === 'resurrect') dead.delete(dst);
    if (players.has(dst) && (s === green || s === purple)) {
      const p = fresh(dst, ts);
      if (type === 'applydebuff' || type === 'applybuff') {
        pickup(s, p, ts, dst);
        carrier.set(dst, { ts, s });
      }
      if (type === 'removedebuff' || type === 'removebuff') {
        const start = carrier.get(dst);
        const deathNear = deathTimes.get(dst)?.some(t => Math.abs(ts - t) <= 500);
        if (start?.s === s && p && !dead.has(dst) && !deathNear && ts - start.ts >= 4250 && ts - start.ts <= 5750) {
          const record = { t: relative(ts), end: fightEnd, x: p.x * units, y: p.y * units,
            color: s === purple ? 'purple' : 'green', actorId: dst, reason: 'fight-end' };
          records.push(record);
          pending.push({ ...p, owner: dst, s, missed: false, record });
        }
        carrier.delete(dst);
      }
    }
    if ((s === 'sever' || s === 'blighted sever') && type === 'cast' && !players.has(src)) {
      const origin = fresh(src, ts), aim = players.has(dst) ? fresh(dst, ts) : undefined;
      pending = pending.filter(o => {
        const result = insideCone(origin, aim, o, s === 'sever' ? 35 : 45);
        if (result === 'inside') note('orb-likely-cleared', ts, 'orbs', `顺劈可能清除了${color(o.s)}`,
          `${name(o.owner)} 的估计落点在锥形内，距施法者约 ${distance(origin, o).toFixed(1)} 码。`, 'info');
        if (result === 'outside') o.missed = true;
        return result === 'outside' || close(o, ts, result === 'inside' ? 'likely-clear' : 'uncertain');
      });
    }
    if (s === 'toxic deluge' && type === 'cast') {
      for (const o of pending) if (o.s === purple && o.missed)
        note('orb-loose', ts, 'orbs', '倾泻时可能仍有紫球在场',
          `${name(o.owner)} 的估计落点在已观测顺劈范围外，随后迎来下一轮倾泻。请结合爆裂记录复核。`, 'warn');
      for (const o of pending) close(o, ts, 'deluge');
      pending = [];
    }
    if (s === 'soulbinding' && type === 'cast') {
      for (const o of pending) close(o, ts);
      pending = [];
    }
  }
  return records;
}
