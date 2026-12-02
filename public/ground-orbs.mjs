import { buildTracks, lastIndex } from './tracks.mjs';
import { buildSkills } from './map-skills.mjs';
import { sourceResources } from './resources.mjs';

const spawns = new Map([[1282403,'green'],[1309742,'purple'],[1310554,'purple']]);
const carriers = new Map([[1282419,'green'],[1310498,'purple']]);
const colorName = color => color === 'green' ? '绿球' : '紫球';
const separation = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

function nearbySample(tracks,id,t) {
  const points=tracks.get(id);
  if(!points?.length)return null;
  const index=lastIndex(points,t);
  const before=points[index], after=points[index+1];
  if(after && before && after.t>before.t && after.t-before.t<.65) {
    const fraction=(t-before.t)/(after.t-before.t);
    return {x:before.x+(after.x-before.x)*fraction,y:before.y+(after.y-before.y)*fraction};
  }
  const best=[before,after].filter(Boolean).sort((a,b)=>Math.abs(t-a.t)-Math.abs(t-b.t))[0];
  return best && Math.abs(best.t-t)<=.65 ? best:null;
}

/** Ground-unit casts give instance coordinates, including freshly dropped orbs. */
export function groundOrbPositions(data, events, name, note) {
  const actors=new Map(data.actors.map(a=>[a.id,a]));
  const units=data.coordinateUnitsPerYard ?? (data.synthetic?1:100);
  const offset=data.fight.startTime, end=(data.fight.endTime-offset)/1000;
  const created=new Map(), removals=[], actions=[], seenImpacts=new Set();
  let binding=false, secondPhase=false;
  const ruptures=new Map(), purpleCarries=new Map();
  for(const e of events){
    const t=(e.timestamp-offset)/1000, spell=e.abilityGameID, color=spawns.get(spell), source=actors.get(e.sourceID);
    if(!secondPhase && ((source?.gameID===257911 && sourceResources(e)?.hitPoints===1) ||
      (actors.get(e.targetID)?.gameID===257911 && (e.targetResources ?? (e.resourceActor===2 ? e:null))?.hitPoints===1))){
      secondPhase=true;actions.push({type:'reset',t});
    }
    if(color && e.type==='cast' && [268042,271982].includes(source?.gameID)){
      const p=sourceResources(e);
      if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))continue;
      const instance=`${e.sourceID}:${e.sourceInstance??0}`;
      if(created.has(instance))continue;
      const orb={t,end,x:p.x,y:p.y,color,instance,observed:true,reason:'fight-end'};
      created.set(instance,orb);actions.push({type:'spawn',t,orb});continue;
    }
    const carry=carriers.get(spell);
    if(carry && actors.get(e.targetID)?.type==='Player'){
      const a={t,id:e.targetID,color:carry};
      if(e.type==='applydebuff')actions.push({...a,type:'pickup'});
      if(e.type==='removedebuff')removals.push(a);
      if(carry==='purple' && e.type==='applydebuff')purpleCarries.set(a.id,t);
      if(carry==='purple' && e.type==='removedebuff')purpleCarries.delete(a.id);
    }
    if(spell===1299838 && e.type==='applydebuff' && actors.get(e.targetID)?.type==='Player'){
      const tick=Math.floor(t*10);
      if(!ruptures.has(tick))ruptures.set(tick,{type:'rupture',t,targets:new Set(),carriers:[...purpleCarries.keys()]});
      ruptures.get(tick).targets.add(e.targetID);
    }
    if(spell===1299960&&e.type==='cast')actions.push({type:'deluge',t});
    if(spell===1304032 && e.type==='cast' && !binding){binding=true;actions.push({type:'reset',t});}
    if(spell===1288624 && e.type==='cast' && !secondPhase){secondPhase=true;actions.push({type:'reset',t});}
    // The raid-wide Venom Rupture DoT has no orb identity or position.
    // A removed buff or periodic tick does not indicate destruction of any particular orb.
    if(e.type==='death' && [268042,271982].includes(actors.get(e.targetID)?.gameID))
      actions.push({type:'death',t,instance:`${e.targetID}:${e.targetInstance??0}`});
  }
  if(!created.size)return null;
  const model=buildTracks(data), ground=[...created.values()];
  const assigned=new Set();
  for(const removal of removals){
    const p=nearbySample(model.tracks,removal.id,removal.t);
    const candidates=ground.filter(o=>o.color===removal.color && Math.abs(o.t-removal.t)<=.2 && !assigned.has(o));
    // If several same-colour carries end in the same tick, require spatial separation.
    candidates.sort((a,b)=>p ? separation(a,p)-separation(b,p) : Math.abs(a.t-removal.t)-Math.abs(b.t-removal.t));
    const o=candidates[0];
    if(!o || candidates.length>1&&(!p||separation(o,p)>5*units||separation(candidates[1],p)-separation(o,p)<units))continue;
    o.actorId=removal.id;assigned.add(o);
  }
  for(const cone of buildSkills(data,model.actors)){
    if(cone.kind!=='cone'||cone.name==='Soul Sever')continue;
    if(seenImpacts.has(cone.hit))continue;
    seenImpacts.add(cone.hit);actions.push({type:'cone',t:cone.hit,cone});
  }
  const knownCauses=actions.filter(a=>['cone','deluge','reset'].includes(a.type));
  for(const r of ruptures.values()){
    if(r.targets.size>=3 && r.carriers.length && !knownCauses.some(a=>Math.abs(r.t-a.t)<.5))actions.push(r);
  }
  actions.sort((a,b)=>a.t-b.t);
  const active=new Set();
  function retire(o,t,reason){
    o.end=t;o.reason=reason;active.delete(o);
  }
  for(const a of actions){
    if(a.type==='spawn'){active.add(a.orb);continue;}
    if(a.type==='death'){
      const o=created.get(a.instance);
      if(active.has(o))retire(o,a.t,'logged-death');
    }else if(a.type==='pickup'){
      const p=nearbySample(model.tracks,a.id,a.t);
      if(!p)continue;
      const choices=[...active].filter(o=>o.color===a.color&&separation(o,p)<=4*units).sort((x,y)=>separation(x,p)-separation(y,p));
      if(choices.length&&(!choices[1]||separation(choices[1],p)-separation(choices[0],p)>units*.35)){
        const o=choices[0];o.pickedBy=a.id;retire(o,a.t,'likely-pickup');
        if(o.actorId)note('orb-raised',offset+a.t*1000,'orbs',`${name(a.id)} 疑似接起${colorName(o.color)}`,`拾取发生在 ${name(o.actorId)} 放下的球附近。`,'info',a.id);
      }
    }else if(a.type==='rupture'){
      // Only assign a carrier if fresh coordinates identify one plausible player.
      const candidates=a.carriers.map(id=>{
        const p=nearbySample(model.tracks,id,a.t);
        return {id,near:p?[...active].filter(o=>o.t<a.t-.15&&separation(o,p)<=6*units):[]};
      }).filter(c=>c.near.length);
      if(candidates.length===1){
        const {id,near}=candidates[0];
        for(const o of near)retire(o,a.t,'likely-contact');
        note('orb-contact',offset+a.t*1000,'orbs',`${name(id)} 携带紫球时疑似触球`,
          `携带者 6 码内有 ${near.length} 个地面球，同时有 ${a.targets.size} 名队员获得毒液爆裂。`,'danger',id);
      }
    }else if(a.type==='cone'){
      const origin=nearbySample(model.tracks,a.cone.source,a.t),aim=nearbySample(model.tracks,a.cone.id,a.t);
      if(!origin||!aim)continue;
      const axle=Math.atan2(aim.y-origin.y,aim.x-origin.x);
      for(const o of active){
        const r=separation(o,origin)/units;
        const theta=Math.atan2(o.y-origin.y,o.x-origin.x)-axle;
        if(r>a.cone.range || Math.cos(theta)<Math.cos(33*Math.PI/180))continue;
        retire(o,a.t,'likely-clear');
        note('orb-likely-cleared',offset+a.t*1000,'orbs',`撕裂范围覆盖${colorName(o.color)}`,`${o.actorId?`${name(o.actorId)} 放下的球`:'地面毒球'}距首领约 ${r.toFixed(1)} 码。清除按扇形推算。`,'info',o.actorId);
      }
    }else if(a.type==='deluge'||a.type==='reset'){
      for(const o of active){
        if(a.type==='deluge'&&o.color!=='purple')continue;
        retire(o,a.t,a.type==='deluge'?'deluge':'phase');
        if(a.type==='deluge'&&o.actorId)note('orb-loose',offset+a.t*1000,'orbs','倾泻时可能遗留紫球',`${name(o.actorId)} 的落点尚未关联到重新拾取或撕裂清除。`,'warn',o.actorId);
      }
    }
  }
  return ground.sort((a,b)=>a.t-b.t);
}
