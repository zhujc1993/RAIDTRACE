import { analyzeOrbPositions } from './spatial.mjs';

// Combat-log IDs for The Coiled Altar. See RULES.md for provenance and evidence limits.
const ids = new Map();
for (const [name, values] of [
  ['Guillotine', [1283489, 1283485]], ['Grim Guillotine', [1299266]],
  ['Guillotined', [1307425]], ['Grim Guillotined', [1307652]],
  ['Gloombomb', [1286895, 1310881]], ['Gravebound', [1286837]],
  ['Dreadmarch', [1289900, 1297435, 1297445]], ['Unnerving Fixation', [1285911]],
  ['Malevolent Resonance', [1310744]], ['Toxic Deluge', [1299960]],
  ['Volatile Venom', [1282419]], ['Mutagenic Venom', [1310498]],
  ['Sever', [1299680, 1301690]], ['Blighted Sever', [1307279, 1307403]],
  ['Soul Sever', [1286573, 1307959]], ['Venom Rupture', [1299838]],
  ['Noxious Ground', [1283290]], ['Defiled Ground', [1298591]],
  ['Defilement of the Coiled Altar', [1298381, 1298594]],
  ['Fangs of the Coiled Altar', [1282487]], ['Eternal Nightfall', [1286918]],
  ['Spiritcackle', [1286441]], ['Venomfang', [1282281]], ['Axegrinder', [1283832]],
]) for (const id of values) ids.set(id, name);

const names = {
  axe: '断头斧', bomb: '暗影炸弹', ghosts: '恐惧幽灵', orbs: '毒球与顺劈',
  pools: '地面毒池', phase: '阶段', death: '死亡', cast: '施法', nightfall: '永恒夜幕',
};
function norm(s) { return String(s ?? '').toLowerCase().replace(/[’‘]/g, "'").trim(); }
function actorKind(actor) {
  const n = norm(actor?.name);
  if (actor?.gameID === 257911 || n === "zul'jan") return 'zuljan';
  if (actor?.gameID === 259854 || /^(hex lord )?malacrass$/.test(n)) return 'malacrass';
  if (n === 'manifestation of dread') return 'ghost';
  if (n === 'coalesced venom' || n === 'virulent mutation') return 'orb';
  return '';
}
function isBoss(kind) { return kind === 'zuljan' || kind === 'malacrass'; }
const separators = new Intl.NumberFormat('zh-CN');
const encounterTerms = new Map(Object.entries({
  "Zul'jan":'祖尔詹', 'Hex Lord Malacrass':'妖术领主玛拉卡斯', 'Noxious Ground':'毒池',
  'Defiled Ground':'亵渎毒池', 'Blighted Sever':'枯萎撕裂', 'Soul Sever':'灵魂撕裂', Sever:'撕裂',
  'Eternal Nightfall':'永恒夜幕', 'Spirit Erasure':'灵魂抹除', 'Fangs of the Coiled Altar':'祭坛之牙',
  Gloombomb:'幽暗炸弹', 'Toxic Deluge':'毒液倾泻', 'Venom Rupture':'毒液爆裂', 'Volatile Venom':'挥发毒液',
  'Mutagenic Venom':'变异毒液', 'Grim Guillotined':'残酷斩首减益', Guillotined:'斩首减益',
  'Grim Guillotine':'残酷处斩', Guillotine:'处斩', 'Dread Bolt':'恐惧箭', Gravebound:'灵魂束缚',
  'Gravebound Tether':'灵魂束缚', Soulbinding:'灵魂联结', 'Soul Fragment':'灵魂碎片',
  'Veil of Twilight':'暮光护盾', 'Spirit Shield':'灵魂护盾', Dreadmarch:'恐惧行军',
  'Spiteful Soulcoiler':'怨毒缠魂者', 'Unnerving Fixation':'幽灵凝视'
}));
const termPattern = new RegExp(`\\b(?:${[...encounterTerms.keys()].sort((a,b)=>b.length-a.length).join('|')})\\b`,'g');
const localize = text => text.replace(termPattern,term=>encounterTerms.get(term));
const display = n => separators.format(n);

