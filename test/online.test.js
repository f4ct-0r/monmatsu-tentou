const test = require('node:test');
const assert = require('node:assert');
const L = require('../logic.js');
const O = require('../online.js');
const D = require('../sets.js');

const set1 = () => ({ id: 's01', title: 'お題01', answers: D.answerTexts(D.getSet('s01')) });
function room() {
  let hs = O.hostCreate({ code: 'ABC234', hostPid: 'hostpid1', hostName: 'ホスト', mult: 1.5 });
  hs = O.hostHello(hs, 'player01', 'たろう');
  hs = O.hostHello(hs, 'player02', 'はなこ');
  return hs;
}

test('room code gen / normalize', () => {
  const c = O.genCode(() => 0.5);
  assert.strictEqual(c.length, 6);
  assert.strictEqual(O.normCode(' abc-234 '), 'ABC234');
  assert.strictEqual(O.normCode('ABC23'), null);
  assert.strictEqual(O.normCode('ABCO10'), null);
});

test('lobby view never has answers', () => {
  const v = O.publicView(room());
  assert.strictEqual(v.phase, 'lobby');
  assert.strictEqual(v.players.length, 2);
  assert.ok(!('slots' in v));
});

test('start + public view hides unrevealed answers', () => {
  const r = O.hostStart(room(), set1());
  assert.ok(r.ok);
  const v = O.publicView(r.hs);
  assert.strictEqual(v.n, 6); assert.strictEqual(v.limit, 10); // 6×1.5=9 → 2人で割り切れるよう 10
  assert.strictEqual(v.turn.per, 5); assert.strictEqual(v.turn.cur, 'player01');
  const json = JSON.stringify(v);
  for (const a of set1().answers) assert.ok(!json.includes(a), 'leaked ' + a);
});

test('ask: only current turn, sanitized, capped', () => {
  let hs = O.hostStart(room(), set1()).hs;
  assert.ok(!O.hostAsk(hs, 'player02', 'まだ番じゃない').ok);
  assert.ok(!O.hostAsk(hs, 'stranger1', 'x').ok);
  assert.ok(!O.hostAsk(hs, 'player01', '   ').ok);
  let r = O.hostAsk(hs, 'player01', '  好きな\n動物は？ ');
  assert.ok(r.ok); hs = r.hs;
  assert.strictEqual(hs.queue[0].text, '好きな 動物は？');
  assert.ok(!O.hostAsk(hs, 'player01', 'もう一問').ok);
  hs = O.hostAnswer(hs, 0, r.qid);
  r = O.hostAsk(hs, 'player02', 'あ'.repeat(200)); assert.ok(r.ok);
  assert.strictEqual(L.cpLen(r.hs.queue[0].text), 80);
});

test('turn plan: equal per person', () => {
  assert.deepStrictEqual(O.turnPlan(6, 2.0, 1), { base: 12, per: 12, total: 12 });
  assert.deepStrictEqual(O.turnPlan(6, 2.0, 3), { base: 12, per: 4, total: 12 });
  assert.deepStrictEqual(O.turnPlan(6, 2.0, 5), { base: 12, per: 3, total: 15 });
  assert.deepStrictEqual(O.turnPlan(6, 1.5, 4), { base: 9, per: 3, total: 12 });
});

test('turn rotation, verbal counts for current, skip, undo restores turn', () => {
  let hs = O.hostHello(room(), 'player03', 'じろう');
  hs = O.hostStart(hs, set1()).hs; // 1.5 → 9 → 3人で1人3回
  assert.strictEqual(hs.turn.per, 3);
  assert.strictEqual(O.currentPid(hs), 'player01');
  hs = O.hostAnswer(hs, 0, null);
  assert.strictEqual(hs.turn.used.player01, 1);
  assert.strictEqual(O.currentPid(hs), 'player02');
  assert.strictEqual(O.publicView(hs).history[0].by, 'player01');
  hs = O.hostSkipTurn(hs);
  assert.strictEqual(O.currentPid(hs), 'player03'); assert.strictEqual(hs.turn.used.player02, 0);
  hs = O.hostAnswer(hs, 1, null);
  assert.strictEqual(O.currentPid(hs), 'player01');
  hs = O.hostUndo(hs);
  assert.strictEqual(O.currentPid(hs), 'player03'); assert.strictEqual(hs.turn.used.player03, 0);
});

