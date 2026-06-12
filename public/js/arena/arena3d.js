/* ============================================================
   THE PEWPEW WORK GAME — 3D ARENA client
   Scene, pointer-lock flight controls, combat, netcode and the
   render loop. Exposes window.Arena3D = { enter(opts), active }.
   ============================================================ */
import * as THREE from 'three';
import * as Models from './models.js';
import { createHUD } from './hud.js';
/* global ArenaData, GameData, SFX */

const { ARENA, WEAPONS, PICKUPS } = ArenaData;
const SHIPS = GameData.SHIPS;

/* ---------------- tuning constants ---------------- */

const SENS_BASE = 0.0023;          // rad per px of mouse travel
const ROT_RATE = 22;               // mouse smoothing rate (1/s) — settles in ~45ms, snappy but fluid
const MOUSE_SPIKE = 500;           // px — single-event deltas beyond this are driver glitches, not hands
const LOCK_GRACE_MS = 60;          // discard mouse events right after capture (they can carry junk)
const STRAFE_MUL = 0.55;           // strafe / vertical speed as a fraction of vmax
const VMIN_FRAC = 0;               // throttle floor — 0 lets you cut engines and hover
const THROTTLE_RATE = 1.4;         // W/S throttle response per second
const ENERGY_DRAIN = 0.35;         // boost energy per second
const ENERGY_REGEN = 0.22;         // energy regen per second
const ENERGY_REGEN_DELAY = 1000;   // ms after boosting before regen starts
const FOV_BASE = 75, FOV_ZOOM = 50, FOV_BOOST = 84;
const ZOOM_SENS = 0.38;            // aiming (right-click zoom) slows the mouse right down
const CAM_BACK = 26, CAM_UP = 8;
const CAM_POS_RATE = 28;           // chase-cam position spring (tight — keeps the ship centered)
const CAM_ROT_RATE = 11;           // chase-cam rotation spring (fluid turns)
const AIM_CONVERGE = 800;          // projectiles converge to crosshair at this range
const HIT_R = ARENA.SHIP_HIT_RADIUS * 1.15;
const HARD_SNAP = 220;             // teleport (don't slide) beyond this error
const POS_FOLLOW = 0.000002;       // exp base for smooth-follow of interpolated remotes
const CRASH_IFRAMES = 800;         // ms between self-reported crashes
const BEAM_STYLE = { rail: { fade: 0.25, thick: 1 }, beam: { fade: 0.14, thick: 0.55 } };
const RAIL_POOL = 8;               // hitscan beam meshes pooled per weapon
const VOLLEY_POOL = 10;
const OWN_POOL = { pulse: 18, flak: 14, torp: 4, swarm: 14, conc: 5 };
const REMOTE_POOL = { pulse: 36, flak: 28, torp: 8, swarm: 28, conc: 10 };
const SNAP_MAX = 12;
const PEW_SIZE = { pulse: 0.3, flak: 0.55, rail: 0.85, torp: 0.7, swarm: 0.5, conc: 0.6, beam: 0.16 };
const TRAIL_MS_OWN = 48;           // engine-trail puff interval, own ship
const TRAIL_MS_REMOTE = 60;        // engine-trail puff interval, remote ships
const TAG_RANGE = 1500;            // nametags visible out to this distance
const ARROW_RANGE = 1600;          // off-screen edge arrows out to this distance

/* ---------------- module-scope scratch (zero per-frame allocs) ---------------- */

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3();
const _v7 = new THREE.Vector3(), _v8 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const FORWARD = new THREE.Vector3(0, 0, -1);
const ORIGIN = new THREE.Vector3(0, 0, 0);
const qRadarInv = new THREE.Quaternion();   // for hud radar callback

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;

/* reused wire payloads */
const statePayload = { p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], b: 0 };
const firePayload = { w: 'pulse', o: [0, 0, 0], d: [0, 0, 0] };
const hitPayload = { t: '', w: '', k: 1 };
const crashPayload = { d: 0 };
const pickupPayload = { id: '' };

/* reused HUD arrays + object pools */
const contactsArr = [], contactPool = [];
const tagsArr = [], tagPool = [];
const arrowsArr = [], arrowPool = [];
const rowsArr = [], rowPool = [];
const cmpScore = (a, b) => b.score - a.score;

/* ---------------- session state ---------------- */

let active = false, exiting = false, welcomed = false;
let socket = null, profile = null, onExitCb = null;
let canvas = null, renderer = null, scene = null, camera = null;
let hud = null;                                  // created once, reused across enters
let env = null, asteroidSpheres = null;
let explosions = null, muzzles = null, trails = null, dust = null;

let myId = null, myShipId = 'xwing', myStats = null;
let myGroup = null, myEngines = null, myShield = null;
let myEngineColor = '#7fd4ff';
const myPos = new THREE.Vector3();
const myVel = new THREE.Vector3();
const myQuat = new THREE.Quaternion();
let throttle = 0.65;               // 0..1 → cruise speed between vmin and vmax
let flipUntil = 0, lastFlipAt = -1e9;
const flipQuat = new THREE.Quaternion();
let lastTrailT = 0;
let nearTarget = false;            // a live enemy sits near the crosshair (sticky-aim + hot reticle)
let myHp = 100, myMaxHp = 100, mySh = 0, energy = 1;
let alive = true, protectUntil = 0;
let myKills = 0, myDeaths = 0, myScore = 0;
let lastXpSeen = 0;

let myWeaponId = 'pulse', myAmmo = -1, nextFireAt = 0;
let myCannon = null, myBarrelIdx = 0;   // my ship's signature cannon ('pulse' slot)
let fireHeld = false, firePressed = false, zoomHeld = false;
let lockTargetId = null, lockMs = 0, lockShown = false, lockChimed = false;
const myBuffs = { overdrive: 0, crystal: 0 };
let matchEndsAt = 0, killTarget = ARENA.KILL_TARGET, intermission = false;
let matchBucket = -1, miniTimer = 0;
let weEndsAt = 0, weNextAt = 0, weName = '', weColor = '';   // arena-wide power-up window
const buffsArr = [];               // reused rows for hud.buffs
const miniArr = [];                // reused rows for hud.miniBoard

let keys = {};
let yawPend = 0, pitchPend = 0;
let lockGraceUntil = 0;
let pointerLocked = false, paused = false, tabHeld = false;
let userSens = 1, invertY = false, thirdPerson = true;
let menuOpts = null;

let frameNo = 0, lastT = 0, rafId = 0, sendTimer = 0;
const camPos = new THREE.Vector3();
const camQuat = new THREE.Quaternion();
let fov = FOV_BASE;
let shake = 0, spread = 0, dmgFlash = 0, lastVigOp = -1;
let boosting = false, lastBoostT = -1e9;
let lastCrashT = -1e9;
let boundaryOn = false, outsideSince = 0, lastBoundSecs = -1;
const deathPos = new THREE.Vector3();
let respawnEta = 0, deathByName = '', orbitA = 0, lastDeathSecs = -1;
let protBucket = -1, scoreRowsDirty = true, sbTimer = 0;
let vigEl = null;

let remotes = new Map();
const remoteList = [];
let pickups = new Map();
const pickupList = [];

let ownPools = null, remotePools = null;
const allProj = [];
const railBeams = [];
const volleys = [];

let shieldGeo = null, shieldMat = null;   // shared across all ships, cached for re-entry
let markerMat = null, markerMatDroid = null;   // shared target-diamond sprites

/* ============================================================
   small helpers
   ============================================================ */

function sfxLocal(name, arg) {
  if (typeof SFX === 'undefined' || !SFX || !SFX[name]) return;
  try { SFX[name](arg); } catch (e) { /* audio is never fatal */ }
}

// spec: volume scaled by 1/(1+dist/250). The global SFX API has no volume
// input, so we gate distant sounds below the audibility threshold instead.
function sfxAt(name, dist, arg) {
  if (typeof SFX === 'undefined' || !SFX || !SFX[name]) return;
  if (1 / (1 + dist / 250) < 0.18) return;
  try { SFX[name](arg); } catch (e) { /* audio is never fatal */ }
}

function displayName(id) {
  if (!id) return 'THE ARENA';
  if (id === myId) return profile ? profile.name : 'YOU';
  const r = remotes.get(id);
  return r ? r.name : 'UNKNOWN';
}

// the 'pulse' slot is the shooter's own ship cannon
function resolveWeapon(wid) {
  if (wid === 'pulse') return myCannon || WEAPONS.pulse;
  return WEAPONS[wid] || myCannon || WEAPONS.pulse;
}

function weaponLabel(w, byId) {
  if (w === 'pulse') {
    const r = byId ? remotes.get(byId) : null;
    const sid = byId === myId ? myShipId : (r ? r.shipId : null);
    return ArenaData.cannonFor(sid || 'xwing').name;
  }
  if (WEAPONS[w]) return WEAPONS[w].name;
  return w === 'crash' ? 'COLLISION' : (w ? String(w).toUpperCase() : 'KIA');
}

function readPrefs() {
  const s = parseFloat(localStorage.getItem('arena-sens'));
  userSens = (isFinite(s) && s > 0) ? clamp(s, 0.5, 2.0) : 1;
  const iv = localStorage.getItem('arena-invy');
  invertY = iv === '1' || iv === 'true';
}

// capture the mouse with RAW input (unadjustedMovement) so Windows pointer
// acceleration ("Enhance pointer precision") can't warp aim deltas; fall back
// to a plain capture where raw input isn't supported.
function lockFailedToast() {
  if (hud) hud.toast('MOUSE CAPTURE FAILED — TRY AGAIN');
}

function requestLockPlain() {
  try {
    const p = canvas.requestPointerLock();
    if (p && typeof p.catch === 'function') p.catch(lockFailedToast);
  } catch (e) {
    lockFailedToast();
  }
}

function requestLock() {
  if (!canvas) return;
  let p = null;
  try {
    p = canvas.requestPointerLock({ unadjustedMovement: true });
  } catch (e) {
    requestLockPlain();   // older browsers reject the options object synchronously
    return;
  }
  if (p && typeof p.catch === 'function') {
    p.catch((err) => {
      if (err && err.name === 'NotSupportedError') requestLockPlain();
      else lockFailedToast();
    });
  }
}

function captureEngines(group) {
  const list = (group.userData && group.userData.engines) || [];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    out.push({ spr: list[i], bx: list[i].scale.x, by: list[i].scale.y });
  }
  return out;
}

function engineGlow(engs, throttle, boost) {
  const k = 0.5 + throttle * 0.8 + (boost ? 0.45 : 0);
  for (let i = 0; i < engs.length; i++) {
    const e = engs[i];
    e.spr.scale.set(e.bx * k, e.by * k, 1);
  }
}

