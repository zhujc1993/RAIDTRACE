import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRecap} from './public/recap.mjs';

const players = ['张三','李四','王五'].map((name,i)=>({name,id:i+1,type:'Player',subType:'Mage'}));
const actors = [...players,{id:10,type:'NPC',gameID:259854,name:'Hex Lord Malacrass'},
  {id:11,type:'NPC',gameID:261521,name:'Spiteful Soulcoiler'},{id:12,type:'NPC',gameID:261218,name:'Manifestation of Dread'},
  {id:-1,type:'NPC',gameID:0,name:'Environment'}];
const abbreviations = [[1309105,'Spirit Shield'],[1310881,'Gloombomb'],[1310883,'Gloombomb'],
  [1286918,'Eternal Nightfall'],[1286912,'Veil of Twilight'],[1297445,'Dreadmarch'],[1285911,'Unnerving Fixation']];
const event = (sec,type,abilityGameID,sourceID,targetID,extra={}) =>
  ({timestamp:10000+sec*1000,type,abilityGameID,sourceID,targetID,fight:12,...extra});
const run=events=>buildRecap({actors,abilities:abbreviations.map(([gameID,name])=>({gameID,name})),
  fight:{id:12,encounterID:3429,startTime:10000,endTime:110000,friendlyPlayers:[1,2,3]},events});

test('首死使用当前场首条玩家死亡的正式致死技能',()=>{
  const result=run([event(6,'death',0,-1,1,{killingAbilityGameID:1287722}),
    event(3,'death',0,-1,11),event(1,'death',0,-1,2,{fight:13}),event(13,'death',0,-1,2,{killingAbilityGameID:1299838})]);
  assert.equal(result.firstDeath.t,6);
  assert.equal(result.firstDeath.result,'死于灵魂抹除');
  assert.deepEqual(result.firstDeath.players.map(a=>a.name),['张三']);
  assert.equal(result.issues[0].label,'毒液爆裂致死');
});

test('炸弹点名者、额外波及者及每个小怪实例的破盾分别核对',()=>{
  const waves=[event(2,'applybuff',1309105,11,11,{targetInstance:1}),event(2,'applybuff',1309105,11,11,{targetInstance:2}),
    event(3,'applydebuff',1310881,10,1),event(3,'applydebuff',1310881,10,2),
    event(8,'damage',1310883,10,1,{amount:800}),event(8,'damage',1310883,10,2,{amount:500}),event(8,'damage',1310883,10,3,{amount:500}),
    event(8,'removebuff',1309105,11,11,{targetInstance:1}),event(20,'removebuff',1309105,11,11,{targetInstance:2})];
  const r=run(waves);assert.equal(r.issues.length,1);assert.equal(r.issues[0].t,8);assert.match(r.issues[0].result,/护盾击破 1\/2.*王五.*仍然存在/);
  const normal=run(waves.filter(e=>e.targetInstance!==2&&e.targetID!==3));
  assert.deepEqual(normal.issues,[]);assert.match(normal.clear[0],/1 轮/);
  const unknown=run(waves.filter(e=>e.targetID!==3&&e.type!=='removebuff'));assert.deepEqual(unknown.issues,[]);assert(unknown.unknown.includes('暗影炸弹'));
});

test('夜幕开读、打断、施法完成和记录截断不混淆',()=>{
  const events=[event(4,'begincast',1286918,10,-1),event(7,'removebuff',1286912,10,10),
    event(7.5,'interrupt',123,1,10,{extraAbilityGameID:1286918})];
  const p=run(events);assert.deepEqual(p.issues,[]);assert.match(p.outcomes[0].result,/护盾已破，成功打断/);
  const fail=run([...events,event(20,'begincast',1286918,10,-1),event(35,'cast',1286918,10,-1)]);
  assert.equal(fail.issues[0].t,35);assert(!fail.clear.some(n=>n.includes('永恒')));
  assert(run(events.slice(0,1)).unknown.includes('永恒夜幕'));
});

test('普通环境点名和幽灵追上使用不同证据',()=>{
  const f=[event(1,'applydebuff',1285911,12,1,{sourceInstance:2}),event(5,'cast',1285643,10,-1),
    event(5.5,'applydebuff',1297445,-1,1)];
  assert.deepEqual(run(f).issues,[]);
  const r=run([...f,event(15,'applydebuff',1297445,12,1,{sourceInstance:2})]);assert.equal(r.issues[0].t,15);
  assert.match(r.issues[0].result,/凝视 14 秒/);
});
