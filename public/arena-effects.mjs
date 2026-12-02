import {sourceResources, targetResources} from './resources.mjs';
import {buildTracks, trackAt} from './tracks.mjs';

const groundNames = new Map([[1283290,'毒池'], [1298591,'亵渎毒池']]);
const median = values => values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];

// Fit the two mouths together. Debuff entry and exit coordinates constrain the
// curved edges better than the locations of players who stood deep in a pool.
function fitPools(wave, model, centerY) {
  if (wave.edges.length < 3 || !Number.isFinite(model.xmin)) return [];
  const mid = (model.xmin+model.xmax)/2;
  const halfWidth = (model.xmax-model.xmin)/2;
  const edges = wave.edges.map(p=>({x:Math.abs(p.x-mid), y:p.y}));
  let best;
  for (let dy=-10;dy<=10;dy++) {
    const y=centerY+dy*model.yard;
    const distances=edges.map(p=>Math.hypot(p.x-halfWidth,p.y-y));
    const radius=median(distances);
    const error=median(distances.map(d=>Math.abs(d-radius))) + Math.abs(dy)*model.yard*.08;
    if (!best || error<best.error) best={y,radius,error};
  }
  return [model.xmin,model.xmax].map(x=>({x,y:best.y,radius:best.radius,
    start:Math.max(0,wave.t-4), t:wave.t, end:wave.last+.4, label:wave.label}));
}

export function buildArenaEffects(data, model=buildTracks(data)) {
  const roster=new Set([...model.actors.values()].filter(a=>a.type==='Player').map(a=>a.id));
  const phases=[], waves=[], contacts=[], centers=[];
  let center=null;
  const names=new Map(data.abilities.map(a=>[a.gameID,a.name]));
  const lastWaves=new Map(), activeContacts=new Map();
  let linkStart=null, night=null;
  const bossIds=new Set(data.actors.filter(a=>a.gameID===259854||/malacrass/i.test(a.name)).map(a=>a.id));
  for (const e of [...data.events].sort((a,b)=>a.timestamp-b.timestamp)) {
    if(e.timestamp<data.fight.startTime||e.timestamp>data.fight.endTime||(e.fight!=null&&Number(e.fight)!==data.fight.id))continue;
    const t=(e.timestamp-data.fight.startTime)/1000;
    const spell=names.get(e.abilityGameID);
    if(bossIds.has(e.sourceID)&&(e.abilityGameID===1304032||spell==='Soulbinding')&&e.type==='cast')linkStart=t;
    if(linkStart!=null&&e.type==='removebuff'&&bossIds.has(e.targetID)&&(e.abilityGameID===1304032||spell==='Soulbinding')) {
      phases.push({t:linkStart,end:t,label:'灵魂联结'});linkStart=null;
    }
    if(bossIds.has(e.sourceID)&&e.abilityGameID===1286918&&e.type==='begincast')night=t;
    if(night!=null&&((bossIds.has(e.targetID)&&e.type==='interrupt'&&e.extraAbilityGameID===1286918)||(bossIds.has(e.sourceID)&&e.type==='cast'&&e.abilityGameID===1286918))) {
      phases.push({t:night,end:t,label:'永恒夜幕'});night=null;
    }
    const label=groundNames.get(e.abilityGameID)??({'Noxious Ground':'毒池','Defiled Ground':'亵渎毒池'})[spell];
    if(!label||!roster.has(e.targetID))continue;
    let wave=lastWaves.get(label);
    if(!wave||t-wave.last>23) {
      wave={t,last:t,label,edges:[]};waves.push(wave);lastWaves.set(label,wave);
    }
    wave.last=t;
    if(e.type==='cast'&&sourceResources(e)?.y!=null){
      const p=sourceResources(e);centers.push(p.y);center??={x:p.x,y:p.y};
    }
    const point=targetResources(e)??trackAt(model.tracks.get(e.targetID),t,false,model.yard);
    const usable=point&&!point.stale&&Number.isFinite(point.x)&&Number.isFinite(point.y);
    const key=`${e.targetID}:${label}`;
    if(e.type==='applydebuff'||e.type==='removedebuff') {
      if(usable)wave.edges.push(point);
      if(e.type==='applydebuff'&&!activeContacts.has(key)) {
        const contact={id:e.targetID,t,end:(data.fight.endTime-data.fight.startTime)/1000,label};
        contacts.push(contact);activeContacts.set(key,contact);
      } else if(e.type==='removedebuff'&&activeContacts.has(key)) {
        activeContacts.get(key).end=t;activeContacts.delete(key);
      }
    }
  }
  const cy=centers.length?median(centers):(model.ymin+model.ymax)/2;
  const patches=waves.flatMap(w=>fitPools(w,model,cy));
  return {patches,phases,contacts,center};
}

export function drawArenaEffects(ctx,fx,{t,sx,sy,scale,arenaPath}) {
  ctx.save();
  if(arenaPath)ctx.clip(arenaPath);
  for(const p of fx.patches) {
    if(t<p.start||t>=p.end)continue;
    const active=t>=p.t;
    ctx.beginPath(); ctx.arc(sx(p.x),sy(p.y),p.radius*scale,0,2*Math.PI);
    ctx.setLineDash(active?[]:[5,4]);
    ctx.fillStyle=active?'rgba(106,182,170,.27)':'rgba(106,182,170,.055)';
    ctx.strokeStyle=active?'#81b8a8':'#91b9ab';ctx.fill();ctx.stroke();
  }
  ctx.restore();
  const phase=fx.phases.find(e=>t>=e.t&&t<e.end);
  if(phase) {
    ctx.save(); const label=`${phase.label}  ${(phase.end-t).toFixed(1)}s`;
    ctx.font='bold 12px sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';
    ctx.fillStyle='#181322';ctx.fillRect(12,45,ctx.measureText(label).width+20,24);
    ctx.fillStyle='#ead083';ctx.fillText(label,21,57);ctx.restore();
  }
}