function makeShieldMesh() {
  if (!shieldGeo) {
    shieldGeo = new THREE.SphereGeometry(1, 20, 14);
    shieldMat = new THREE.MeshBasicMaterial({
      color: 0x4da6ff, transparent: true, opacity: 0.25,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
  }
  const m = new THREE.Mesh(shieldGeo, shieldMat);
  m.scale.setScalar(Models.SHIP_LENGTH * 0.78);
  m.visible = false;
  return m;
}

// screen-space target diamond above each remote ship — constant on-screen size
// regardless of distance, so opponents are always easy to spot
function markerTexture(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.translate(32, 32);
  x.rotate(Math.PI / 4);
  x.shadowColor = color;
  x.shadowBlur = 14;
  x.strokeStyle = color;
  x.lineWidth = 7;
  x.strokeRect(-13, -13, 26, 26);
  return new THREE.CanvasTexture(c);
}

function makeMarkerSprite(droid) {
  if (!markerMat) {
    markerMat = new THREE.SpriteMaterial({
      map: markerTexture('#ff5349'), sizeAttenuation: false,
      transparent: true, opacity: 0.85, depthTest: false, depthWrite: false
    });
    markerMatDroid = new THREE.SpriteMaterial({
      map: markerTexture('#ff9f0a'), sizeAttenuation: false,
      transparent: true, opacity: 0.7, depthTest: false, depthWrite: false
    });
  }
  const s = new THREE.Sprite(droid ? markerMatDroid : markerMat);
  s.scale.set(0.038, 0.038, 1);
  s.position.set(0, 15, 0);
  s.renderOrder = 5;
  return s;
}

// nearest positive ray/sphere intersection distance, or -1
function raySphere(origin, dirN, center, radius) {
  const ox = center.x - origin.x, oy = center.y - origin.y, oz = center.z - origin.z;
  const tca = ox * dirN.x + oy * dirN.y + oz * dirN.z;
  const l2 = ox * ox + oy * oy + oz * oz;
  const d2 = l2 - tca * tca;
  const r2v = radius * radius;
  if (d2 > r2v) return -1;
  const thc = Math.sqrt(r2v - d2);
  let t = tca - thc;
  if (t < 0) t = tca + thc;
  return t >= 0 ? t : -1;
}

// closest-approach param along a movement segment (anti-tunnel), or -1
function segSphere(start, dirN, len, center, radius) {
  const ox = center.x - start.x, oy = center.y - start.y, oz = center.z - start.z;
  let tca = ox * dirN.x + oy * dirN.y + oz * dirN.z;
  if (tca < 0) tca = 0; else if (tca > len) tca = len;
  const cx = start.x + dirN.x * tca - center.x;
  const cy = start.y + dirN.y * tca - center.y;
  const cz = start.z + dirN.z * tca - center.z;
  return (cx * cx + cy * cy + cz * cz <= radius * radius) ? tca : -1;
}

function bearingTo(worldPos) {
  _v6.copy(worldPos).sub(myPos);
  _q3.copy(myQuat).invert();
  _v6.applyQuaternion(_q3);
  return Math.atan2(_v6.x, -_v6.z);   // 0 = front, + = clockwise
}

/* ============================================================
   projectile pools (own 40 + remote 80) + flak volleys + rail beams
   ============================================================ */

function buildProjPools(sizes, own) {
  const pools = {};
  for (const wid of Object.keys(sizes)) {
    const arr = [];
    for (let i = 0; i < sizes[wid]; i++) {
      const mesh = Models.makeProjectileMesh(wid);
      mesh.visible = false;
      scene.add(mesh);
      const p = {
        mesh, weapon: wid, own,
        active: false, speed: 0, life: 0,
        dir: new THREE.Vector3(), prev: new THREE.Vector3(),
        targetId: null, volley: null
      };
      arr.push(p);
      allProj.push(p);
    }
    pools[wid] = arr;
  }
  return pools;
}

function orientAlong(obj, dirN) {
  _q1.setFromUnitVectors(FORWARD, dirN);
  obj.quaternion.copy(_q1);
}

function deactivateProj(p) {
  p.active = false;
  p.mesh.visible = false;
  p.targetId = null;
  if (p.volley) {
    const v = p.volley;
    p.volley = null;
    v.remaining--;
    if (v.remaining <= 0) flushVolley(v);
  }
}

function spawnProj(pools, wid, origin, dirN, targetId, volley, def) {
  const arr = pools[wid];
  let p = null;
  for (let i = 0; i < arr.length; i++) {
    if (!arr[i].active) { p = arr[i]; break; }
  }
  if (!p) { p = arr[0]; deactivateProj(p); }   // steal oldest slot, keep volley books straight
  const w = def || WEAPONS[wid];
  p.active = true;
  p.speed = w.speed;
  p.life = w.range / w.speed;
  p.targetId = targetId || null;
  p.volley = volley || null;
  if (p.volley) p.volley.remaining++;
  if (wid === 'pulse') {
    // ship-cannon bolts wear the firing ship's colour and calibre
    const tint = p.mesh.userData.tint;
    if (tint) {
      tint.bolt.color.set(w.color);
      tint.glow.color.set(w.color);
    }
    p.mesh.scale.setScalar(w.size || 1);
  }
  p.mesh.visible = true;
  p.mesh.position.copy(origin);
  p.prev.copy(origin);
  p.dir.copy(dirN);
  orientAlong(p.mesh, dirN);
  return p;
}

// fire a ship cannon: salvo cannons shoot every barrel at once (one aggregated
// hit volley), alternating cannons cycle barrels one bolt per trigger pull.
// All bolts converge on aimPoint. Returns the advanced barrel cursor.
function spawnCannonVolley(pools, cannon, shipPos, shipQuat, aimPoint, volley, idx) {
  const n = cannon.barrels.length;
  const count = cannon.pellets > 1 ? n : 1;
  for (let i = 0; i < count; i++) {
    const b = cannon.barrels[count === 1 ? idx % n : i];
    _v7.set(b[0], b[1], b[2]).multiplyScalar(Models.SHIP_SCALE).applyQuaternion(shipQuat).add(shipPos);
    _v8.copy(aimPoint).sub(_v7).normalize();
    spawnProj(pools, 'pulse', _v7, _v8, null, volley, cannon);
    muzzles.flash(_v7, cannon.color);
  }
  return idx + 1;
}

/* flak/swarm volleys: aggregate pellet hits per target into one a:hit {k}.
   Hits are emitted ~220ms after the first registered impact (so slow swarm
   stragglers don't delay confirmed damage); the record itself is freed when
   the last pellet of the volley dies. */

const VOLLEY_FLUSH_MS = 220;

function buildVolleys() {
  volleys.length = 0;
  for (let i = 0; i < VOLLEY_POOL; i++) {
    volleys.push({ active: false, remaining: 0, n: 0, wid: 'flak', firstHitT: 0, ids: ['', '', '', '', '', '', '', ''], counts: [0, 0, 0, 0, 0, 0, 0, 0] });
  }
}

function acquireVolley() {
  for (let i = 0; i < volleys.length; i++) {
    if (!volleys[i].active) return volleys[i];
  }
  flushVolley(volleys[0]);
  return volleys[0];
}

function volleyHit(v, targetId) {
  if (v.firstHitT === 0) v.firstHitT = performance.now();
  for (let i = 0; i < v.n; i++) {
    if (v.ids[i] === targetId) { v.counts[i]++; return; }
  }
  if (v.n < 8) { v.ids[v.n] = targetId; v.counts[v.n] = 1; v.n++; }
}

function emitVolleyHits(v) {
  for (let i = 0; i < v.n; i++) emitHit(v.ids[i], v.wid, v.counts[i]);
  v.n = 0;
  v.firstHitT = 0;
}

function flushVolley(v) {
  emitVolleyHits(v);
  v.remaining = 0;
  v.active = false;
}

function updateVolleys(now) {
  for (let i = 0; i < volleys.length; i++) {
    const v = volleys[i];
    if (v.active && v.n > 0 && now - v.firstHitT > VOLLEY_FLUSH_MS) emitVolleyHits(v);
  }
}

/* hitscan beams (rail + disruptor): stretched 1u segment meshes, faded by thinning */

function buildRailBeams() {
  railBeams.length = 0;
  for (const wid of Object.keys(BEAM_STYLE)) {
    for (let i = 0; i < RAIL_POOL; i++) {
      const mesh = Models.makeProjectileMesh(wid);
      mesh.visible = false;
      scene.add(mesh);
      railBeams.push({ wid, mesh, active: false, life: 0 });
    }
  }
}

function spawnBeam(wid, from, to) {
  const style = BEAM_STYLE[wid] || BEAM_STYLE.rail;
  let b = null, lowest = Infinity;
  for (let i = 0; i < railBeams.length; i++) {
    if (railBeams[i].wid !== wid) continue;
    if (!railBeams[i].active) { b = railBeams[i]; break; }
    if (railBeams[i].life < lowest) { lowest = railBeams[i].life; b = railBeams[i]; }
  }
  if (!b) return;
  const len = Math.max(0.1, from.distanceTo(to));
  _v4.copy(to).sub(from).normalize();
  _v5.copy(from).addScaledVector(_v4, len * 0.5);
  b.active = true;
  b.life = style.fade;
  b.mesh.visible = true;
  b.mesh.position.copy(_v5);
  orientAlong(b.mesh, _v4);
  b.mesh.scale.set(style.thick, style.thick, len);
}

function updateRailBeams(dt) {
  for (let i = 0; i < railBeams.length; i++) {
    const b = railBeams[i];
    if (!b.active) continue;
    const style = BEAM_STYLE[b.wid] || BEAM_STYLE.rail;
    b.life -= dt;
    if (b.life <= 0) {
      b.active = false;
      b.mesh.visible = false;
      continue;
    }
    const k = Math.max(0.02, b.life / style.fade) * style.thick;
    b.mesh.scale.x = k;
    b.mesh.scale.y = k;
  }
}

/* ============================================================
   remotes (other players + droids)
   ============================================================ */

function rebuildRemoteList() {
  remoteList.length = 0;
  remotes.forEach((r) => remoteList.push(r));
}

function addRemote(snap) {
  if (remotes.has(snap.id)) removeRemote(snap.id);
  const shipId = SHIPS[snap.shipId] ? snap.shipId : 'xwing';
  const group = Models.buildShip(shipId);
  Models.addShipOutline(group, snap.droid ? '#ff9f0a' : '#ff3b30');     // glowing enemy outline
  scene.add(group);
  const shield = makeShieldMesh();
  group.add(shield);
  group.add(makeMarkerSprite(!!snap.droid));   // always-on screen-space target diamond
  group.add(Models.makeShipHalo(snap.droid ? '#ff9f0a' : '#ff453a'));   // visibility glow
  const snaps = [];
  for (let i = 0; i < SNAP_MAX; i++) snaps.push({ t: 0, p: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0] });
  const r = {
    id: snap.id, name: snap.name || 'PILOT', shipId, level: snap.level || 1,
    droid: !!snap.droid,
    group, shield, engines: captureEngines(group),
    engineColor: SHIPS[shipId].engine || '#7fd4ff', lastTrailT: 0, barrelIdx: 0,
    snaps, head: 0, count: 0,
    hp: snap.hp, maxHp: snap.maxHp || 100, sh: snap.sh || 0,
    kills: snap.kills || 0, deaths: snap.deaths || 0, score: snap.score || 0,
    w: snap.w || 'pulse',
    alive: snap.hp > 0, boost: false, protectUntil: 0,
    stats: ArenaData.arenaStats(SHIPS[shipId]),
    vel: new THREE.Vector3()
  };
  if (snap.p) group.position.fromArray(snap.p);
  if (snap.q) group.quaternion.fromArray(snap.q);
  group.visible = r.alive;
  pushSnapRaw(r, performance.now(), snap.p, snap.q, null);
  remotes.set(r.id, r);
  rebuildRemoteList();
  scoreRowsDirty = true;
  return r;
}

function removeRemote(id) {
  const r = remotes.get(id);
  if (!r) return;
  scene.remove(r.group);            // shared cached geometry/materials are NOT disposed here
  remotes.delete(id);
  rebuildRemoteList();
  if (lockTargetId === id) clearLock();
  for (let i = 0; i < allProj.length; i++) {
    if (allProj[i].targetId === id) allProj[i].targetId = null;
  }
  scoreRowsDirty = true;
}

function pushSnapRaw(r, t, p, q, v) {
  let slot;
  if (r.count < SNAP_MAX) {
    slot = (r.head + r.count) % SNAP_MAX;
    r.count++;
  } else {
    slot = r.head;
    r.head = (r.head + 1) % SNAP_MAX;
  }
  const s = r.snaps[slot];
  s.t = t;
  if (p) { s.p[0] = p[0]; s.p[1] = p[1]; s.p[2] = p[2]; } else { s.p[0] = s.p[1] = s.p[2] = 0; }
  if (q) { s.q[0] = q[0]; s.q[1] = q[1]; s.q[2] = q[2]; s.q[3] = q[3]; } else { s.q[0] = s.q[1] = s.q[2] = 0; s.q[3] = 1; }
  if (v) { s.v[0] = v[0]; s.v[1] = v[1]; s.v[2] = v[2]; } else { s.v[0] = s.v[1] = s.v[2] = 0; }
}

// render at now-INTERP_MS: lerp pos / slerp quat between bracketing snapshots,
// extrapolate p+v·dt capped EXTRAP_MS when starved. The rendered transform
// SMOOTH-FOLLOWS the interpolation target (~75ms time constant), which absorbs
// dropped-packet pops, extrapolation→snapshot discontinuities and droid-tick
// stepping; only genuinely large errors (respawn teleports) hard-snap.
function sampleRemote(r, renderT, dt) {
  const c = r.count;
  if (c === 0) return;
  const newest = r.snaps[(r.head + c - 1) % SNAP_MAX];
  const g = r.group;

  // 1) compute the interpolation target into _v8/_q3
  if (renderT >= newest.t) {
    const ext = Math.min(renderT - newest.t, ARENA.EXTRAP_MS) / 1000;
    _v8.set(newest.p[0] + newest.v[0] * ext, newest.p[1] + newest.v[1] * ext, newest.p[2] + newest.v[2] * ext);
    _q3.fromArray(newest.q);
  } else {
    let done = false;
    for (let i = c - 1; i >= 1; i--) {
      const b = r.snaps[(r.head + i) % SNAP_MAX];
      const a = r.snaps[(r.head + i - 1) % SNAP_MAX];
      if (a.t <= renderT && renderT <= b.t) {
        const span = b.t - a.t;
        let f = span > 0.001 ? (renderT - a.t) / span : 1;
        if (f < 0) f = 0; else if (f > 1) f = 1;
        _v8.set(
          a.p[0] + (b.p[0] - a.p[0]) * f,
          a.p[1] + (b.p[1] - a.p[1]) * f,
          a.p[2] + (b.p[2] - a.p[2]) * f
        );
        _q1.fromArray(a.q);
        _q2.fromArray(b.q);
        _q1.slerp(_q2, f);
        _q3.copy(_q1);
        done = true;
        break;
      }
    }
    if (!done) {
      const o = r.snaps[r.head];
      _v8.fromArray(o.p);
      _q3.fromArray(o.q);
    }
  }

  // 2) follow the target smoothly; teleport only on big jumps (respawns)
  if (g.position.distanceToSquared(_v8) > HARD_SNAP * HARD_SNAP) {
    g.position.copy(_v8);
    g.quaternion.copy(_q3);
  } else {
    const k = 1 - Math.pow(POS_FOLLOW, dt);
    g.position.lerp(_v8, k);
    g.quaternion.slerp(_q3, k);
  }
  r.vel.fromArray(newest.v);
}

/* ============================================================
   pickups
   ============================================================ */

function addPickup(pk) {
  let e = pickups.get(pk.id);
  if (!e) {
    const type = PICKUPS[pk.type] ? pk.type : 'repair';
    const group = Models.buildPickup(type);
    scene.add(group);
    e = { id: pk.id, type, group, active: false, baseY: 0, phase: Math.random() * Math.PI * 2, claimedAt: -1e9 };
    pickups.set(pk.id, e);
    pickupList.push(e);
  }
  e.group.position.set(pk.pos[0], pk.pos[1], pk.pos[2]);
  e.baseY = pk.pos[1];
  e.active = pk.active !== false;
  e.group.visible = e.active;
}

function updatePickups(dt, t) {
  const rad2 = ARENA.PICKUP_RADIUS * ARENA.PICKUP_RADIUS;
  for (let i = 0; i < pickupList.length; i++) {
    const e = pickupList[i];
    if (!e.active) continue;
    e.group.rotation.y += dt * 1.4;
    e.group.position.y = e.baseY + Math.sin(t * 0.0017 + e.phase) * 2.2;
    if (alive && welcomed && !intermission && t - e.claimedAt > 1200) {
      const dx = e.group.position.x - myPos.x;
      const dy = e.group.position.y - myPos.y;
      const dz = e.group.position.z - myPos.z;
      if (dx * dx + dy * dy + dz * dz <= rad2) {
        e.claimedAt = t;
        pickupPayload.id = e.id;
        socket.emit('a:pickup', pickupPayload);
      }
    }
  }
}

/* ============================================================
   combat
   ============================================================ */

function emitHit(targetId, weaponId, k) {
  hitPayload.t = targetId;
  hitPayload.w = weaponId;
  hitPayload.k = k;
  socket.emit('a:hit', hitPayload);
}

function clearLock() {
  lockTargetId = null;
  lockMs = 0;
  lockChimed = false;
  if (lockShown) {
    lockShown = false;
    if (hud) hud.lockProgress(null, false);
  }
}

function updateLock(dt) {
  const w = WEAPONS.torp;
  _v1.set(0, 0, -1).applyQuaternion(camera.quaternion);   // crosshair direction
  let best = null, bestAng = w.lockCone;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    if (!r.alive) continue;
    _v2.copy(r.group.position).sub(camera.position);
    const d = _v2.length();
    if (d < 1 || d > w.range) continue;
    _v2.divideScalar(d);
    const ang = Math.acos(clamp(_v2.dot(_v1), -1, 1));
    if (ang < bestAng) { bestAng = ang; best = r; }
  }
  if (best) {
    if (lockTargetId === best.id) lockMs += dt * 1000;
    else { lockTargetId = best.id; lockMs = 0; lockChimed = false; }
    const t01 = Math.min(1, lockMs / w.lockMs);
    const locked = t01 >= 1;
    if (locked && !lockChimed) { lockChimed = true; sfxLocal('shield'); }
    hud.lockProgress(t01, locked);
    lockShown = true;
  } else {
    clearLock();
  }
}

