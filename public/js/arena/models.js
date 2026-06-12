/* ============================================================
   THE PEWPEW WORK GAME — 3D ARENA models (agent M)
   Procedural low-poly starfighters, deterministic environment
   and pooled FX. Visual identity mirrors the 2D vector art in
   public/js/art.js. Ships face -Z, up = +Y, ~16u nose-to-tail.
   ============================================================ */
/* global ArenaData, GameData */
import * as THREE from 'three';

export const SHIP_LENGTH = 16;     // base model length pre-scale
export const SHIP_SCALE = 1.45;    // global visual scale-up applied in buildShip

/* ---------------- palette (mirrors art.js) ---------------- */

const HULL_LIGHT = 0xdde1ee;
const HULL_MID = 0xb9c0d4;
const HULL_DARK = 0x8d93a8;
const REBEL_RED = 0xc1273d;
const TIE_PANEL = 0x2e3852;
const TIE_HULL = 0x828ca6;
const GLASS = 0x1d2740;
const AWING_RED = 0xb03346;
const DEFENDER_TRIM = 0xb8a4ff;
const ASTROMECH = 0xff9f0a;
const CHROME = 0xe8ecf5;
const NABOO_GOLD = 0xffd34d;
const JEDI_GOLD = 0xe8c14a;
const WING_RED = 0x8e2b35;
const FS_HULL = 0x97a18c;
const FS_DARK = 0x6e7766;
const FS_MAROON = 0x7d2230;

/* ---------------- shared geometry cache ---------------- */

const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 8),                            // axis +Y
  cylZ: new THREE.CylinderGeometry(1, 1, 1, 8).rotateX(Math.PI / 2),      // axis +Z
  sphere: new THREE.SphereGeometry(1, 12, 9),
  ball: new THREE.SphereGeometry(1, 10, 7),
  coneZ: new THREE.ConeGeometry(1, 1, 8).rotateX(-Math.PI / 2),           // apex -Z
  wedgeZ: new THREE.ConeGeometry(1, 1, 4, 1).rotateX(-Math.PI / 2),       // 4-side pyramid, apex -Z
  tiePanel: new THREE.CylinderGeometry(1, 1, 1, 6).rotateZ(Math.PI / 2),  // hex slab, thickness = X
  octa: new THREE.OctahedronGeometry(1, 0),
  torus: new THREE.TorusGeometry(1, 0.09, 6, 18),                         // ring in XY plane
  beamZ: new THREE.CylinderGeometry(0.45, 0.45, 1, 6).rotateX(Math.PI / 2),
  dish: new THREE.CylinderGeometry(1, 0.5, 0.35, 10)                      // radar bowl
};

/* ---------------- shared material / texture caches ---------------- */

const MAT = new Map();
const TEX = new Map();

function lambert(color) {
  const key = 'l' + color;
  if (!MAT.has(key)) MAT.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  return MAT.get(key);
}

function basic(color) {
  const key = 'b' + color;
  if (!MAT.has(key)) MAT.set(key, new THREE.MeshBasicMaterial({ color }));
  return MAT.get(key);
}

function glassMat() {
  if (!MAT.has('glass')) {
    MAT.set('glass', new THREE.MeshLambertMaterial({
      color: GLASS, emissive: 0x16305a, emissiveIntensity: 0.55, flatShading: true
    }));
  }
  return MAT.get('glass');
}

// soft radial glow baked to a small canvas (additive sprite fodder)
function glowTexture(color) {
  const key = 'glow:' + color;
  if (TEX.has(key)) return TEX.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  TEX.set(key, tex);
  return tex;
}

// thin white ring (explosion shockwave)
function ringTexture() {
  if (TEX.has('ring')) return TEX.get('ring');
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.72, 'rgba(0,0,0,0)');
  g.addColorStop(0.82, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.9, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  TEX.set('ring', tex);
  return tex;
}

function spriteMat(color) {
  const key = 's' + color;
  if (!MAT.has(key)) {
    MAT.set(key, new THREE.SpriteMaterial({
      map: glowTexture(color), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false
    }));
  }
  return MAT.get(key);
}

/* ---------------- small build helpers ---------------- */

function part(geo, material, sx, sy, sz, x, y, z, rx, ry, rz) {
  const m = new THREE.Mesh(geo, material);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  if (rx) m.rotation.x = rx;
  if (ry) m.rotation.y = ry;
  if (rz) m.rotation.z = rz;
  return m;
}

// engine-glow sprites; arena3d scales these by throttle (base scale in userData.s)
function addEngines(group, shipId, anchors, scale) {
  const ship = (typeof GameData !== 'undefined' && GameData.SHIPS) ? GameData.SHIPS[shipId] : null;
  const color = ship ? ship.engine : '#7fd4ff';
  const engines = [];
  for (const a of anchors) {
    const spr = new THREE.Sprite(spriteMat(color));
    spr.position.set(a[0], a[1], a[2]);
    spr.scale.set(scale, scale, 1);
    spr.userData.s = scale;
    group.add(spr);
    engines.push(spr);
  }
  group.userData.engines = engines;
}

/* ---------------- the seven starfighters ----------------
   All face -Z (nose negative Z), roughly SHIP_LENGTH long. */

function buildXwing() {
  const g = new THREE.Group();
  const hullL = lambert(HULL_LIGHT), hullD = lambert(HULL_DARK), red = lambert(REBEL_RED);
  // fuselage + signature long nose
  g.add(part(GEO.box, hullL, 1.5, 1.5, 10, 0, 0, 0.3));
  g.add(part(GEO.coneZ, hullL, 0.78, 0.72, 5.2, 0, 0.05, -7.2));
  g.add(part(GEO.box, hullD, 1.56, 0.5, 2.4, 0, 0.62, -3.6));
  g.add(part(GEO.box, glassMat(), 1.1, 0.8, 2.3, 0, 1.0, -0.9));
  g.add(part(GEO.ball, lambert(ASTROMECH), 0.55, 0.55, 0.55, 0, 0.95, 1.6));
  // 4 S-foils locked in attack position
  for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const wing = new THREE.Group();
    wing.add(part(GEO.box, hullL, 7.2, 0.22, 3.1, sx * 3.6, 0, 0));
    wing.add(part(GEO.box, red, 1.5, 0.3, 3.1, sx * 5.2, 0, 0));          // red squadron stripe
    wing.add(part(GEO.cylZ, hullD, 0.16, 0.16, 4.6, sx * 7.0, 0, -1.5));  // wingtip cannon
    wing.add(part(GEO.cylZ, hullD, 0.6, 0.6, 2.8, sx * 1.7, 0, 0.7));     // engine nacelle
    wing.position.set(sx * 0.75, sy * 0.55, 2.9);
    wing.rotation.z = 0.42 * sx * sy;
    g.add(wing);
  }
  addEngines(g, 'xwing', [
    [-2.3, 1.25, 5.1], [2.3, 1.25, 5.1], [-2.3, -1.25, 5.1], [2.3, -1.25, 5.1]
  ], 2.4);
  return g;
}

