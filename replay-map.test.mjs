import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTracks,trackAt} from './public/tracks.mjs';
import {buildSkills} from './public/map-skills.mjs';

const raid={fight:{startTime:0,endTime:9000,friendlyPlayers:[2]}, actors:[
  {id:1,name:"Zul'jan",gameID:257911,type:'NPC'}, {id:2,name:'Tank',type:'Player'},
  {id:3,name:'Pet',type:'Pet'},{id:4,name:'Totem',type:'NPC'},{id:5,name:'Other pull',type:'Player'}
],abilities:[],events:[]};
test('filter before camera framing, and join boss cast to observed tank debuff',()=>{
  const events=[
    {timestamp:100,type:'cast',sourceID:3,x:10000000,y:10000000,resourceActor:1},
    {timestamp:100,type:'cast',sourceID:2,x:2100,y:2050,resourceActor:1},
    {timestamp:101,type:'cast',sourceID:1,x:2000,y:2000,resourceActor:1},
    {timestamp:4000,type:'begincast',sourceID:1,targetID:-1,abilityGameID:1299684},
    {timestamp:7000,type:'cast',sourceID:1,targetID:-1,abilityGameID:1299684},
    {timestamp:7002,type:'applydebuff',sourceID:1,targetID:2,abilityGameID:1301690},
    {timestamp:7300,type:'applydebuff',sourceID:1,targetID:2,abilityGameID:1307425}];
  const data={...raid,events}, model=buildTracks(data), shapes=buildSkills(data,model.actors);
  assert.deepEqual([...model.actors.keys()],[1,2]);assert.equal(model.xmax,2100);
  assert.equal(shapes.length,1);assert.deepEqual([shapes[0].kind,shapes[0].id,shapes[0].t,shapes[0].hit],['cone',2,4,7]);
});
test('persistent boss holds its last observation; player fades over an unobserved gap',()=>{
  const samples=[{t:0,x:200,y:50},{t:10,x:800,y:500}];
  assert.equal(trackAt(samples,7,false,100),null);
  assert.equal(trackAt(samples,7,true,100).stale,true);
  assert.equal(trackAt(samples,7,true,100).x,200);
});
test('an isolated far-out reading between matching observations does not move the replay camera',()=>{
  const events=[0,100,200].map((timestamp,i)=>({timestamp,type:'position',sourceID:2,x:i===1?9000:90,y:80}));
  const model=buildTracks({...raid,events});
  assert.equal(model.xmax,90);assert.equal(trackAt(model.tracks.get(2),.1,false,100).x,90);
});
