const categories = ['暗影炸弹', '幽灵', '永恒夜幕', '毒球', '毒液爆裂', '断头斧', '打断', '地面水池'];
const spellLabels = new Map([
  [1287722,'灵魂抹除'], [1299838,'毒液爆裂'], [1282408,'凝聚毒液'], [1286837,'灵魂束缚'],
  [1310883,'暗影炸弹'], [1283290,'毒池'], [1298591,'亵渎毒池'], [1286918,'永恒夜幕'],
]);
const targetKey = e => `${e.targetID}:${e.targetInstance ?? 0}`;
const sourceKey = e => `${e.sourceID}:${e.sourceInstance ?? 0}`;

export function buildRecap(data, analysis = {}) {
  const {fight, actors, abilities} = data;
  const players = new Map(actors.filter(a => a.type.toLowerCase() === 'player').map(a =>
    [a.id,{id:a.id,name:a.name,subType:a.subType}]));
  const actorById = new Map(actors.map(a => [a.id,a]));
  const spells = new Map(abilities.map(a => [a.gameID,a.name]));
  const activePlayers = new Set(fight.friendlyPlayers ?? players.keys());
  const bossFight = fight.encounterID == null || fight.encounterID === 3429;
  const shieldIdentity = a => a?.gameID === 261521 || a?.name === 'Spiteful Soulcoiler';
  const ghostIdentity = a => a?.gameID === 261218 || a?.name === 'Manifestation of Dread';
  const isBoss = a => a?.gameID === 259854 || /^(hex lord )?malacrass$/i.test(a?.name ?? '');
  const clock = ms => (ms - fight.startTime) / 1000;
  const timeline = data.events.filter(e => e.timestamp >= fight.startTime && e.timestamp <= fight.endTime &&
    (e.fight == null || Number(e.fight) === fight.id)).sort((a,b) => a.timestamp-b.timestamp);
  const problems = new Map(), outcomes = [], clear = [], unknown = new Set(categories);
  let firstDeath = null;
  function row(t, category, label, ids, result, severity = 'info') {
    return {t,category,label,players:[...new Set(ids)].filter(id=>activePlayers.has(id)&&players.has(id)).map(id=>players.get(id)),result,severity};
  }
  function issue(item) {
    if (!problems.has(item.category) || problems.get(item.category).t > item.t) problems.set(item.category,item);
    unknown.delete(item.category);
    outcomes.push(item);
  }
  function passed(category,message) {
    if (!problems.has(category)) {clear.push(message);unknown.delete(category);}
  }
  const bombs=[], shields=new Map(), nights=[], wails=[], ghostTargets=new Map();
  let currentBomb=null, currentNight=null;
  let lastPossessionCast=-Infinity;
  const seenGhostContacts=new Set();
  const stackByPlayer=new Map();
  for(const e of timeline) {
    const {type,sourceID,targetID,timestamp:ts,abilityGameID:id}=e;
    const t=clock(ts), name=spells.get(id) ?? e.ability?.name, src=actorById.get(sourceID), dst=actorById.get(targetID);
    if(type==='death' && !firstDeath && activePlayers.has(targetID) && players.has(targetID)) {
      const killing=spellLabels.get(e.killingAbilityGameID) ?? spells.get(e.killingAbilityGameID);
      firstDeath=row(t,'死亡','首次死亡',[targetID],killing?`死于${killing}`:'日志未给出致死技能','danger');
    }
    if (!bossFight) continue;
    if(id===1315202 && type==='applybuff' && shieldIdentity(dst||src))
      issue(row(t,'打断','被怨恨吞噬',[],'缠魂者能量已满，接下来的恐惧哀嚎无法打断','danger'));
    if(type==='death'&&activePlayers.has(targetID)&&players.has(targetID)){
      const killing=e.killingAbilityGameID;
      if(killing===1299838 || killing===1282408) {
        const category=killing===1299838?'毒液爆裂':'毒球';
        const item=row(t,category,`${spellLabels.get(killing)}致死`,[targetID],
          '死亡事件已确认致死技能，携带者责任待核对','danger');
        issue(item);
      }
    }
    if ((id===1309105 || name==='Spirit Shield') && shieldIdentity(dst||src)) {
      const key=targetKey(e);
      if(type==='applybuff'&&!shields.get(key)?.active)shields.set(key,{start:t,active:true,layers:2});
      const shield=shields.get(key);
      if(shield && type==='removebuffstack') shield.layers=e.stack;
      if(shield && type==='removebuff'){shield.active=false;shield.end=t;}
    }
    if(type==='applydebuff' && (id===1310881 || name==='Gloombomb') && players.has(targetID)){
      if(!currentBomb || t-currentBomb.start>1) {
        currentBomb={start:t,marks:new Set(),hits:new Map(),shields:[...shields].filter(([,s])=>s.active).map(([,s])=>s)};
        bombs.push(currentBomb);
      }
      currentBomb.marks.add(targetID);
    }
    if(currentBomb && t-currentBomb.start>=0 && t-currentBomb.start<7 && type==='damage' &&
      (id===1310883 || name==='Gloombomb') && players.has(targetID) && (e.amount>0 || e.absorbed>0)) {
      currentBomb.hits.set(targetID,(currentBomb.hits.get(targetID)||0)+1);
      currentBomb.impact=Math.min(currentBomb.impact??Infinity,t);
    }
    if(isBoss(src) && (id===1286918 || name==='Eternal Nightfall')) {
      if(type==='begincast') {
        currentNight={start:t,src:sourceID};
        nights.push(currentNight);
      } else if(type==='cast' && currentNight?.src===sourceID && currentNight.end==null) {
        currentNight.end=t; currentNight.completed=true;
      }
    }
    if(isBoss(dst) && (id===1286912 || name==='Veil of Twilight') && type==='removebuff' &&
      currentNight?.src===targetID && currentNight.end==null)currentNight.shieldOff=t;
    if(currentNight?.src===targetID && type==='interrupt' && (e.extraAbilityGameID===1286918 || spells.get(e.extraAbilityGameID)==='Eternal Nightfall') && currentNight.end==null) {
      currentNight.end=t;currentNight.kicker=sourceID;
    }
    if(shieldIdentity(src) && (id===1286399 || name==='Wail of Terror') && type==='begincast')
      wails.push({start:t,unit:sourceKey(e),spell:id});
    if(shieldIdentity(dst)&&type==='interrupt'&&(e.extraAbilityGameID===1286399||spells.get(e.extraAbilityGameID)==='Wail of Terror')){
      const w=wails.findLast(w=>w.unit===targetKey(e)&&w.spell===e.extraAbilityGameID && w.end==null && t-w.start<20);
      if(w){w.end=t;w.kicker=sourceID;}
    }
    if(shieldIdentity(src)&&type==='cast'&&id===1286399) {
      const w=wails.findLast(w=>w.unit===sourceKey(e)&&w.spell===id&&w.end==null&&t-w.start<20);
      if(w){w.end=t;w.completed=true;}
    }
    if(id===1285643&&type==='cast'&&isBoss(src))lastPossessionCast=t;
    if(ghostIdentity(src)&& (id===1285911||name==='Unnerving Fixation') && players.has(targetID)) {
      if(type==='applydebuff')ghostTargets.set(sourceKey(e),{targetID,t});
      if(type==='removedebuff'){
        const active=ghostTargets.get(sourceKey(e));
        if(active?.targetID===targetID)active.end=t;
      }
    }
    if(name==='Dreadmarch'&&type==='applydebuff'&&players.has(targetID)){
      const direct=ghostIdentity(src);
      const matching=[...ghostTargets.entries()].filter(([,g])=>g.targetID===targetID&&g.t<t&&
        (g.end==null||Math.abs(g.end-t)<.25)&&t-g.t<=90);
      // Environment also applies the normal possession wave just after the boss cast.
      if(direct || (src?.gameID===0&&t-lastPossessionCast>3&&matching.length===1)){
        const tracked=direct?ghostTargets.get(sourceKey(e)):matching[0][1];
        const key=direct?sourceKey(e):matching[0][0];
        if(!seenGhostContacts.has(key)){
          seenGhostContacts.add(key);
          const from=tracked?.targetID===targetID?`，此前被凝视 ${Math.round(t-tracked.t)} 秒`:'';
          issue(row(t,'幽灵',direct?'幽灵追上':'疑似被幽灵追上',[targetID],`受到恐惧行军${from}`,direct?'danger':'warn'));
        }
      }
    }
    if((id===1299838 || name==='Venom Rupture') && players.has(targetID)) {
      const previous=stackByPlayer.get(targetID);
      if(type==='applydebuff')stackByPlayer.set(targetID,1);
      if(type==='removedebuff')stackByPlayer.delete(targetID);
      if(type==='applydebuffstack'&&Number.isFinite(e.stack)){
        if(previous!=null && e.stack-previous>=20&&!problems.has('毒液爆裂'))
          issue(row(t,'毒液爆裂','爆裂层数激增',[],`毒液爆裂一次增加 ${e.stack-previous} 层`,'danger'));
        stackByPlayer.set(targetID,e.stack);
      }
    }
  }
  for(const b of bombs) {
    if(b.impact==null)continue;
    const splash=[...b.hits].filter(([id,n])=>!b.marks.has(id)||n>1).map(([id])=>id);
    const dropped=b.shields.filter(s=>s.end>=b.impact-.6&&s.end<=b.impact+.6).length;
    const shieldHeld=b.shields.filter(s=>Number.isFinite(s.end)&&s.end>b.impact+1);
    let result=b.shields.length?`护盾击破 ${dropped}/${b.shields.length}`:`记录到 ${b.hits.size} 人承伤`;
    if(splash.length)result+=`，额外波及 ${splash.map(id=>players.get(id).name).join('、')}`;
    if(shieldHeld.length)result+=`，${shieldHeld.length} 个护盾在爆炸后仍然存在`;
    if(b.shields.length && !dropped&&!shieldHeld.length)result=`护盾后续记录不完整${splash.length?'，炸弹波及队友':''}`;
    const item=row(b.impact,'暗影炸弹','幽暗炸弹',b.marks,result,
      splash.length||shieldHeld.length?'warn':(b.shields.length===dropped?'good':'info'));
    if(splash.length||shieldHeld.length)issue(item);else outcomes.push(item);
  }
  if(bombs.length&&bombs.every(b=>b.impact!=null&&b.hits.size===b.marks.size&&[...b.marks].every(id=>b.hits.get(id)===1)&&
    b.shields.every(s=>s.end>=b.impact-.6&&s.end<=b.impact+.6)))
    passed('暗影炸弹',`暗影炸弹 ${bombs.length} 轮均只命中点名者`);
  for(const n of nights){
    if(n.end==null)continue;
    if(n.completed)issue(row(n.end,'永恒夜幕','永恒夜幕',[],'首领完成施法','danger'));
    else outcomes.push(row(n.end,'永恒夜幕','永恒夜幕',[n.kicker],n.shieldOff!=null?'护盾已破，成功打断':'成功打断','good'));
  }
  if(nights.length&&nights.every(n=>n.kicker!=null))passed('永恒夜幕',`永恒夜幕 ${nights.length} 次均被打断`);
  for(const w of wails)if(w.completed)issue(row(w.end,'打断','恐惧哀嚎',[],'施法完成，未打断','warn'));
  if(wails.length&&wails.every(w=>w.kicker!=null))passed('打断',`恐惧哀嚎 ${wails.length} 次均被打断`);
  const firstPositive=new Map();
  const findingRules={
    'orb-contact':['毒球','携带紫球触发爆裂（推算）'], execute:['断头斧','触发处决'], 'widow-kiss':['断头斧','寡妇之吻命中'],
    resonance:['幽灵','幽灵共鸣'], 'orb-loose':['毒球','疑似遗漏紫球'], 'bomb-splash':['暗影炸弹','炸弹波及队友'],
  };
  for(const f of analysis.findings??[]){
    const rule=findingRules[f.rule];if(!rule||firstPositive.has(f.rule)||!bossFight)continue;
    firstPositive.set(f.rule,f);
    issue(row(f.t,rule[0],rule[1],f.actorId==null?[]:[f.actorId],f.detail,f.severity));
  }
  if(!bossFight)unknown.clear();
  return {firstDeath,issues:[...problems.values()].sort((a,b)=>a.t-b.t),
    clear:clear.filter(text=>![...problems.keys()].some(key=>text.startsWith(key))),
    unknown:[...unknown],outcomes:outcomes.sort((a,b)=>a.t-b.t)};
}
