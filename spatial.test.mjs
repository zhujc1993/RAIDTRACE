import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './public/rules.mjs';

const actors = [{ id: 9, type: 'NPC', name: "Zul'jan" }, ...[1, 2, 3].map(id => ({ id, type: 'Player', name: `P${id}` }))];
const e = (t, type, abilityGameID, sourceID, targetID, extra = {}) => ({
  timestamp: t * 1000, type, abilityGameID, sourceID, targetID, ...extra,
});
const carry = (x, y, spell = 1310498) => [e(1, 'applydebuff', spell, 9, 2),
  e(6, 'removedebuff', spell, 9, 2, { targetResources: { x, y } })];
const sever = (t = 9, spell = 1299680) => e(t, 'cast', spell, 9, 1, {
  sourceResources: { x: 1000, y: 1000 }, targetResources: { x: 2000, y: 1000 },
});
function rules(events, difficulty = 5) {
  return analyze({ actors, events, fight: { startTime: 0, endTime: 60000, difficulty } }).findings;
}
test('a 40-yard drop is skipped by ordinary Sever and lies inside final Blighted Sever', () => {
  const f = rules([...carry(5000, 1000), sever(), sever(12, 1307279), e(16, 'cast', 1299960, 9, 9)]);
  assert.equal(f.find(row => row.rule === 'orb-likely-cleared')?.t, 12);
  assert.equal(f.find(row => row.rule === 'orb-loose'), undefined);
});
test('purple outside all observed cones merits qualified review at Deluge, except with an uncertain intervening cast', () => {
  const ds = [...carry(1000, 3000), sever()];
  const deluge = e(20, 'cast', 1299960, 9, 9);
  assert.equal(rules([...ds, deluge]).find(row => row.rule === 'orb-loose')?.severity, 'warn');
  assert.equal(rules([...ds, e(16, 'cast', 1299680, 9, 1), deluge]).find(row => row.rule === 'orb-loose'), undefined);
  assert.equal(rules([...carry(1000, 3000, 1282419), sever(9, 1307279), deluge]).find(row => row.rule === 'orb-loose'), undefined);
});
test('death near removal, early removal and repickup each suppress a loose-purple finding', () => {
  const deluge = e(20, 'cast', 1299960, 9, 9);
  const ordinary = carry(1000, 3000);
  const picked = e(8, 'applydebuff', 1310498, 9, 3, { targetResources: { x: 1050, y: 3000 } });
  assert.ok(rules([...ordinary, picked]).some(row => row.rule === 'orb-raised'));
  for (const events of [[...ordinary, picked], [...ordinary, e(6.1, 'death', 0, 9, 2)],
    [ordinary[0], { ...ordinary[1], timestamp: 2200 }]]) {
    assert.ok(!rules([...events, sever(), deluge]).some(row => row.rule === 'orb-loose'));
  }
});
test('axe wave combines hits and auras by player; text distinguishes heroic and mythic', () => {
  const events = [e(8, 'damage', 1283489, 9, 1, { amount: 35 }),
    e(8.15, 'applydebuff', 1307425, 9, 1), e(8.16, 'applydebuff', 1307425, 9, 2)];
  for (const [difficulty, match] of [[4, /英雄/], [5, /史诗/]]) {
    const f = rules(events, difficulty).find(row => row.rule === 'axe-impact');
    assert.match(f.detail, /2 名/);
    assert.match(f.detail, match);
    assert.equal(f.severity, 'info');
  }
});

test('replay uses the original coordinates and closes a tracked drop when a later sever reaches it', () => {
  const events = [...carry(5000, 1000), sever(), sever(12, 1307279)];
  const offset = 300000;
  const { spatialDrops } = analyze({ actors, events: events.map(e => ({ ...e, timestamp: e.timestamp + offset })),
    fight: { startTime: offset, endTime: offset + 60000 } });
  assert.deepEqual(spatialDrops, [{ t: 6, end: 12, x: 5000, y: 1000, color: 'purple', actorId: 2, reason: 'likely-clear' }]);
});
