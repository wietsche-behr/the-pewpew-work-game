/* Headless arena pilot for testing the 3D arena server.
   Usage: node test/arena-bot.js [name]
   Logs in, joins the arena, flies smooth waypoint circuits inside
   radius 500 (a:state at 15Hz, nose pointed along travel), fires
   pulse volleys at the nearest known player within 700u roughly
   once a second, claims a:hit only when a real target's last-known
   position is within 900u and a 25% roll passes, and logs every
   arena event it receives — one compact line each. Ctrl+C exits. */
'use strict';

const { io } = require('socket.io-client');

const name = (process.argv[2] || 'Arena Bot').slice(0, 16);
const socket = io('http://localhost:3000');
const log = (...a) => console.log(new Date().toISOString().slice(17, 23), ...a);

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const fmt = (v) => (Array.isArray(v) ? '[' + v.map(n => Math.round(n)).join(',') + ']' : String(v));
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/* ---------------- state ---------------- */

const SPEED = 165;          // cruise speed, u/s
const TICK_MS = 1000 / 15;  // a:state send rate
const FLY_RADIUS = 500;     // waypoint circuits stay inside this radius

let myId = null;
let joined = false;
let alive = false;
let joinSent = false;
let shuttingDown = false;

const others = new Map();   // id -> {id, name, droid, alive, p}
const pos = [0, 0, 0];
const vel = [0, 0, 0];
let waypoint = pickWaypoint();

function pickWaypoint() {
  const u = Math.random() * 2 - 1;
  const t = Math.random() * Math.PI * 2;
  const r = 120 + Math.random() * (FLY_RADIUS - 120);
  const s = Math.sqrt(1 - u * u);
  return [Math.cos(t) * s * r, u * r, Math.sin(t) * s * r];
}

function nameOf(id) {
  if (id === null || id === undefined) return 'world';
  if (id === myId) return 'ME';
  const o = others.get(id);
  return o ? o.name : id;
}

// quaternion pointing a -Z-forward ship along direction d (up ≈ +Y)
function faceQuat(d) {
  const fl = Math.hypot(d[0], d[1], d[2]);
  if (fl < 1e-3) return [0, 0, 0, 1];
  const fx = d[0] / fl, fy = d[1] / fl, fz = d[2] / fl;
  const zx = -fx, zy = -fy, zz = -fz;
  let xx = zz, xy = 0, xz = -zx;                 // x = up × z
  const xl = Math.hypot(xx, xy, xz);
  if (xl < 1e-4) { xx = 1; xy = 0; xz = 0; } else { xx /= xl; xy /= xl; xz /= xl; }
  const yx = zy * xz - zz * xy;                  // y = z × x
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const m00 = xx, m01 = yx, m02 = zx;
  const m10 = xy, m11 = yy, m12 = zy;
  const m20 = xz, m21 = yz, m22 = zz;
  const tr = m00 + m11 + m22;
  let qx, qy, qz, qw;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    qw = 0.25 * s; qx = (m21 - m12) / s; qy = (m02 - m20) / s; qz = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / s; qx = 0.25 * s; qy = (m01 + m10) / s; qz = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / s; qx = (m01 + m10) / s; qy = 0.25 * s; qz = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / s; qx = (m02 + m20) / s; qy = (m12 + m21) / s; qz = 0.25 * s;
  }
  return [r3(qx), r3(qy), r3(qz), r3(qw)];
}

/* ---------------- flight: smooth waypoint circuits at 15Hz ---------------- */

const stateTimer = setInterval(() => {
  if (!joined || !alive) return;
  const dt = TICK_MS / 1000;
  let dx = waypoint[0] - pos[0];
  let dy = waypoint[1] - pos[1];
  let dz = waypoint[2] - pos[2];
  let d = Math.hypot(dx, dy, dz);
  if (d < 60) {
    waypoint = pickWaypoint();
    dx = waypoint[0] - pos[0];
    dy = waypoint[1] - pos[1];
    dz = waypoint[2] - pos[2];
    d = Math.hypot(dx, dy, dz) || 1;
  }
  // ease velocity toward the waypoint for believable banking turns
  vel[0] += ((dx / d) * SPEED - vel[0]) * 0.12;
  vel[1] += ((dy / d) * SPEED - vel[1]) * 0.12;
  vel[2] += ((dz / d) * SPEED - vel[2]) * 0.12;
  pos[0] += vel[0] * dt;
  pos[1] += vel[1] * dt;
  pos[2] += vel[2] * dt;
  socket.emit('a:state', {
    p: [r2(pos[0]), r2(pos[1]), r2(pos[2])],
    q: faceQuat(vel),
    v: [r2(vel[0]), r2(vel[1]), r2(vel[2])],
    b: 0
  });
}, TICK_MS);

/* ---------------- gunnery: pulse volleys about every 1s ---------------- */

let fireTimer = setTimeout(fireLoop, 1200);