function buildTiefighter() {
  const g = new THREE.Group();
  const hull = lambert(TIE_HULL), panel = lambert(TIE_PANEL), dark = lambert(HULL_DARK);
  // ball cockpit + round viewport
  g.add(part(GEO.ball, hull, 2.8, 2.8, 2.8, 0, 0, 0));
  g.add(part(GEO.cylZ, glassMat(), 1.05, 1.05, 0.55, 0, 0, -2.62));
  g.add(part(GEO.cylZ, dark, 1.25, 1.25, 0.2, 0, 0, -2.45));
  // pylons out to the hex solar panels
  g.add(part(GEO.box, hull, 3.4, 0.7, 0.95, -3.9, 0, 0));
  g.add(part(GEO.box, hull, 3.4, 0.7, 0.95, 3.9, 0, 0));
  // hex solar panels (flat top/bottom edges, pointed fore/aft)
  g.add(part(GEO.tiePanel, panel, 0.3, 4.8, 3.8, -5.8, 0, 0));
  g.add(part(GEO.tiePanel, panel, 0.3, 4.8, 3.8, 5.8, 0, 0));
  addEngines(g, 'tiefighter', [[-0.85, 0, 2.8], [0.85, 0, 2.8]], 2.2);
  return g;
}

function buildAwing() {
  const g = new THREE.Group();
  const body = lambert(AWING_RED), hullL = lambert(HULL_LIGHT), dark = lambert(HULL_DARK);
  // maroon wedge body (flattened 4-sided pyramid, apex forward)
  g.add(part(GEO.wedgeZ, body, 3.4, 1.2, 13, 0, 0, -0.5));
  g.add(part(GEO.box, body, 5.4, 0.9, 2.6, 0, 0, 4.8));                 // wide tail block
  g.add(part(GEO.box, hullL, 0.95, 0.55, 8.5, 0, 0.5, 0.6, -0.06));     // center hull stripe
  g.add(part(GEO.box, glassMat(), 1.0, 0.75, 2.4, 0, 0.72, -1.5));      // canopy
  // engine pods + stabilizer fins
  g.add(part(GEO.box, dark, 1.5, 1.3, 3.2, -2.4, 0, 5.4));
  g.add(part(GEO.box, dark, 1.5, 1.3, 3.2, 2.4, 0, 5.4));
  g.add(part(GEO.box, body, 0.18, 1.7, 2.1, -3.3, 0.95, 5.3, 0, 0, 0.3));
  g.add(part(GEO.box, body, 0.18, 1.7, 2.1, 3.3, 0.95, 5.3, 0, 0, -0.3));
  // wingtip guns
  g.add(part(GEO.cylZ, dark, 0.14, 0.14, 3.4, -3.6, 0, 2.2));
  g.add(part(GEO.cylZ, dark, 0.14, 0.14, 3.4, 3.6, 0, 2.2));
  addEngines(g, 'awing', [[-2.4, 0, 7.2], [2.4, 0, 7.2]], 2.6);
  return g;
}

function buildTieinterceptor() {
  const g = new THREE.Group();
  const hull = lambert(TIE_HULL), panel = lambert(TIE_PANEL), dark = lambert(HULL_DARK);
  // ball cockpit
  g.add(part(GEO.ball, hull, 2.5, 2.5, 2.5, 0, 0, 0));
  g.add(part(GEO.cylZ, glassMat(), 0.95, 0.95, 0.55, 0, 0, -2.32));
  g.add(part(GEO.cylZ, dark, 1.15, 1.15, 0.2, 0, 0, -2.15));
  // pylons
  g.add(part(GEO.box, hull, 3.4, 0.65, 0.9, -3.8, 0, 0));
  g.add(part(GEO.box, hull, 3.4, 0.65, 0.9, 3.8, 0, 0));
  // dagger panels: two angled blades per side meeting in a forward point
  for (const sx of [-1, 1]) {
    g.add(part(GEO.box, panel, 0.26, 2.3, 7.6, sx * 5.6, 1.55, -0.6, -0.46));
    g.add(part(GEO.box, panel, 0.26, 2.3, 7.6, sx * 5.6, -1.55, -0.6, 0.46));
    g.add(part(GEO.cylZ, dark, 0.13, 0.13, 2.8, sx * 5.6, 0, -4.6));     // tip cannon
  }
  addEngines(g, 'tieinterceptor', [[-0.8, 0, 2.5], [0.8, 0, 2.5]], 2.2);
  return g;
}

function buildBwing() {
  const g = new THREE.Group();
  const hullL = lambert(HULL_LIGHT), hullM = lambert(HULL_MID), hullD = lambert(HULL_DARK);
  const pod = lambert(TIE_HULL);
  // long main blade
  g.add(part(GEO.box, hullL, 1.4, 2.2, 13.5, 0, 0, -0.6));
  g.add(part(GEO.box, hullD, 1.5, 1.6, 3.2, 0, 0, -5.4));                // nose detail
  g.add(part(GEO.box, hullM, 2.3, 2.6, 1.8, 0, 0, -1.6));                // mid bulge
  // S-foils + tip cannons
  g.add(part(GEO.box, hullM, 5.4, 0.24, 1.7, -3.5, 0, 0.4));
  g.add(part(GEO.box, hullM, 5.4, 0.24, 1.7, 3.5, 0, 0.4));
  g.add(part(GEO.cylZ, hullD, 0.15, 0.15, 2.6, -6.2, 0, -0.4));
  g.add(part(GEO.cylZ, hullD, 0.15, 0.15, 2.6, 6.2, 0, -0.4));
  // gyro cockpit pod at the tail + gimbal ring
  g.add(part(GEO.box, hullD, 1.0, 1.0, 1.6, 0, 0, 4.6));                 // pod joint
  g.add(part(GEO.ball, pod, 1.9, 1.9, 1.9, 0, 0, 6.2));
  g.add(part(GEO.torus, hullM, 2.25, 2.25, 2.25, 0, 0, 6.2, 0, Math.PI / 2, 0));
  g.add(part(GEO.ball, glassMat(), 0.75, 0.75, 0.75, 0, 0.8, 4.7));
  addEngines(g, 'bwing', [[-1.05, 0, 7.0], [1.05, 0, 7.0]], 2.5);
  return g;
}

