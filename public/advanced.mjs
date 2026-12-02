import {sourceResources,targetResources} from './resources.mjs';
const known = new Map([
  [1285911, 'Unnerving Fixation'], [1283290, 'Noxious Ground'], [1298591, 'Defiled Ground'],
  [1286918, 'Eternal Nightfall'], [1283489, 'Guillotine'], [1299266, 'Grim Guillotine'],
  [1299680, 'Sever'], [1307279, 'Blighted Sever'], [1286573, 'Soul Sever'],
]);
const normalized = value => String(value ?? '').trim().toLowerCase().replaceAll('’', "'");
const pointed = (p, synthetic) => p && Number.isFinite(p.x) && Number.isFinite(p.y) &&
  (synthetic || p.x !== 0 || p.y !== 0);

export function buildOverlays(data = {}) {
  const out = { zones: [], fixations: [], shields: [], casts: [], fragments: [], bossReturns: [] };
  const { actors = [], abilities = [], fight = {} } = data;
  const roster = new Map(actors.map(a => [Number(a.id), a]));
  const spells = new Map(abilities.map(a => [Number(a.gameID ?? a.guid), a.name]));
  const start = Number(fight.startTime ?? 0), end = Number(fight.endTime ?? Infinity);
  const duration = (end - start) / 1000;
  const yard = Number(data.coordinateUnitsPerYard ?? (data.synthetic ? 1 : 100));
  const events = (data.events ?? []).filter(e => e && Number.isFinite(e.timestamp) && e.timestamp >= start && e.timestamp <= end &&
    (e.fight == null || fight.id == null || Number(e.fight) === Number(fight.id))).sort((a, b) => a.timestamp - b.timestamp);
  const castStarts = new Map(), shieldStarts = new Map(), fixationStarts = new Map();
  const zoneCache = new Map();
  const lastPosition = new Map();
  function remember(id, p, ts) {
    if (pointed(p, data.synthetic)) lastPosition.set(id, { p, ts });
  }
  let witnessedBinding = false;
  const zuljan = a => Number(a?.gameID) === 257911 || normalized(a?.name) === "zul'jan";
  const malacrass = a => Number(a?.gameID) === 259854 || /^(hex lord )?malacrass$/.test(normalized(a?.name));
  function addZone(t, p, label) {
    if (!pointed(p, data.synthetic) || !(yard > 0) || !Number.isFinite(yard)) return;
    // All samples in a footprint must lie within one yard of its observed anchor.
    // A single hit gets a brief visual pulse; distant hits never fill the gap.
    const key = `${label}:${p.mapID ?? p.mapId ?? ''}`;
    const recent = (zoneCache.get(key) ?? []).filter(z => t - z.last <= 2.5);
    let cluster = recent.find(z => Math.hypot(p.x - z.zone.x, p.y - z.zone.y) <= yard);
    if (cluster) {
      cluster.last = t;
      cluster.zone.end = Math.min(t + 0.4, duration);
      cluster.zone.radiusUnits = Math.max(cluster.zone.radiusUnits, Math.hypot(p.x - cluster.zone.x, p.y - cluster.zone.y) + yard / 2);
    } else {
      const zone = { t, end: Math.min(t + .4, duration), x: p.x, y: p.y, radiusUnits: yard / 2, name: label };
      recent.push({ zone, last: t });
      out.zones.push(zone);
    }
    zoneCache.set(key, recent);
  }
  function close(map, key, list, t) {
    const row = map.get(key);
    if (row && row.t < t) list.push({ ...row, end: t });
    map.delete(key);
  }
  for (const e of events) {
    const t = (e.timestamp - start) / 1000, src = Number(e.sourceID), dst = Number(e.targetID);
    const source = roster.get(src), target = roster.get(dst);
    const spellID = Number(e.abilityGameID ?? e.ability?.guid);
    const name = known.get(spellID) ?? spells.get(spellID) ?? e.ability?.name;
    const s = normalized(name), type = normalized(e.type);
    const srcUnit = `${src}:${e.sourceInstance ?? 0}`, dstUnit = `${dst}:${e.targetInstance ?? 0}`;
    const isPlayer = a => normalized(a?.type) === 'player';
    remember(srcUnit, sourceResources(e), e.timestamp);
    remember(dstUnit, targetResources(e), e.timestamp);
    if (type === 'death') {
      close(shieldStarts, dstUnit, out.shields, t);
      castStarts.delete(dstUnit);
      for (const [ghost, row] of fixationStarts) {
        if (ghost === dstUnit || row.targetID === dst) close(fixationStarts, ghost, out.fixations, t);
      }
    }
    if (s === 'veil of twilight' && malacrass(target)) {
      if (type === 'applybuff' || (type === 'refreshbuff' && !shieldStarts.has(dstUnit))) shieldStarts.set(dstUnit, { t, id: dst });
      if (type === 'removebuff') close(shieldStarts, dstUnit, out.shields, t);
    }
    if (s === 'unnerving fixation' && normalized(source?.type) === 'npc' && isPlayer(target)) {
      const prev = fixationStarts.get(srcUnit);
      if (type === 'applydebuff' || type === 'refreshdebuff') {
        if (prev && prev.targetID !== dst) close(fixationStarts, srcUnit, out.fixations, t);
        if (!prev || prev.targetID !== dst) fixationStarts.set(srcUnit, { t, sourceID: src, targetID: dst,
          ...(e.sourceInstance != null && { sourceInstance: e.sourceInstance }) });
      }
      if (type === 'removedebuff' && prev?.targetID === dst) close(fixationStarts, srcUnit, out.fixations, t);
    }
    if (normalized(source?.type) === 'npc' && name) {
      if (type === 'begincast') castStarts.set(srcUnit, { t, id: src, name, spellID });
      if (type === 'cast') {
        const begin = castStarts.get(srcUnit);
        if (begin && begin.spellID === spellID && begin.t < t && t - begin.t <= 90)
          out.casts.push({ t: begin.t, end: t, id: src, name });
        castStarts.delete(srcUnit);
      }
    }
    if (type === 'interrupt' && castStarts.get(dstUnit)?.spellID === Number(e.extraAbilityGameID)) {
      const begin = castStarts.get(dstUnit);
      if (begin.t < t) out.casts.push({ t: begin.t, end: t, id: dst, name: begin.name });
      castStarts.delete(dstUnit);
    }
    if (['noxious ground', 'defiled ground'].includes(s) && type === 'damage' && isPlayer(target) &&
        (e.amount > 0 || e.absorbed > 0)) {
      const last = lastPosition.get(dstUnit);
      if (last && e.timestamp - last.ts <= 400) addZone(t, last.p, name);
    }

    // Accept explicit interaction records from normalized exports and named collection
    // abilities. Gravebound stack changes alone do not identify the fragment location.
    const pickupCast = ['collect soul fragment', 'pick up soul fragment'].includes(s) && type === 'cast';
    const pickupInteraction = type === 'pickup' && normalized(target?.name) === 'soul fragment';
    if ((pickupCast || pickupInteraction) && isPlayer(source)) {
      const p = sourceResources(e) ?? (pickupInteraction && e.resourceActor == null ? e : undefined);
      if (pointed(p, data.synthetic)) out.fragments.push({ t, x: p.x, y: p.y });
    }
    if (s === 'soulbinding' && ['begincast', 'cast', 'applybuff'].includes(type) && malacrass(source)) witnessedBinding = true;
    if (s === 'soulbinding' && ['removebuff', 'removedebuff'].includes(type) && witnessedBinding &&
        Number(fight.difficulty) === 5 && !out.bossReturns.length && zuljan(target)) {
      const p = targetResources(e) ?? (e.resourceActor == null ? e : {});
      if (Number.isFinite(p.hitPoints) && Number.isFinite(p.maxHitPoints) &&
          p.hitPoints > 0 && p.hitPoints <= p.maxHitPoints)
        out.bossReturns.push({ t, pct: Math.round(p.hitPoints * 10000 / p.maxHitPoints) / 100 });
      witnessedBinding = false;
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.t - b.t);
  return out;
}
