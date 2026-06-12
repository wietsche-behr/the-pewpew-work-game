/* ============================================================
   THE PEWPEW WORK GAME — 3D arena (server room)
   Free-for-all space arena: state relay, hit validation,
   kills/streaks/assists/XP, weapon & repair pickups, AI droids.
   Wired by server.js:
     const arena = createArena(io, deps);
     io.on('connection', s => arena.bindSocket(s));
   ============================================================ */
'use strict';

const { ARENA, WEAPONS, PICKUPS, cannonFor, STREAKS, MULTIKILLS, XP_ARENA, arenaStats } =
  require('../shared/arena-data');
const { levelFromXp } = require('../shared/ships');

const ROOM = 'arena3d';
const ORIGIN = [0, 0, 0];

/* ---------------- local tuning (gameplay values not in shared data) ---------------- */

const ASSIST_WINDOW_MS = 10000;  // damage within this window before a kill earns an assist
const SHIELD_CAP = 100;          // deflector cells stack shield up to this much
const PICKUP_CLAIM_DIST = 60;    // lenient claim distance (covers PICKUP_RADIUS + lag)
const FIRE_MIN_GAP_MS = 40;      // volleys may not arrive closer together than this
const FIRE_MAX_PER_SEC = 25;
const SPAWN_RADIUS = 700;        // the 12 spawn points sit on a sphere of this radius

const DROID_HP = 90;
const DROID_RESPAWN_MS = 6000;
const DROID_NAMES = ['T3-DROID-01', 'IG-DROID-02'];
const DROID_SHIPS = ['tiefighter', 'tieinterceptor'];
const DROID_WANDER_R = 600;      // droids fly waypoint circuits inside this radius
const DROID_FIRE_RANGE = 600;
const DROID_HIT_CHANCE = 0.3;    // chance a droid volley lands
const DROID_BOOST_FACTOR = 0.45; // hit-chance multiplier vs boosting targets
const TICK_MS = 66;              // droid sim + match-clock tick (~15Hz), runs only while humans > 0

/* ---------------- small math helpers ---------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, fallback) => (Number.isFinite(+v) ? +v : fallback);
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

function vec3(a) {
  if (!Array.isArray(a) || a.length < 3) return null;
  const x = +a[0], y = +a[1], z = +a[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [r2(clamp(x, -5000, 5000)), r2(clamp(y, -5000, 5000)), r2(clamp(z, -5000, 5000))];
}

function quat4(a) {
  if (!Array.isArray(a) || a.length < 4) return null;
  const x = +a[0], y = +a[1], z = +a[2], w = +a[3];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(w)) return null;
  const len = Math.hypot(x, y, z, w);
  if (len < 1e-6) return [0, 0, 0, 1];
  return [r3(x / len), r3(y / len), r3(z / len), r3(w / len)];
}

function dir3(a) {
  if (!Array.isArray(a) || a.length < 3) return null;
  const x = +a[0], y = +a[1], z = +a[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return null;
  return [r3(x / len), r3(y / len), r3(z / len)];
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// quaternion that points a -Z-forward ship from `from` toward `to` (up ≈ +Y)
function lookQuat(from, to) {
  let fx = to[0] - from[0], fy = to[1] - from[1], fz = to[2] - from[2];
  const fl = Math.hypot(fx, fy, fz);
  if (fl < 1e-6) return [0, 0, 0, 1];
  fx /= fl; fy /= fl; fz /= fl;
  const zx = -fx, zy = -fy, zz = -fz;        // ship local +Z = opposite of travel
  let xx = zz, xy = 0, xz = -zx;             // x = up × z
  const xl = Math.hypot(xx, xy, xz);
  if (xl < 1e-4) { xx = 1; xy = 0; xz = 0; } else { xx /= xl; xy /= xl; xz /= xl; }
  const yx = zy * xz - zz * xy;              // y = z × x
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  // basis columns [x y z] -> quaternion (Shoemake)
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

/* ---------------- fixed world layout ---------------- */

