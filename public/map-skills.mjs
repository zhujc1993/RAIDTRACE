const spells = new Map(Object.entries({
  1299684:'Sever',1299680:'Sever',1301690:'Sever',1286620:'Soul Sever',1286573:'Soul Sever',1307959:'Soul Sever',
  1307292:'Blighted Sever',1307279:'Blighted Sever',1307403:'Blighted Sever',1283485:'Guillotine',
  1299266:'Grim Guillotine',1310881:'Gloombomb',1282419:'Volatile Venom',1310498:'Mutagenic Venom',
  1285643:'Dreadmarch',1297445:'Dreadmarch',1299960:'Toxic Deluge',1286918:'Eternal Nightfall',1304032:'Soulbinding',1310882:'Gloombomb',
  1307425:'Guillotined',1307652:'Guillotined'
}).map(([k,v])=>[Number(k),v]));
export const moveName = {
  Dreadmarch:'恐惧进军',Sever:'撕裂', 'Soul Sever':'灵魂撕裂', 'Blighted Sever':'枯萎撕裂',Guillotine:'处斩',
  'Grim Guillotine':'残酷处斩',Gloombomb:'幽暗炸弹','Volatile Venom':'绿球','Mutagenic Venom':'紫球',
  'Toxic Deluge':'毒液倾泻','Soulbinding':'灵魂联结','Eternal Nightfall':'永恒夜幕',"Widow's Kiss":'寡妇之吻'
};
export function buildSkills(data,actors) {
  const names=new Map(data.abilities.map(a=>[a.gameID,a.name]));
  const pending=new Map(), casts=new Map(), rows=[];
  for (const e of [...data.events].sort((a,b)=>a.timestamp-b.timestamp)) {
    if(actors.get(e.sourceID)?.type!=='NPC')continue;
    const name=spells.get(e.abilityGameID) || names.get(e.abilityGameID);
    if(!moveName[name])continue;
    const t=(e.timestamp-data.fight.startTime)/1000,player=actors.get(e.targetID)?.type==='Player';
    const key=`${e.sourceID}:${name}`;
    if (e.type==='begincast') casts.set(key,t);
    if (/Sever$/.test(name)) {
      if(e.type==='cast') {
        const start=casts.get(key);
        const row={kind:'cone',name,source:e.sourceID,id:player?e.targetID:null,t:start!=null&&t-start<10?start:t,hit:t,end:t+1.3,range:name==='Blighted Sever'?45:35};
        pending.set(key,row);rows.push(row);
      } else if(['applydebuff','applydebuffstack','refreshdebuff'].includes(e.type) && player) {
        const row=pending.get(key);
        if(row && !row.id && t-row.hit<=.2) row.id=e.targetID;
      }
    } else if(e.type==='applydebuff' && player && ['Guillotine','Grim Guillotine','Gloombomb','Volatile Venom','Mutagenic Venom'].includes(name)) {
      const isAxe=name.includes('Guillotine');
      rows.push({kind:name.includes('Venom')?'carry':'circle',t,end:t+5,source:e.sourceID,id:e.targetID,name,range:isAxe?9:15});
      if(isAxe)rows.push({kind:'fixed',t:t+5,end:t+11,name:"Widow's Kiss",id:e.targetID,range:50});
    } else if(name==='Dreadmarch'&&e.type==='begincast') {
      rows.push({kind:'call',name,t,end:t+2,source:e.sourceID});
    } else if(e.type==='cast' && ['Toxic Deluge','Soulbinding','Gloombomb'].includes(name) || e.type==='begincast' && name==='Eternal Nightfall') {
      rows.push({kind:'call',name,t,end:t+2.8,source:e.sourceID});
    }
  }
  return rows.sort((a,b)=>a.t-b.t);
}