test('exhausted players are skipped; offline current auto-advances', () => {
  let hs = O.hostHello(room(), 'player03', 'じろう');
  hs = O.hostSetMult(hs, 1.0);
  hs = O.hostStart(hs, set1()).hs; // 6 → 1人2回
  hs = O.hostPresence(hs, 'player01', false);
  assert.strictEqual(O.currentPid(hs), 'player02', 'offline current skipped');
  hs = O.hostAnswer(hs, 0, null); // p2:1
  assert.strictEqual(O.currentPid(hs), 'player03');
  hs = O.hostAnswer(hs, 0, null); // p3:1 → next p1 offline → p2
  assert.strictEqual(O.currentPid(hs), 'player02');
  hs = O.hostAnswer(hs, 0, null); // p2:2
  assert.strictEqual(O.currentPid(hs), 'player03');
  hs = O.hostAnswer(hs, 0, null); // p3:2 → only offline p1 left
  assert.strictEqual(O.currentPid(hs), 'player01', 'falls back to offline player');
  hs = O.hostPresence(hs, 'player01', true);
  hs = O.hostAnswer(hs, 0, null); hs = O.hostAnswer(hs, 0, null);
  assert.strictEqual(hs.phase, 'ended'); assert.strictEqual(O.publicView(hs).status, 'lost');
});

test('late joiner spectates; start needs a player; give up', () => {
  let hs = O.hostCreate({ code: 'ABC234', hostPid: 'hostpid1', hostName: 'h' });
  assert.ok(!O.hostStart(hs, set1()).ok);
  hs = O.hostStart(room(), set1()).hs;
  hs = O.hostHello(hs, 'late0001', 'おそい');
  assert.ok(!O.publicView(hs).turn.order.includes('late0001'));
  const r = O.hostAsk(hs, 'late0001', 'x'); assert.ok(!r.ok && /観戦/.test(r.error));
  hs = O.hostGiveUp(hs);
  const v = O.publicView(hs);
  assert.strictEqual(v.status, 'lost'); assert.strictEqual(v.unrevealed.length, 6);
});

test('answer to a queued question, repeat, undo, verbal', () => {
  let hs = O.hostStart(room(), set1()).hs;
  const r = O.hostAsk(hs, 'player01', '好きな動物は？'); hs = r.hs;
  hs = O.hostAnswer(hs, 0, r.qid);
  assert.strictEqual(hs.queue.length, 0);
  let v = O.publicView(hs);
  assert.deepStrictEqual(v.slots, ['ゴリラ']);
  assert.strictEqual(v.history[0].q, '好きな動物は？'); assert.strictEqual(v.history[0].by, 'player01');
  assert.strictEqual(v.lastReveal.text, 'ゴリラ');
  hs = O.hostAnswer(hs, 0, null); // 口頭・既出（player02 の番）
  v = O.publicView(hs);
  assert.strictEqual(v.used, 2); assert.strictEqual(v.history[1].isNew, false); assert.strictEqual(v.history[1].q, null);
  assert.strictEqual(v.history[1].by, 'player02');
  hs = O.hostUndo(hs);
  assert.strictEqual(O.publicView(hs).used, 1);
  assert.strictEqual(O.hostAnswer(hs, 0, 'q999'), hs, 'unknown qid ignored');
});

test('win ends game, clears queue; lost reveals rest', () => {
  let hs = O.hostStart(room(), set1()).hs;
  hs = O.hostAsk(hs, 'player01', 'x').hs;
  for (let i = 0; i < 6; i++) hs = O.hostAnswer(hs, i, null);
  assert.strictEqual(hs.phase, 'ended'); assert.strictEqual(hs.queue.length, 0);
  assert.strictEqual(O.publicView(hs).status, 'won');
  assert.strictEqual(O.hostUndo(hs), hs);
  let h2 = O.hostSetMult(O.hostToLobby(hs), 1.0);
  assert.strictEqual(h2.turn, null);
  h2 = O.hostStart(h2, set1()).hs;
  for (let i = 0; i < 6; i++) h2 = O.hostAnswer(h2, 0, null);
  const v = O.publicView(h2);
  assert.strictEqual(v.status, 'lost'); assert.strictEqual(v.unrevealed.length, 5); assert.strictEqual(v.round, 2);
});

test('withdraw / skip', () => {
  let hs = O.hostStart(room(), set1()).hs;
  const r = O.hostAsk(hs, 'player01', 'a'); hs = r.hs;
  assert.strictEqual(O.hostWithdraw(hs, 'player02', r.qid), hs);
  assert.strictEqual(O.acceptView(null, O.publicView(hs)).turn.cur, 'player01');
  assert.strictEqual(O.hostWithdraw(hs, 'player01', r.qid).queue.length, 0);
  assert.strictEqual(O.hostSkip(hs, r.qid).queue.length, 0);
});

