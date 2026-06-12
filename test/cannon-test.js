/* Headless test of per-ship cannons ('pulse' resolves to the ship's guns):
   a fresh pilot flies an X-wing (KX9 cannon, dmg 8.5, pellets 1) — one hit
   claim must deal exactly 8.5, and an inflated k=5 claim must clamp to 8.5.
   Requires a game server (PEWPEW_URL, default localhost:3000). */
'use strict';
const { io } = require('socket.io-client');

const URL = process.env.PEWPEW_URL || 'http://localhost:3000';
const log = (...a) => console.log(new Date().toISOString().slice(17, 23), ...a);

const A = io(URL), B = io(URL);
let aId = null, bId = null, bHp = -1, phase = 0;
const pos = (s, p) => s.emit('a:state', { p, q: [0, 0, 0, 1], v: [0, 0, 0], b: 0 });
const done = (ok) => { log(ok ? 'CANNON TEST PASSED ✓' : 'CANNON TEST FAILED ✗'); process.exit(ok ? 0 : 1); };

A.on('connect', () => A.emit('login', { name: 'Cannon Tester' }));
B.on('connect', () => B.emit('login', { name: 'Target Dummy' }));
A.on('profile', () => { if (!aId) A.emit('a:join'); });
B.on('profile', () => { if (!bId) B.emit('a:join'); });

// park far from the arena center so droids and live players leave us alone
const B_POS = [0, 720, 700], A_POS = [0, 720, 580];

let bReadyAt = Infinity, started = false;
B.on('a:welcome', (w) => {
  bId = w.id;
  bReadyAt = Date.now() + 3600;
  pos(B, B_POS);
  setInterval(() => pos(B, B_POS), 400);
});
A.on('a:welcome', (w) => {
  aId = w.id;
  pos(A, A_POS);
  setInterval(() => pos(A, A_POS), 400);
  const gate = setInterval(() => {
    if (!bId || Date.now() < bReadyAt || started) return;
    clearInterval(gate);
    started = true;
    shoot(1);                                     // honest claim
    setTimeout(() => shoot(5), 600);              // inflated claim — must clamp
  }, 200);
});

function shoot(k) {
  A.emit('a:fire', { w: 'pulse', o: A_POS, d: [0, 0, 1] });
  setTimeout(() => A.emit('a:hit', { t: bId, w: 'pulse', k }), 80);
}

// B's hp baseline comes from its join snapshot (a:hp only fires on changes)
A.on('a:playerJoined', (m) => { if (m && m.name === 'Target Dummy' && bHp < 0) bHp = m.hp; });
A.on('a:welcome', (w) => {
  const b = (w.players || []).find(p => p.name === 'Target Dummy');
  if (b && bHp < 0) bHp = b.hp;
});

const drops = [];
A.on('a:hp', (m) => {
  if (m.id !== bId) return;
  if (bHp < 0) { bHp = m.hp; return; }
  const drop = bHp - m.hp;
  bHp = m.hp;
  if (drop <= 0) return;
  if (Math.abs(drop - 8.5) < 0.01) {
    drops.push(drop);
    log('hit ' + drops.length + ': -8.5 hp ✓');
    if (drops.length === 2) done(true);
  } else {
    log('(noise: -' + drop + ' hp from someone else)');
  }
});

setTimeout(() => { log('timeout — confirmed hits:', drops.length); done(false); }, 20000);