function updateWeapons(dt, t) {
  if (myWeaponId === 'torp' && alive && pointerLocked && !paused && !intermission) updateLock(dt);
  else clearLock();
  if (!alive || !pointerLocked || paused || intermission) { firePressed = false; return; }
  const w = resolveWeapon(myWeaponId);
  const wantFire = w.auto ? fireHeld : firePressed;
  if (wantFire && t >= nextFireAt && myAmmo !== 0) {
    doFire(w, t);
    firePressed = false;
  }
}

// subtle aim assist: if a living target sits within a small cone of the
// crosshair, bend the fire direction toward its LEAD-PREDICTED position
// (target pos + vel × projectile flight time). Returns the assisted target.
function aimAssist(origin, dirN, projSpeed) {
  let best = null, bestAng = ARENA.AIM_ASSIST_CONE, bestD = 0;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    if (!r.alive) continue;
    _v4.copy(r.group.position).sub(origin);
    const d = _v4.length();
    if (d > ARENA.AIM_ASSIST_RANGE || d < 25) continue;
    _v4.multiplyScalar(1 / d);
    const ang = Math.acos(clamp(dirN.dot(_v4), -1, 1));
    if (ang < bestAng) { bestAng = ang; best = r; bestD = d; }
  }
  if (!best) return null;
  const tFly = projSpeed > 0 ? bestD / projSpeed : 0;
  _v5.copy(best.group.position).addScaledVector(best.vel, tFly).sub(origin).normalize();
  dirN.lerp(_v5, 0.65).normalize();
  return best;
}

function doFire(w, t) {
  nextFireAt = t + w.rof;
  if (protectUntil > t) { protectUntil = 0; }    // firing ends spawn protection
  // ship nose
  _v1.set(0, 0, -(Models.SHIP_LENGTH * 0.5 * Models.SHIP_SCALE + 2)).applyQuaternion(myQuat).add(myPos);
  // fire dir: camera forward through crosshair, converging at 800u
  _v2.set(0, 0, -1).applyQuaternion(camera.quaternion);
  _v3.copy(camera.position).addScaledVector(_v2, AIM_CONVERGE).sub(_v1).normalize();
  const assisted = aimAssist(_v1, _v3, w.speed);

  firePayload.w = w.id;
  firePayload.o[0] = r2(_v1.x); firePayload.o[1] = r2(_v1.y); firePayload.o[2] = r2(_v1.z);
  firePayload.d[0] = r3(_v3.x); firePayload.d[1] = r3(_v3.y); firePayload.d[2] = r3(_v3.z);
  socket.emit('a:fire', firePayload);

  if (w.id !== 'pulse') muzzles.flash(_v1, w.color);   // ship cannons flash per barrel
  sfxLocal('pew', w.pew || PEW_SIZE[w.id] || 0.3);
  shake = Math.min(shake + (w.id === 'rail' ? 1.2 : w.id === 'conc' ? 0.7 : w.id === 'beam' ? 0.08 :
    (w.pew ? 0.25 + w.pew * 0.45 : 0.5)), 8);
  spread = Math.min(spread + (w.id === 'flak' ? 0.5 : w.id === 'beam' ? 0.06 : 0.18), 1);

  if (w.hitscan) {
    fireHitscan(w, _v1, _v3);
  } else if (w.id === 'flak') {
    const v = acquireVolley();
    v.active = true; v.remaining = 0; v.n = 0; v.wid = 'flak'; v.firstHitT = 0;
    spawnSpreadVolley(ownPools, 'flak', _v1, _v3, v, null);
  } else if (w.id === 'swarm') {
    const v = acquireVolley();
    v.active = true; v.remaining = 0; v.n = 0; v.wid = 'swarm'; v.firstHitT = 0;
    spawnSpreadVolley(ownPools, 'swarm', _v1, _v3, v, assisted ? assisted.id : null);
  } else if (w.id === 'torp') {
    const locked = lockTargetId && lockMs >= WEAPONS.torp.lockMs;
    spawnProj(ownPools, 'torp', _v1, _v3, locked ? lockTargetId : (assisted ? assisted.id : null), null);
    lockMs = 0;
    lockChimed = false;
  } else if (w.id === 'pulse') {
    let v = null;
    if (w.pellets > 1) {
      v = acquireVolley();
      v.active = true; v.remaining = 0; v.n = 0; v.wid = 'pulse'; v.firstHitT = 0;
    }
    _v6.copy(_v1).addScaledVector(_v3, AIM_CONVERGE);
    myBarrelIdx = spawnCannonVolley(ownPools, w, myPos, myQuat, _v6, v, myBarrelIdx);
  } else {
    spawnProj(ownPools, w.id, _v1, _v3, null, null);
  }

  if (myAmmo > 0) {
    myAmmo--;
    hud.setWeapon(w.name, myAmmo, w.color);
  }
}