function buildFalcon() {
  const g = new THREE.Group();
  const hullM = lambert(HULL_MID), hullL = lambert(HULL_LIGHT), hullD = lambert(HULL_DARK);
  // saucer (flattened sphere)
  g.add(part(GEO.sphere, hullM, 5.0, 1.5, 5.0, 0, 0, 0.8));
  // twin mandibles + dark tips
  g.add(part(GEO.box, hullM, 1.7, 1.0, 5.0, -2.05, 0, -5.6));
  g.add(part(GEO.box, hullM, 1.7, 1.0, 5.0, 2.05, 0, -5.6));
  g.add(part(GEO.box, hullD, 1.72, 1.05, 0.7, -2.05, 0, -7.95));
  g.add(part(GEO.box, hullD, 1.72, 1.05, 0.7, 2.05, 0, -7.95));
  // offset cockpit tube (starboard, like she should be)
  g.add(part(GEO.cylZ, hullM, 0.9, 0.9, 3.6, 3.9, 0.4, -1.8, 0, -0.52, 0));
  g.add(part(GEO.ball, glassMat(), 0.82, 0.82, 0.82, 4.8, 0.4, -3.35));
  // radar dish
  g.add(part(GEO.cyl, hullD, 0.12, 0.6, 0.12, -1.6, 1.35, -0.1));
  g.add(part(GEO.dish, hullL, 1.0, 1.0, 1.0, -1.6, 1.7, -0.25, -0.45));
  // hull greebles
  g.add(part(GEO.box, hullD, 1.3, 0.4, 0.9, -0.4, 1.35, 2.2));
  g.add(part(GEO.box, hullD, 0.9, 0.35, 0.7, 1.9, 1.2, 3.0));
  g.add(part(GEO.box, hullD, 0.8, 0.35, 0.7, -2.4, 1.1, 2.8));
  // rear engine strip
  g.add(part(GEO.box, hullD, 7.4, 0.8, 0.6, 0, 0, 5.6));
  addEngines(g, 'falcon', [
    [-3.4, 0, 6.0], [-1.7, 0, 6.15], [0, 0, 6.25], [1.7, 0, 6.15], [3.4, 0, 6.0]
  ], 1.9);
  return g;
}

function buildTiedefender() {
  const g = new THREE.Group();
  const hull = lambert(TIE_HULL), panel = lambert(TIE_PANEL), dark = lambert(HULL_DARK);
  const trim = basic(DEFENDER_TRIM);
  // ball cockpit with regal purple trim ring
  g.add(part(GEO.ball, hull, 2.6, 2.6, 2.6, 0, 0, 0));
  g.add(part(GEO.cylZ, glassMat(), 1.0, 1.0, 0.55, 0, 0, -2.42));
  g.add(part(GEO.torus, trim, 2.62, 2.62, 2.62, 0, 0, 0));
  // chin cannons
  g.add(part(GEO.cylZ, dark, 0.16, 0.16, 1.6, -0.55, -1.1, -2.4));
  g.add(part(GEO.cylZ, dark, 0.16, 0.16, 1.6, 0.55, -1.1, -2.4));
  // three panel arms: port, starboard and ventral
  for (const ang of [0, Math.PI, -Math.PI / 2]) {
    const arm = new THREE.Group();
    arm.add(part(GEO.box, hull, 3.2, 0.65, 0.9, 3.6, 0, 0));               // pylon
    arm.add(part(GEO.tiePanel, panel, 0.3, 4.0, 3.4, 5.5, 0, 0));          // hex panel
    arm.add(part(GEO.box, trim, 0.34, 7.0, 0.5, 5.62, 0, -1.9));           // purple trim stripe
    arm.rotation.z = ang;
    g.add(arm);
  }
  addEngines(g, 'tiedefender', [[-0.8, 0, 2.6], [0.8, 0, 2.6]], 2.3);
  return g;
}

function buildYwing() {
  const g = new THREE.Group();
  const hullL = lambert(HULL_LIGHT), hullM = lambert(HULL_MID), hullD = lambert(HULL_DARK);
  const red = lambert(REBEL_RED);
  // bulbous cockpit pod up front
  g.add(part(GEO.box, hullL, 1.7, 1.5, 3.6, 0, 0, -5.6));
  g.add(part(GEO.coneZ, hullD, 0.75, 0.65, 1.8, 0, 0, -8.3));
  g.add(part(GEO.box, glassMat(), 1.1, 0.8, 1.6, 0, 0.7, -5.9));
  g.add(part(GEO.ball, lambert(0x4da6ff), 0.55, 0.55, 0.55, 0, 0.9, -3.4));   // blue astromech
  // exposed central spar with greebles (she flies stripped of her fairing)
  g.add(part(GEO.box, hullM, 1.0, 1.0, 7.0, 0, 0, 0.2));
  g.add(part(GEO.box, hullD, 0.7, 1.2, 0.6, 0, 0, -1.4));
  g.add(part(GEO.box, hullD, 0.7, 1.2, 0.6, 0, 0, 0.6));
  // rear crossbar out to the nacelles
  g.add(part(GEO.box, hullD, 8.6, 0.7, 1.5, 0, 0, 2.8));
  // outrigger engine nacelles
  for (const sx of [-1, 1]) {
    g.add(part(GEO.cylZ, hullM, 0.95, 0.95, 10, sx * 4.2, 0, 2.6));
    g.add(part(GEO.ball, hullL, 1.05, 1.05, 1.05, sx * 4.2, 0, -2.4));        // intake dome
    g.add(part(GEO.coneZ, hullD, 0.8, 0.8, 1.6, sx * 4.2, 0, 8.4, 0, Math.PI, 0));   // tail cone (apex aft)
    g.add(part(GEO.cylZ, red, 1.0, 1.0, 0.7, sx * 4.2, 0, 0.6));              // red squadron ring
  }
  addEngines(g, 'ywing', [[-4.2, 0, 8.0], [4.2, 0, 8.0]], 2.4);
  return g;
}

