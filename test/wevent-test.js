/* Headless test of the arena-wide power-up window:
   within ~35s of joining, BOTH pilots must get the same a:wevent — if it's
   a weapon, both get a:loadout {w, ammo:-1} and revert to 'pulse' when it
   ends; if it's a buff, both get a:buff. Also checks statics are repair-only.
   Requires a server (PEWPEW_URL, default localhost:3000). */
'use strict';
const { io } = require('socket.io-client');

const URL = process.env.PEWPEW_URL || 'http://localhost:3000';
const log = (...a) => console.log(new Date().toISOString().slice(17, 23), ...a);

const A = io(URL), B = io(URL);
const got = {
  A: { event: null, loads: [], buffed: false },
  B: { event: null, loads: [], buffed: false }
};
let ended = false;

const pos = (s, p) => s.emit('a:state', { p, q: [0, 0, 0, 1], v: [0, 0, 0], b: 0 });
const done = (ok) => { log(ok ? 'POWER-UP WINDOW TEST PASSED ✓' : 'POWER-UP WINDOW TEST FAILED ✗'); process.exit(ok ? 0 : 1); };

function check() {
  const a = got.A, b = got.B;
  if (!a.event || !b.event || !ended) return;
  if (a.event !== b.event) { log('event mismatch', a.event, b.event); return done(false); }
  const isWeapon = !['overdrive', 'crystal'].includes(a.event);
  // evaluate from the loadout history — events and loadouts can arrive in any order
  const cycleOk = (g) => {
    const i = g.loads.findIndex(l => l.w === g.event && l.ammo === -1);
    return i >= 0 && g.loads.slice(i + 1).some(l => l.w === 'pulse');
  };
  const ok = isWeapon ? (cycleOk(a) && cycleOk(b)) : (a.buffed && b.buffed);
  log('cycle result:', a.event, isWeapon ? '(weapon arm → revert on both: ' + ok + ')' : '(buff on both: ' + ok + ')');
  done(ok);
}

function wire(sock, key, name, station) {
  let myId = null;
  sock.on('connect', () => sock.emit('login', { name }));
  sock.on('profile', () => { if (!myId) sock.emit('a:join'); });
  sock.on('a:welcome', (w) => {
    myId = w.id;
    const statics = (w.pickups || []);
    if (!statics.every(p => p.type === 'repair')) { log('non-repair static pod!'); return done(false); }
    pos(sock, station);
    setInterval(() => pos(sock, station), 400);
  });
  sock.on('a:wevent', (m) => {
    if (m.end) {
      ended = true;
      log(key, 'event ended, next in', m.nextInMs, 'ms');
      setTimeout(check, 800);   // allow the revert loadouts to land
      return;
    }
    got[key].event = m.id;
    log(key, 'power-up window:', m.id, '(' + m.name + ')', m.ms + 'ms');
  });
  sock.on('a:loadout', (m) => {
    got[key].loads.push({ w: m.w, ammo: m.ammo });
  });
  sock.on('a:buff', (m) => {
    if (m.id === myId && got[key].event === m.buff) got[key].buffed = true;
  });
}

wire(A, 'A', 'Wedge', [0, 700, 600]);
wire(B, 'B', 'Womp Rat', [0, 700, 720]);

setTimeout(() => { log('timeout —', JSON.stringify(got), 'ended:', ended); done(false); }, 55000);