// spread volleys: flak pellets (dumb) and swarm missiles (weakly homing)
function spawnSpreadVolley(pools, wid, origin, dirN, volley, targetId) {
  // build a perpendicular basis around the aim direction
  _v4.set(0, 1, 0);
  if (Math.abs(dirN.y) > 0.95) _v4.set(1, 0, 0);
  _v5.crossVectors(dirN, _v4).normalize();      // right
  _v6.crossVectors(_v5, dirN).normalize();      // up
  const w = WEAPONS[wid];
  const sp = w.spread || 0.085;
  const n = w.pellets || 8;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.8;
    const rr = (0.35 + 0.65 * Math.sqrt(Math.random())) * sp;
    _v7.copy(dirN)
      .addScaledVector(_v5, Math.cos(a) * rr)
      .addScaledVector(_v6, Math.sin(a) * rr)
      .normalize();
    spawnProj(pools, wid, origin, _v7, targetId, volley);
  }
}

// instant manual sphere-intersection hitscan (NOT THREE.Raycaster) — rail + disruptor beam
function fireHitscan(w, origin, dirN) {
  let bestT = w.range, bestR = null;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    if (!r.alive) continue;
    const tHit = raySphere(origin, dirN, r.group.position, HIT_R);
    if (tHit >= 0 && tHit < bestT) { bestT = tHit; bestR = r; }
  }
  _v8.copy(origin).addScaledVector(dirN, bestT);
  spawnBeam(w.id, origin, _v8);
  if (bestR) {
    emitHit(bestR.id, w.id, 1);
    explosions.spawn(_v8, w.color, w.id === 'rail' ? 0.6 : 0.3);
    sfxAt('hitThem', myPos.distanceTo(_v8));
  }
}

function detonateSplash(wid, pos) {
  const w = WEAPONS[wid];
  explosions.spawn(pos, w.color, wid === 'conc' ? 1.9 : 1.6);
  const dist = myPos.distanceTo(pos);
  shake = Math.min(shake + 6 / (1 + dist / 200), 14);
  sfxAt('boom', dist, false);
  const s2 = w.splash * w.splash;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    if (!r.alive) continue;
    if (r.group.position.distanceToSquared(pos) <= s2) emitHit(r.id, wid, 1);
  }
}

function onOwnProjHit(p, r, point) {
  explosions.spawn(point, resolveWeapon(p.weapon).color, 0.5);
  sfxAt('hitThem', myPos.distanceTo(point));
  if (p.volley) {
    volleyHit(p.volley, r.id);   // aggregated into one a:hit {k} per target
  } else {
    emitHit(r.id, p.weapon, 1);
  }
  deactivateProj(p);
}

function updateProjectiles(dt) {
  const torpSplash2 = WEAPONS.torp.splash * WEAPONS.torp.splash;
  const concFuse2 = WEAPONS.conc.splash * WEAPONS.conc.splash;
  for (let i = 0; i < allProj.length; i++) {
    const p = allProj[i];
    if (!p.active) continue;

    // homing (own torps with a live lock + swarm missiles with an assist target)
    if ((p.weapon === 'torp' || p.weapon === 'swarm') && p.own && p.targetId) {
      const tgt = remotes.get(p.targetId);
      if (tgt && tgt.alive) {
        _v1.copy(tgt.group.position).sub(p.mesh.position).normalize();
        const ang = Math.acos(clamp(p.dir.dot(_v1), -1, 1));
        if (ang > 1e-4) {
          const maxTurn = WEAPONS[p.weapon].homing * dt;
          _v2.crossVectors(p.dir, _v1);
          if (_v2.lengthSq() > 1e-10) {
            _v2.normalize();
            _q1.setFromAxisAngle(_v2, Math.min(ang, maxTurn));
            p.dir.applyQuaternion(_q1).normalize();
            orientAlong(p.mesh, p.dir);
          }
        }
      } else {
        p.targetId = null;
      }
    }

    p.prev.copy(p.mesh.position);
    p.mesh.position.addScaledVector(p.dir, p.speed * dt);
    p.life -= dt;

    if (p.own) {
      let hit = false;
      if (p.weapon === 'torp' || p.weapon === 'conc') {
        // proximity-fused: detonate near any living ship
        const fuse2 = p.weapon === 'torp' ? torpSplash2 : concFuse2;
        for (let j = 0; j < remoteList.length; j++) {
          const r = remoteList[j];
          if (!r.alive) continue;
          if (r.group.position.distanceToSquared(p.mesh.position) <= fuse2) {
            detonateSplash(p.weapon, p.mesh.position);
            deactivateProj(p);
            hit = true;
            break;
          }
        }
      } else {
        const segLen = p.speed * dt;
        for (let j = 0; j < remoteList.length; j++) {
          const r = remoteList[j];
          if (!r.alive) continue;
          const tHit = segSphere(p.prev, p.dir, segLen, r.group.position, HIT_R);
          if (tHit >= 0) {
            _v2.copy(p.prev).addScaledVector(p.dir, tHit);
            onOwnProjHit(p, r, _v2);
            hit = true;
            break;
          }
        }
      }
      if (hit) continue;
    }

    if (p.life <= 0) {
      if ((p.weapon === 'torp' || p.weapon === 'conc') && p.own) detonateSplash(p.weapon, p.mesh.position);
      deactivateProj(p);
    }
  }
}

/* ============================================================
   my ship: rotation, thrust, energy, collisions, boundary
   ============================================================ */

function applyLocalDamage(d) {
  const absorbed = Math.min(mySh, d);
  mySh -= absorbed;
  myHp = Math.max(0, myHp - (d - absorbed));   // server a:hp re-syncs authoritative values
}

function collideAsteroids(t) {
  const shipR = ARENA.SHIP_HIT_RADIUS;
  for (let i = 0; i < asteroidSpheres.length; i++) {
    const s = asteroidSpheres[i];
    const dx = myPos.x - s.x, dy = myPos.y - s.y, dz = myPos.z - s.z;
    const rr = s.r + shipR;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= rr * rr) continue;
    const d = Math.sqrt(d2) || 0.001;
    const nx = dx / d, ny = dy / d, nz = dz / d;
    const speed = myVel.length();
    // push out along the normal
    myPos.set(s.x + nx * (rr + 0.4), s.y + ny * (rr + 0.4), s.z + nz * (rr + 0.4));
    // reflect velocity ×0.5 when moving into the rock
    const vDotN = myVel.x * nx + myVel.y * ny + myVel.z * nz;
    if (vDotN < 0) {
      myVel.x = (myVel.x - 2 * vDotN * nx) * 0.5;
      myVel.y = (myVel.y - 2 * vDotN * ny) * 0.5;
      myVel.z = (myVel.z - 2 * vDotN * nz) * 0.5;
    }
    if (t - lastCrashT > CRASH_IFRAMES && !intermission) {
      lastCrashT = t;
      const dmg = Math.round(clamp(speed / myStats.vmax * 25, 4, ARENA.CRASH_MAX_DMG));
      applyLocalDamage(dmg);
      crashPayload.d = dmg;
      socket.emit('a:crash', crashPayload);
      dmgFlash = Math.min(1, dmgFlash + 0.5);
      shake = Math.min(shake + 2.5, 10);
      sfxLocal('hitMe');
      _v1.set(s.x + nx * s.r, s.y + ny * s.r, s.z + nz * s.r);
      explosions.spawn(_v1, '#ff9f5a', 0.7);
    }
    break;
  }
}

function updateBoundary(dt, t) {
  const rLen = myPos.length();
  if (alive && rLen > ARENA.RADIUS) {
    if (!boundaryOn) { boundaryOn = true; outsideSince = t; lastBoundSecs = -1; }
    const over = rLen - ARENA.RADIUS;
    _v1.copy(myPos).multiplyScalar(-1 / rLen);
    myVel.addScaledVector(_v1, (160 + over * 2.4) * dt);   // soft pushback, no damage
    const secs = Math.max(0, 5 - Math.floor((t - outsideSince) / 1000));
    if (secs !== lastBoundSecs) {
      hud.boundaryWarn(true, secs);
      lastBoundSecs = secs;
    }
  } else if (boundaryOn) {
    boundaryOn = false;
    hud.boundaryWarn(false, 0);
  }
}

// 180° flip — the LEGO loop maneuver: one tap points the nose the other way
function startFlip(t) {
  if (!alive || t - lastFlipAt < 1500 || flipUntil > t) return;
  lastFlipAt = t;
  flipUntil = t + 600;
  _q1.setFromAxisAngle(AXIS_Y, Math.PI);
  flipQuat.copy(myQuat).multiply(_q1);
  yawPend = 0; pitchPend = 0;
  sfxLocal('pew', 0.9);
}

