import {buildOverlays} from './advanced.mjs';
import {buildTracks,trackAt,lastIndex,bossName} from './tracks.mjs';
import {buildSkills,moveName} from './map-skills.mjs';
import {buildArenaEffects,drawArenaEffects} from './arena-effects.mjs';
import {buildEncounterEntities,drawEncounterEntities} from './encounter-entities.mjs';


const tau=2*Math.PI;
const colors={Warrior:'#d4ae8a',Paladin:'#ff91bd',Hunter:'#aad376',Rogue:'#ffdd73',Priest:'#eaf3ff',DeathKnight:'#e36c79',Shaman:'#629cff',Mage:'#69d9f7',Warlock:'#b397f0',Monk:'#43dda2',Druid:'#ff9e5d',DemonHunter:'#c789da',Evoker:'#64bf9e'};
const symbols=['','★','●','◆','▲','☾','■','×','☠'];

export function createReplay(canvas) {
  const ctx=canvas.getContext('2d'), floor=new Image(), bossIcon=new Image();
  let model,skills=[],drops=[],overlays,entities,arena,mirror=false,zoom=1,panX=0,panY=0,drag,hover,points=[],last=[0,{}];
  floor.onload=bossIcon.onload=()=>draw(...last);
  floor.src='/icons/altar-floor.jpg';bossIcon.src='/icons/altar-boss.jpg';
  const portraits=new Map();
  for(const cls of Object.keys(colors)){
    const img=new Image();img.onload=()=>draw(...last);img.src=`/icons/${cls.toLowerCase()}.jpg`;portraits.set(cls,img);
  }
  function load(data,spatialDrops=[],reportCode) {
    model=buildTracks(data);skills=buildSkills(data,model.actors);
    drops=spatialDrops;overlays=buildOverlays(data);
    entities=buildEncounterEntities(data,model);arena=buildArenaEffects(data,model);
    // Report-specific visual annotations are never treated as WCL observations
    // or fed back into the mechanics analysis for this pull or other reports.
    if(reportCode==='QXhtjT1rFvL9Bz8Z'&&data.fight.id===12&&data.fight.startTime===4871034){
      const impact=skills.find(e=>e.kind==='cone'&&e.hit>39&&e.hit<41)?.hit;
      if(impact)drops=[...drops,
        {t:5.1,end:impact,x:500,y:117160,color:'green',estimated:true},
        {t:32.5,end:impact,x:0,y:118070,color:'green',estimated:true},
      ];
    }
    zoom=1;panX=panY=0;hover=null;
    return {actorsWithPositions:model.tracks.size,encounterEntities:entities};
  }
  function draw(t,opt={}) {
    last=[t,opt];
    const {width:w,height:h}=canvas.getBoundingClientRect();
    if(!w || !h || !model)return;
    const ratio=Math.min(window.devicePixelRatio||1,2);
    if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.fillStyle='#111b20';ctx.fillRect(0,0,w,h);
    const {actors,tracks,states,marks,xmin,xmax,ymin,ymax,yard}=model;
    // The altar's logged Y axis increases northward; canvas Y increases downward.
    const cx=arena.center?.x??(xmin+xmax)/2, cy=arena.center?.y??(ymin+ymax)/2;
    const span=arena.center ? 104*yard : Math.max(32*yard,xmax-xmin,ymax-ymin)*1.08;
    const scale=Math.min(w-12,h-12)/span*zoom;
    const sx=x=>w/2+panX+(mirror?-1:1)*(x-cx)*scale;
    const sy=y=>h/2+panY-(y-cy)*scale;
    function segment(x,y,xx,yy,color,dash=[]){
      ctx.save();ctx.beginPath();ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.moveTo(x,y);ctx.lineTo(xx,yy);ctx.stroke();ctx.restore();
    }
    function circle(x,y,r,fill,stroke,dash=[],line=1) {
      ctx.save();ctx.beginPath();ctx.arc(x,y,Math.max(.5,r),0,tau);
      if(fill){ctx.fillStyle=fill;ctx.fill();}
      if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=line;ctx.setLineDash(dash);ctx.stroke();}ctx.restore();
    }
    let arenaPath;
    if(tracks.size){
      const side=span*scale, x=w/2+panX-side/2,y=h/2+panY-side/2;
      arenaPath=new Path2D();arenaPath.rect(x,y,side,side);
      ctx.fillStyle='#272727';ctx.fillRect(x,y,side,side);
      if(floor.complete&&floor.naturalWidth){
        ctx.save();ctx.translate(x+(mirror?side:0),y);if(mirror)ctx.scale(-1,1);
        const crop=floor.naturalWidth*.065;
        ctx.drawImage(floor,crop,crop,floor.naturalWidth-2*crop,floor.naturalHeight-2*crop,0,0,side,side);
        ctx.fillStyle='rgba(23,19,24,.49)';ctx.fillRect(0,0,side,side);ctx.restore();
      }
    }
    drawArenaEffects(ctx,arena,{t,sx,sy,scale,arenaPath});
    const pos=new Map();
    const position=(id,time)=>trackAt(tracks.get(id),time,!!bossName(actors.get(id)||{}),yard);
    for(const [id,seq] of tracks){
      const hist=states.get(id)||[],state=hist[lastIndex(hist,t)];
      const boss=bossName(actors.get(id)) || '';
      const p=trackAt(seq,state?.dead?state.t:t,!!boss,yard);
      if(p)pos.set(id,{...p,id,x:sx(p.x),y:sy(p.y),boss,dead:!!state?.dead});
    }
    for(const contact of arena.contacts){
      const p=pos.get(contact.id);
      if(t>=contact.t&&t<contact.end&&p&&!p.dead)circle(p.x,p.y,8,null,'#b7df76',[],1.4);
    }
    drawEncounterEntities(ctx,entities,t,{project:p=>[sx(p.x),sy(p.y)],playerPosition:id=>pos.get(id),showTargets:opt.targets,labels:false,yardPixels:scale*yard});
    for(const d of drops){
      if(t<d.t||t>=d.end)continue;
      const x=sx(d.x),y=sy(d.y),purple=d.color==='purple';
      ctx.save();
      if(d.estimated)ctx.globalAlpha=.50;
      const r=Math.max(6.3,Math.min(10,1.8*yard*scale));
      const gleam=ctx.createRadialGradient(x-r*.35,y-r*.45,.5,x,y,r);
      const shades=purple?['#efd4ff','#b884ed','#573b7f']:['#edffd3','#a7d667','#486536'];
      gleam.addColorStop(0,shades[0]);gleam.addColorStop(.55,shades[1]);gleam.addColorStop(1,shades[2]);
      circle(x,y,r,gleam,'#201d22',[],1.6);
      if(!d.estimated)circle(x,y,r+1.8,null,purple?'#bc90d5':'#94af69',[1.2,2.7]);
      if(purple&&d.reason==='deluge'&&d.end-t<6)circle(x,y,10,null,'#ff858c',[3,3],2);
      ctx.restore();
    }
    for(const z of overlays.zones){
      if(t>=z.t&&t<z.end)circle(sx(z.x),sy(z.y),Math.max(4,z.radiusUnits*scale),'#94ac434c','#c0e76386');
    }
    for(const f of overlays.fragments){
      if(t>=f.t&&t<f.t+1.6)circle(sx(f.x),sy(f.y),3,'#ddb1ff','#704e8b');
    }
    const alerts=[],highlight=new Set(),fixated=new Set();
    for(const row of overlays.fixations)if(row.t<=t&&t<row.end&&pos.has(row.targetID)){
      fixated.add(row.targetID);
      if(opt.targets)highlight.add(row.targetID);
    }
    if(fixated.size) alerts.push({title:`幽灵凝视 ×${fixated.size}`,accent:'#bf9dec'});
    const returned=overlays.bossReturns[lastIndex(overlays.bossReturns,t)];
    if(returned&&t-returned.t<7)alerts.push({title:`祖尔詹回归 · ${returned.pct}%`,accent:'#ffc67c'});
    const nextCone=skills.slice(lastIndex(skills,t)+1).find(e=>e.kind==='cone');
    if(nextCone && nextCone.id && nextCone.hit-t<12 && nextCone.t>t){
      const origin=position(nextCone.source,t),aim=position(nextCone.id,t);
      if(origin&&!origin.stale&&aim&&!aim.stale){
        const x=sx(origin.x),y=sy(origin.y),angle=Math.atan2(sy(aim.y)-y,sx(aim.x)-x);
        ctx.save();ctx.beginPath();ctx.moveTo(x,y);ctx.arc(x,y,nextCone.range*yard*scale,angle-33*Math.PI/180,angle+33*Math.PI/180);ctx.closePath();
        ctx.setLineDash([4,6]);ctx.strokeStyle='#c8a96788';ctx.stroke();ctx.restore();
        alerts.push({title:`下次${moveName[nextCone.name]}`,accent:'#dfbd7d',until:nextCone.hit});
      }
    }
    for(let i=lastIndex(skills,t);i>=0&&skills[i].t>=t-14;i--){
      const e=skills[i];if(t>=e.end)continue;
      const p=pos.get(e.id),source=pos.get(e.source);
      const purple=e.name==='Mutagenic Venom'||e.name==='Gloombomb';
      const accent=purple?'#d79cff':e.kind==='carry'?'#bce879':'#ffb36b';
      if(e.kind==='call'){alerts.push({title:moveName[e.name],accent,until:e.end});continue;}
      if(e.kind==='cone'){
        const origin=position(e.source,e.hit),aim=position(e.id,e.hit);
        if(!origin||origin.stale||!aim||aim.stale){alerts.push({title:moveName[e.name],accent,until:e.end});continue;}
        const x=sx(origin.x),y=sy(origin.y),angle=Math.atan2(sy(aim.y)-y,sx(aim.x)-x);
        ctx.save();ctx.beginPath();ctx.moveTo(x,y);ctx.arc(x,y,e.range*yard*scale,angle-33*Math.PI/180,angle+33*Math.PI/180);ctx.closePath();
        ctx.fillStyle=t<e.hit?'#edab4633':'#ed914755';ctx.fill();ctx.strokeStyle=accent;ctx.lineWidth=2;ctx.setLineDash(t<e.hit?[6,3]:[]);ctx.stroke();ctx.restore();
        if(opt.targets&&source&&p)segment(source.x,source.y,p.x,p.y,accent,[4,3]);
        alerts.push({title:moveName[e.name],accent,until:e.hit>t?e.hit:e.end});
        highlight.add(e.id);
      }else if(e.kind==='fixed'){
        const hit=position(e.id,e.t);if(!hit||hit.stale)continue;
        circle(sx(hit.x),sy(hit.y),e.range*yard*scale,null,'#ff8f9b',[5,5],1.8);
        alerts.push({title:moveName[e.name],accent:'#ff8f9b',until:e.end});
      }else if(p&&!p.dead&&!p.stale){
        highlight.add(e.id);
        if(e.kind==='circle'){
          circle(p.x,p.y,e.range*yard*scale,purple?'#b486f01b':'#e69e4226',accent,[5,3],2);
        }else{
          const start=position(e.id,e.t);
          if(start){
            const seq=tracks.get(e.id)||[];const first=Math.max(0,lastIndex(seq,e.t)+1),end=lastIndex(seq,t);
            ctx.save();ctx.strokeStyle=accent;ctx.lineWidth=2;ctx.setLineDash([3,3]);
            ctx.beginPath();ctx.moveTo(sx(start.x),sy(start.y));
            for(let j=first;j<=end;j++)ctx.lineTo(sx(seq[j].x),sy(seq[j].y));
            ctx.lineTo(p.x,p.y);ctx.stroke();ctx.restore();
          }
          circle(p.x+6,p.y-6,4,accent,'#151b20');
        }
        alerts.push({title:moveName[e.name],accent,until:e.end});
      }
    }
    // Boss and selected-player labels have first choice; other names use free space.
    const labels=[],occupied=[];
    function label(text,x,y,priority,color) {
      const font=priority>=3?'bold 12px sans-serif':'11px sans-serif';
      ctx.font=font;const width=ctx.measureText(text).width+8;
      for(const [dx,dy] of [[0,-20],[0,11],[18,-7],[-width-15,-7],[7,-34],[-width/2,25]]) {
        const left=Math.max(2,Math.min(w-width-2,x+(dx===0?-width/2:dx))),top=y+dy;
        if(top<1||top+17>h)continue;
        if(occupied.some(b=>left<b[2]+1&&left+width>b[0]-1&&top<b[3]+1&&top+16>b[1]-1))continue;
        occupied.push([left,top,left+width,top+16]);
        ctx.fillStyle=priority>=3?'#151a20f5':'#11191ddc';ctx.fillRect(left,top,width,16);
        ctx.fillStyle=color;ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillText(text,left+4,top+8);return;
      }
    }
    const drawn=[...pos.values()].sort((a,b)=>Number(!!a.boss)-Number(!!b.boss));points=[];
    for(const p of drawn){
      const a=actors.get(p.id),sel=p.id===opt.selectedId||p.id===hover;
      const color=p.dead?'#909da4':p.boss?(p.boss==='祖尔詹'?'#ffb255':'#dba3ff'):colors[a.subType]||'#96d5dd';
      ctx.save();ctx.globalAlpha=p.dead?.55:p.alpha;
      if(p.boss){
        const shield=overlays.shields.some(s=>s.id===p.id&&s.t<=t&&s.end>t);
        if(shield)circle(p.x,p.y,17,null,'#f5d279',[],2);
        circle(p.x,p.y,11,'#292322',color,[],2);
        if(p.boss==='祖尔詹'&&bossIcon.complete&&bossIcon.naturalWidth){
          ctx.save();ctx.beginPath();ctx.arc(p.x,p.y,9,0,tau);ctx.clip();ctx.drawImage(bossIcon,p.x-9,p.y-9,18,18);ctx.restore();
        }else{ctx.font='bold 11px sans-serif';ctx.fillStyle=color;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(p.boss==='祖尔詹'?'祖':'玛',p.x,p.y+.5);}
      }else if(p.dead){
        segment(p.x-3,p.y-3,p.x+3,p.y+3,color);segment(p.x+3,p.y-3,p.x-3,p.y+3,color);
       }else{
        const r=sel?7:5.8,portrait=portraits.get(a.subType);
        circle(p.x,p.y,r,color,color,[],1.4);
        if(portrait?.complete&&portrait.naturalWidth){
          ctx.save();ctx.beginPath();ctx.arc(p.x,p.y,r-1,0,tau);ctx.clip();ctx.drawImage(portrait,p.x-r,p.y-r,r*2,r*2);ctx.restore();
        }
      }
      if(opt.targets&&fixated.has(p.id)){
        ctx.beginPath();ctx.moveTo(p.x-3,p.y-11);ctx.lineTo(p.x+3,p.y-11);ctx.lineTo(p.x,p.y-6);ctx.closePath();ctx.fillStyle='#c5a1f6';ctx.fill();
      }
      if(sel)circle(p.x,p.y,p.boss?16:9,null,'#edf5ed',[],1.4);
      if((opt.hp||p.boss)&&Number.isFinite(p.hp)){
        const width=p.boss?21:13,y=p.y+(p.boss?13:7);ctx.fillStyle='#303b40';ctx.fillRect(p.x-width/2,y,width,2);ctx.fillStyle=color;ctx.fillRect(p.x-width/2,y,width*p.hp,2);
      }
      if(opt.markers){const rows=marks.get(p.id)||[],m=rows[lastIndex(rows,t)]?.mark;if(symbols[m]){ctx.fillStyle='#f9e68c';ctx.font='bold 11px sans-serif';ctx.textAlign='left';ctx.fillText(symbols[m],p.x+7,p.y);}}
      if(p.boss||sel||opt.names||highlight.has(p.id)){
        labels.push({text:p.boss?`${p.boss}${p.stale?' · 最后位置':''}`:a.name,x:p.x,y:p.y,priority:p.boss?5:sel?4:highlight.has(p.id)?3:1,color:p.boss?color:'#eff5f6'});
      }
      points.push(p);ctx.restore();
    }
    for(const item of labels.sort((a,b)=>b.priority-a.priority))label(item.text,item.x,item.y,item.priority,item.color);
    const status=getStatus(t), hudW=Math.min(155,w*.32), hudX=w-hudW-9;
    let hudY=10;
    if(status.bosses.length){
      ctx.fillStyle='#17131ee8';ctx.fillRect(hudX,hudY,hudW,11+status.bosses.length*21);
      for(const boss of status.bosses){
        ctx.fillStyle='#f4e9e2';ctx.textBaseline='top';ctx.textAlign='left';ctx.font='bold 11px sans-serif';
        ctx.fillText(boss.name,hudX+7,hudY+4);ctx.textAlign='right';ctx.fillText(boss.pct==null?'—':`${boss.pct}%`,w-16,hudY+4);
        ctx.fillStyle='#372b32';ctx.fillRect(hudX+7,hudY+17,hudW-14,3);
        ctx.fillStyle='#c47770';ctx.fillRect(hudX+7,hudY+17,(hudW-14)*(boss.pct??0)/100,3);hudY+=21;
      }
    }
    const seen=new Set();let row=0;
    for(const a of alerts){if(seen.has(a.title)||row>=3)continue;seen.add(a.title);const text=Number.isFinite(a.until)?`${a.title}  ${Math.max(0,a.until-t).toFixed(1)}s`:a.title;
      ctx.font='bold 12px sans-serif';const width=ctx.measureText(text).width+18,x=w-width-10,y=hudY+12+row*21;
      ctx.fillStyle='#142025f2';ctx.fillRect(x,y,width,19);ctx.fillStyle=a.accent;ctx.fillRect(x,y,2,19);ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillText(text,x+8,y+9.5);row++;}
    ctx.textBaseline='alphabetic';
    if(!pos.size){ctx.textAlign='center';ctx.font='13px sans-serif';ctx.fillStyle='#c0d0d2';ctx.fillText(tracks.size?'此刻没有站位采样':'日志中没有位置记录',w/2,h/2);}
  }
  function getStatus(t){
    const ground={green:0,purple:0},carried={green:0,purple:0},bosses=[];
    let estimated=0;
    for(const d of drops)if(d.t<=t&&t<d.end){ground[d.color]++;if(d.estimated)estimated++;}
    for(const e of skills)if(e.kind==='carry'&&e.t<=t&&t<e.end)carried[e.name==='Mutagenic Venom'?'purple':'green']++;
    const next=skills.find(e=>e.kind==='cone'&&e.hit>t);
    if(model)for(const [id,a] of model.actors){
      const name=bossName(a);if(!name)continue;
      const seq=model.tracks.get(id)??[],p=seq[lastIndex(seq,t)];
      const found=bosses.find(b=>b.name===name);
      const pct=p?.hp!=null?Math.round(p.hp*100):null;
      if(!found)bosses.push({name,pct});else if(pct!=null)found.pct=pct;
    }
    return {ground,carried,estimated,bosses,next:next?{name:moveName[next.name],target:model.actors.get(next.id)?.name??'未知目标',seconds:next.hit-t}:null};
  }
  const api={load,draw,getStatus,setMirror(value){mirror=Boolean(value);draw(...last);},reset(){zoom=1;panX=panY=0;draw(...last);},onSelect:null};
  const local=e=>{const b=canvas.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top];};
  function hit(e){const [x,y]=local(e);let closest=null,distance=13;for(const p of points){const d=Math.hypot(p.x-x,p.y-y);if(d<distance){closest=p.id;distance=d;}}return closest;}
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.55,Math.min(4,zoom*Math.exp(-e.deltaY*.0018)));draw(...last);},{passive:false});
  canvas.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,px:panX,py:panY};canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove',e=>{
    if(drag){panX=drag.px+e.clientX-drag.x;panY=drag.py+e.clientY-drag.y;draw(...last);}
    else{const id=hit(e);if(id!==hover){hover=id;canvas.title=model?.actors.get(id)?.name||'';draw(...last);}}
  });
  canvas.addEventListener('pointerleave',()=>{if(hover!=null){hover=null;draw(...last);}});
  canvas.addEventListener('pointerup',e=>{if(!drag)return;const moved=Math.hypot(e.clientX-drag.x,e.clientY-drag.y);drag=null;if(moved<5){const id=hit(e);if(model.actors.get(id)?.type==='Player')api.onSelect?.(id);}});
  canvas.addEventListener('pointercancel',()=>{drag=null;});
  new ResizeObserver(()=>draw(...last)).observe(canvas);return api;
}
