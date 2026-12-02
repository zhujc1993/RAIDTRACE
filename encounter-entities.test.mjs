import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEncounterEntities,entitiesAt} from './public/encounter-entities.mjs';

const actors=[
  {id:1,type:'Player',name:'玩家'},
  {id:2,type:'NPC',gameID:259854,name:'玛拉卡斯'},
  {id:8,type:'NPC',gameID:261218,name:'幽灵'},
  {id:9,type:'NPC',gameID:261521,name:'小怪'},
  {id:10,type:'Pet',gameID:999,name:'普通宠物'},
  {id:11,type:'Pet',gameID:261763,petOwner:1,name:'灵魂碎片'},
];
const point={x:20,y:30,hitPoints:25,maxHitPoints:100};
const event=(t,type,sourceID,targetID,abilityGameID,data={})=>({timestamp:t*1000,type,sourceID,targetID,abilityGameID,...data});
const model=events=>buildEncounterEntities({actors,abilities:[{gameID:1297445,name:'Dreadmarch'}],
  fight:{id:12,encounterID:3429,startTime:0,endTime:60000,friendlyPlayers:[1]},events});

test('两个同名幽灵独立，顺劈只清除命中实例，普通宠物不出现在地图上',()=>{
  const result=model([event(1,'summon',2,8,0,{targetInstance:1}),event(1,'summon',2,8,0,{targetInstance:2}),
    event(2,'cast',8,-1,0,{sourceInstance:1,sourceResources:point}),
    event(2,'cast',8,-1,0,{sourceInstance:2,sourceResources:{...point,x:40}}),
    event(2,'cast',10,-1,0,{sourceResources:point}),event(3,'applydebuff',8,1,1285911,{sourceInstance:2}),
    event(5,'applybuff',2,8,1307959,{targetInstance:1}),
    event(11,'applydebuff',8,1,1297445,{sourceInstance:2})]);
  assert.equal(result.entities.length,2);
  assert.equal(entitiesAt(result,8).length,1);
  assert.deepEqual(entitiesAt(result,8).map(v=>[v.x,v.fixation.targetID,v.stale]),[[40,1,true]]);
  assert.deepEqual(result.events.map(v=>v.label),['灵魂顺劈清除','追上目标']);
});

test('小怪保留实测血量与盾层，碎片拾取受持有人和时间限制',()=>{
  const result=model([event(2,'cast',9,-1,0,{sourceInstance:1,sourceResources:point}),
    event(2,'applybuff',9,9,1309105,{sourceInstance:1,targetInstance:1}),
    event(4,'removebuffstack',9,9,1309105,{sourceInstance:1,targetInstance:1,stack:1}),
    event(5,'cast',11,-1,1286839,{sourceInstance:1,sourceResources:point}),
    event(5.5,'removebuff',11,11,1286839,{sourceInstance:1,targetInstance:1}),
    event(5.55,'removedebuffstack',2,1,1286837),event(7,'death',-1,9,0,{targetInstance:1}),
    event(8,'resurrect',2,1,0)]);
  assert.deepEqual(entitiesAt(result,4).map(r=>[r.entity.kind,r.hp,r.shield]),[['coiler',.25,1]]);
  const fragment=result.entities.find(v=>v.kind==='fragment');
  assert.equal(fragment.endReason,'疑似拾取');
  assert.deepEqual(result.resurrections,[{t:8,targetID:1,sourceID:2}]);
});

test('已被灵魂撕裂命中的幽灵从最后观测点连续进入已知扇形',()=>{
  const events=[event(1,'cast',8,-1,0,{sourceResources:{x:5000,y:100}}),event(1,'applydebuff',8,1,1285911)];
  for(let t=1;t<=12;t++)events.push(event(t,'position',1,-1,0,{x:500,y:100,facing:0}));
  events.push(event(12,'cast',2,1,1286620,{sourceResources:{x:100,y:100}}),event(12,'applybuff',2,8,1307959));
  const result=model(events),at=t=>entitiesAt(result,t)[0];
  assert.equal(at(1).x,5000);
  assert.ok(at(6).x<5000 && at(6).x>at(12).x);
  assert.ok(at(12).x<=3600.001 && at(12).estimated);
});

test('有持有人和束缚记录时，从玩家到碎片首次观测点显示推算掉落，随后以真实坐标为准',()=>{
  const events=[event(2,'position',1,-1,0,{x:100,y:100}),event(2,'applydebuff',2,1,1286837),
    event(3,'cast',11,-1,1286839,{sourceResources:{x:700,y:100}}),event(4,'cast',11,-1,1286839,{sourceResources:{x:800,y:100}})];
  const result=model(events),at=t=>entitiesAt(result,t)[0];
  assert.ok(!at(1.9));assert.ok(at(2.5)?.estimated&&at(2.5).x>100&&at(2.5).x<700);
  assert.equal(at(3).x,700);assert.equal(at(3.5).x,750);assert.equal(at(4).x,800);
});