function updateMe(dt, t) {
  const canSteer = alive && pointerLocked && !paused;

  // ---- rotation: drone-style — orientation changes ONLY on mouse / Q-E input ----
  if (alive) {
    if (flipUntil > t) {
      // mid-flip: slerp hard toward the opposite heading, mouse input is dropped
      yawPend = 0; pitchPend = 0;
      myQuat.slerp(flipQuat, 1 - Math.exp(-9 * dt));
    } else {
      const k = 1 - Math.exp(-ROT_RATE * dt);
      const dy = yawPend * k; yawPend -= dy;
      const dp = pitchPend * k; pitchPend -= dp;
      if (dy !== 0) { _q1.setFromAxisAngle(AXIS_Y, dy); myQuat.multiply(_q1); }
      if (dp !== 0) { _q1.setFromAxisAngle(AXIS_X, dp); myQuat.multiply(_q1); }
      const rollHeld = (keys.KeyE ? 1 : 0) - (keys.KeyQ ? 1 : 0);    // Q→-Z, E→+Z
      if (rollHeld !== 0 && canSteer) {
        _q1.setFromAxisAngle(AXIS_Z, rollHeld * myStats.roll * dt);
        myQuat.multiply(_q1);
      }
    }
    myQuat.normalize();
  } else {
    yawPend = 0;
    pitchPend = 0;
  }

  // ---- throttle + boost energy ----
  let ax = 0, ay = 0;
  if (canSteer) {
    ax = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    ay = (keys.Space ? 1 : 0) - (keys.KeyC ? 1 : 0);
    const th = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
    throttle = clamp(throttle + th * THROTTLE_RATE * dt, 0, 1);
  }
  const wantBoost = canSteer && (keys.ShiftLeft || keys.ShiftRight);
  const overdrive = myBuffs.overdrive > t;
  boosting = !!(wantBoost && (energy > 0 || overdrive));
  if (overdrive) {
    energy = 1;                                  // OVERDRIVE CORE: free boost
    if (boosting) lastBoostT = t;
  } else if (boosting) {
    energy = Math.max(0, energy - ENERGY_DRAIN * dt);
    lastBoostT = t;
  } else if (t - lastBoostT > ENERGY_REGEN_DELAY) {
    energy = Math.min(1, energy + ENERGY_REGEN * dt);
  }

  // ---- arcade flight: velocity chases the nose at the throttled cruise speed ----
  // W/S sets throttle (0 = engines cut, full hover); strafe keys add dodge
  // thrust; the exp-lerp toward the target gives each ship its natural drift
  // through turns. While paused / unfocused the target is zero — coast to a stop.
  const mul = boosting ? myStats.boost : 1;
  if (canSteer) {
    const cruise = myStats.vmax * (VMIN_FRAC + (1 - VMIN_FRAC) * throttle) * mul;
    const strafe = myStats.vmax * STRAFE_MUL;
    _v1.set(ax * strafe, ay * strafe, -cruise).applyQuaternion(myQuat);
  } else {
    _v1.set(0, 0, 0);
  }
  const align = 1 - Math.exp(-myStats.align * (boosting ? 1.15 : 1) * dt);
  if (alive) {
    myVel.lerp(_v1, align);
    myPos.addScaledVector(myVel, dt);
  } else {
    myVel.set(0, 0, 0);
  }

  updateBoundary(dt, t);
  if (alive) collideAsteroids(t);

  // ---- pose my ship + visuals ----
  myGroup.position.copy(myPos);
  myGroup.quaternion.copy(myQuat);
  myGroup.visible = alive && thirdPerson;
  const spdFrac = Math.min(1, myVel.length() / myStats.vmax);
  engineGlow(myEngines, spdFrac, boosting);
  myShield.visible = alive && protectUntil > t;

  // engine wake
  if (alive && trails && t - lastTrailT > TRAIL_MS_OWN) {
    lastTrailT = t;
    _v2.set(0, 0, Models.SHIP_LENGTH * 0.55 * Models.SHIP_SCALE).applyQuaternion(myQuat).add(myPos);
    trails.spawn(_v2, myEngineColor, 2.2 + spdFrac * 2.2 + (boosting ? 1.5 : 0));
  }
}

/* ============================================================
   remotes per frame + camera + HUD feed
   ============================================================ */

function updateRemotes(dt, t) {
  const renderT = t - ARENA.INTERP_MS;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    sampleRemote(r, renderT, dt);
    if (!r.alive) continue;
    const spdFrac = Math.min(1, r.vel.length() / r.stats.vmax);
    engineGlow(r.engines, spdFrac, r.boost);
    r.shield.visible = r.protectUntil > t;
    // engine wake — makes other pilots far easier to spot and track
    if (trails && t - r.lastTrailT > TRAIL_MS_REMOTE && r.vel.lengthSq() > 400) {
      r.lastTrailT = t;
      _v2.set(0, 0, Models.SHIP_LENGTH * 0.55 * Models.SHIP_SCALE).applyQuaternion(r.group.quaternion).add(r.group.position);
      trails.spawn(_v2, r.engineColor, 2.4 + spdFrac * 2.4 + (r.boost ? 1.5 : 0));
    }
  }
  if (shieldMat) shieldMat.opacity = 0.18 + 0.1 * (0.5 + 0.5 * Math.sin(t * 0.008));
  if (markerMat) markerMat.opacity = 0.7 + 0.25 * (0.5 + 0.5 * Math.sin(t * 0.006));
  if (markerMatDroid) markerMatDroid.opacity = markerMat.opacity * 0.8;
}

function updateCamera(dt, t) {
  if (!alive) {
    // slow death-cam orbit around the wreck
    orbitA += dt * 0.35;
    camera.position.set(
      deathPos.x + Math.cos(orbitA) * 70,
      deathPos.y + 26,
      deathPos.z + Math.sin(orbitA) * 70
    );
    camera.lookAt(deathPos);
    camQuat.copy(camera.quaternion);
  } else if (thirdPerson) {
    // rotation smooths fluidly; position is derived FROM the smoothed rotation
    // and follows tightly — so the ship stays glued near screen center instead
    // of sliding off it during fast turns
    camQuat.slerp(myQuat, 1 - Math.exp(-CAM_ROT_RATE * dt));
    const back = CAM_BACK * (1 + 0.2 * Math.min(1, myVel.length() / (myStats.vmax * myStats.boost)));
    _v1.set(0, CAM_UP, back).applyQuaternion(camQuat).add(myPos);
    camPos.lerp(_v1, 1 - Math.exp(-CAM_POS_RATE * dt));
    camera.position.copy(camPos);
    camera.quaternion.copy(camQuat);
  } else {
    // cockpit cam: rigid
    _v1.set(0, 1.8, -Models.SHIP_LENGTH * 0.33).applyQuaternion(myQuat).add(myPos);
    camera.position.copy(_v1);
    camPos.copy(_v1);
    camera.quaternion.copy(myQuat);
    camQuat.copy(myQuat);
  }

  // FOV spring: zoom wins, then boost
  const targetFov = (zoomHeld && alive) ? FOV_ZOOM : (boosting ? FOV_BOOST : FOV_BASE);
  fov += (targetFov - fov) * (1 - Math.exp(-10 * dt));
  if (Math.abs(fov - camera.fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  // screen shake
  if (shake > 0.01) {
    camera.position.x += (Math.random() - 0.5) * shake * 0.12;
    camera.position.y += (Math.random() - 0.5) * shake * 0.12;
    camera.position.z += (Math.random() - 0.5) * shake * 0.12;
    _q1.setFromAxisAngle(AXIS_Z, (Math.random() - 0.5) * shake * 0.004);
    camera.quaternion.multiply(_q1);
    shake *= Math.exp(-7 * dt);
    if (shake < 0.01) shake = 0;
  }

  camera.updateMatrixWorld();
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
}

function radarQuatInvFn(v) {
  _v8.set(v.x, v.y, v.z).applyQuaternion(qRadarInv);
  v.x = _v8.x; v.y = _v8.y; v.z = _v8.z;
  return v;
}

function updateRadarTagsEdges() {
  qRadarInv.copy(myQuat).invert();
  const W = window.innerWidth, H = window.innerHeight;
  let nc = 0, ntag = 0, narr = 0, hot = false;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    if (!r.alive) continue;
    _v1.copy(r.group.position).sub(myPos);
    const d = _v1.length();

    // radar contact (ship-local relative pos, 600u range)
    if (d <= 600) {
      let c = contactPool[nc];
      if (!c) { c = { rel: { x: 0, y: 0, z: 0 }, hostile: true, droid: false }; contactPool[nc] = c; }
      _v2.copy(_v1).applyQuaternion(qRadarInv);
      c.rel.x = _v2.x; c.rel.y = _v2.y; c.rel.z = _v2.z;
      c.hostile = true;
      c.droid = r.droid;
      contactsArr[nc++] = c;
    }

    // view-space projection for tags + edge arrows
    _v3.copy(r.group.position);
    _v3.y += 10;
    _v3.applyMatrix4(camera.matrixWorldInverse);
    const behind = _v3.z > 0;
    _v4.copy(_v3).applyMatrix4(camera.projectionMatrix);
    const onScreen = !behind && Math.abs(_v4.x) <= 1 && Math.abs(_v4.y) <= 1;

    // LEGO-style near-target detection: enemy close to the crosshair →
    // sticky aim (reduced sens) + hot reticle
    if (!behind && d <= ARENA.AIM_ASSIST_RANGE &&
        Math.hypot(_v3.x, _v3.y) < -_v3.z * 0.1) hot = true;

    if (onScreen && d <= TAG_RANGE) {
      let tg = tagPool[ntag];
      if (!tg) { tg = { x: 0, y: 0, name: '', hpFrac: 1, visible: true, dist: 0 }; tagPool[ntag] = tg; }
      tg.x = (_v4.x * 0.5 + 0.5) * W;
      tg.y = (-_v4.y * 0.5 + 0.5) * H;
      tg.name = r.name;
      tg.hpFrac = clamp(r.hp / (r.maxHp || 1), 0, 1);
      tg.visible = true;
      tg.dist = Math.round(d);
      tagsArr[ntag++] = tg;
    } else if (!onScreen && d <= ARROW_RANGE) {
      let ar = arrowPool[narr];
      if (!ar) { ar = { angleRad: 0, hostile: true, visible: true }; arrowPool[narr] = ar; }
      ar.angleRad = Math.atan2(_v3.x, _v3.y);   // 0 = up, + = clockwise
      ar.hostile = true;
      ar.visible = true;
      arrowsArr[narr++] = ar;
    }
  }
  contactsArr.length = nc;
  tagsArr.length = ntag;
  arrowsArr.length = narr;
  hud.updateRadar(radarQuatInvFn, contactsArr);
  hud.setTags(tagsArr);
  hud.setEdgeIndicators(arrowsArr);
  if (hot !== nearTarget) {
    nearTarget = hot;
    if (hud.crosshairHot) hud.crosshairHot(hot);
  }
}

function pushScoreboard(visible) {
  let n = 0;
  let row = rowPool[n];
  if (!row) { row = { name: '', ship: '', kills: 0, deaths: 0, score: 0, me: false, droid: false }; rowPool[n] = row; }
  row.name = profile ? profile.name : 'YOU';
  row.ship = myShipId;                 // hud resolves ids to display names
  row.kills = myKills; row.deaths = myDeaths; row.score = myScore;
  row.me = true; row.droid = false;
  rowsArr[n++] = row;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    let rw = rowPool[n];
    if (!rw) { rw = { name: '', ship: '', kills: 0, deaths: 0, score: 0, me: false, droid: false }; rowPool[n] = rw; }
    rw.name = r.name;
    rw.ship = r.shipId;
    rw.kills = r.kills; rw.deaths = r.deaths; rw.score = r.score;
    rw.me = false; rw.droid = r.droid;
    rowsArr[n++] = rw;
  }
  rowsArr.length = n;
  rowsArr.sort(cmpScore);
  hud.scoreboard(visible, rowsArr);
  scoreRowsDirty = false;
}

