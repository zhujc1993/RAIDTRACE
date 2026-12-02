import {sourceResources,targetResources} from './resources.mjs';
import {buildTracks,lastIndex,trackAt} from './tracks.mjs';

import {buildSkills} from './map-skills.mjs';

const kinds = new Map([[261218,'ghost'],[261521,'coiler'],[261763,'fragment']]);
const titles = {ghost:'恐惧幽灵',coiler:'缠魂者',fragment:'灵魂碎片'};
const showTime = t => `${Math.floor(t/60)}:${String(Math.floor(t%60)).padStart(2,'0')}`;
const relative = (e,fight) => (e.timestamp-fight.startTime)/1000;
const unit = (id,instance) => `${id}:${instance??0}`;
const position = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);

// WCL reports facing in hundredths of a radian, with the opposite sign
// from atan2 on the replay axes. Only advance on fresh target observations.
function freshPosition(tracks,id,t,yard,boss=false) {
  const seq=tracks.get(id);
  if(!seq?.length)return null;
  const i=lastIndex(seq,t);
  if(i<0||t-seq[i].t>2)return null;
  const p=trackAt(seq,t,boss,yard);
  return p&&!p.stale?p:null;
}

// A hit establishes membership in a cone, not an exact endpoint. Choose the
// nearest point inside it so the correction changes the path as little as possible.
function constrainEnd(entity, trail, cone, tracks, yard) {
  const last=trail.at(-1), fix=entity.fixations.at(-1);
  if(!last||!fix)return;
  let end;
  if(entity.endReason==='追上目标')end=freshPosition(tracks,fix.targetID,entity.end,yard);
  else if(cone && entity.endReason==='灵魂顺劈清除') {
    const origin=freshPosition(tracks,cone.source,cone.hit,yard,true);
    const aim=freshPosition(tracks,cone.id,cone.hit,yard);
    if(!origin||!aim||Math.hypot(aim.x-origin.x,aim.y-origin.y)<yard)return;
    const axis=Math.atan2(aim.y-origin.y,aim.x-origin.x);
    const dx=last.x-origin.x,dy=last.y-origin.y;
    const diff=Math.atan2(Math.sin(Math.atan2(dy,dx)-axis),Math.cos(Math.atan2(dy,dx)-axis));
    const half=33*Math.PI/180, angle=axis+Math.max(-half,Math.min(half,diff));
    const radius=Math.max(0,Math.min(cone.range*yard,dx*Math.cos(angle)+dy*Math.sin(angle)));
    end={x:origin.x+radius*Math.cos(angle),y:origin.y+radius*Math.sin(angle)};
  }
  if(!end)return;
  const dx=end.x-last.x,dy=end.y-last.y;
  if(Math.hypot(dx,dy)<.01*yard)return;
  const anchor=Math.max(entity.samples.at(-1).t,fix.t);
  if(entity.end<=anchor)return;
  for(const p of trail){
    if(p.t<=anchor)continue;
    const fraction=(p.t-anchor)/(entity.end-anchor);
    p.x+=dx*fraction;p.y+=dy*fraction;p.estimated=true;
  }
}

function estimateChase(entity, tracks, yard, cones) {
  if (!entity.samples.length || !entity.fixations.length) return;
  const trail=[];
  let ghost=entity.samples[0], lastSeen=-1;
  for(let t=ghost.t;t<=entity.end;t+=.2) {
    const observed=lastIndex(entity.samples,t);
    if(observed!==lastSeen){ghost=entity.samples[observed];lastSeen=observed;}
    else {
      const fix=entity.fixations[lastIndex(entity.fixations,t)];
      if(fix && (fix.end==null||t<fix.end)) {
        const seq=tracks.get(fix.targetID)??[];
        const player=seq[lastIndex(seq,t)];
        if(player && t-player.t<=1 && Number.isFinite(player.facing)) {
          const dx=ghost.x-player.x,dy=ghost.y-player.y,d=Math.hypot(dx,dy);
          const facing=-player.facing/100;
          if(d>yard && dx*Math.cos(facing)+dy*Math.sin(facing)<0) {
            const step=Math.min(d-yard,.2*2*yard)/d;
            ghost={...ghost,x:ghost.x-dx*step,y:ghost.y-dy*step,estimated:true};
          }
        }
      }
    }
    trail.push({...ghost,t});
  }
  if(trail.at(-1)?.t<entity.end)trail.push({...ghost,t:entity.end});
  constrainEnd(entity,trail,cones.find(c=>Math.abs(c.hit-entity.end)<.15),tracks,yard);
  entity.trail=trail;
}