function buildN1() {
  const g = new THREE.Group();
  const chrome = lambert(CHROME), gold = lambert(NABOO_GOLD), hullD = lambert(HULL_DARK);
  // sleek teardrop hull with a gold spine
  g.add(part(GEO.coneZ, chrome, 1.5, 1.0, 10, 0, 0, -2.0));
  g.add(part(GEO.box, chrome, 2.4, 1.1, 3.4, 0, 0, 1.6));
  g.add(part(GEO.box, gold, 0.5, 1.12, 6.0, 0, 0.02, -1.6));
  // bubble canopy + astromech socket
  g.add(part(GEO.ball, glassMat(), 0.8, 0.7, 1.1, 0, 0.85, 0.2));
  g.add(part(GEO.ball, lambert(0x7fd4ff), 0.45, 0.45, 0.45, 0, 0.8, 2.2));
  // forward engine prongs with gold tips
  for (const sx of [-1, 1]) {
    g.add(part(GEO.cylZ, chrome, 0.62, 0.62, 8.5, sx * 2.7, 0, -0.6));
    g.add(part(GEO.coneZ, gold, 0.62, 0.62, 1.7, sx * 2.7, 0, -5.7));
    g.add(part(GEO.cylZ, gold, 0.66, 0.66, 0.5, sx * 2.7, 0, 2.6));
  }
  // signature long tail spike
  g.add(part(GEO.cylZ, chrome, 0.14, 0.14, 6.5, 0, 0, 6.4));
  g.add(part(GEO.ball, gold, 0.3, 0.3, 0.3, 0, 0, 9.7));
  addEngines(g, 'n1', [[-2.7, 0, 3.8], [2.7, 0, 3.8]], 2.0);
  return g;
}

function buildTieadvanced() {
  const g = new THREE.Group();
  const hull = lambert(TIE_HULL), panel = lambert(TIE_PANEL), dark = lambert(HULL_DARK);
  // ball cockpit + the x1's elongated rear hull
  g.add(part(GEO.ball, hull, 2.6, 2.6, 2.6, 0, 0, -0.8));
  g.add(part(GEO.cylZ, glassMat(), 1.0, 1.0, 0.55, 0, 0, -3.22));
  g.add(part(GEO.cylZ, dark, 1.2, 1.2, 0.2, 0, 0, -3.05));
  g.add(part(GEO.box, hull, 2.3, 1.7, 3.4, 0, 0, 1.6));
  g.add(part(GEO.box, dark, 1.7, 1.0, 1.0, 0, 0.6, 3.2));
  // chin cannons
  g.add(part(GEO.cylZ, dark, 0.16, 0.16, 1.6, -0.55, -1.05, -3.0));
  g.add(part(GEO.cylZ, dark, 0.16, 0.16, 1.6, 0.55, -1.05, -3.0));
  // bent wings: angled inner panel folding to a vertical outer blade
  for (const sx of [-1, 1]) {
    g.add(part(GEO.box, hull, 2.6, 0.6, 0.9, sx * 2.4, 0, 0));                        // pylon
    g.add(part(GEO.box, panel, 2.9, 0.28, 4.6, sx * 4.95, 0.5, 0, 0, 0, sx * 0.38));  // bent inner panel
    g.add(part(GEO.tiePanel, panel, 0.3, 3.6, 4.2, sx * 6.2, 1.0, 0));                // outer blade
  }
  addEngines(g, 'tieadvanced', [[-0.85, 0, 3.4], [0.85, 0, 3.4]], 2.2);
  return g;
}

function buildEta2() {
  const g = new THREE.Group();
  const hullL = lambert(HULL_LIGHT), dark = lambert(HULL_DARK);
  const wing = lambert(WING_RED), gold = lambert(JEDI_GOLD);
  // slim central spine + needle nose
  g.add(part(GEO.box, hullL, 1.1, 0.85, 9.0, 0, 0, -1.0));
  g.add(part(GEO.coneZ, dark, 0.5, 0.45, 2.4, 0, 0, -6.6));
  // rear cockpit pod with gold cowling
  g.add(part(GEO.ball, gold, 1.35, 1.1, 1.6, 0, 0.25, 2.9));
  g.add(part(GEO.ball, glassMat(), 0.8, 0.65, 1.0, 0, 0.8, 2.6));
  // huge forward-swept triangular wings
  for (const sx of [-1, 1]) {
    g.add(part(GEO.wedgeZ, wing, 5.6, 0.18, 9.5, sx * 3.5, 0, 0.6, 0, sx * -0.42, 0));
    g.add(part(GEO.box, gold, 2.2, 0.24, 0.7, sx * 2.2, 0, -1.9, 0, sx * -0.42, 0));  // gold leading stripe
    g.add(part(GEO.cylZ, dark, 0.14, 0.14, 2.8, sx * 6.05, 0, 0.9));                  // wingtip cannon (on the swept tip)
  }
  // astromech set into the port wing root
  g.add(part(GEO.ball, lambert(0x6fb8ff), 0.5, 0.5, 0.5, -1.4, 0.55, 1.6));
  addEngines(g, 'eta2', [[-1.6, 0, 3.6], [1.6, 0, 3.6]], 2.2);
  return g;
}

function buildFirespray() {
  const g = new THREE.Group();
  const hull = lambert(FS_HULL), dark = lambert(FS_DARK), maroon = lambert(FS_MAROON);
  // egg-shaped main hull, flying prone
  g.add(part(GEO.sphere, hull, 4.4, 2.4, 6.6, 0, 0, 0.4));
  // maroon nose chevron + cockpit glass
  g.add(part(GEO.box, maroon, 2.6, 0.8, 2.4, 0, 1.3, -3.6));
  g.add(part(GEO.ball, glassMat(), 1.0, 0.7, 1.2, 0, 1.5, -4.6));
  // side blade fins with maroon tips
  for (const sx of [-1, 1]) {
    g.add(part(GEO.box, dark, 4.0, 0.26, 2.6, sx * 5.0, 0, 1.2));
    g.add(part(GEO.box, maroon, 0.8, 0.3, 2.6, sx * 6.8, 0, 1.2));
  }
  // twin nose cannons
  g.add(part(GEO.cylZ, dark, 0.18, 0.18, 2.6, -1.2, -0.4, -6.2));
  g.add(part(GEO.cylZ, dark, 0.18, 0.18, 2.6, 1.2, -0.4, -6.2));
  // rear engine bank + hull greebles
  g.add(part(GEO.box, dark, 6.0, 1.4, 1.4, 0, 0, 6.2));
  g.add(part(GEO.box, dark, 1.4, 0.5, 1.0, -1.6, 1.9, 1.4));
  g.add(part(GEO.box, dark, 1.0, 0.45, 0.9, 1.7, 1.85, 2.4));
  addEngines(g, 'firespray', [[-2.3, 0, 7.0], [-0.8, 0, 7.1], [0.8, 0, 7.1], [2.3, 0, 7.0]], 1.9);
  return g;
}

const SHIP_BUILDERS = {
  xwing: buildXwing,
  tiefighter: buildTiefighter,
  ywing: buildYwing,
  awing: buildAwing,
  tieinterceptor: buildTieinterceptor,
  n1: buildN1,
  bwing: buildBwing,
  tieadvanced: buildTieadvanced,
  falcon: buildFalcon,
  eta2: buildEta2,
  tiedefender: buildTiedefender,
  firespray: buildFirespray
};

/* blinking wingtip navigation lights — shared mats, pulsed by pulseNavLights() */