function updateHUD(dt, t) {
  hud.setVitals(myHp, myMaxHp, mySh, energy);
  hud.setSpeed(Math.round(myVel.length()), boosting);

  spread *= Math.pow(0.02, dt);
  if (spread < 0.005) spread = 0;
  hud.crosshair(spread);

  // spawn-protection chip (throttled to 100ms buckets)
  const pms = Math.max(0, protectUntil - t);
  const bucket = Math.ceil(pms / 100);
  if (bucket !== protBucket) {
    protBucket = bucket;
    hud.protect(pms > 0 ? Math.round(pms) : 0);
  }

  // damage flash + low-hp vignette
  dmgFlash *= Math.exp(-3.5 * dt);
  if (dmgFlash < 0.01) dmgFlash = 0;
  let vop = dmgFlash;
  if (alive && myMaxHp > 0 && myHp / myMaxHp < 0.25) {
    vop = Math.max(vop, 0.28 + 0.16 * Math.sin(t * 0.012));
  }
  vop = Math.min(1, vop);
  if (vigEl && (Math.abs(vop - lastVigOp) > 0.02 || (vop === 0 && lastVigOp !== 0))) {
    vigEl.style.opacity = vop.toFixed(3);
    lastVigOp = vop;
  }

  // death screen countdown
  if (!alive) {
    const secs = Math.max(0, Math.ceil((respawnEta - t) / 1000));
    if (secs !== lastDeathSecs) {
      lastDeathSecs = secs;
      hud.deathScreen(deathByName, secs);
    }
  }

  // scoreboard refresh while Tab held (or forced during intermission)
  if (tabHeld || intermission) {
    sbTimer += dt;
    if (sbTimer > 0.25 || scoreRowsDirty) {
      sbTimer = 0;
      pushScoreboard(true);
    }
  }

  // match clock (1s buckets)
  if (!intermission && matchEndsAt > 0) {
    const msLeft = Math.max(0, matchEndsAt - t);
    const mb = Math.ceil(msLeft / 1000);
    if (mb !== matchBucket) {
      matchBucket = mb;
      hud.matchTimer(msLeft, killTarget, false);
    }
  }

  // active buff chips + mini leaderboard + power-up countdown at 2Hz
  miniTimer += dt;
  if (miniTimer > 0.5) {
    miniTimer = 0;
    if (weEndsAt > t) {
      hud.powerTimer('⚡ ' + weName + ' — ' + Math.ceil((weEndsAt - t) / 1000) + 's', weColor, true);
    } else if (weNextAt > t && !intermission) {
      const s = Math.ceil((weNextAt - t) / 1000);
      hud.powerTimer('NEXT POWER-UP ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'), '', false);
    } else {
      hud.powerTimer(null);
    }
    let nb = 0;
    for (const key of ['crystal', 'overdrive']) {
      const left = myBuffs[key] - t;
      if (left > 0) {
        let chip = buffsArr[nb];
        if (!chip) { chip = { name: '', color: '', secs: 0 }; buffsArr[nb] = chip; }
        chip.name = PICKUPS[key].name;
        chip.color = PICKUPS[key].color;
        chip.secs = Math.ceil(left / 1000);
        nb++;
      }
    }
    buffsArr.length = nb;
    hud.buffs(buffsArr);
    pushMiniBoard();
  }

  // radar / nametags / edge indicators every OTHER frame
  if ((frameNo & 1) === 0) updateRadarTagsEdges();
}

function pushMiniBoard() {
  let n = 0;
  let me = miniArr[n];
  if (!me) { me = { name: '', kills: 0, me: false, droid: false }; miniArr[n] = me; }
  me.name = profile ? profile.name : 'YOU';
  me.kills = myKills; me.me = true; me.droid = false;
  n++;
  for (let i = 0; i < remoteList.length; i++) {
    const r = remoteList[i];
    let row = miniArr[n];
    if (!row) { row = { name: '', kills: 0, me: false, droid: false }; miniArr[n] = row; }
    row.name = r.name; row.kills = r.kills; row.me = false; row.droid = r.droid;
    n++;
  }
  miniArr.length = n;
  miniArr.sort(cmpKills);
  hud.miniBoard(miniArr, killTarget);
}
const cmpKills = (a, b) => b.kills - a.kills;

/* ============================================================
   death & respawn
   ============================================================ */

function startMyDeath(byId, pos, t) {
  alive = false;
  if (pos) deathPos.fromArray(pos); else deathPos.copy(myPos);
  myVel.set(0, 0, 0);
  yawPend = 0; pitchPend = 0;
  fireHeld = false; firePressed = false; zoomHeld = false;
  clearLock();
  deathByName = displayName(byId);
  respawnEta = t + ARENA.RESPAWN_MS;
  lastDeathSecs = -1;
  myBuffs.overdrive = 0; myBuffs.crystal = 0;   // buffs drop on death
  orbitA = Math.random() * Math.PI * 2;
  myGroup.visible = false;
  shake = Math.min(shake + 10, 14);
  hud.deathScreen(deathByName, Math.ceil(ARENA.RESPAWN_MS / 1000));
}

function myRespawn(msg, t) {
  alive = true;
  myPos.fromArray(msg.pos);
  myQuat.fromArray(msg.q).normalize();
  myVel.set(0, 0, 0);
  yawPend = 0; pitchPend = 0;
  throttle = 0.65; flipUntil = 0;
  myHp = msg.hp;
  myMaxHp = msg.maxHp;
  mySh = 0;
  energy = 1;
  protectUntil = t + (Number.isFinite(msg.protectMs) ? msg.protectMs : ARENA.PROTECT_MS);
  protBucket = -1;
  lastDeathSecs = -1;
  hud.deathScreen(null, 0);
  // snap chase cam behind the new spawn so it doesn't fly across the map
  camQuat.copy(myQuat);
  _v1.set(0, CAM_UP, CAM_BACK).applyQuaternion(myQuat).add(myPos);
  camPos.copy(_v1);
}

/* ============================================================
   socket handlers (named, removed via socket.off on exit)
   ============================================================ */

const boundSocket = [];   // [event, handler] pairs added this session

function bindSocket() {
  boundSocket.length = 0;
  const pairs = [
    ['a:welcome', onWelcome], ['a:full', onFull],
    ['a:playerJoined', onPlayerJoined], ['a:playerLeft', onPlayerLeft],
    ['a:state', onRemoteState], ['a:fire', onRemoteFire],
    ['a:hp', onHp], ['a:die', onDie], ['a:respawn', onRespawn],
    ['a:loadout', onLoadout], ['a:ammo', onAmmo],
    ['a:pickupTaken', onPickupTaken], ['a:pickupSpawn', onPickupSpawn],
    ['a:score', onScore], ['a:announce', onAnnounce], ['a:protect', onProtect],
    ['a:buff', onBuff], ['a:wevent', onWevent],
    ['a:matchStart', onMatchStart], ['a:matchOver', onMatchOver],
    ['profile', onProfile], ['disconnect', onSocketDisconnect]
  ];
  for (let i = 0; i < pairs.length; i++) {
    socket.on(pairs[i][0], pairs[i][1]);
    boundSocket.push(pairs[i]);
  }
}

function unbindSocket() {
  if (!socket) return;
  for (let i = 0; i < boundSocket.length; i++) {
    socket.off(boundSocket[i][0], boundSocket[i][1]);
  }
  boundSocket.length = 0;
}

function onWelcome(msg) {
  if (!active || welcomed) return;
  welcomed = true;
  myId = msg.id;
  myPos.fromArray(msg.you.pos);
  myHp = msg.you.hp;
  myMaxHp = msg.you.maxHp;
  mySh = 0;
  // face the arena center
  _m1.lookAt(myPos, ORIGIN, AXIS_Y);
  myQuat.setFromRotationMatrix(_m1);
  camQuat.copy(myQuat);
  _v1.set(0, CAM_UP, CAM_BACK).applyQuaternion(myQuat).add(myPos);
  camPos.copy(_v1);
  for (let i = 0; i < msg.players.length; i++) {
    if (msg.players[i].id !== myId) addRemote(msg.players[i]);
  }
  for (let i = 0; i < msg.pickups.length; i++) addPickup(msg.pickups[i]);
  if (msg.match) {
    killTarget = msg.match.killTarget || ARENA.KILL_TARGET;
    matchEndsAt = performance.now() + (msg.match.endsInMs || ARENA.MATCH_MS);
    intermission = !!msg.match.over;
    matchBucket = -1;
    if (intermission) hud.matchTimer(0, killTarget, true);   // joined during a victory screen
  }
  if (msg.wevent) {
    if (msg.wevent.id) {
      weEndsAt = performance.now() + (msg.wevent.msLeft || 0);
      weName = msg.wevent.name || 'POWER-UP';
      weColor = msg.wevent.color || '#4da6ff';
    } else {
      weNextAt = performance.now() + (msg.wevent.nextInMs || ARENA.WEVENT_PERIOD_MS);
    }
  }
  hud.show();
  hud.setVitals(myHp, myMaxHp, mySh, energy);
  const w0 = resolveWeapon(myWeaponId);
  hud.setWeapon(w0.name, myAmmo, w0.color);
  hud.announce('ENTERING THE ARENA', 'FIRST TO ' + killTarget + ' KILLS · CLICK TO ENGAGE', 2600);
  startLoop();
  startSendInterval();
}

function onFull() {
  if (!active) return;
  if (hud) hud.toast('ARENA FULL — TRY AGAIN LATER');
  exitArena();
}

function onPlayerJoined(snap) {
  if (!active || !snap || snap.id === myId) return;
  addRemote(snap);
  hud.toast(String(snap.name || 'PILOT').toUpperCase() + ' JOINED THE ARENA');
}

function onPlayerLeft(msg) {
  if (!active || !msg) return;
  const r = remotes.get(msg.id);
  if (r) hud.toast(String(r.name).toUpperCase() + ' LEFT THE ARENA');
  removeRemote(msg.id);
}

function onRemoteState(msg) {
  if (!active || !msg || msg.id === myId) return;
  const r = remotes.get(msg.id);
  if (!r) return;
  pushSnapRaw(r, performance.now(), msg.p, msg.q, msg.v);
  r.boost = !!msg.b;
}

function onRemoteFire(msg) {
  if (!active || !msg || msg.id === myId) return;
  const base = WEAPONS[msg.w];
  if (!base || !msg.o || !msg.d) return;
  _v1.fromArray(msg.o);
  _v2.fromArray(msg.d);
  if (_v2.lengthSq() < 1e-8) return;
  _v2.normalize();
  const r = remotes.get(msg.id);
  if (r) r.protectUntil = 0;          // firing ends spawn protection
  const cannonFire = msg.w === 'pulse' && r;
  const w = cannonFire ? ArenaData.cannonFor(r.shipId) : base;
  if (!cannonFire) muzzles.flash(_v1, w.color);   // cannon path flashes per barrel
  sfxAt('pew', _v1.distanceTo(myPos), w.pew || PEW_SIZE[w.id] || 0.3);
  if (w.hitscan) {
    _v3.copy(_v1).addScaledVector(_v2, w.range);
    spawnBeam(w.id, _v1, _v3);
  } else if (w.id === 'flak' || w.id === 'swarm') {
    spawnSpreadVolley(remotePools, w.id, _v1, _v2, null, null);
  } else if (cannonFire) {
    _v6.copy(_v1).addScaledVector(_v2, AIM_CONVERGE);
    r.barrelIdx = spawnCannonVolley(remotePools, w, r.group.position, r.group.quaternion, _v6, null, r.barrelIdx);
  } else {
    spawnProj(remotePools, w.id, _v1, _v2, null, null);
  }
}