export function buildEncounterEntities(data, positions) {
  const fight=data.fight;
  const actors=new Map(data.actors.map(a=>[a.id,a]));
  const players=new Set(fight.friendlyPlayers??data.actors.filter(a=>a.type==='Player').map(a=>a.id));
  const model={entities:[],resurrections:[],events:[]};
  if(fight.encounterID!=null&&fight.encounterID!==3429)return model;
  const tracked=new Map(), gravestacks=[], freed=[], graveWindows=new Map();
  function observe(id,instance,t,snapshot) {
    const actor=actors.get(id),kind=kinds.get(actor?.gameID);
    if(!kind)return;
    const key=unit(id,instance);
    let entity=tracked.get(key);
    if(!entity){
      entity={key,id,instance:instance??0,kind,label:titles[kind],start:t,end:(fight.endTime-fight.startTime)/1000,
        endReason:'战斗记录结束',samples:[],shield:[],fixations:[],owner:actor.petOwner};
      tracked.set(key,entity);
    }
    if(position(snapshot)&&(data.synthetic||snapshot.x!==0||snapshot.y!==0)) {
      const pt={t,x:snapshot.x,y:snapshot.y,ratio:snapshot.maxHitPoints>0&&Number.isFinite(snapshot.hitPoints)?
        Math.max(0,Math.min(1,snapshot.hitPoints/snapshot.maxHitPoints)):null};
      const tail=entity.samples.at(-1);
      if(tail&&tail.t===t)entity.samples[entity.samples.length-1]=pt;
      else entity.samples.push(pt);
    }
    return entity;
  }
  function finish(entity,t,reason) {
    if(!entity||entity.finished)return;
    entity.end=t;
    entity.endReason=reason;
    entity.finished=true;
    const fixation=entity.fixations.at(-1);
    if(fixation && fixation.end==null)fixation.end=t;
  }
  const events=data.events.filter(e=>e.timestamp>=fight.startTime&&e.timestamp<=fight.endTime&&
    (e.fight==null||Number(e.fight)===Number(fight.id))).sort((a,b)=>a.timestamp-b.timestamp);
  const spellNames=new Map(data.abilities.map(a=>[a.gameID,a.name]));
  for(const e of events) {
    const t=relative(e,fight),type=e.type,id=e.abilityGameID;
    const s=observe(e.sourceID,e.sourceInstance,t,sourceResources(e));
    const d=observe(e.targetID,e.targetInstance,t,targetResources(e));
    if(type==='summon'&&d)d.summoned=true;
    if(id===1297445&&type==='removedebuff'&&players.has(e.targetID))freed.push({id:e.targetID,t});
    if(type==='resurrect'&&players.has(e.targetID)){
      model.resurrections.push({t,targetID:e.targetID,sourceID:e.sourceID});
      model.events.push({t,category:'战斗复活',label:'战斗复活',actorId:e.targetID,
        detail:`${actors.get(e.sourceID)?.name??'未知来源'} 复活 ${actors.get(e.targetID)?.name??'队友'}`,severity:'good'});
    }
    if(d?.kind==='coiler'&&id===1309105){
      if(type==='applybuff')d.shield.push({t,level:2});
      if(type==='removebuffstack'||type==='applybuffstack')d.shield.push({t,level:e.stack});
      if(type==='removebuff')d.shield.push({t,level:0});
    }
    if(s?.kind==='ghost'&&id===1285911&&players.has(e.targetID)){
      const prev=s.fixations.at(-1);
      if(type==='applydebuff'){
        if(prev?.end==null&&prev)prev.end=t;
        s.fixations.push({t,targetID:e.targetID});
      }
      if(type==='removedebuff'&&prev?.targetID===e.targetID)prev.end=t;
    }
    if(d?.kind==='ghost'&&[1307959,1286573,1312630].includes(id)&&
      ['applybuff','death'].includes(type)&&actors.get(e.sourceID)?.gameID===259854){
      finish(d,t,'灵魂顺劈清除');
    }
    if(s?.kind==='ghost' && spellNames.get(id)==='Dreadmarch'&&type==='applydebuff'&&players.has(e.targetID)){
      finish(s,t,'追上目标');
    }
    if(type==='death'&&d)finish(d,t,'死亡');
    if(s?.kind==='fragment'&&id===1286839&&type==='removebuff')finish(s,t,'碎片消失');
    if(id===1286837&&players.has(e.targetID)) {
      if(!graveWindows.has(e.targetID))graveWindows.set(e.targetID,[]);
      const windows=graveWindows.get(e.targetID);
      if(type==='applydebuff')windows.push({t,end:Infinity});
      if(type==='removedebuff'&&windows.length)windows.at(-1).end=t;
    }
    if(id===1286837&&['removedebuff','removedebuffstack'].includes(type)&&players.has(e.targetID))
      gravestacks.push({t,targetID:e.targetID});
  }
  // Actual pickup is inferred only for a matching owner and near-simultaneous aura change.
  for(const e of tracked.values()){
    if(e.kind==='fragment'&&e.endReason==='碎片消失'&&e.owner!=null&&
       gravestacks.some(g=>g.targetID===e.owner&&Math.abs(g.t-e.end)<=.12)){
      e.endReason='疑似拾取';e.collector=e.owner;
    }
    if(e.kind==='ghost'&&e.finished){
      const id=e.fixations.at(-1)?.targetID;
      const good=e.endReason==='灵魂顺劈清除';
      model.events.push({t:e.end,label:e.endReason,category:'幽灵',actorId:id,severity:good?'good':'warn',
        detail:`幽灵 #${e.instance} 于 ${showTime(e.start)} 出现${id?`，凝视 ${actors.get(id)?.name??'玩家'}`:''}`});
    }
    // Separate actors can represent an ownerless proxy with no coordinates. Keep
    // only drawable instances on the map.
    if(e.samples.length)model.entities.push(e);
  }
  if(model.entities.some(e=>e.kind==='ghost'||e.kind==='fragment')) {
    positions??=buildTracks(data);
    const cones=buildSkills({...data,events},positions.actors).filter(s=>s.kind==='cone'&&s.name==='Soul Sever');
    for(const e of model.entities){
      if(e.kind==='ghost'){
        estimateChase(e,positions.tracks,positions.yard,cones);
        if(!e.summoned)continue;
        const candidates=freed.filter(p=>p.t<e.start&&e.start-p.t<=3.5);
        const points=candidates.map(p=>freshPosition(positions.tracks,p.id,p.t,positions.yard));
        // A packed group can establish the release area without assigning the ghost
        // to an arbitrary player. Separate groups do not identify a unique origin.
        if(points.length&&points.every(p=>p&&points.every(q=>q&&Math.hypot(p.x-q.x,p.y-q.y)<=4*positions.yard))){
          e.release={t:Math.max(...candidates.map(c=>c.t)),
            x:points.reduce((sum,p)=>sum+p.x,0)/points.length,y:points.reduce((sum,p)=>sum+p.y,0)/points.length};
          e.start=e.release.t;
        }
      }
      if(e.kind!=='fragment'||e.owner==null)continue;
      const landing=e.samples[0];
      const window=graveWindows.get(e.owner)?.findLast(w=>w.t<landing.t&&landing.t<=w.end&&landing.t-w.t<=3);
      if(!window)continue;
      const origin=freshPosition(positions.tracks,e.owner,window.t,positions.yard);
      if(!origin)continue;
      e.release={t:window.t,x:origin.x,y:origin.y};
      e.start=Math.min(e.start,window.t);
    }
  }
  model.events.sort((a,b)=>a.t-b.t);
  return model;
}

