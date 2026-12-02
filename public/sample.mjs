// Deterministic training encounter. Event times and coordinates are synthetic.
const roster = [
  ['云屿','Warrior'],['灯塔','Paladin'],['山茶','Druid'],['白露','Priest'],
  ['西洲','Mage'],['落羽','Hunter'],['暮星','Warlock'],['凛冬','DeathKnight'],
  ['雾岚','Monk'],['青禾','Shaman'],['暗潮','Rogue'],['逐光','DemonHunter']
];
const actors = roster.map(([name,subType],i)=>({id:i+1,name,type:'Player',subType}));
actors.push({id:41,type:'NPC',name:"Zul'jan",subType:'Boss'},{id:42,type:'NPC',name:'Malacrass',subType:'Boss'});
const spells = ['Sever','Toxic Deluge','Volatile Venom','Mutagenic Venom','Venom Rupture','Guillotine','Execute',"Widow’s Kiss",'Noxious Ground','Gloombomb','Gravebound','Dreadmarch','Malevolent Resonance','Soul Sever','Blighted Sever','Soulbinding','Strike','Guillotined'];
const abilities=spells.map((name,i)=>({name,gameID:910000+i}));
const events=[];
function event(t,type,name,sourceID,targetID,extra={}) {
  events.push({timestamp:Math.round(t*1000),type,abilityGameID:910000+spells.indexOf(name),sourceID,targetID,...extra});
}
for (let t=0;t<=180;t+=1) {
  for (const [i,a] of actors.entries()) {
    const boss=a.type==='NPC';
    if(a.id===42&&t<83) continue;
    const angle=i*2.399+t*.022+Math.sin(t*.08+i)*.34;
    const r=boss?(a.id===41?3:11):12+(i%4)*3+3*Math.sin(t*.07+i);
    events.push({timestamp:t*1000,type:'position',sourceID:a.id,x:Math.cos(angle)*r,y:Math.sin(angle)*r*.84,
      hitPoints:boss?Math.max(1,Math.round(1000000*(1-t/190))):Math.round(90000+10000*Math.cos(t*.12+i)),maxHitPoints:boss?1000000:100000});
    if(!boss&&t%4===0&&!(a.id===8&&t>74)&&!(a.id===7&&t>136))
      event(t+.1,'damage','Strike',a.id,41,{amount:4700+(i*137+t*17)%6200});
  }
}
for(const t of [7,32,58,124,155]) {
  event(t,'cast','Toxic Deluge',41,41);
  for(const [i,spell] of [[4,'Volatile Venom'],[6,'Mutagenic Venom']]){
    event(t+1+i*.22,'applydebuff',spell,41,i);
    event(t+6+i*.22,'removedebuff',spell,41,i);
  }
  event(t+11,'cast',t>120?'Blighted Sever':'Sever',41,1);
}
for(const t of [22,107]) {
  event(t,'begincast','Guillotine',41,2);event(t+5,'cast','Guillotine',41,2);
  for(const id of (t===22?[1,2,5,7,10]:[2,4,8])) {
    event(t+5.1,'damage','Guillotine',41,id,{amount:43150});
    event(t+5.2,'applydebuff','Guillotined',41,id);
  }
  if(t===107)event(t+5.5,'damage','Execute',41,4,{amount:75420});
}
for(const t of [41,91,139]){
  event(t,'cast','Gloombomb',42,42);
  for(const id of [3,7,10,11])event(t+.1,'applydebuff','Gloombomb',42,id);
  event(t+5,'damage','Gloombomb',3,6,{amount:38300});event(t+5.1,'applydebuff','Gravebound',42,6);
}
for (const t of [63,65,67,73.8])event(t,'damage','Noxious Ground',41,8,{amount:30230});
event(74,'death','Noxious Ground',41,8);
event(82,'cast','Soulbinding',42,42);
event(94,'applydebuff','Dreadmarch',42,5);
event(97,'damage','Malevolent Resonance',42,5,{amount:40230});
event(99,'cast','Soul Sever',42,2);
for(const id of [1,3,4,6,7,9])event(135.9,'damage','Venom Rupture',41,id,{amount:82100});
event(136,'death','Venom Rupture',41,7);
events.sort((a,b)=>a.timestamp-b.timestamp);
export const sample={title:'盘绕祭坛 · 教学样本',synthetic:true,fight:{id:1,name:'盘绕祭坛',kill:false,difficulty:5,startTime:0,endTime:180000,friendlyPlayers:roster.map((_,i)=>i+1)},actors,abilities,events:events.filter(e=>e.timestamp<=180000)};