export function analyze(data = {}) {
  const { fight = {}, actors = [], abilities = [], events = [] } = data;
  const start = Number(fight.startTime ?? 0);
  const end = Number(fight.endTime ?? Infinity);
  const roster = new Map(actors.map(actor => [Number(actor.id), actor]));
  const ability = new Map(abilities.map(a => [Number(a.gameID ?? a.guid ?? a.id), a.name]));
  function spellName(e) {
    const sid = Number(e.abilityGameID ?? e.ability?.guid ?? e.ability?.gameID);
    return ids.get(sid) ?? ability.get(sid) ?? e.ability?.name ?? (sid > 0 ? `技能 #${sid}` : '未知技能');
  }
  const kind = new Map(actors.map(a => [Number(a.id), actorKind(a)]));
  const players = new Set(actors.filter(a => norm(a.type) === 'player').map(a => Number(a.id)));
  const name = id => roster.get(id)?.name || `单位 #${id}`;
  const findings = [], stats = new Map();
  function member(id) {
    if (!players.has(id)) return;
    if (!stats.has(id)) stats.set(id, { id, name: name(id), deaths: 0, damageTaken: 0, damageDone: 0 });
    return stats.get(id);
  }
  for (const id of fight.friendlyPlayers || []) member(Number(id));
  function note(rule, ts, category, label, detail, severity = 'info', actorId) {
    const row = { rule, t: (ts - start) / 1000, category: names[category], label:localize(label), detail:localize(detail), severity };
    if (players.has(actorId)) row.actorId = actorId;
    findings.push(row);
  }
  // Damage on many targets is often delivered in one batch. Group by distinct targets
  // and source, using the first timestamp as the anchor so separate waves stay separate.
  const groups = new Map();
  function wave(key, ts, target, emit, span = 600) {
    let group = groups.get(key);
    if (group && ts - group.first > span) { group.emit(group); group = undefined; }
    if (!group) {
      group = { first: ts, targets: new Set(), emit };
      groups.set(key, group);
    }
    if (target != null) group.targets.add(target);
  }
  const pooled = new Map();
  function axeImpact(ts, target) {
    wave('axe-impact', ts, target, g => {
      const mode = Number(fight.difficulty);
      const context = mode === 5 ? '史诗通常需要至少 5 人分摊。' : mode === 4 ? '英雄团通常安排多人分摊。' : '';
      note('axe-impact', g.first, 'axe', '断头斧落地',
        `日志中有 ${g.targets.size} 名不同玩家出现承伤、吸收或分摊减益记录：${[...g.targets].map(name).join('、')}。${context}处决另按实际技能事件记录。`);
    }, 1000);
  }
  function finishPool(p) {
    note('pool', p.first, 'pools', `${name(p.target)} 受到${p.label}伤害`,
      `日志记录 ${p.hits} 次伤害，合计 ${display(p.amount)}。首末记录间隔 ${(p.last - p.first) / 1000} 秒。`, 'warn', p.target);
  }
  const marked = new Map(), soaked = new Map(), bound = new Set(), carriers = new Map();
  const ghostTargets = new Map(), dead = new Set(), lastDamage = new Map(), firstPhases = new Set();
  const firstBossDeaths = new Map(), lethalSevers = new Map();
  function phase(key, ts, label, detail) {
    if (firstPhases.has(key)) return;
    firstPhases.add(key);
    note(key, ts, 'phase', label, detail);
  }
  const sorted = events.filter(e => e && Number.isFinite(e.timestamp) &&
    e.timestamp >= start && e.timestamp <= end && (e.fight == null || fight.id == null || Number(e.fight) === Number(fight.id)))
    .sort((a, b) => a.timestamp - b.timestamp);
  for (const e of sorted) {
    const ts = e.timestamp, type = norm(e.type), src = Number(e.sourceID), dst = Number(e.targetID);
    const sid = Number(e.abilityGameID ?? e.ability?.guid ?? e.ability?.gameID);
    const skill = spellName(e);
    const s = norm(skill), sk = kind.get(src), tk = kind.get(dst);
    const source = member(src), target = member(dst);
    const sourceUnit = `${src}:${e.sourceInstance ?? 0}`, targetUnit = `${dst}:${e.targetInstance ?? 0}`;
    const apply = type === 'applydebuff' || type === 'applybuff';
    const refresh = type === 'refreshdebuff' || type === 'refreshbuff';
    const remove = type === 'removedebuff' || type === 'removebuff';
    const cast = type === 'cast', hit = type === 'damage';
    const amount = Number.isFinite(e.amount) ? Math.max(0, e.amount) : 0;
    const hurt = hit && (amount > 0 || Number(e.absorbed) > 0);
    const npc = roster.has(src) && !source && norm(roster.get(src).type) === 'npc';
    const sever = ['sever', 'blighted sever', 'soul sever'].includes(s);
    let lethalSever;
    if (tk === 'ghost' || tk === 'orb') {
      if (hit) {
        if (sever && Number.isFinite(e.overkill) && e.overkill > 0)
          lethalSevers.set(targetUnit, { ts, s, skill });
        else lethalSevers.delete(targetUnit);
      } else if (type === 'death') {
        const prev = lethalSevers.get(targetUnit);
        if (!(sid > 0) && prev && ts - prev.ts <= 1000) lethalSever = prev;
        lethalSevers.delete(targetUnit);
      }
    }
    if (hit) {
      if (target) target.damageTaken += amount;
      if (source) source.damageDone += amount;
      if (target && amount > 0) lastDamage.set(dst, { ts, skill, amount });
    }
    if (type === 'resurrect') { dead.delete(dst); lastDamage.delete(dst); }
    // A player can combat-res without a resurrect row in a filtered export.
    if (source && cast && dead.has(src)) { dead.delete(src); lastDamage.delete(src); }
    if (type === 'death' && target && !dead.has(dst)) {
      dead.add(dst);
      target.deaths++;
      const last = lastDamage.get(dst);
      let detail = `${name(dst)} 的死亡记录。`;
      if (Number(e.killingAbilityGameID) > 0) {
        detail += `日志记录的致死技能为 ${spellName({abilityGameID:e.killingAbilityGameID})}。`;
      }
      if (last && ts - last.ts <= 4000)
        detail += `最近一次受伤为 ${last.skill}（${display(last.amount)}），距死亡 ${(ts - last.ts) / 1000} 秒。`;
      if (bound.has(dst)) detail += '死亡时仍记录有灵魂束缚。';
      note('death', ts, 'death', `${name(dst)} 死亡`, detail, 'danger', dst);
      bound.delete(dst); soaked.delete(dst); marked.delete(dst); carriers.delete(dst); lastDamage.delete(dst);
    }

    if (s === 'soulbinding' && (cast || type === 'begincast' || apply))
      phase('phase-intermission', ts, '转阶段：灵魂联结', `日志首次记录到 ${skill}。`);
    if (['blighted sever', 'defilement of the coiled altar', 'grim guillotine', 'defiled ground'].includes(s) &&
        (cast || type === 'begincast' || apply || hurt))
      phase('phase-final', ts, '终局阶段首次可见', `首条终局技能证据为 ${skill}。`);
    if (sk === 'malacrass' && cast && !firstPhases.has('phase-final') && !firstPhases.has('phase-intermission'))
      phase('phase-malacrass', ts, '首次观察到玛拉卡斯施法', `日志记录 ${name(src)} 施放 ${skill}。`);
    if (s === 'soulbound' && (apply || cast)) {
      phase('phase-final', ts, '终局阶段首次可见', `首条终局技能证据为 ${skill}。`);
      note('soulbound', ts, 'phase', '灵魂羁绊', `${name(dst || src)} 获得或施放 ${skill}。`, 'warn');
    }
    if (type === 'death' && isBoss(tk) && firstPhases.has('phase-final') && !firstBossDeaths.has(tk)) {
      firstBossDeaths.set(tk, ts);
      note('boss-death', ts, 'phase', `${name(dst)} 倒下`, '终局阶段出现首领死亡记录。');
      if (firstBossDeaths.size === 2) {
        const gap = (ts - Math.min(...firstBossDeaths.values())) / 1000;
        note('boss-gap', ts, 'phase', '两位首领均已倒下', `两次首领死亡记录相隔 ${gap} 秒。`, 'good');
      }
    }

    if (s === 'guillotine' || s === 'grim guillotine') {
      if (apply && target) note('axe-mark', ts, 'axe', `${name(dst)} 被断头斧点名`, `获得 ${skill} 标记。`, 'info', dst);
      if (cast && !source) note('axe-cast', ts, 'axe', '断头斧施放', `${name(src)} 施放 ${skill}。`);
      if (npc && hurt && target) axeImpact(ts, dst);
    }
    if ((s === 'guillotined' || s === 'grim guillotined') && target) {
      if (remove) soaked.delete(dst);
      if (apply || refresh || type === 'applydebuffstack') {
        axeImpact(ts, dst);
        const prev = soaked.get(dst);
        // An aura refresh on a subsequent axe is evidence of overlap; use a
        // conservative lifetime cap when an export omits removal events.
        if (prev && ts - prev.ts > 3000 && ts - prev.ts < prev.cap) {
          note('repeat-soak', ts, 'axe', `${name(dst)} 再次承受断头斧`, `上次记录距今 ${(ts - prev.ts) / 1000} 秒，其间未记录到分摊效果移除。`, 'warn', dst);
        }
        if (!prev || ts - prev.ts > 3000) {
          soaked.set(dst, { ts, cap: s === 'grim guillotined' ? (Number(fight.difficulty) === 4 ? 180000 : 120000) : 100000 });
          note('axe-soak', ts, 'axe', `${name(dst)} 获得分摊效果`, `记录到 ${skill}。`, 'info', dst);
        }
      }
    }
    if (['execute', 'execution', 'grim execute'].includes(s) && npc && hurt && target)
      wave(`axe:${src}`, ts, dst, group => note('execute', group.first, 'axe', '断头斧触发处决', `记录到对 ${group.targets.size} 名玩家造成处决伤害。`, 'danger'));
    if (s === "widow's kiss" && hurt && target)
      wave(`kiss:${src}`, ts, dst, g => note('widow-kiss', g.first, 'axe', '寡妇之吻命中', `受击者：${[...g.targets].map(name).join('、')}。`, 'warn'));

    if (s === 'gloombomb') {
      if (apply && target) {
        marked.set(dst, ts);
        note('bomb-mark', ts, 'bomb', `${name(dst)} 被炸弹点名`, `获得 ${skill} 标记。`, 'info', dst);
      }
      if (hurt && target && source && marked.has(src) && ts - marked.get(src) <= 7000 && dst !== src) {
        wave(`splash:${src}`, ts, dst, g => note('bomb-splash', g.first, 'bomb', `${name(src)} 的炸弹波及队友`,
          `伤害来源指向标记者 ${name(src)}，命中 ${[...g.targets].map(name).join('、')}。`, 'warn', src));
      } else if (hurt && target && !source) {
        wave(`bomb:${src}`, ts, dst, g => note('bomb-hit', g.first, 'bomb', '暗影炸弹命中', `日志记录 ${g.targets.size} 名玩家受击，来源为 ${name(src)}。`));
      }
      if (cast && !source) note('bomb-cast', ts, 'bomb', '暗影炸弹施放', `${name(src)} 施放 ${skill}。`);
    }
    if (s === 'gravebound' && target) {
      if (apply || refresh) {
        bound.add(dst);
        note('gravebound', ts, 'bomb', `${name(dst)} 受到灵魂束缚`, `获得或刷新 ${skill}。`, 'info', dst);
      }
      if (remove) bound.delete(dst);
      if (type === 'removedebuffstack' && Number.isFinite(e.stack))
        note('gravebound-stack', ts, 'bomb', `${name(dst)} 的灵魂束缚层数下降`, `日志剩余 ${e.stack} 层。`, 'info', dst);
    }
    if (s === 'spirit shield' && (remove || type === 'removebuffstack'))
      note('shield', ts, 'bomb', `${name(dst)} 的灵魂护盾减弱`, remove ? '日志记录护盾移除。' : `日志记录护盾下降${Number.isFinite(e.stack) ? `至 ${e.stack} 层` : '一层'}。`);

    if (s === 'unnerving fixation' && target && !source) {
      if (apply || refresh) {
        ghostTargets.set(sourceUnit, dst);
        note('fixation', ts, 'ghosts', `${name(dst)} 被凝视`, `凝视来源为 ${name(src)}。`, 'info', dst);
      } else if (remove && ghostTargets.get(sourceUnit) === dst) ghostTargets.delete(sourceUnit);
    }
    if (s === 'dreadmarch') {
      if (cast && !source) note('dread-cast', ts, 'ghosts', '恐惧行军施放', `${name(src)} 施放 ${skill}。`);
      if (apply && target) {
        const ghost = sk === 'ghost';
        note(ghost ? 'ghost-contact' : 'dread-aura', ts, 'ghosts', ghost ? `幽灵触及 ${name(dst)}` : `${name(dst)} 受到恐惧行军`,
          `日志记录 ${name(src)} 对 ${name(dst)} 施加 ${skill}。`, ghost ? 'warn' : 'info', dst);
      }
    }
    if (s === 'malevolent resonance' && (apply || hurt || cast))
      wave('resonance', ts, target?.id, g => note('resonance', g.first, 'ghosts', '幽灵触发恶意共鸣', `日志记录恶意共鸣${g.targets.size ? `，涉及 ${g.targets.size} 名玩家` : ''}。`, 'warn'));
    if ((s === 'soul sever' || lethalSever?.s === 'soul sever') && tk === 'ghost' && (hurt || type === 'death')) {
      const fixated = ghostTargets.get(targetUnit);
      note('ghost-sever', ts, 'ghosts', type === 'death' ? '灵魂顺劈清除幽灵' : '灵魂顺劈命中幽灵',
        `${name(dst)}${fixated == null ? '' : `，当前凝视 ${name(fixated)}`}。`);
    }
    if (type === 'death' && tk === 'ghost') ghostTargets.delete(targetUnit);

    if ((s === 'volatile venom' || s === 'mutagenic venom') && target) {
      const color = s === 'volatile venom' ? '绿色毒球' : '紫色毒球';
      if (apply) {
        carriers.set(dst, { ts, s });
        note('carrier-start', ts, 'orbs', `${name(dst)} 携带${color}`, `获得 ${skill}。`, 'info', dst);
      }
      if (remove) {
        const prev = carriers.get(dst);
        note('carrier-end', ts, 'orbs', `${name(dst)} 结束携带${color}`, `日志记录携带效果移除。${prev?.s === s ? `本次持续 ${(ts - prev.ts) / 1000} 秒。` : ''}`, 'info', dst);
        carriers.delete(dst);
      }
    }
    if (sever || lethalSever) {
      if (cast && !source) note('sever-cast', ts, s === 'soul sever' ? 'ghosts' : 'orbs', `${skill} 施放`,
        `${name(src)} 完成施法${target ? `，目标为 ${name(dst)}` : ''}。`, 'info', target?.id);
      if (tk === 'orb' && (hurt || type === 'death')) note(type === 'death' ? 'globule-cleared' : 'globule-hit', ts, 'orbs',
        type === 'death' ? '顺劈清除毒球' : '顺劈命中毒球', `${lethalSever?.skill ?? skill} 的目标为 ${name(dst)}。`);
    }
    if (s === 'venom rupture' && (apply || type === 'applydebuffstack' || (hurt && !e.tick)) && target)
      wave('rupture', ts, dst, g => note('rupture', g.first, 'orbs', '毒液爆裂', `日志记录 ${g.targets.size} 名玩家受到影响。`, 'warn'));
    if (s === 'toxic deluge' && cast && !source)
      note('deluge', ts, 'orbs', '毒液倾泻', `${name(src)} 完成 ${skill} 施法。`);

    if (['noxious ground', 'defiled ground'].includes(s) && target && hurt) {
      const key = `${dst}:${s}`, prev = pooled.get(key);
      if (!prev || ts - prev.last > 3000) {
        if (prev) finishPool(prev);
        pooled.set(key, { first: ts, last: ts, target: dst, label: s === 'noxious ground' ? '毒池' : '亵渎毒池', amount, hits: 1 });
      } else { prev.last = ts; prev.amount += amount; prev.hits++; }
    }
    if (type === 'begincast' && s === 'eternal nightfall' && isBoss(sk))
      note('nightfall-start', ts, 'nightfall', '永恒夜幕开始读条', `${name(src)} 开始施法。`);
    if (type === 'interrupt' && isBoss(tk) && (e.extraAbilityGameID === 1286918 || norm(ability.get(e.extraAbilityGameID)) === 'eternal nightfall'))
      note('nightfall-interrupt', ts, 'nightfall', `${name(src)} 打断永恒夜幕`, '日志记录打断成功。', 'good', src);
    if (cast && isBoss(sk) && !['melee', 'guillotine', 'grim guillotine', 'gloombomb', 'dreadmarch',
      'sever', 'soul sever', 'blighted sever', 'soulbinding', 'soulbound', 'toxic deluge', 'malevolent resonance'].includes(s))
      note('boss-cast', ts, 'cast', `${name(src)} 施放 ${skill}`, target ? `目标为 ${name(dst)}。` : '日志记录首领完成施法。');
  }
  for (const g of groups.values()) g.emit(g);
  for (const p of pooled.values()) finishPool(p);
  const spatialDrops = analyzeOrbPositions({ data, events: sorted, spellName, players, kind, name, note });
  findings.sort((a, b) => a.t - b.t);
  return { findings, stats: [...stats.values()].sort((a, b) => a.id - b.id), spatialDrops };
}