const NAV_MATS = new Map();

function navMat(color) {
  if (!NAV_MATS.has(color)) {
    NAV_MATS.set(color, new THREE.SpriteMaterial({
      map: glowTexture(color), blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0.25, depthWrite: false
    }));
  }
  return NAV_MATS.get(color);
}

// classic double-blink strobe; call once per frame with performance.now()
export function pulseNavLights(t) {
  const ph = (t % 1400) / 1400;
  const on = (ph < 0.07 || (ph > 0.15 && ph < 0.22)) ? 1 : 0.22;
  for (const m of NAV_MATS.values()) m.opacity = on;
}

export function buildShip(shipId) {
  const group = (SHIP_BUILDERS[shipId] || buildXwing)();
  group.userData.shipId = shipId;
  // port (red) / starboard (green) nav lights at the wingtips
  const box = new THREE.Box3().setFromObject(group);
  for (const [color, x] of [['#ff453a', box.min.x + 0.3], ['#52ff7a', box.max.x - 0.3]]) {
    const s = new THREE.Sprite(navMat(color));
    s.scale.set(1.7, 1.7, 1);
    s.position.set(x, 0, 0);
    group.add(s);
  }
  group.scale.setScalar(SHIP_SCALE);
  return group;
}

/* ---------------- pickups ---------------- */

function pickupShellMat(color) {
  const key = 'ps' + color;
  if (!MAT.has(key)) {
    MAT.set(key, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.78 }));
  }
  return MAT.get(key);
}

function pickupWireMat(color) {
  const key = 'pwire' + color;
  if (!MAT.has(key)) {
    MAT.set(key, new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.55 }));
  }
  return MAT.get(key);
}

export function buildPickup(type) {
  const def = ArenaData.PICKUPS[type] || ArenaData.PICKUPS.repair;
  const g = new THREE.Group();
  g.add(part(GEO.octa, pickupShellMat(def.color), 3.6, 4.8, 3.6, 0, 0, 0));
  g.add(part(GEO.octa, pickupWireMat(def.color), 4.6, 6.0, 4.6, 0, 0, 0));
  g.add(part(GEO.octa, basic(0xffffff), 1.3, 1.8, 1.3, 0, 0, 0));
  const glow = new THREE.Sprite(spriteMat(def.color));
  glow.scale.set(17, 17, 1);
  g.add(glow);
  g.userData.spin = true;
  g.userData.type = type;
  return g;
}

/* ---------------- projectiles ---------------- */

function boltMat(color) {
  const key = 'bolt' + color;
  if (!MAT.has(key)) {
    MAT.set(key, new THREE.MeshBasicMaterial({
      color, blending: THREE.AdditiveBlending, transparent: true,
      depthWrite: false, toneMapped: false
    }));
  }
  return MAT.get(key);
}

export function makeProjectileMesh(weaponId) {
  const w = ArenaData.WEAPONS[weaponId] || ArenaData.WEAPONS.pulse;
  if (w.hitscan) {
    // 1u beam segment along Z — arena3d stretches scale.z to span the shot
    return new THREE.Mesh(GEO.beamZ, boltMat(w.color));
  }
  if (weaponId === 'pulse') {
    // ship-cannon bolt: per-mesh materials so each shot can be tinted and
    // sized to the firing ship's signature cannon
    const boltM = new THREE.MeshBasicMaterial({
      color: w.color, blending: THREE.AdditiveBlending, transparent: true,
      depthWrite: false, toneMapped: false
    });
    const glowM = new THREE.SpriteMaterial({
      map: glowTexture('#ffffff'), color: w.color, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false
    });
    const g2 = new THREE.Group();
    g2.add(part(GEO.cylZ, boltM, 0.38, 0.38, 6.5, 0, 0, 0));
    const glow = new THREE.Sprite(glowM);
    glow.scale.set(3.6, 3.6, 1);
    g2.add(glow);
    g2.userData.tint = { bolt: boltM, glow: glowM };
    return g2;
  }
  const g = new THREE.Group();
  if (weaponId === 'torp' || weaponId === 'swarm' || weaponId === 'conc') {
    const s = weaponId === 'swarm' ? 0.55 : (weaponId === 'conc' ? 0.8 : 1);   // swarm/conc = smaller rockets
    g.add(part(GEO.coneZ, boltMat(w.color), 0.7 * s, 0.7 * s, 2.6 * s, 0, 0, 0));
    const glow = new THREE.Sprite(spriteMat(w.color));
    glow.scale.set(5.5 * s, 5.5 * s, 1);
    glow.position.z = 0.6 * s;
    g.add(glow);
    return g;
  }
  const len = weaponId === 'flak' ? 2.6 : 6.5;
  const r = weaponId === 'flak' ? 0.28 : 0.38;
  g.add(part(GEO.cylZ, boltMat(w.color), r, r, len, 0, 0, 0));
  const glow = new THREE.Sprite(spriteMat(w.color));
  glow.scale.set(len * 0.55, len * 0.55, 1);
  g.add(glow);
  return g;
}

/* ---------------- environment textures ---------------- */

function nebulaTexture(c1, c2) {
  const key = 'neb:' + c1 + c2;
  if (TEX.has(key)) return TEX.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const blobs = [
    [128, 128, 124, c1, 0.85], [86, 96, 70, c2, 0.7],
    [176, 150, 64, c2, 0.6], [120, 180, 52, c1, 0.5], [160, 84, 44, c1, 0.45]
  ];
  for (const [x, y, r, col, a] of blobs) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    ctx.globalAlpha = a;
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  TEX.set(key, tex);
  return tex;
}