// 12 spawn points = icosahedron vertices scaled onto the radius-700 sphere
const SPAWN_POINTS = (() => {
  const phi = (1 + Math.sqrt(5)) / 2;
  const raw = [
    [0, 1, phi], [0, 1, -phi], [0, -1, phi], [0, -1, -phi],
    [1, phi, 0], [1, -phi, 0], [-1, phi, 0], [-1, -phi, 0],
    [phi, 0, 1], [phi, 0, -1], [-phi, 0, 1], [-phi, 0, -1]
  ];
  const s = SPAWN_RADIUS / Math.hypot(1, phi);
  return raw.map(v => [r2(v[0] * s), r2(v[1] * s), r2(v[2] * s)]);
})();

// Only health pods live at fixed spots — every other powerup arrives as a
// synchronized arena-wide event: every WEVENT_PERIOD_MS the whole lobby gets
// the SAME powerup for WEVENT_MS, then everyone reverts to their ship cannon.
const PICKUP_LAYOUT = [
  { type: 'repair', pos: [0, 320, 0] },
  { type: 'repair', pos: [640, -120, 300] },
  { type: 'repair', pos: [-640, 120, -300] },
  { type: 'repair', pos: [0, -320, 0] }
];

const WEVENT_POOL = ['flak', 'rail', 'torp', 'swarm', 'conc', 'beam', 'overdrive', 'crystal'];

function weventLabel(id) {
  return WEAPONS[id]
    ? { name: WEAPONS[id].name, color: WEAPONS[id].color }
    : { name: PICKUPS[id].name, color: PICKUPS[id].color };
}

/* ---------------- arena factory ---------------- */

