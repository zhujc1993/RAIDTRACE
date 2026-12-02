import test from 'node:test';
import assert from 'node:assert/strict';
import {groundOrbPositions} from './public/ground-orbs.mjs';
const actors=[{id:1,name:"Zul'jan",type:'NPC',gameID:257911},{id:2,type:'Player',name:'One'},
  {id:5,type:'NPC',name:'Virulent Mutation',gameID:271982},{id:6,type:'NPC',name:'Coalesced Venom Stalker',gameID:268042}];
function event(t,type,abilityGameID,sourceID,targetID,rest) {
  return {timestamp:t*1000,type,abilityGameID,sourceID,targetID,...rest};
}
function ground(events) {
  return groundOrbPositions({actors,abilities:[],fight:{startTime:0,endTime:60000,friendlyPlayers:[2]},events},events,id=>String(id),()=>{});
}
test('ground orb coordinates survive a raid-wide rupture tick and a duplicate purple cast',()=>{
  const p={resourceActor:1,x:700,y:1200,sourceInstance:7};
  const rows=ground([event(2,'cast',1309742,5,-1,p),event(2.001,'cast',1310554,5,-1,p),
    event(4,'damage',1299838,1,2,{amount:420})]);
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].x,rows[0].y,rows[0].end,rows[0].color],[700,1200,60,'purple']);
});
test('pickup and re-deposit use observed entity position, with original owner and time',()=>{
  const rows=ground([
    event(2,'cast',1282403,6,-1,{resourceActor:1,sourceInstance:1,x:100,y:300}),
    event(4,'applydebuff',1282419,1,2,{targetResources:{x:101,y:302}}),
    event(9,'cast',1282403,6,-1,{resourceActor:1,sourceInstance:2,x:800,y:400}),
    event(9.001,'removedebuff',1282419,1,2,{targetResources:{x:800,y:400}}),
    event(11,'cast',1288624,1,-1)]);
  assert.equal(rows.length,2);assert.equal(rows[0].end,4);
  assert.equal(rows[1].actorId,2);assert.deepEqual([rows[1].x,rows[1].y,rows[1].end],[800,400,11]);
});