function planetTexture(rng) {
  if (TEX.has('planet')) return TEX.get('planet');
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  // base ocean-to-dusk gradient
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, '#1d3f5c');
  base.addColorStop(0.5, '#2c5f7d');
  base.addColorStop(1, '#1a3550');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  // latitude bands
  const bandCols = ['#36748f', '#27506b', '#43839f', '#9bb8c9', '#205a72', '#d8c9a3'];
  let y = 0;
  while (y < H) {
    const h = 6 + rng() * 22;
    ctx.globalAlpha = 0.14 + rng() * 0.3;
    ctx.fillStyle = bandCols[(rng() * bandCols.length) | 0];
    ctx.fillRect(0, y, W, h);
    y += h * (0.6 + rng() * 0.8);
  }
  // storm swirls (drawn twice for seam wrap)
  for (let i = 0; i < 26; i++) {
    const x = rng() * W, sy = 20 + rng() * (H - 40);
    const rx = 8 + rng() * 30, ry = 3 + rng() * 8;
    ctx.globalAlpha = 0.1 + rng() * 0.22;
    ctx.fillStyle = rng() < 0.5 ? '#cfe2ec' : '#16394f';
    for (const ox of [0, -W, W]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, sy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // dark polar caps
  for (const [py, pc] of [[0, '#10222f'], [H, '#10222f']]) {
    const g = ctx.createRadialGradient(W / 2, py, 0, W / 2, py, H * 0.42);
    ctx.globalAlpha = 0.85;
    g.addColorStop(0, pc);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  TEX.set('planet', tex);
  return tex;
}

// deterministic per-vertex hash (identical for duplicated polyhedron verts)
function vhash(x, y, z) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/* ---------------- environment ---------------- */

export function buildEnvironment(scene) {
  const objs = [];    // everything added to the scene
  const owned = [];   // geometries/materials/meshes to dispose (cached textures are kept)
  const add = (o) => { scene.add(o); objs.push(o); return o; };
  const _envV = new THREE.Vector3();

  // deco rng (stars / nebulas / planet detail) — separate stream so the
  // asteroid stream below consumes ASTEROID_SEED exactly as specced
  const deco = ArenaData.mulberry32((ArenaData.ARENA.ASTEROID_SEED ^ 0x9e3779) >>> 0);

  /* ----- starfield: ~4000 points in two size layers ----- */
  const starLayer = (count, sizePx) => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = deco() * 2 - 1, ph = deco() * Math.PI * 2;
      const r = 4200 + deco() * 1600, rxy = Math.sqrt(1 - u * u);
      pos[i * 3] = Math.cos(ph) * rxy * r;
      pos[i * 3 + 1] = u * r;
      pos[i * 3 + 2] = Math.sin(ph) * rxy * r;
      const b = 0.55 + deco() * 0.45, t = deco();
      let cr = 1, cg = 1, cb = 1;
      if (t < 0.55) { cr = 0.78; cg = 0.88; }            // blue-white
      else if (t < 0.8) { cg = 0.9; cb = 0.72; }         // warm
      col[i * 3] = cr * b; col[i * 3 + 1] = cg * b; col[i * 3 + 2] = cb * b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: sizePx, sizeAttenuation: false, vertexColors: true,
      map: glowTexture('#ffffff'), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    owned.push(geo, mat);
    return add(new THREE.Points(geo, mat));
  };
  starLayer(3000, 1.6);
  starLayer(1000, 3.0);

  /* ----- nebula sprites ----- */
  const nebCfg = [
    ['rgba(123,77,255,0.9)', 'rgba(64,36,140,0.8)'],
    ['rgba(40,120,220,0.9)', 'rgba(20,60,140,0.8)'],
    ['rgba(36,170,170,0.9)', 'rgba(20,90,110,0.8)'],
    ['rgba(200,60,120,0.9)', 'rgba(110,30,70,0.8)']
  ];
  for (const [c1, c2] of nebCfg) {
    const m = new THREE.SpriteMaterial({
      map: nebulaTexture(c1, c2), blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0.3 + deco() * 0.14, depthWrite: false,
      rotation: deco() * Math.PI * 2
    });
    owned.push(m);
    const spr = new THREE.Sprite(m);
    const u = deco() * 1.6 - 0.8, ph = deco() * Math.PI * 2;
    const r = 4600, rxy = Math.sqrt(1 - u * u);
    spr.position.set(Math.cos(ph) * rxy * r, u * r, Math.sin(ph) * rxy * r);
    const s = 2300 + deco() * 1500;
    spr.scale.set(s, s, 1);
    add(spr);
  }

  /* ----- distant planet + atmosphere rim ----- */
  const planetPos = new THREE.Vector3(-2530, 1290, -3630);
  const planetGeo = new THREE.SphereGeometry(620, 40, 28);
  const planetMat = new THREE.MeshLambertMaterial({ map: planetTexture(deco) });
  owned.push(planetGeo, planetMat);
  const planet = add(new THREE.Mesh(planetGeo, planetMat));
  planet.position.copy(planetPos);
  planet.rotation.z = 0.32;
  const atmoMat = new THREE.MeshBasicMaterial({
    color: 0x6fb8ff, transparent: true, opacity: 0.16, side: THREE.BackSide,
    blending: THREE.AdditiveBlending, depthWrite: false
  });
  owned.push(atmoMat);
  const atmo = add(new THREE.Mesh(planetGeo, atmoMat));
  atmo.position.copy(planetPos);
  atmo.scale.setScalar(1.05);
  const haloMat = new THREE.SpriteMaterial({
    map: glowTexture('#6fb8ff'), blending: THREE.AdditiveBlending,
    transparent: true, opacity: 0.4, depthWrite: false
  });
  owned.push(haloMat);
  const halo = new THREE.Sprite(haloMat);
  halo.position.copy(planetPos);
  halo.scale.set(2050, 2050, 1);
  add(halo);

  /* ----- the Death Star looms on the horizon ----- */
  const dsPos = new THREE.Vector3(3350, 950, -2550);
  const dsGeo = new THREE.SphereGeometry(470, 36, 26);
  const dsMat = new THREE.MeshLambertMaterial({ color: 0xa6adbd, emissive: 0x232a3a });
  owned.push(dsGeo, dsMat);
  const deathStar = add(new THREE.Mesh(dsGeo, dsMat));
  deathStar.position.copy(dsPos);
  // superlaser dish: a dark sphere sunk into the upper-left face
  const dishDir = new THREE.Vector3().sub(dsPos).normalize();   // toward the arena
  _envV.copy(dishDir).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.55);
  _envV.y += 0.35;
  _envV.normalize();
  const dishGeo = new THREE.SphereGeometry(150, 18, 12);
  const dishMat = new THREE.MeshLambertMaterial({ color: 0x4e5566, flatShading: true });
  owned.push(dishGeo, dishMat);
  const dish = add(new THREE.Mesh(dishGeo, dishMat));
  dish.position.copy(dsPos).addScaledVector(_envV, 425);
  // equatorial trench
  const trGeo = new THREE.CylinderGeometry(473, 473, 16, 48, 1, true);
  const trMat = new THREE.MeshBasicMaterial({ color: 0x2b3140, side: THREE.DoubleSide });
  owned.push(trGeo, trMat);
  const trench = add(new THREE.Mesh(trGeo, trMat));
  trench.position.copy(dsPos);

  /* ----- Imperial Star Destroyers on patrol, far out ----- */
  const sdHull = new THREE.MeshLambertMaterial({ color: 0xb4bac8, emissive: 0x222837, flatShading: true });
  const sdDark = new THREE.MeshLambertMaterial({ color: 0x7e8597, emissive: 0x191e2b, flatShading: true });
  const sdWedge = new THREE.ConeGeometry(1, 1, 4, 1);
  sdWedge.rotateX(-Math.PI / 2);                                // 4-sided pyramid, apex -Z
  const sdBox = new THREE.BoxGeometry(1, 1, 1);
  const sdBall = new THREE.SphereGeometry(1, 8, 6);
  owned.push(sdHull, sdDark, sdWedge, sdBox, sdBall);
  const destroyer = (x, y, z, ry, s) => {
    const grp = new THREE.Group();
    const hull = new THREE.Mesh(sdWedge, sdHull);
    hull.scale.set(300 * s, 70 * s, 760 * s);
    hull.position.z = 80 * s;
    grp.add(hull);
    const deck = new THREE.Mesh(sdBox, sdDark);                 // raised superstructure
    deck.scale.set(90 * s, 36 * s, 260 * s);
    deck.position.set(0, 38 * s, 230 * s);
    grp.add(deck);
    const bridge = new THREE.Mesh(sdBox, sdHull);               // command tower
    bridge.scale.set(120 * s, 22 * s, 30 * s);
    bridge.position.set(0, 78 * s, 330 * s);
    grp.add(bridge);
    for (const bx of [-44, 44]) {                               // deflector globes
      const ball = new THREE.Mesh(sdBall, sdHull);
      ball.scale.setScalar(14 * s);
      ball.position.set(bx * s, 100 * s, 330 * s);
      grp.add(ball);
    }
    for (const ex of [-70, 0, 70]) {                            // engine glow
      const espr = new THREE.Sprite(spriteMat('#7fd4ff'));
      espr.scale.set(60 * s, 60 * s, 1);
      espr.position.set(ex * s, 0, 470 * s);
      grp.add(espr);
    }
    grp.position.set(x, y, z);
    grp.rotation.y = ry;
    return add(grp);
  };
  destroyer(-2500, -450, 2000, 2.5, 1.9);
  destroyer(-2100, 380, 3200, 2.9, 1.0);

  /* ----- sun glow + lights ----- */
  const sunPos = new THREE.Vector3(2900, 2200, 1700);
  const sunCoreMat = new THREE.SpriteMaterial({
    map: glowTexture('#fff3d0'), blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false
  });
  const sunHaloMat = new THREE.SpriteMaterial({
    map: glowTexture('#ffb24d'), blending: THREE.AdditiveBlending,
    transparent: true, opacity: 0.55, depthWrite: false
  });
  owned.push(sunCoreMat, sunHaloMat);
  const sunCore = new THREE.Sprite(sunCoreMat);
  sunCore.position.copy(sunPos);
  sunCore.scale.set(900, 900, 1);
  add(sunCore);
  const sunHalo = new THREE.Sprite(sunHaloMat);
  sunHalo.position.copy(sunPos);
  sunHalo.scale.set(2400, 2400, 1);
  add(sunHalo);

  const sunLight = new THREE.DirectionalLight(0xfff1d6, 2.6);    // warm key
  sunLight.position.copy(sunPos);
  add(sunLight);
  add(new THREE.AmbientLight(0x3a4a6b, 0.7));                    // dim cool fill
  add(new THREE.HemisphereLight(0x4a5f8a, 0x1c1612, 0.45));      // subtle sky/ground

  /* ----- asteroid field: ONE InstancedMesh, deterministic ----- */
  const rng = ArenaData.mulberry32(ArenaData.ARENA.ASTEROID_SEED);
  const astGeo = new THREE.IcosahedronGeometry(1, 1);
  const pa = astGeo.attributes.position;
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    const n = vhash(Math.round(x * 1000), Math.round(y * 1000), Math.round(z * 1000));
    const d = 0.78 + 0.46 * n;
    pa.setXYZ(i, x * d, y * d, z * d);
  }
  astGeo.computeVertexNormals();
  const astMat = new THREE.MeshLambertMaterial({ color: 0x8a8175, flatShading: true });
  const count = ArenaData.ARENA.ASTEROID_COUNT;
  const inst = new THREE.InstancedMesh(astGeo, astMat, count);
  owned.push(astGeo, astMat, inst);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const p = new THREE.Vector3(), sv = new THREE.Vector3();
  const asteroidSpheres = [];
  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1, ph = rng() * Math.PI * 2;
    const s = 6 + rng() * 36;
    const rad = 250 + s + rng() * (950 - 250 - s);   // 250u clear sphere kept at origin
    const rxy = Math.sqrt(1 - u * u);
    p.set(Math.cos(ph) * rxy * rad, u * rad, Math.sin(ph) * rxy * rad);
    e.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
    q.setFromEuler(e);
    sv.set(s, s, s);
    m4.compose(p, q, sv);
    inst.setMatrixAt(i, m4);
    asteroidSpheres.push({ x: p.x, y: p.y, z: p.z, r: s * 1.02 });
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.frustumCulled = false;
  add(inst);

  return {
    asteroidSpheres,
    dispose() {
      for (const o of objs) scene.remove(o);
      for (const r of owned) r.dispose();
      objs.length = 0;
      owned.length = 0;
    }
  };
}