function onHp(msg) {
  if (!active || !msg) return;
  if (msg.id === myId) {
    const dmg = (myHp - msg.hp) + (mySh - (msg.sh || 0));
    myHp = msg.hp;
    mySh = msg.sh || 0;
    if (dmg > 0 && msg.by) {
      dmgFlash = Math.min(1, dmgFlash + 0.45);
      shake = Math.min(shake + 2, 10);
      sfxLocal('hitMe');
      const shooter = remotes.get(msg.by);
      if (shooter) hud.damageFrom(bearingTo(shooter.group.position));
    } else if (dmg < 0) {
      sfxLocal('shield');                       // repair / deflector pickup landed
    }
    hud.setVitals(myHp, myMaxHp, mySh, energy);
  } else {
    const r = remotes.get(msg.id);
    if (!r) return;
    const dmg = (r.hp - msg.hp) + (r.sh - (msg.sh || 0));
    r.hp = msg.hp;
    r.sh = msg.sh || 0;
    if (dmg > 0 && msg.by === myId) {
      hud.hitmarker(false);                     // confirmed damage = hitmarker
      sfxAt('hitThem', r.group.position.distanceTo(myPos));
    }
  }
}

function onDie(msg) {
  if (!active || !msg) return;
  const t = performance.now();
  _v1.fromArray(msg.pos);
  const dist = _v1.distanceTo(myPos);
  explosions.spawn(_v1, '#ff9f5a', msg.id === myId ? 2.4 : 1.8);
  shake = Math.min(shake + 6 / (1 + dist / 200), 12);
  sfxAt('boom', dist, dist < 300);
  hud.killfeed(displayName(msg.by), displayName(msg.id), weaponLabel(msg.w, msg.by), msg.by === myId, msg.id === myId);
  if (msg.id === myId) {
    startMyDeath(msg.by, msg.pos, t);
  } else {
    const r = remotes.get(msg.id);
    if (r) {
      r.alive = false;
      r.group.visible = false;
      r.deaths++;
      if (lockTargetId === r.id) clearLock();
      for (let i = 0; i < allProj.length; i++) {
        if (allProj[i].targetId === r.id) allProj[i].targetId = null;
      }
    }
    if (msg.by === myId) hud.hitmarker(true);   // kill marker; XP toast rides the profile event
  }
  scoreRowsDirty = true;
}

function onRespawn(msg) {
  if (!active || !msg) return;
  const t = performance.now();
  if (msg.id === myId) {
    myRespawn(msg, t);
    return;
  }
  const r = remotes.get(msg.id);
  if (!r) return;
  r.alive = true;
  r.hp = msg.hp;
  r.maxHp = msg.maxHp;
  r.sh = 0;
  r.protectUntil = t + (Number.isFinite(msg.protectMs) ? msg.protectMs : ARENA.PROTECT_MS);
  r.head = 0;
  r.count = 0;
  pushSnapRaw(r, t, msg.pos, msg.q, null);
  r.group.position.fromArray(msg.pos);
  r.group.quaternion.fromArray(msg.q);
  r.group.visible = true;
}

function onLoadout(msg) {
  if (!active || !msg) return;
  myWeaponId = WEAPONS[msg.w] ? msg.w : 'pulse';
  const w = resolveWeapon(myWeaponId);
  myAmmo = msg.ammo;
  nextFireAt = 0;
  clearLock();
  hud.setWeapon(w.name, msg.ammo, w.color);
  if (myWeaponId === 'pulse' && msg.ammo === -1) hud.toast(w.name + ' READY');
  else hud.toast('PICKED UP ' + w.name);
}

function onAmmo(msg) {
  if (!active || !msg) return;
  myAmmo = msg.ammo;
  const w = resolveWeapon(myWeaponId);
  hud.setWeapon(w.name, myAmmo, w.color);
}

function onPickupTaken(msg) {
  if (!active || !msg) return;
  const e = pickups.get(msg.id);
  if (e) {
    e.active = false;
    e.group.visible = false;
  }
  if (msg.by === myId) {
    sfxLocal('pickup');
    if (e) {
      const def = PICKUPS[e.type];
      if (def && def.kind !== 'weapon') hud.toast('PICKED UP ' + def.name);   // weapons toast via a:loadout
    }
  } else if (e && msg.by) {
    // warn the arena when someone grabs a power pickup
    const def = PICKUPS[e.type];
    if (def && def.kind === 'buff') {
      const taker = remotes.get(msg.by);
      hud.toast((taker ? String(taker.name).toUpperCase() : 'SOMEONE') + ' GRABBED THE ' + def.name);
    }
  }
}

function onPickupSpawn(msg) {
  if (!active || !msg) return;
  addPickup(msg);
}

function onScore(msg) {
  if (!active || !msg) return;
  if (msg.id === myId) {
    myKills = msg.kills;
    myDeaths = msg.deaths;
    myScore = msg.score;
  } else {
    const r = remotes.get(msg.id);
    if (r) {
      r.kills = msg.kills;
      r.deaths = msg.deaths;
      r.score = msg.score;
    }
  }
  scoreRowsDirty = true;
}

function onAnnounce(msg) {
  if (!active || !msg) return;
  hud.announce(msg.msg, msg.sub || '', msg.kind === 'streak' ? 2600 : 2000);
  if (msg.kind === 'streak') sfxLocal('levelUp');
}

function onProtect(msg) {
  if (!active || !msg) return;
  const untilT = performance.now() + (msg.until || 0);
  if (msg.id === myId) {
    protectUntil = untilT;
    protBucket = -1;
  } else {
    const r = remotes.get(msg.id);
    if (r) r.protectUntil = untilT;
  }
}

function onProfile(p) {
  if (!active || !p || typeof p.xp !== 'number') return;
  if (p.xp > lastXpSeen) hud.toast('+' + (p.xp - lastXpSeen) + ' XP');
  lastXpSeen = p.xp;
}

function onBuff(msg) {
  if (!active || !msg || !PICKUPS[msg.buff]) return;
  if (msg.id === myId) {
    myBuffs[msg.buff] = performance.now() + (msg.ms || 0);
    sfxLocal('levelUp');
  }
}

// arena-wide power-up window: everyone gets the same thing at the same time
function onWevent(msg) {
  if (!active || !msg) return;
  const t = performance.now();
  if (msg.end) {
    weEndsAt = 0;
    weNextAt = t + (msg.nextInMs || ARENA.WEVENT_PERIOD_MS);
  } else {
    weEndsAt = t + (msg.ms || ARENA.WEVENT_MS);
    weName = msg.name || 'POWER-UP';
    weColor = msg.color || '#4da6ff';
    sfxLocal('levelUp');
  }
}

function onMatchStart(msg) {
  if (!active || !msg) return;
  intermission = false;
  matchEndsAt = performance.now() + (msg.endsInMs || ARENA.MATCH_MS);
  killTarget = msg.killTarget || ARENA.KILL_TARGET;
  matchBucket = -1;
  weEndsAt = 0;
  weNextAt = performance.now() + (msg.weNextMs || ARENA.WEVENT_PERIOD_MS);
  myBuffs.overdrive = 0; myBuffs.crystal = 0;
  if (tabHeld === false) { rowsArr.length = 0; hud.scoreboard(false, rowsArr); }
  hud.announce('NEW BATTLE', 'FIRST TO ' + killTarget + ' KILLS — GOOD HUNTING', 2600);
  sfxLocal('pickup');
}

function onMatchOver(msg) {
  if (!active || !msg) return;
  intermission = true;
  matchEndsAt = 0;
  matchBucket = -1;
  hud.matchTimer(0, killTarget, true);
  const mine = msg.winnerId === myId;
  hud.announce(
    mine ? '🏆 VICTORY' : '🏆 ' + String(msg.winnerName || '').toUpperCase() + ' WINS',
    'NEXT BATTLE IN ' + Math.round((msg.nextInMs || 9000) / 1000) + 's',
    (msg.nextInMs || 9000) - 600
  );
  if (typeof SFX !== 'undefined') { if (mine) SFX.victory(); else SFX.defeat(); }
  pushScoreboard(true);                       // show final standings during intermission
}

function onSocketDisconnect() {
  if (!active || exiting) return;
  if (hud) hud.toast('CONNECTION LOST');
  exitArena();
}

/* ============================================================
   input handlers (named, removed on exit)
   ============================================================ */

function onKeyDown(e) {
  if (!active) return;
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!e.repeat && welcomed && !paused) {
      tabHeld = true;
      sbTimer = 1;             // force immediate refresh
      scoreRowsDirty = true;
    }
    return;
  }
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Space' || e.code === 'KeyC') e.preventDefault();
  if (e.code === 'KeyV') toggleView();
  if (e.code === 'KeyR' && pointerLocked && !paused && welcomed) startFlip(performance.now());
  // Fallback ESC: when pointer lock was never engaged (blocked/unsupported),
  // the pointerlockchange path can't open the menu — toggle it directly so
  // the player is never trapped in the arena.
  if (e.code === 'Escape' && !pointerLocked && welcomed && !exiting) {
    paused = !paused;
    hud.pauseMenu(paused, menuOpts);
  }
  // KeyM intentionally unhandled: game.js's global keydown already toggles SFX mute
}

function onKeyUp(e) {
  if (!active) return;
  if (e.code === 'Tab') {
    e.preventDefault();
    if (tabHeld) {
      tabHeld = false;
      rowsArr.length = 0;
      hud.scoreboard(false, rowsArr);
    }
    return;
  }
  keys[e.code] = false;
}

function toggleView() {
  thirdPerson = !thirdPerson;
  if (thirdPerson) {
    camQuat.copy(myQuat);
    _v1.set(0, CAM_UP, CAM_BACK).applyQuaternion(myQuat).add(myPos);
    camPos.copy(_v1);
  }
}

function onMouseDown(e) {
  if (!active || !pointerLocked) return;
  if (e.button === 0) {
    fireHeld = true;
    firePressed = true;
  } else if (e.button === 2) {
    zoomHeld = true;
    e.preventDefault();
  }
}

function onMouseUp(e) {
  if (!active) return;
  if (e.button === 0) {
    fireHeld = false;
    firePressed = false;
  } else if (e.button === 2) {
    zoomHeld = false;
  }
}

function onCanvasClick() {
  if (!active || pointerLocked || paused) return;
  requestLock();
}

function onContextMenu(e) {
  if (active) e.preventDefault();
}

function onMouseMove(e) {
  if (!active || !pointerLocked || !alive) return;
  const mx = e.movementX, my = e.movementY;
  // some Windows mouse/driver combos emit huge spurious deltas under pointer
  // lock (a real flick never crosses MOUSE_SPIKE in ONE event) and junk deltas
  // right after capture — both read as violent view snaps. Drop them.
  if (mx > MOUSE_SPIKE || mx < -MOUSE_SPIKE || my > MOUSE_SPIKE || my < -MOUSE_SPIKE) return;
  if (performance.now() < lockGraceUntil) return;
  // near-target slowdown (LEGO sticky aim): turn rate eases off over a target
  const s = SENS_BASE * userSens * (zoomHeld ? ZOOM_SENS : 1) * (nearTarget ? 0.72 : 1);
  yawPend += -mx * s;
  pitchPend += (invertY ? my : -my) * s;
}