function fireLoop() {
  fireTimer = setTimeout(fireLoop, 850 + Math.random() * 350);
  if (!joined || !alive) return;
  let target = null, best = Infinity;
  for (const o of others.values()) {
    if (!o.alive || !o.p) continue;
    const d = dist3(pos, o.p);
    if (d < best) { best = d; target = o; }
  }
  if (!target || best > 700) return;
  const dx = target.p[0] - pos[0];
  const dy = target.p[1] - pos[1];
  const dz = target.p[2] - pos[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  const dir = [r3(dx / len), r3(dy / len), r3(dz / len)];
  socket.emit('a:fire', {
    w: 'pulse',
    o: [r2(pos[0] + dir[0] * 8), r2(pos[1] + dir[1] * 8), r2(pos[2] + dir[2] * 8)],
    d: dir
  });
  log('>> a:fire at', target.name, Math.round(best) + 'u');
  if (best <= 900 && Math.random() < 0.25) {
    socket.emit('a:hit', { t: target.id, w: 'pulse', k: 1 });
    log('>> a:hit claim on', target.name);
  }
}

/* ---------------- login / join ---------------- */

socket.on('connect', () => {
  log('connected, logging in as', name);
  socket.emit('login', { name });
});

socket.on('profile', (p) => {
  log('<< profile xp', p.xp, 'ship', p.selected);
  if (!joinSent) {
    joinSent = true;
    socket.emit('a:join', {});
    log('>> a:join');
  }
});

socket.on('connect_error', (e) => log('connect_error:', e.message));
socket.on('disconnect', (reason) => log('disconnected:', reason));

/* ---------------- arena events (one compact log line each) ---------------- */

socket.on('a:welcome', (d) => {
  myId = d.id;
  joined = true;
  alive = true;
  pos[0] = d.you.pos[0]; pos[1] = d.you.pos[1]; pos[2] = d.you.pos[2];
  vel[0] = vel[1] = vel[2] = 0;
  waypoint = pickWaypoint();
  others.clear();
  for (const s of d.players) {
    if (s.id === myId) continue;
    others.set(s.id, { id: s.id, name: s.name, droid: s.droid, alive: s.hp > 0, p: s.p.slice() });
  }
  log('<< a:welcome id', d.id, '| players', d.players.length, '| pickups', d.pickups.length,
    '| hp', d.you.hp + '/' + d.you.maxHp, '| pos', fmt(d.you.pos));
});

socket.on('a:full', () => {
  log('<< a:full — arena at capacity, exiting');
  shutdown(1);
});

socket.on('a:playerJoined', (s) => {
  others.set(s.id, { id: s.id, name: s.name, droid: s.droid, alive: s.hp > 0, p: s.p.slice() });
  log('<< a:playerJoined', s.name, s.droid ? '(droid)' : 'lvl ' + s.level, fmt(s.p));
});

socket.on('a:playerLeft', (d) => {
  log('<< a:playerLeft', nameOf(d.id));
  others.delete(d.id);
});

socket.on('a:state', (d) => {
  const o = others.get(d.id);
  if (o) o.p = d.p;
  log('<< a:state', nameOf(d.id), fmt(d.p), d.b ? 'BOOST' : '');
});

socket.on('a:fire', (d) => log('<< a:fire', nameOf(d.id), d.w, fmt(d.o)));

socket.on('a:hp', (d) => log('<< a:hp', nameOf(d.id), 'hp', d.hp, 'sh', d.sh, 'by', nameOf(d.by)));

socket.on('a:die', (d) => {
  if (d.id === myId) alive = false;
  else { const o = others.get(d.id); if (o) o.alive = false; }
  log('<< a:die', nameOf(d.id), 'by', nameOf(d.by), 'w', d.w,
    d.streakName ? '| ' + d.streakName : '', d.multiName ? '| ' + d.multiName : '');
});

socket.on('a:respawn', (d) => {
  if (d.id === myId) {
    alive = true;
    pos[0] = d.pos[0]; pos[1] = d.pos[1]; pos[2] = d.pos[2];
    vel[0] = vel[1] = vel[2] = 0;
    waypoint = pickWaypoint();
  } else {
    const o = others.get(d.id);
    if (o) { o.alive = true; o.p = d.pos.slice(); }
  }
  log('<< a:respawn', nameOf(d.id), fmt(d.pos), 'hp', d.hp + '/' + d.maxHp, 'protect', d.protectMs + 'ms');
});

socket.on('a:loadout', (d) => log('<< a:loadout', d.w, 'ammo', d.ammo === -1 ? 'inf' : d.ammo));
socket.on('a:ammo', (d) => log('<< a:ammo', d.ammo));
socket.on('a:pickupTaken', (d) => log('<< a:pickupTaken', d.id, 'by', nameOf(d.by)));
socket.on('a:pickupSpawn', (d) => log('<< a:pickupSpawn', d.id, d.type, fmt(d.pos)));
socket.on('a:score', (d) => log('<< a:score', nameOf(d.id), 'k', d.kills, 'd', d.deaths, 'score', d.score));
socket.on('a:announce', (d) => log('<< a:announce [' + d.kind + ']', d.msg, d.sub || ''));
socket.on('a:protect', (d) => log('<< a:protect', nameOf(d.id), d.until + 'ms'));

/* ---------------- clean exit ---------------- */

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(stateTimer);
  clearTimeout(fireTimer);
  try { socket.emit('a:leave', {}); } catch (e) { /* socket already gone */ }
  setTimeout(() => {
    socket.close();
    process.exit(code);
  }, 150);
}

process.on('SIGINT', () => {
  log('SIGINT — leaving arena');
  shutdown(0);
});