/* ---------------- explosion pool ---------------- */

export function makeExplosionPool(scene, size = 10) {
  const N = 80, LIFE = 0.9;
  const slots = [];
  for (let i = 0; i < size; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const mat = new THREE.PointsMaterial({
      size: 2.4, map: glowTexture('#ffffff'), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, sizeAttenuation: true
    });
    const points = new THREE.Points(geo, mat);
    points.visible = false;
    points.frustumCulled = false;
    scene.add(points);
    const ringMat = new THREE.SpriteMaterial({
      map: ringTexture(), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false
    });
    const ring = new THREE.Sprite(ringMat);
    ring.visible = false;
    scene.add(ring);
    slots.push({
      points, mat, attr: geo.attributes.position, vel: new Float32Array(N * 3),
      ring, ringMat, t: 0, scale: 1, active: false
    });
  }
  let cursor = 0;
  return {
    spawn(pos, color, scale = 1) {
      const s = slots[cursor];
      cursor = (cursor + 1) % size;
      const a = s.attr.array, v = s.vel;
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        a[j] = pos.x; a[j + 1] = pos.y; a[j + 2] = pos.z;
        const u = Math.random() * 2 - 1, ph = Math.random() * Math.PI * 2;
        const rxy = Math.sqrt(1 - u * u), sp = (26 + Math.random() * 92) * scale;
        v[j] = Math.cos(ph) * rxy * sp;
        v[j + 1] = Math.sin(ph) * rxy * sp;
        v[j + 2] = u * sp;
      }
      s.attr.needsUpdate = true;
      s.mat.color.set(color);
      s.mat.opacity = 1;
      s.mat.size = 2.4 * scale;
      s.points.visible = true;
      s.ringMat.color.set(color);
      s.ringMat.opacity = 0.9;
      s.ring.position.copy(pos);
      s.ring.scale.set(2, 2, 1);
      s.ring.visible = true;
      s.t = 0;
      s.scale = scale;
      s.active = true;
    },
    update(dt) {
      for (let k = 0; k < size; k++) {
        const s = slots[k];
        if (!s.active) continue;
        s.t += dt;
        const f = s.t / LIFE;
        if (f >= 1) {
          s.active = false;
          s.points.visible = false;
          s.ring.visible = false;
          continue;
        }
        const a = s.attr.array, v = s.vel;
        const drag = Math.max(0, 1 - dt * 1.6);
        for (let i = 0; i < N * 3; i++) {
          v[i] *= drag;
          a[i] += v[i] * dt;
        }
        s.attr.needsUpdate = true;
        s.mat.opacity = 1 - f;
        const rs = 2 + f * 34 * s.scale;
        s.ring.scale.set(rs, rs, 1);
        s.ringMat.opacity = 0.9 * (1 - f);
      }
    }
  };
}