export function entitiesAt(model,t) {
  const visible=[];
  for(const e of model.entities){
    if(e.kind==='fragment'&&e.finished&&t>=e.end)continue;
    if(t<e.start||t>e.end+(e.finished?1:0))continue;
    const index=lastIndex(e.samples,t);
    if(index<0){
      if(!e.release)continue;
      const from=e.release,to=e.samples[0],f=(t-from.t)/(to.t-from.t);
      visible.push({entity:e,x:from.x+(to.x-from.x)*f,y:from.y+(to.y-from.y)*f,
        estimated:true,releasing:true});
      continue;
    }
    const p=e.samples[index],next=e.samples[index+1];
    const f=next&&next.t>p.t&&next.t-p.t<2&&e.kind!=='ghost'?(t-p.t)/(next.t-p.t):0;
    const fix=e.fixations[lastIndex(e.fixations,t)];
    const fixation=fix&&(fix.end==null||t<=fix.end)?fix:null;
    const j=e.trail?lastIndex(e.trail,t):-1;
    let trail=e.trail?.[j];
    const later=e.trail?.[j+1];
    if(trail&&later&&later.t>trail.t && p.t<=trail.t){
      const u=(t-trail.t)/(later.t-trail.t);
      trail={...trail,x:trail.x+(later.x-trail.x)*u,y:trail.y+(later.y-trail.y)*u,estimated:trail.estimated||later.estimated};
    }
    if(trail&&p.t>trail.t)trail=null;
    visible.push({entity:e,x:trail?.x??(p.x+(f?(next.x-p.x)*f:0)),y:trail?.y??(p.y+(f?(next.y-p.y)*f:0)),estimated:!!trail?.estimated,
      hp:p.ratio,shield:e.shield[lastIndex(e.shield,t)]?.level,fixation,
      stale:t-p.t>2,outcome:e.finished&&t>=e.end?e.endReason:null});
  }
  return visible;
}