function onPlChange() {
  pointerLocked = document.pointerLockElement === canvas;
  if (pointerLocked) {
    lockGraceUntil = performance.now() + LOCK_GRACE_MS;
    paused = false;
    hud.pauseMenu(false, menuOpts);
    readPrefs();
  } else {
    keys = {};
    fireHeld = false; firePressed = false; zoomHeld = false;
    if (active && !exiting && welcomed) {
      paused = true;
      if (tabHeld) {
        tabHeld = false;
        rowsArr.length = 0;
        hud.scoreboard(false, rowsArr);
      }
      hud.pauseMenu(true, menuOpts);     // ESC → pause menu
    }
  }
}

function onPlError() {
  if (active && hud) hud.toast('MOUSE CAPTURE FAILED — CLICK AGAIN');
}

function onWindowBlur() {
  keys = {};
  fireHeld = false; firePressed = false; zoomHeld = false;
}

function onResize() {
  if (!active || !renderer) return;
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}

function bindDom() {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', onResize);
  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('pointerlockchange', onPlChange);
  document.addEventListener('pointerlockerror', onPlError);
  canvas.addEventListener('mousedown', onMouseDown);
  canvas.addEventListener('mouseup', onMouseUp);
  canvas.addEventListener('click', onCanvasClick);
  canvas.addEventListener('contextmenu', onContextMenu);
}

function unbindDom() {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('blur', onWindowBlur);
  window.removeEventListener('resize', onResize);
  document.removeEventListener('mousemove', onMouseMove);
  document.removeEventListener('pointerlockchange', onPlChange);
  document.removeEventListener('pointerlockerror', onPlError);
  if (canvas) {
    canvas.removeEventListener('mousedown', onMouseDown);
    canvas.removeEventListener('mouseup', onMouseUp);
    canvas.removeEventListener('click', onCanvasClick);
    canvas.removeEventListener('contextmenu', onContextMenu);
  }
}

/* ============================================================
   main loop + state send
   ============================================================ */

function loop(t) {
  if (!active) return;
  rafId = requestAnimationFrame(loop);
  let dt = (t - lastT) / 1000;
  lastT = t;
  if (dt > 0.05) dt = 0.05;
  else if (dt <= 0) dt = 0.0001;
  frameNo++;

  updateMe(dt, t);
  updateWeapons(dt, t);
  updateProjectiles(dt);
  updateVolleys(t);
  updateRemotes(dt, t);
  updatePickups(dt, t);
  updateRailBeams(dt);
  explosions.update(dt);
  muzzles.update(dt);
  trails.update(dt);
  Models.pulseNavLights(t);
  updateCamera(dt, t);
  dust.update(camPos, Math.min(1, myVel.length() / (myStats.vmax * myStats.boost)));
  updateHUD(dt, t);

  renderer.render(scene, camera);
}

function startLoop() {
  if (rafId) return;
  lastT = performance.now();
  rafId = requestAnimationFrame(loop);
}

function sendState() {
  if (!active || !welcomed || !alive) return;
  const q = myQuat;
  statePayload.p[0] = r2(myPos.x); statePayload.p[1] = r2(myPos.y); statePayload.p[2] = r2(myPos.z);
  statePayload.q[0] = r3(q.x); statePayload.q[1] = r3(q.y); statePayload.q[2] = r3(q.z); statePayload.q[3] = r3(q.w);
  statePayload.v[0] = r2(myVel.x); statePayload.v[1] = r2(myVel.y); statePayload.v[2] = r2(myVel.z);
  statePayload.b = boosting ? 1 : 0;
  socket.emit('a:state', statePayload);
}

function startSendInterval() {
  if (sendTimer) return;
  sendTimer = setInterval(sendState, Math.round(1000 / ARENA.TICK_HZ));
}

/* ============================================================
   enter / exit
   ============================================================ */

function resetSession() {
  exiting = false; welcomed = false;
  myId = null;
  myPos.set(0, 0, 0); myVel.set(0, 0, 0); myQuat.identity();
  myHp = 100; myMaxHp = 100; mySh = 0; energy = 1;
  alive = true; protectUntil = 0;
  myKills = 0; myDeaths = 0; myScore = 0;
  myWeaponId = 'pulse'; myAmmo = -1; nextFireAt = 0; myBarrelIdx = 0;
  fireHeld = false; firePressed = false; zoomHeld = false;
  lockTargetId = null; lockMs = 0; lockShown = false; lockChimed = false;
  keys = {};
  yawPend = 0; pitchPend = 0;
  lockGraceUntil = 0;
  throttle = 0.65;
  flipUntil = 0; lastFlipAt = -1e9; lastTrailT = 0;
  nearTarget = false;
  camQuat.identity();
  pointerLocked = false; paused = false; tabHeld = false;
  thirdPerson = true;
  frameNo = 0; rafId = 0; sendTimer = 0;
  fov = FOV_BASE;
  shake = 0; spread = 0; dmgFlash = 0; lastVigOp = -1;
  boosting = false; lastBoostT = -1e9; lastCrashT = -1e9;
  boundaryOn = false; outsideSince = 0; lastBoundSecs = -1;
  respawnEta = 0; deathByName = ''; orbitA = 0; lastDeathSecs = -1;
  protBucket = -1; scoreRowsDirty = true; sbTimer = 0;
  myBuffs.overdrive = 0; myBuffs.crystal = 0;
  matchEndsAt = 0; intermission = false; matchBucket = -1; miniTimer = 0;
  weEndsAt = 0; weNextAt = 0; weName = ''; weColor = '';
  killTarget = ARENA.KILL_TARGET;
  allProj.length = 0;
  contactsArr.length = 0; tagsArr.length = 0; arrowsArr.length = 0; rowsArr.length = 0;
  buffsArr.length = 0; miniArr.length = 0;
}

function onResumeClick() {
  requestLock();   // menu hides once the lock lands (pointerlockchange)
}

function onSensChange(v) {
  const n = parseFloat(v);
  if (isFinite(n) && n > 0) userSens = clamp(n, 0.5, 2.0);
}

function enter(opts) {
  if (active) return;
  active = true;
  socket = opts.socket;
  profile = opts.profile;
  onExitCb = opts.onExit || null;
  window.ARENA_ACTIVE = true;
  resetSession();
  lastXpSeen = (profile && profile.xp) || 0;

  canvas = document.getElementById('arena-canvas');
  canvas.style.display = 'block';
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV_BASE, window.innerWidth / window.innerHeight, 0.5, 8000);
  scene.add(camera);

  env = Models.buildEnvironment(scene);
  asteroidSpheres = env.asteroidSpheres;
  explosions = Models.makeExplosionPool(scene, 10);
  muzzles = Models.makeMuzzlePool(scene, 14);
  trails = Models.makeTrailPool(scene);
  dust = Models.makeDustField(scene);

  if (!hud) hud = createHUD(document.getElementById('arena-ui'));

  myShipId = (profile && profile.selected && SHIPS[profile.selected]) ? profile.selected : 'xwing';
  myStats = ArenaData.arenaStats(SHIPS[myShipId]);
  myEngineColor = SHIPS[myShipId].engine || '#7fd4ff';
  myCannon = ArenaData.cannonFor(myShipId);
  myGroup = Models.buildShip(myShipId);
  scene.add(myGroup);
  myEngines = captureEngines(myGroup);
  myShield = makeShieldMesh();
  myGroup.add(myShield);

  ownPools = buildProjPools(OWN_POOL, true);
  remotePools = buildProjPools(REMOTE_POOL, false);
  buildRailBeams();
  buildVolleys();

  // damage / low-hp vignette overlay (owned by arena3d, not the HUD container)
  vigEl = document.createElement('div');
  vigEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:60;opacity:0;' +
    'background:radial-gradient(ellipse at center, rgba(255,69,58,0) 55%, rgba(255,69,58,0.55) 100%);';
  document.body.appendChild(vigEl);

  readPrefs();
  menuOpts = {
    onResume: onResumeClick,
    onExit: exitArena,
    onToggleView: toggleView,
    onSensitivity: onSensChange
  };
  hud.pauseMenu(false, menuOpts);   // bind handlers now — not just on first pointer-lock change

  bindDom();
  bindSocket();
  socket.emit('a:join', {});
}

function disposeScene() {
  const geos = new Set();
  const mats = new Set();
  const texs = new Set();
  scene.traverse((o) => {
    if (o.geometry) geos.add(o.geometry);
    if (o.material) {
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (let i = 0; i < list.length; i++) {
        mats.add(list[i]);
        if (list[i].map) texs.add(list[i].map);
        if (list[i].alphaMap) texs.add(list[i].alphaMap);
        if (list[i].emissiveMap) texs.add(list[i].emissiveMap);
      }
    }
  });
  geos.forEach((g) => g.dispose());
  texs.forEach((tx) => tx.dispose());
  mats.forEach((m) => m.dispose());
  scene.clear();
}

function exitArena() {
  if (!active || exiting) return;
  exiting = true;

  try { socket.emit('a:leave', {}); } catch (e) { /* socket may already be gone */ }

  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  if (sendTimer) { clearInterval(sendTimer); sendTimer = 0; }

  unbindSocket();
  unbindDom();

  if (document.pointerLockElement === canvas) {
    try { document.exitPointerLock(); } catch (e) { /* not fatal */ }
  }
  pointerLocked = false;
  paused = false;

  if (hud) {
    hud.pauseMenu(false, menuOpts);
    rowsArr.length = 0;
    hud.scoreboard(false, rowsArr);
    hud.deathScreen(null, 0);
    hud.boundaryWarn(false, 0);
    hud.lockProgress(null, false);
    hud.protect(0);
    hud.matchTimer(0, ARENA.KILL_TARGET, true);
    if (hud.powerTimer) hud.powerTimer(null);
    buffsArr.length = 0;
    hud.buffs(buffsArr);
    hud.hide();
  }

  if (vigEl && vigEl.parentNode) vigEl.parentNode.removeChild(vigEl);
  vigEl = null;

  if (env && env.dispose) env.dispose();
  env = null;
  asteroidSpheres = null;
  if (scene) disposeScene();
  if (renderer) renderer.renderLists.dispose();
  scene = null;
  camera = null;
  explosions = null;
  muzzles = null;
  trails = null;
  dust = null;
  myGroup = null; myEngines = null; myShield = null;

  remotes.clear();
  remoteList.length = 0;
  pickups.clear();
  pickupList.length = 0;
  ownPools = null;
  remotePools = null;
  allProj.length = 0;
  railBeams.length = 0;
  volleys.length = 0;

  if (canvas) canvas.style.display = 'none';
  canvas = null;

  active = false;
  welcomed = false;
  window.ARENA_ACTIVE = false;

  const cb = onExitCb;
  onExitCb = null;
  socket = null;
  profile = null;
  if (cb) cb();
}

/* ============================================================
   public API
   ============================================================ */

window.Arena3D = {
  enter,
  get active() { return active; }
};
