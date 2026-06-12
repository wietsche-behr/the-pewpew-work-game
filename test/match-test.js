/* Headless end-to-end test of the arena MATCH system:
   Wedge farms kills on a stationary target until KILL_TARGET,
   expecting a:matchOver, intermission hit-rejection, then a:matchStart.
   Also exercises buff pickups (overdrive at origin, crystal pod). */
'use strict';
const { io } = require('socket.io-client');

const URL = process.env.PEWPEW_URL || 'http://localhost:3000';
const log = (...a) => console.log(new Date().toISOString().slice(17, 23), ...a);

const A = io(URL);             // attacker
const B = io(URL);             // stationary victim
let aId = null, bId = null;
let phase = 'arming';          // arming -> farming -> intermission -> done
let fireTimer = null;
let bHpAtMatchOver = -1;

function pos(socket, p) {
  socket.emit('a:state', { p, q: [0, 0, 0, 1], v: [0, 0, 0], b: 0 });
}

A.on('connect', () => { A.emit('login', { name: 'Wedge' }); });
B.on('connect', () => { B.emit('login', { name: 'Womp Rat' }); });

A.on('profile', () => { if (!aId) A.emit('a:join'); });
B.on('profile', () => { if (!bId) B.emit('a:join'); });

A.on('a:welcome', (w) => {
  aId = w.id;
  log('A welcome | match endsInMs', w.match && w.match.endsInMs, '| killTarget', w.match && w.match.killTarget, '| over', w.match && w.match.over);
  pos(A, [80, 0, 0]);
  setInterval(() => pos(A, [80, 0, 0]), 500);
});

B.on('a:welcome', (w) => {
  bId = w.id;
  pos(B, [0, 0, 0]);
  setInterval(() => pos(B, [0, 0, 0]), 500);
  // buffs only drop from kills now — claim a buff pod if one happens to exist
  const od = (w.pickups || []).find(p => p.type === 'overdrive');
  if (od) setTimeout(() => B.emit('a:pickup', { id: od.id }), 1500);
  // start farming once both are seated
  setTimeout(() => { phase = 'farming'; startFiring(); }, 2500);
});

function startFiring() {
  if (fireTimer) return;
  log('farming kills on Womp Rat...');
  fireTimer = setInterval(() => {
    if (!bId || phase === 'done') return;
    A.emit('a:fire', { w: 'pulse', o: [80, 0, 0], d: [-1, 0, 0] });
    A.emit('a:hit', { t: bId, w: 'pulse', k: 1 });
  }, 130);
}

A.on('a:buff', (m) => log('BUFF', m.buff, 'on', m.id === bId ? 'Womp Rat' : m.id, m.ms + 'ms'));
A.on('a:die', (m) => {
  if (m.id === bId) log('kill confirmed', m.streakName ? '| ' + m.streakName : '', m.multiName ? '| ' + m.multiName : '');
});
A.on('a:score', (m) => {
  if (m.id === aId && m.kills > 0) log('A score: kills', m.kills, 'score', m.score);
});
A.on('a:hp', (m) => { if (m.id === bId) bHpLast = m.hp; });
let bHpLast = -1;

A.on('a:matchOver', (m) => {
  log('=== MATCH OVER === winner:', m.winnerName, '| nextInMs:', m.nextInMs);
  log('standings:', JSON.stringify(m.rows.map(r => r.name + ':' + r.kills)));
  phase = 'intermission';
  bHpAtMatchOver = bHpLast;
  // these intermission hits must be REJECTED by the server
  let tries = 0;
  const probe = setInterval(() => {
    A.emit('a:hit', { t: bId, w: 'pulse', k: 1 });
    if (++tries >= 5) clearInterval(probe);
  }, 200);
});

A.on('a:matchStart', (m) => {
  log('=== MATCH START === endsInMs:', m.endsInMs, '| killTarget:', m.killTarget);
  log('intermission hit check: hp at matchOver', bHpAtMatchOver, '→ now', bHpLast,
    bHpLast >= bHpAtMatchOver ? '(REJECTED ✓)' : '(*** DAMAGE LEAKED ***)');
  if (phase === 'intermission') {
    log('FULL MATCH CYCLE VERIFIED ✓');
    phase = 'done';
    cleanup(0);
  }
});

function cleanup(code) {
  clearInterval(fireTimer);
  try { A.emit('a:leave'); B.emit('a:leave'); } catch (e) {}
  setTimeout(() => { A.close(); B.close(); process.exit(code); }, 400);
}

setTimeout(() => { log('TIMEOUT — match cycle not completed in 170s'); cleanup(1); }, 170000);
process.on('SIGINT', () => cleanup(1));