test('acceptView: seq ordering and sanitizing', () => {
  let hs = O.hostStart(room(), set1()).hs;
  hs = O.hostAnswer(hs, 2, null);
  const v1 = O.acceptView(null, O.publicView(hs));
  assert.strictEqual(v1.slots[0], 'ハズレのディズニーキャスト');
  const older = Object.assign({}, O.publicView(hs), { seq: v1.seq - 1 });
  assert.strictEqual(O.acceptView(v1, older), v1);
  assert.strictEqual(O.acceptView(v1, { v: 99 }), v1);
  assert.strictEqual(O.acceptView(v1, null), v1);
  const evil = Object.assign({}, O.publicView(hs), { seq: v1.seq + 5, n: 9999 });
  assert.strictEqual(O.acceptView(v1, evil), v1);
  const evil2 = Object.assign({}, O.publicView(hs), { seq: v1.seq + 6, players: [{ pid: '../x', name: 'a' }, { pid: 'okpid1', name: 'b'.repeat(99) }] });
  const v2 = O.acceptView(v1, evil2);
  assert.strictEqual(v2.players.length, 1); assert.strictEqual(L.cpLen(v2.players[0].name), 12);
});

test('isNewReveal', () => {
  let hs = O.hostStart(room(), set1()).hs;
  const a = O.acceptView(null, O.publicView(hs));
  hs = O.hostAnswer(hs, 0, null);
  const b = O.acceptView(a, O.publicView(hs));
  assert.ok(O.isNewReveal(a, b));
  hs = O.hostHello(hs, 'player03', 'じろう');
  const c = O.acceptView(b, O.publicView(hs));
  assert.ok(!O.isNewReveal(b, c), 'unrelated update is not a reveal');
  hs = O.hostAnswer(hs, 0, null);
  assert.ok(O.isNewReveal(c, O.acceptView(c, O.publicView(hs))), 'repeat is a reveal');
});

test('host save / restore', () => {
  let hs = O.hostStart(room(), set1()).hs;
  hs = O.hostAnswer(hs, 1, null);
  const txt = JSON.stringify(Object.assign({}, hs, { savedAt: 1000 }));
  const r = O.restoreHost(txt, 2000, 10000);
  assert.strictEqual(r.game.used, 1);
  assert.ok(Object.values(r.players).every((p) => !p.online));
  assert.ok(r.seq > hs.seq);
  assert.strictEqual(O.restoreHost(txt, 999999, 10000), null);
  assert.strictEqual(O.restoreHost('{bad', 0, 1), null);
});

test('player limit and presence', () => {
  let hs = O.hostCreate({ code: 'ABC234', hostPid: 'hostpid1', hostName: 'h' });
  for (let i = 0; i < 20; i++) hs = O.hostHello(hs, 'pp' + String(i).padStart(4, '0'), 'n' + i);
  assert.strictEqual(Object.keys(hs.players).length, O.MAX_PLAYERS);
  hs = O.hostPresence(hs, 'pp0000', false);
  assert.strictEqual(hs.players.pp0000.online, false);
  hs = O.hostHello(hs, 'pp0000', '');
  assert.strictEqual(hs.players.pp0000.name, 'n0'); assert.ok(hs.players.pp0000.online);
});

test('handoff: lobby only, old host becomes player, new host accepts', () => {
  let hs = room();
  assert.ok(!O.hostHandoff(hs, 'stranger1').ok);
  const g = O.hostStart(hs, set1()).hs;
  assert.ok(!O.hostHandoff(g, 'player01').ok, 'not during game');
  hs = O.hostSetMult(hs, 3.0);
  const r = O.hostHandoff(hs, 'player01');
  assert.ok(r.ok);
  assert.strictEqual(r.payload.hostPid, 'player01'); assert.strictEqual(r.payload.hostName, 'たろう');
  assert.ok(r.payload.players.hostpid1 && !r.payload.players.player01);
  assert.ok(!JSON.stringify(r.payload).includes('ゴリラ'));
  assert.strictEqual(O.acceptHandoff(r.payload, 'player02'), null, 'only the named player accepts');
  const nh = O.acceptHandoff(JSON.parse(JSON.stringify(r.payload)), 'player01');
  assert.strictEqual(nh.hostPid, 'player01'); assert.strictEqual(nh.code, 'ABC234'); assert.strictEqual(nh.mult, 3.0);
  assert.ok(nh.seq > hs.seq);
  assert.deepStrictEqual(Object.keys(nh.players).sort(), ['hostpid1', 'player02']);
  assert.ok(Object.values(nh.players).every((p) => !p.online));
  assert.strictEqual(O.publicView(nh).hostPid, 'player01');
  assert.strictEqual(O.acceptView(null, O.publicView(nh)).hostPid, 'player01');
  const off = O.hostPresence(hs, 'player02', false);
  assert.ok(!O.hostHandoff(off, 'player02').ok, 'offline player cannot take over');
});