/* ---------------- enemy outline glow ----------------
   Back-side shell copies of every hull part, slightly inflated and drawn
   in bright red — reads as a glowing outline around enemy ships from any
   angle, at any distance. */

const OUTLINE_MATS = new Map();

function outlineMat(color) {
  if (!OUTLINE_MATS.has(color)) {
    OUTLINE_MATS.set(color, new THREE.MeshBasicMaterial({
      color, side: THREE.BackSide, transparent: true, opacity: 0.85, toneMapped: false
    }));
  }
  return OUTLINE_MATS.get(color);
}

export function addShipOutline(group, color = '#ff3b30', grow = 1.09) {
  const targets = [];
  group.traverse((o) => { if (o.isMesh && !o.userData.outline) targets.push(o); });
  for (const m of targets) {
    const o = new THREE.Mesh(m.geometry, outlineMat(color));
    o.userData.outline = true;
    o.position.copy(m.position);
    o.quaternion.copy(m.quaternion);
    o.scale.copy(m.scale).multiplyScalar(grow);
    o.renderOrder = (m.renderOrder || 0) - 1;
    m.parent.add(o);
  }
}

/* ---------------- ship halo (visibility glow) ----------------
   Soft additive glow attached to remote ships so opponents read as
   bright moving lights against the dark skybox, not grey silhouettes. */

const HALO_MATS = new Map();

export function makeShipHalo(color, scale = 26) {
  if (!HALO_MATS.has(color)) {
    HALO_MATS.set(color, new THREE.SpriteMaterial({
      map: glowTexture(color), blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0.32, depthWrite: false
    }));
  }
  const s = new THREE.Sprite(HALO_MATS.get(color));
  s.scale.set(scale, scale, 1);
  return s;
}

/* ---------------- engine trail pool ----------------
   Shared round-robin pool of fading glow puffs dropped behind every
   moving ship — gives motion a wake, and makes other pilots far easier
   to track with the eye. */

export function makeTrailPool(scene, size = 140) {
  const LIFE = 0.55;
  const slots = [];
  for (let i = 0; i < size; i++) {
    const mat = new THREE.SpriteMaterial({
      map: glowTexture('#ffffff'), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false
    });
    const spr = new THREE.Sprite(mat);
    spr.visible = false;
    scene.add(spr);
    slots.push({ spr, mat, t: 0, base: 3, active: false });
  }
  let cursor = 0;
  return {
    spawn(pos, color, scale) {
      const s = slots[cursor];
      cursor = (cursor + 1) % size;
      s.spr.position.copy(pos);
      s.mat.color.set(color);
      s.mat.opacity = 0.5;
      s.base = scale;
      s.spr.scale.set(scale, scale, 1);
      s.spr.visible = true;
      s.t = 0;
      s.active = true;
    },
    update(dt) {
      for (let k = 0; k < size; k++) {
        const s = slots[k];
        if (!s.active) continue;
        s.t += dt;
        const f = s.t / LIFE;
        if (f >= 1) {
          s.active = false;
          s.spr.visible = false;
          continue;
        }
        s.mat.opacity = 0.5 * (1 - f);
        const sc = s.base * (1 - f * 0.55);
        s.spr.scale.set(sc, sc, 1);
      }
    }
  };
}

/* ---------------- speed dust ----------------
   A cube of faint particles that wraps around the player. Stationary in
   world space, so flying through them sells speed the way the LEGO
   dogfights' star-streaks do. Opacity scales with your velocity. */

export function makeDustField(scene) {
  const N = 280, RANGE = 260, SPAN = RANGE * 2;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) pos[i] = (Math.random() * 2 - 1) * RANGE;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: 1.4, sizeAttenuation: true, color: 0xaac4e8,
    map: glowTexture('#ffffff'), transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);
  const attr = geo.attributes.position;
  const wrap = (v) => ((v % SPAN) + SPAN + RANGE) % SPAN - RANGE;
  return {
    update(center, speed01) {
      const a = attr.array;
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        a[j] = center.x + wrap(a[j] - center.x);
        a[j + 1] = center.y + wrap(a[j + 1] - center.y);
        a[j + 2] = center.z + wrap(a[j + 2] - center.z);
      }
      attr.needsUpdate = true;
      mat.opacity = Math.min(0.42, speed01 * 0.5);
    }
  };
}

/* ---------------- muzzle-flash pool ---------------- */

export function makeMuzzlePool(scene, size = 14) {
  const LIFE = 0.09;
  const slots = [];
  for (let i = 0; i < size; i++) {
    const mat = new THREE.SpriteMaterial({
      map: glowTexture('#ffffff'), blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false
    });
    const spr = new THREE.Sprite(mat);
    spr.visible = false;
    scene.add(spr);
    slots.push({ spr, mat, t: 0, active: false });
  }
  let cursor = 0;
  return {
    flash(pos, color) {
      const s = slots[cursor];
      cursor = (cursor + 1) % size;
      s.spr.position.copy(pos);
      s.mat.color.set(color);
      s.mat.opacity = 1;
      s.spr.scale.set(5, 5, 1);
      s.spr.visible = true;
      s.t = 0;
      s.active = true;
    },
    update(dt) {
      for (let k = 0; k < size; k++) {
        const s = slots[k];
        if (!s.active) continue;
        s.t += dt;
        const f = s.t / LIFE;
        if (f >= 1) {
          s.active = false;
          s.spr.visible = false;
          continue;
        }
        s.mat.opacity = 1 - f;
        const sc = 5 + f * 4;
        s.spr.scale.set(sc, sc, 1);
      }
    }
  };
}