module.exports = function createArena(io, deps) {
  const players = new Map();   // socket.id -> human player
  const droids = new Map();    // 'droid-N' -> AI droid
  const shotTimers = new Set();// pending droid bolt-travel timeouts
  let tickTimer = null;
  let firstBlood = false;      // reset whenever the arena empties
  const match = { endsAt: 0, over: false, interTimer: null };   // first to KILL_TARGET, or MATCH_MS clock

  const pickups = PICKUP_LAYOUT.map((def, i) => ({
    id: def.type + '-' + (i + 1),
    type: def.type,
    pos: def.pos.slice(),
    active: true,
    timer: null
  }));

  // the synchronized arena-wide power-up window
  const wevent = { active: null, endsAt: 0, nextAt: 0 };

  const broadcast = (ev, data) => io.to(ROOM).emit(ev, data);
  const getEntity = (id) => players.get(id) || droids.get(id);

  function announce(msg, sub, kind) {
    const payload = { msg, kind };
    if (sub) payload.sub = sub;
    broadcast('a:announce', payload);
  }

  function grantXp(entity, amount) {
    if (!entity || entity.droid || !entity.socket || !(amount > 0)) return;
    deps.awardXp(entity.socket, amount);
  }

  function snap(p) {
    return {
      id: p.id, name: p.name, shipId: p.shipId, level: p.level, droid: p.droid,
      p: p.p.slice(), q: p.q.slice(),
      hp: Math.max(0, r2(p.hp)), maxHp: p.maxHp, sh: r2(p.sh),
      kills: p.kills, deaths: p.deaths, score: p.score, w: p.w
    };
  }

  function snapAll() {
    const out = [];
    for (const p of players.values()) out.push(snap(p));
    for (const d of droids.values()) out.push(snap(d));
    return out;
  }

  function pickupList() {
    return pickups.map(pk => ({ id: pk.id, type: pk.type, pos: pk.pos.slice(), active: pk.active }));
  }

  /* ---------------- arena-wide power-up windows ---------------- */

  function weventInfo() {
    const now = Date.now();
    if (wevent.active) {
      const lbl = weventLabel(wevent.active);
      return { id: wevent.active, name: lbl.name, color: lbl.color, msLeft: Math.max(0, wevent.endsAt - now) };
    }
    return { nextInMs: Math.max(0, wevent.nextAt - now) };
  }

  function startWevent(now) {
    const id = WEVENT_POOL[Math.floor(Math.random() * WEVENT_POOL.length)];
    wevent.active = id;
    wevent.endsAt = now + ARENA.WEVENT_MS;
    const lbl = weventLabel(id);
    // announce the window before the loadouts so clients have context
    broadcast('a:wevent', { id, name: lbl.name, color: lbl.color, ms: ARENA.WEVENT_MS });
    announce('⚡ ' + lbl.name + ' — EVERYONE', Math.round(ARENA.WEVENT_MS / 1000) + ' SECONDS', 'streak');
    if (WEAPONS[id]) {
      for (const p of players.values()) {
        p.w = id;
        p.ammo = -1;                       // free ammo for the whole window
        p.socket.emit('a:loadout', { w: id, ammo: -1 });
      }
    } else {
      const buff = PICKUPS[id].buff;
      for (const p of players.values()) {
        p.buffs[buff] = wevent.endsAt;
        broadcast('a:buff', { id: p.id, buff, ms: ARENA.WEVENT_MS });
      }
    }
  }

  function endWevent(now) {
    if (!wevent.active) return;
    const wasWeapon = !!WEAPONS[wevent.active];
    wevent.active = null;
    wevent.endsAt = 0;
    wevent.nextAt = now + ARENA.WEVENT_PERIOD_MS;
    if (wasWeapon) {
      for (const p of players.values()) {
        p.w = 'pulse';
        p.ammo = -1;
        p.socket.emit('a:loadout', { w: 'pulse', ammo: -1 });
      }
    }
    broadcast('a:wevent', { end: 1, nextInMs: ARENA.WEVENT_PERIOD_MS });
  }

  function pushScore(p) {
    p.score = p.kills * 100 + p.assists * 30;
    broadcast('a:score', { id: p.id, kills: p.kills, deaths: p.deaths, score: p.score });
  }

  /* ---------------- match (first to KILL_TARGET kills, or the 10-minute clock) ---------------- */

  function allEntities() {
    return [...players.values(), ...droids.values()];
  }

  function matchLeader() {
    let best = null;
    for (const e of allEntities()) {
      if (!best || e.kills > best.kills || (e.kills === best.kills && e.score > best.score)) best = e;
    }
    return best;
  }

  function startMatch() {
    if (match.interTimer) { clearTimeout(match.interTimer); match.interTimer = null; }
    match.over = false;
    match.endsAt = Date.now() + ARENA.MATCH_MS;
    firstBlood = false;
    wevent.active = null;
    wevent.endsAt = 0;
    wevent.nextAt = Date.now() + ARENA.WEVENT_PERIOD_MS;
    for (const e of allEntities()) {
      e.kills = 0; e.deaths = 0; e.assists = 0; e.score = 0;
      e.streak = 0; e.multi = 0; e.lastKillAt = 0;
      e.damagers.clear();
      if (e.buffs) { e.buffs.overdrive = 0; e.buffs.crystal = 0; }
      if (e.alive) { e.hp = e.maxHp; e.sh = 0; }
      e.w = 'pulse'; e.ammo = -1;
      pushScore(e);
      if (e.alive) broadcast('a:hp', { id: e.id, hp: r2(e.hp), sh: 0, by: null });
      if (!e.droid) e.socket.emit('a:loadout', { w: 'pulse', ammo: -1 });
    }
    broadcast('a:matchStart', { endsInMs: ARENA.MATCH_MS, killTarget: ARENA.KILL_TARGET, weNextMs: ARENA.WEVENT_PERIOD_MS });
  }

  function endMatch(winner) {
    if (match.over) return;
    endWevent(Date.now());
    match.over = true;
    match.endsAt = 0;
    const rows = allEntities()
      .map(e => ({ name: e.name, kills: e.kills, deaths: e.deaths, score: e.score, droid: e.droid ? 1 : 0 }))
      .sort((a, b) => b.kills - a.kills || b.score - a.score);
    if (winner && !winner.droid) {
      grantXp(winner, XP_ARENA.MATCH_WIN);
      deps.sendProfile(winner.socket);
    }
    broadcast('a:matchOver', {
      winnerName: winner ? winner.name : '—',
      winnerId: winner ? winner.id : null,
      rows,
      nextInMs: ARENA.INTERMISSION_MS
    });
    match.interTimer = setTimeout(() => {
      match.interTimer = null;
      if (players.size > 0) startMatch();
    }, ARENA.INTERMISSION_MS);
  }

  /* ---------------- spawning ---------------- */

  function farthestSpawn(excludeId) {
    const foes = [];
    for (const p of players.values()) if (p.alive && p.id !== excludeId) foes.push(p);
    for (const d of droids.values()) if (d.alive && d.id !== excludeId) foes.push(d);
    if (!foes.length) return SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)].slice();
    let best = SPAWN_POINTS[0], bestDist = -1;
    for (const sp of SPAWN_POINTS) {
      let nearest = Infinity;
      for (const f of foes) {
        const d = dist3(sp, f.p);
        if (d < nearest) nearest = d;
      }
      if (nearest > bestDist) { bestDist = nearest; best = sp; }
    }
    return best.slice();
  }

  function respawnEntity(p) {
    p.respawnTimer = null;
    const pos = farthestSpawn(p.id);
    p.p = pos;
    p.q = lookQuat(pos, ORIGIN);
    p.v = [0, 0, 0];
    p.b = 0;
    p.hp = p.maxHp;
    p.sh = 0;
    p.alive = true;
    p.damagers.clear();
    // respawning mid power-up window re-arms the event weapon
    if (!p.droid && wevent.active && WEAPONS[wevent.active]) {
      p.w = wevent.active;
      p.ammo = -1;
    }
    const protectMs = p.droid ? 0 : ARENA.PROTECT_MS;
    p.protectUntil = protectMs ? Date.now() + protectMs : 0;
    if (p.droid) p.waypoint = randomWaypoint();
    broadcast('a:respawn', {
      id: p.id, pos: p.p.slice(), q: p.q.slice(),
      hp: p.hp, maxHp: p.maxHp, protectMs
    });
    if (!p.droid) {
      broadcast('a:protect', { id: p.id, until: protectMs });
      p.socket.emit('a:loadout', { w: p.w, ammo: p.ammo }); // loadout reset to pulse on death
    }
  }

  /* ---------------- damage / kills ---------------- */

  function applyDamage(target, dmg, byId, weaponId) {
    if (!target.alive || !(dmg > 0)) return;
    const absorbed = Math.min(target.sh, dmg);
    target.sh = r2(target.sh - absorbed);
    const rem = dmg - absorbed;
    if (rem > 0) target.hp = r2(target.hp - rem);
    if (byId) target.damagers.set(byId, Date.now());
    broadcast('a:hp', {
      id: target.id,
      hp: Math.max(0, r2(target.hp)),
      sh: Math.max(0, r2(target.sh)),
      by: byId || null
    });
    if (target.hp <= 0) killVictim(target, byId || null, weaponId);
  }

  function killVictim(victim, byId, weaponId) {
    const now = Date.now();
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    const killer = byId ? getEntity(byId) : null;
    let streakName = null, multiName = null;

    if (killer && killer !== victim) {
      killer.kills++;
      killer.streak++;
      killer.multi = (now - killer.lastKillAt <= ARENA.MULTIKILL_MS) ? killer.multi + 1 : 1;
      killer.lastKillAt = now;
      if (killer.multi >= 2) {
        multiName = MULTIKILLS[Math.min(killer.multi, MULTIKILLS.length - 1)];
      }
      const st = STREAKS.find(s => s.kills === killer.streak);
      if (st) {
        streakName = st.name;
        grantXp(killer, st.xp);
        announce(st.name, killer.name + ' — ' + killer.streak + ' KILLS', 'streak');
      }
      grantXp(killer, victim.droid ? XP_ARENA.DROID_KILL : XP_ARENA.KILL);
      if (!firstBlood && !victim.droid && !killer.droid) {
        firstBlood = true;
        grantXp(killer, XP_ARENA.FIRST_BLOOD);
        announce('FIRST BLOOD', killer.name + ' STRIKES FIRST', 'streak');
      }
      if (multiName) announce(multiName, killer.name, 'streak');
    }

    // assists: every recent damage contributor except the killer.
    // Only when there IS a killer — crashes/boundary suicides credit nobody.
    if (byId) {
      const cutoff = now - ASSIST_WINDOW_MS;
      for (const [aid, t] of victim.damagers) {
        if (t < cutoff || aid === byId) continue;
        const helper = getEntity(aid);
        if (!helper || helper === victim) continue;
        helper.assists++;
        grantXp(helper, XP_ARENA.ASSIST);
        pushScore(helper);
        if (!helper.droid) deps.sendProfile(helper.socket);
      }
    }
    victim.damagers.clear();
    victim.streak = 0;
    victim.multi = 0;
    victim.w = 'pulse';   // pickup weapons are dropped on death
    victim.ammo = -1;
    if (victim.buffs) { victim.buffs.overdrive = 0; victim.buffs.crystal = 0; }

    const die = { id: victim.id, by: byId, w: weaponId, pos: victim.p.slice() };
    if (streakName) die.streakName = streakName;
    if (multiName) die.multiName = multiName;
    broadcast('a:die', die);

    if (killer && killer !== victim) {
      pushScore(killer);
      if (!killer.droid) deps.sendProfile(killer.socket);
    }
    pushScore(victim);

    victim.respawnTimer = setTimeout(
      () => respawnEntity(victim),
      victim.droid ? DROID_RESPAWN_MS : ARENA.RESPAWN_MS
    );

    if (!match.over && killer && killer !== victim && killer.kills >= ARENA.KILL_TARGET) {
      endMatch(killer);
    }
  }

  /* ---------------- droids ---------------- */

  function randomWaypoint() {
    const u = Math.random() * 2 - 1;
    const t = Math.random() * Math.PI * 2;
    const r = 80 + Math.random() * (DROID_WANDER_R - 80);
    const s = Math.sqrt(1 - u * u);
    return [r2(Math.cos(t) * s * r), r2(u * r), r2(Math.sin(t) * s * r)];
  }

  function addDroid() {
    for (let i = 0; i < ARENA.DROIDS_MIN; i++) {
      const id = 'droid-' + (i + 1);
      if (droids.has(id)) continue;
      const pos = farthestSpawn(null);
      const d = {
        id, socket: null, droid: 1,
        name: DROID_NAMES[i % DROID_NAMES.length],
        shipId: DROID_SHIPS[i % DROID_SHIPS.length], level: 1,
        p: pos, q: lookQuat(pos, ORIGIN), v: [0, 0, 0], b: 0,
        hp: DROID_HP, maxHp: DROID_HP, sh: 0,
        kills: 0, deaths: 0, assists: 0, score: 0,
        streak: 0, multi: 0, lastKillAt: 0,
        w: 'pulse', ammo: -1,
        alive: true, protectUntil: 0,
        damagers: new Map(),
        waypoint: randomWaypoint(),
        speed: 95 + Math.random() * 55,
        nextFireAt: Date.now() + 1000 + Math.random() * 800,
        respawnTimer: null
      };
      droids.set(id, d);
      broadcast('a:playerJoined', snap(d));
      return true;
    }
    return false;
  }

  function removeDroid(d) {
    if (d.respawnTimer) { clearTimeout(d.respawnTimer); d.respawnTimer = null; }
    droids.delete(d.id);
    broadcast('a:playerLeft', { id: d.id });
  }

  function updateDroidPopulation() {
    const humans = players.size;
    const want = (humans >= 1 && humans <= 3) ? ARENA.DROIDS_MIN : 0;
    if (want === 0) {
      for (const d of [...droids.values()]) removeDroid(d);
      return;
    }
    while (droids.size < want) {
      if (!addDroid()) break;
    }
  }

  function moveDroid(d, dt) {
    let dx = d.waypoint[0] - d.p[0];
    let dy = d.waypoint[1] - d.p[1];
    let dz = d.waypoint[2] - d.p[2];
    let dist = Math.hypot(dx, dy, dz);
    if (dist < 30) {
      d.waypoint = randomWaypoint();
      dx = d.waypoint[0] - d.p[0];
      dy = d.waypoint[1] - d.p[1];
      dz = d.waypoint[2] - d.p[2];
      dist = Math.hypot(dx, dy, dz) || 1;
    }
    const vx = (dx / dist) * d.speed;
    const vy = (dy / dist) * d.speed;
    const vz = (dz / dist) * d.speed;
    d.v = [r2(vx), r2(vy), r2(vz)];
    d.p = [r2(d.p[0] + vx * dt), r2(d.p[1] + vy * dt), r2(d.p[2] + vz * dt)];
    d.q = lookQuat(d.p, d.waypoint);
  }

  function droidFire(d, now) {
    d.nextFireAt = now + 900 + Math.random() * 500;
    let target = null, best = DROID_FIRE_RANGE;
    for (const h of players.values()) {
      if (!h.alive) continue;
      const dist = dist3(d.p, h.p);
      if (dist <= best) { best = dist; target = h; }
    }
    if (!target) return;
    const ax = target.p[0] - d.p[0] + (Math.random() - 0.5) * 24;
    const ay = target.p[1] - d.p[1] + (Math.random() - 0.5) * 24;
    const az = target.p[2] - d.p[2] + (Math.random() - 0.5) * 24;
    const len = Math.hypot(ax, ay, az) || 1;
    const dir = [r3(ax / len), r3(ay / len), r3(az / len)];
    const o = [r2(d.p[0] + dir[0] * 9), r2(d.p[1] + dir[1] * 9), r2(d.p[2] + dir[2] * 9)];
    broadcast('a:fire', { id: d.id, w: 'pulse', o, d: dir });

    let chance = DROID_HIT_CHANCE;
    if (target.b) chance *= DROID_BOOST_FACTOR;
    if (Math.random() >= chance) return;
    const cw = cannonFor(d.shipId);                     // droids fire their ship's cannon too
    const travelMs = (best / cw.speed) * 1000;
    const targetId = target.id, droidId = d.id;
    const tid = setTimeout(() => {
      shotTimers.delete(tid);
      if (!droids.has(droidId) || match.over) return;   // droid removed / intermission
      const t = players.get(targetId);
      if (!t || !t.alive || t.protectUntil > Date.now()) return;
      applyDamage(t, cw.dmg * (cw.pellets || 1), droidId, 'pulse');
    }, travelMs);
    shotTimers.add(tid);
  }

  function tick() {
    const now = Date.now();
    const dt = TICK_MS / 1000;
    if (!match.over && match.endsAt && now >= match.endsAt && players.size > 0) {
      endMatch(matchLeader());           // the 10-minute clock ran out
    }
    // drive the arena-wide power-up window
    if (players.size > 0 && !match.over) {
      if (wevent.active) {
        if (now >= wevent.endsAt) endWevent(now);
      } else if (wevent.nextAt && now >= wevent.nextAt) {
        startWevent(now);
      }
    }
    for (const d of droids.values()) {
      if (!d.alive) continue;
      moveDroid(d, dt);
      io.to(ROOM).volatile.emit('a:state', { id: d.id, p: d.p, q: d.q, v: d.v, b: 0 });
      if (!match.over && now >= d.nextFireAt) droidFire(d, now);
    }
  }

  function ensureTick() {
    if (!tickTimer) tickTimer = setInterval(tick, TICK_MS);
  }

  function resetArena() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    for (const t of shotTimers) clearTimeout(t);
    shotTimers.clear();
    for (const d of [...droids.values()]) removeDroid(d);
    for (const pk of pickups) {
      if (pk.timer) { clearTimeout(pk.timer); pk.timer = null; }
      pk.active = true;
    }
    wevent.active = null;
    wevent.endsAt = 0;
    wevent.nextAt = 0;
    firstBlood = false;
    if (match.interTimer) { clearTimeout(match.interTimer); match.interTimer = null; }
    match.over = false;
    match.endsAt = 0;
  }

  /* ---------------- join / leave ---------------- */

  function matchInfo() {
    return {
      endsInMs: match.endsAt ? Math.max(0, match.endsAt - Date.now()) : ARENA.MATCH_MS,
      killTarget: ARENA.KILL_TARGET,
      over: match.over
    };
  }

  function join(socket) {
    const prof = deps.getProfile(socket);
    if (!prof) return;
    const existing = players.get(socket.id);
    if (existing) {
      socket.emit('a:welcome', {
        id: existing.id, players: snapAll(), pickups: pickupList(),
        you: { pos: existing.p.slice(), hp: Math.max(0, r2(existing.hp)), maxHp: existing.maxHp },
        match: matchInfo(), wevent: weventInfo()
      });
      return;
    }
    if (players.size >= ARENA.MAX_PLAYERS) {
      socket.emit('a:full', {});
      return;
    }
    const shipId = deps.SHIPS[prof.selected] ? prof.selected : 'xwing';
    const stats = arenaStats(deps.SHIPS[shipId]);
    const pos = farthestSpawn(null);
    const me = {
      id: socket.id, socket, droid: 0,
      name: prof.name, shipId,
      level: levelFromXp(prof.xp).level,
      p: pos, q: lookQuat(pos, ORIGIN), v: [0, 0, 0], b: 0,
      hp: stats.hp, maxHp: stats.hp, sh: 0,
      kills: 0, deaths: 0, assists: 0, score: 0,
      streak: 0, multi: 0, lastKillAt: 0,
      w: 'pulse', ammo: -1,
      alive: true, protectUntil: Date.now() + ARENA.PROTECT_MS,
      damagers: new Map(),
      buffs: { overdrive: 0, crystal: 0 },
      hitStamps: {}, fireStamps: [], lastFireAt: 0,
      fired: {},      // per-weapon {t, left}: hit claims must trace back to a real recent volley
      respawnTimer: null
    };
    players.set(socket.id, me);
    socket.join(ROOM);
    socket.emit('a:welcome', {
      id: me.id, players: snapAll(), pickups: pickupList(),
      you: { pos: me.p.slice(), hp: me.hp, maxHp: me.maxHp },
      match: matchInfo(), wevent: weventInfo()
    });
    // joining mid power-up window — hand the joiner the same gear as everyone
    if (wevent.active) {
      if (WEAPONS[wevent.active]) {
        me.w = wevent.active;
        me.ammo = -1;
        socket.emit('a:loadout', { w: me.w, ammo: -1 });
      } else {
        const buff = PICKUPS[wevent.active].buff;
        me.buffs[buff] = wevent.endsAt;
        broadcast('a:buff', { id: me.id, buff, ms: Math.max(0, wevent.endsAt - Date.now()) });
      }
    }
    socket.to(ROOM).emit('a:playerJoined', snap(me));
    broadcast('a:protect', { id: me.id, until: ARENA.PROTECT_MS });
    updateDroidPopulation();
    ensureTick();
    if (!match.endsAt && !match.over) startMatch();   // first pilot in starts the clock
  }

  function leave(socket) {
    const me = players.get(socket.id);
    if (!me) return;
    if (me.respawnTimer) { clearTimeout(me.respawnTimer); me.respawnTimer = null; }
    players.delete(socket.id);
    socket.leave(ROOM);
    broadcast('a:playerLeft', { id: me.id });
    if (players.size === 0) resetArena();
    else updateDroidPopulation();
  }

  /* ---------------- socket handlers ---------------- */

  function bindSocket(socket) {
    socket.on('a:join', () => join(socket));
    socket.on('a:leave', () => leave(socket));

    socket.on('a:state', (data) => {
      const me = players.get(socket.id);
      if (!me || !me.alive) return;
      const p = vec3(data && data.p);
      const q = quat4(data && data.q);
      const v = vec3(data && data.v);
      if (!p || !q || !v) return;
      me.p = p; me.q = q; me.v = v;
      me.b = data && data.b ? 1 : 0;
      socket.to(ROOM).volatile.emit('a:state', { id: me.id, p, q, v, b: me.b });
    });

    socket.on('a:fire', (data) => {
      const me = players.get(socket.id);
      if (!me || !me.alive || match.over) return;
      const wid = data && data.w;
      if (typeof wid !== 'string' || !Object.prototype.hasOwnProperty.call(WEAPONS, wid)) return;
      if (wid !== me.w) return;                  // can only fire the weapon actually held
      const now = Date.now();
      if (now - me.lastFireAt < FIRE_MIN_GAP_MS) return;
      me.fireStamps = me.fireStamps.filter(t => now - t < 1000);
      if (me.fireStamps.length >= FIRE_MAX_PER_SEC) return;
      me.fireStamps.push(now);
      me.lastFireAt = now;

      // open a hit budget for this volley: claims in a:hit must trace back here
      // ('pulse' resolves to the ship's own cannon — every ship fires its own guns)
      const fw = wid === 'pulse' ? cannonFor(me.shipId) : WEAPONS[wid];
      const pellets = fw.pellets || 1;
      me.fired[wid] = { t: now, left: pellets > 1 ? pellets * 2 : (fw.splash ? 6 : 2) };

      const o = vec3(data && data.o) || me.p.slice();
      const d = dir3(data && data.d) || [0, 0, -1];

      // firing ends spawn protection immediately
      if (me.protectUntil > now) {
        me.protectUntil = 0;
        broadcast('a:protect', { id: me.id, until: 0 });
      }

      socket.to(ROOM).emit('a:fire', { id: me.id, w: wid, o, d });

      // server-side ammo for the weapon actually held
      if (wid === me.w && me.ammo !== -1) {
        me.ammo--;
        if (me.ammo <= 0) {
          me.ammo = 0;
          socket.emit('a:ammo', { ammo: 0 });
          me.w = 'pulse';
          me.ammo = -1;
          socket.emit('a:loadout', { w: 'pulse', ammo: -1 });
        } else {
          socket.emit('a:ammo', { ammo: me.ammo });
        }
      }
    });

    socket.on('a:hit', (data) => {
      const me = players.get(socket.id);
      if (!me || match.over) return;
      const wid = data && data.w;
      if (typeof wid !== 'string' || !Object.prototype.hasOwnProperty.call(WEAPONS, wid)) return;
      const w = wid === 'pulse' ? cannonFor(me.shipId) : WEAPONS[wid];
      const now = Date.now();
      // every claim must trace back to a real recent a:fire of this weapon,
      // within its flight window and pellet budget (so the LAST round of an
      // ammo weapon still lands after the loadout reverts to pulse, but hits
      // can never be conjured without firing)
      const f = me.fired[wid];
      const flightMax = w.speed > 0 ? (w.range / w.speed) * 1000 + 400 : 500;
      if (!f || now - f.t > flightMax || f.left <= 0) return;
      const target = getEntity(data && data.t);
      if (!target || target === me || !target.alive) return;
      if (target.protectUntil > now) return;     // spawn-protected
      if (me.protectUntil > now) return;         // can't deal damage before first shot
      // per-weapon hit rate cap (keyed per target so flak/torp splash across
      // several ships in one volley isn't falsely rejected); slow projectiles
      // (flak/torp) get a looser cap — impact times compress vs closing targets
      const key = w.id + '|' + target.id;
      const last = me.hitStamps[key] || 0;
      const capMul = (w.speed && w.speed < 800) ? 0.3 : 0.5;
      if (now - last < w.rof * capMul) return;
      // lenient range check on last-known positions; slow projectiles get more
      // slack — the shooter may have retreated during the long flight
      const slack = (w.speed && w.speed < 800) ? 2.0 : 1.4;
      if (dist3(me.p, target.p) > w.range * slack) return;
      me.hitStamps[key] = now;
      const k = clamp(Math.round(num(data && data.k, 1)), 1, w.pellets || 1);
      f.left -= k;
      const crystal = me.buffs && me.buffs.crystal > now ? 2 : 1;
      grantXp(me, XP_ARENA.HIT);
      applyDamage(target, w.dmg * k * crystal, me.id, w.id);
    });

    socket.on('a:crash', (data) => {
      const me = players.get(socket.id);
      if (!me || !me.alive || match.over) return;
      const dmg = clamp(num(data && data.d, 0), 0, ARENA.CRASH_MAX_DMG);
      if (dmg <= 0) return;
      applyDamage(me, dmg, null, 'crash');
    });

    socket.on('a:pickup', (data) => {
      const me = players.get(socket.id);
      if (!me || !me.alive || match.over) return;
      const id = data && data.id;

      function applyPickup(def) {
        if (def.kind === 'weapon') {
          me.w = def.weapon;
          me.ammo = WEAPONS[def.weapon].ammo;
          socket.emit('a:loadout', { w: me.w, ammo: me.ammo });
        } else if (def.kind === 'repair') {
          me.hp = Math.min(me.maxHp, r2(me.hp + def.heal));
          broadcast('a:hp', { id: me.id, hp: r2(me.hp), sh: r2(me.sh), by: null });
        } else if (def.kind === 'shield') {
          me.sh = Math.min(SHIELD_CAP, r2(me.sh + def.shield));
          broadcast('a:hp', { id: me.id, hp: r2(me.hp), sh: r2(me.sh), by: null });
        } else if (def.kind === 'buff') {
          me.buffs[def.buff] = Date.now() + def.dur;
          broadcast('a:buff', { id: me.id, buff: def.buff, ms: def.dur });
        }
      }

      // fixed pod (health) — respawns after a delay
      const pk = pickups.find(p => p.id === id);
      if (!pk || !pk.active) return;
      if (dist3(me.p, pk.pos) > PICKUP_CLAIM_DIST) return;
      const def = PICKUPS[pk.type];
      if (!def) return;
      pk.active = false;
      applyPickup(def);
      broadcast('a:pickupTaken', { id: pk.id, by: me.id });
      pk.timer = setTimeout(() => {
        pk.timer = null;
        pk.active = true;
        broadcast('a:pickupSpawn', { id: pk.id, type: pk.type, pos: pk.pos.slice() });
      }, ARENA.PICKUP_RESPAWN_MS);
    });
  }

  return {
    bindSocket,
    onDisconnect(socket) { leave(socket); },
    count() { return players.size; }
  };
};