export function drawEncounterEntities(ctx,model,seconds,{project,playerPosition,showTargets=true,labels=false}) {
  if(!model)return 0;
  const visible=entitiesAt(model,seconds);
  ctx.save();
  ctx.font='600 10px sans-serif';ctx.textAlign='center';ctx.textBaseline='bottom';
  for(const v of visible){
    const {entity:e}=v,[x,y]=project(v);
    const target= v.fixation && playerPosition(v.fixation.targetID);
    ctx.save();
    const color=e.kind==='coiler'?'#fdc778':e.kind==='ghost'?'#b8a2ff':'#8de8ff';
    if(target&&showTargets){
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(target.x,target.y);ctx.lineWidth=1.3;
      ctx.strokeStyle='#b3a2dc99';ctx.setLineDash([3,5]);ctx.stroke();ctx.setLineDash([]);
    }
    ctx.fillStyle='#111621';ctx.strokeStyle=color;ctx.lineWidth=1.6;
    if(e.kind==='ghost'&&v.estimated&&e.trail){
      const start=Math.max(0,lastIndex(e.trail,seconds-3));
      const stop=lastIndex(e.trail,seconds);
      ctx.save();ctx.beginPath();ctx.setLineDash([2,3]);ctx.strokeStyle='#c7b2ffb8';
      for(let i=start;i<=stop;i++){const [px,py]=project(e.trail[i]);if(i===start)ctx.moveTo(px,py);else ctx.lineTo(px,py);}
      ctx.lineTo(x,y);ctx.stroke();ctx.restore();
    }
    if(v.releasing){ctx.save();ctx.strokeStyle=color;ctx.globalAlpha=.6;ctx.setLineDash([2,3]);ctx.beginPath();ctx.moveTo(...project(e.release));ctx.lineTo(x,y);ctx.stroke();ctx.restore();}
    if(e.kind==='ghost'){
      // A dashed outline distinguishes estimated movement from a measured position.
      if(v.estimated)ctx.setLineDash([2,1]);
      ctx.beginPath();ctx.arc(x,y-1,5,Math.PI,0);ctx.lineTo(x+5,y+5);ctx.lineTo(x+2,y+3);
      ctx.lineTo(x,y+5);ctx.lineTo(x-2,y+3);ctx.lineTo(x-5,y+5);ctx.closePath();ctx.fill();ctx.stroke();
    }else if(e.kind==='coiler'){
      ctx.beginPath();ctx.moveTo(x-7,y-6);ctx.lineTo(x+7,y-6);ctx.lineTo(x+5,y+3);
      ctx.lineTo(x,y+8);ctx.lineTo(x-5,y+3);ctx.closePath();ctx.fill();ctx.stroke();
      if(v.shield>0){ctx.fillStyle=color;for(let j=0;j<Math.min(2,v.shield);j++)ctx.fillRect(x-3+j*4,y-2,2,5);}
      if(v.hp!=null){ctx.fillStyle='#25222a';ctx.fillRect(x-10,y+10,20,2);ctx.fillStyle=color;ctx.fillRect(x-10,y+10,20*v.hp,2);}
    }else{
      ctx.beginPath();ctx.moveTo(x,y-5);ctx.lineTo(x+3.5,y);ctx.lineTo(x,y+5);ctx.lineTo(x-3.5,y);ctx.closePath();ctx.fill();ctx.stroke();
    }
    if(labels||v.outcome||e.kind==='coiler'){
      const text=v.outcome??(v.releasing?`${e.label}·离体推算`:v.estimated?'幽灵·推算':e.kind==='ghost'&&v.stale?'幽灵·最后观测':e.kind==='coiler'?`缠魂者 ${v.shield==null?'':v.shield+'盾'}${v.hp!=null?' '+Math.round(v.hp*100)+'%':''}`:e.label);
      ctx.lineWidth=3;ctx.strokeStyle='#17151f';ctx.strokeText(text,x,y-9);ctx.fillStyle=color;ctx.fillText(text,x,y-9);
    }
    ctx.restore();
  }
  for(const res of model.resurrections){
    if(seconds<res.t||seconds>res.t+3)continue;
    const target=playerPosition(res.targetID);if(!target)continue;
    ctx.fillStyle='#87f2b3';ctx.font='bold 12px sans-serif';ctx.textAlign='center';
    ctx.fillText('✚ 复活',target.x,target.y-14);
  }
  ctx.restore();
  return visible.length;
}
