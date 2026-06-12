# PEWPEW 3D ARENA — Implementation Spec (v1)

A 3D free-for-all space-combat arena (max 10 players) built ON TOP of the existing 2D game.
Same Node/Express/Socket.IO server, same profiles/XP economy. Players switch between the 2D
duel game and the 3D arena from the hangar.

READ FIRST (existing code): `shared/ships.js`, `shared/arena-data.js`, `server.js`,
`public/js/game.js`, `public/index.html`, `public/css/style.css`.

## Hard conventions (every module MUST follow)

- Three.js r160 is vendored at `/vendor/three.module.js`. ES modules use an import map:
  `{"imports": {"three": "/vendor/three.module.js"}}` (added to index.html by integrator).
- **Ship forward = -Z, up = +Y** (matches camera forward). All ship models face -Z.
- Units: arbitrary "u". Arena soft boundary radius 1100u. Ships ~14-20u long.
- All shared constants come from `shared/arena-data.js` (`ArenaData` global in browser via
  classic script tag; `require('./shared/arena-data')` on server). DO NOT redefine constants.
- 2D ship defs come from `shared/ships.js` (`GameData` global / require). 3D flight stats =
  `ArenaData.arenaStats(GameData.SHIPS[shipId])`.
- Time: client uses `performance.now()`; server uses `Date.now()`.
- Socket event names are prefixed `a:`. Payload field names are SHORT (see protocol).
- Player ids on the wire = `socket.id` (string). Droid ids = `"droid-1"`, `"droid-2"`.
- No per-frame allocations in hot loops: reuse THREE.Vector3/Quaternion scratch objects,
  pool projectiles and particles. No `new` inside render/physics loops.
- HUD DOM ids/classes are prefixed `ar-`. Arena CSS lives in `public/css/arena.css`.

## File layout (one file per build agent)

| File | Owner | Purpose |
|---|---|---|
| `public/js/arena/models.js` | agent M | procedural 3D models + environment + FX pools (ES module, imports `three`) |
| `public/js/arena/hud.js` | agent H | all arena HUD DOM + radar + killfeed + scoreboard (ES module, NO three import) + writes `public/css/arena.css` |
| `public/js/arena/arena3d.js` | agent A | the game: scene, input, flight, combat, netcode, loop (ES module, imports `three`, `./models.js`, `./hud.js`) |
| `server/arena.js` | agent S | server arena room: state, validation, kills/XP, pickups, droids (CommonJS) |
| `test/arena-bot.js` | agent S | headless socket.io-client bot that joins the arena, flies, fires (for testing) |

Integration (index.html, game.js hooks, server.js wiring) is done by the lead — agents only
produce the files above, conforming EXACTLY to the APIs below.

---

## Network protocol (Socket.IO)

The client is already logged in (`login` event, existing). Arena events:

### Client → Server

| Event | Payload | Notes |
|---|---|---|
| `a:join` | `{}` | requires logged-in profile. Server replies `a:welcome` or `a:full`. |
| `a:leave` | `{}` | leave arena (also fired implicitly on disconnect). |
| `a:state` | `{p:[x,y,z], q:[x,y,z,w], v:[x,y,z], b:0|1}` | ≤15Hz, position/quaternion/velocity/boosting. Server stores + volatile-rebroadcasts. |
| `a:fire` | `{w:'pulse', o:[x,y,z], d:[x,y,z]}` | one VOLLEY (flak = 1 event). `o` origin, `d` normalized dir. Server relays to others for visuals, enforces rof loosely (≥40ms apart, ≤25/s), decrements server-side ammo, clears spawn protection. |
| `a:hit` | `{t:'<targetId>', w:'pulse', k:1}` | shooter claims hit; `k` = pellet count (flak only, 1-8). Server validates (see Validation) and applies damage. |
| `a:crash` | `{d: dmg}` | self-reported asteroid/boundary crash damage, clamp 0..ARENA.CRASH_MAX_DMG. |
| `a:pickup` | `{id: '<pickupId>'}` | claim a pickup. Server validates distance ≤ 60u from player's last known pos and pickup active. |

### Server → Client

| Event | Payload |
|---|---|
| `a:welcome` | `{id, players:[PlayerSnap], pickups:[{id,type,pos:[x,y,z],active}], you:{pos:[x,y,z],hp,maxHp}}` |
| `a:full` | `{}` |
| `a:playerJoined` | `PlayerSnap` |
| `a:playerLeft` | `{id}` |
| `a:state` | `{id, p, q, v, b}` (volatile) |
| `a:fire` | `{id, w, o, d}` |
| `a:hp` | `{id, hp, sh, by}` — any hp/shield change. `by` = damager id or null (repair). |
| `a:die` | `{id, by, w, streakName?, multiName?, pos:[x,y,z]}` — victim died. All clients: explosion at `pos`, killfeed. |
| `a:respawn` | `{id, pos:[x,y,z], q:[x,y,z,w], hp, maxHp, protectMs}` |
| `a:loadout` | `{w:'rail', ammo:14}` (to one client — weapon changed/ammo refreshed; ammo -1 = infinite) |
| `a:ammo` | `{ammo}` (to one client, after each validated `a:fire` for finite weapons; on 0 server auto-sends `a:loadout {w:'pulse', ammo:-1}`) |
| `a:pickupTaken` | `{id, by}` |
| `a:pickupSpawn` | `{id, type, pos}` |
| `a:score` | `{id, kills, deaths, score}` |
| `a:announce` | `{msg, sub?, kind:'streak'|'info'|'warn'}` |
| `a:protect` | `{id, until}` — spawn-protection state for ship glow (until = server ms remaining) |

`PlayerSnap = {id, name, shipId, level, droid:0|1, p:[x,y,z], q:[x,y,z,w], hp, maxHp, sh, kills, deaths, score, w}`

### Validation rules (server)

- `a:hit`: target exists & alive & not spawn-protected; weapon exists; dmg = WEAPONS[w].dmg × clamp(k,1,pellets);
  shooter-target distance ≤ WEAPONS[w].range × 1.4 (positions are last-known, be lenient);
  per-shooter hit rate ≤ 1 per (rof × 0.5) for that weapon (tolerance for latency bursts). Torp splash: full dmg.
- Damage pipeline: shield absorbs first (`sh`), then hp. Track damage contributors (last 10s) for assists.
- Kill: award `XP_ARENA.KILL` (droid kill: `DROID_KILL`) + `HIT` xp per hit when damage lands + assist xp on kill.
  First blood of the session: +`FIRST_BLOOD`. Streaks per STREAKS table (announce + xp). Multikill within
  `MULTIKILL_MS` (announce). score = kills*100 + assists*30. Killer's profile gets xp via deps (see API),
  emit existing `profile` event to killer so their XP bar updates live.
- Respawn: after `RESPAWN_MS`, at the spawn point (of 12 precomputed on a radius-700 sphere) farthest from
  living enemies. Protection `PROTECT_MS`, cleared early when the protected player fires.

---

## `server/arena.js` API (CommonJS)

```js
module.exports = function createArena(io, deps) // -> arena
// deps: {
//   SHIPS,                       // GameData.SHIPS
//   getProfile(socket) -> profile|null     (the live profile object on socket.data)
//   awardXp(socket, amount) -> void        (adds xp + persists)
//   sendProfile(socket) -> void            (emits 'profile' to that socket)
// }
// arena.bindSocket(socket)  — register all a:* handlers for this socket (called once per connection)
// arena.onDisconnect(socket) — cleanup (server.js calls from its 'disconnect' handler)
// arena.count() -> number of human players
```

Internals required: player map; pickup table (14 spawn points spread through the arena: 2×quad, 2×flak,
2×rail, 2×torp, 3×repair, 3×shield); droid AI (keep `ARENA.DROIDS_MIN` droids alive while humans ≤ 3,
remove when humans ≥ 4): droids fly waypoint-to-waypoint (lerped server tick 10Hz), broadcast `a:state`,
fire pulse volleys at nearest human within 600u every 0.9-1.4s (`a:fire` visuals) and land a hit with
probability ~0.3 scaled down if target is boosting (apply via same damage pipeline, `by` = droid id);
droids have hp 90, die like players (a:die, explosion, respawn after 6s), killing one pays DROID_KILL xp.
Droid names: `T3-DROID-01`, `IG-DROID-02`. Droid shipId: 'tiefighter'.

Server does NOT simulate asteroids (clients self-report crash damage via `a:crash`).

## `public/js/arena/models.js` API (ES module)

```js
import * as THREE from 'three';
export const SHIP_LENGTH = 16;                       // approx nose-to-tail of built ships
export function buildShip(shipId) -> THREE.Group     // faces -Z; userData.engines = [Sprite,...] (engine glows, scale these by throttle); low-poly Star-Wars-inspired: must visually echo the 7 ships in shared/ships.js (xwing, tiefighter, awing, tieinterceptor, bwing, falcon, tiedefender); shared materials across calls (module-level cache)
export function buildEnvironment(scene) -> { asteroidSpheres: [{x,y,z,r}], dispose() }
   // starfield (THREE.Points ~4000, 2 size layers), 3-4 nebula sprites (radial-gradient canvas textures),
   // 1 distant planet (sphere, procedural canvas texture, subtle atmosphere rim), 1 sun glow sprite +
   // DirectionalLight (warm) + AmbientLight (cool dim) + HemisphereLight subtle.
   // Asteroids: ONE InstancedMesh (icosahedron geo with vertex noise), ARENA.ASTEROID_COUNT instances,
   // deterministic via ArenaData.mulberry32(ARENA.ASTEROID_SEED): position within radius 200..950 (keep a
   // 250u clear sphere at origin), scale 6..42, random rotation. Return matching collision spheres.
export function buildPickup(type) -> THREE.Group      // glowing octahedron pod + point sprite, color from ArenaData.PICKUPS[type].color; userData.spin=true
export function makeProjectileMesh(weaponId) -> THREE.Mesh|Group  // small elongated glowing bolt (capsule/box + additive sprite), color per WEAPONS; rail returns a 1u beam segment mesh that arena3d stretches; torp = small cone + glow
export function makeExplosionPool(scene, size=10) -> { spawn(pos:Vector3, color:number|string, scale=1), update(dt) }
   // pooled particle bursts: THREE.Points w/ additive blending, ~80 particles each, 0.9s life, plus an
   // expanding ring sprite. No allocations in spawn/update.
export function makeMuzzlePool(scene, size=14) -> { flash(pos:Vector3, color), update(dt) }  // brief additive sprite flashes
```
ArenaData is a browser global (classic script) — models.js may reference `ArenaData` directly (declare `/* global ArenaData */`).

## `public/js/arena/hud.js` API (ES module, pure DOM/canvas — no three import)

```js
export function createHUD(container) -> hud
```
`container` is `document.getElementById('arena-ui')` (empty div, position:fixed inset:0, provided by integrator). hud builds ALL its DOM inside it. Also OWNS `public/css/arena.css` (write it).

```js
hud.show(); hud.hide();
hud.setVitals(hp, maxHp, shield, energy01)          // bars bottom-left; energy = boost 0..1
hud.setWeapon(name, ammo, color)                    // bottom-right; ammo -1 => '∞'
hud.setSpeed(uPerSec, boosting)                     // small readout near crosshair
hud.hitmarker(kill)                                 // white X flash; red+bigger if kill
hud.damageFrom(bearingRad)                          // bearing relative to ship nose, 0=front, +cw; flashes one of 8 red arc sectors around crosshair
hud.killfeed(killerName, victimName, weaponName, killerIsMe, victimIsMe)  // top-right, 6 rows max, fade after 7s
hud.announce(main, sub, ms)                         // center banner (reuse 2D styling vibe)
hud.lockProgress(t01OrNull, locked)                 // torpedo lock ring around crosshair
hud.updateRadar(meQuatInvFn, contacts)              // contacts: [{rel:{x,y,z} ship-local relative pos, hostile, droid}] — 170px canvas, circular, 600u range, dot + up/down tick; redraw each call
hud.setTags(tags)                                   // tags: [{x,y(px screen), name, hpFrac, visible, dist}] — pooled DOM nametags
hud.setEdgeIndicators(arrows)                       // arrows: [{angleRad, hostile, visible}] offscreen enemy edge arrows
hud.scoreboard(visible, rows)                       // rows: [{name, ship, kills, deaths, score, me, droid}] sorted by score
hud.deathScreen(byName, secondsLeft)                // big overlay; pass null to hide
hud.boundaryWarn(visible, secondsToTurn)            // "LEAVING COMBAT ZONE" pulsing warning
hud.protect(msLeft)                                 // spawn-protection countdown chip; 0 hides
hud.pauseMenu(visible, {onResume, onExit, onToggleView, onSensitivity(v)})  // ESC menu w/ mouse sens slider 0.5-2.0 & invert-Y checkbox (persist localStorage 'arena-sens','arena-invy')
hud.toast(msg)                                      // small bottom toasts ("+100 XP", "PICKED UP ION RAILGUN")
hud.crosshair(spread01)                             // crosshair gap responds to firing
```
Style: match the 2D game (Orbitron font, panel rgba(10,16,32,.82), cyan #6fe3ff, yellow #ffe81f, red #ff453a). All elements pointer-events:none except pause menu & scoreboard.

## `public/js/arena/arena3d.js` (ES module) — the game

```js
import * as THREE from 'three';
import * as Models from './models.js';
import { createHUD } from './hud.js';
window.Arena3D = { enter(opts), get active() };
// opts: { socket, profile, onExit() }   — profile: {name, xp, selected, ...}; socket: live socket.io client (already logged in)
```

`enter()`: builds renderer into `#arena-canvas` (canvas element provided by integrator), scene, HUD,
environment; emits `a:join`; on `a:welcome` starts loop. On exit (pause menu → hangar): emit `a:leave`,
stop loop, dispose, restore pointer, call `onExit()`. Handle `a:full` → toast + exit immediately.
Set `window.ARENA_ACTIVE = true/false` (the 2D loop checks it).

### Controls (FPS-style, pointer lock)
- Click canvas → requestPointerLock. mousemove: yaw = -dx·sens, pitch = -dy·sens (invert option),
  sens default 0.0023 rad/px (× user slider). Apply LOCALLY: `q.multiply(yawQuat)` around local +Y and
  local +X for pitch — pure quaternion local rotations = no gimbal issues, FPS-direct (ship rotates with
  mouse instantly; slight smoothing: store target offsets, apply with exp smoothing factor 1-0.0001^dt).
- Q/E roll (local -Z/+Z) at stats.roll rad/s. W/S forward/back thrust, A/D strafe, Space/C up/down.
  Shift boost: ×stats.boost on accel & vmax while energy>0; energy drains 0.35/s, regens 0.22/s after 1s.
- Physics: `vel += accelDir·accel·dt; vel *= damp^dt (damp=0.25 ≈ exp); |vel| ≤ vmax(boost)`. pos += vel·dt.
- LMB fire (hold for auto weapons), RMB = zoom (fov 75→50 smooth, sens×0.6).
- V toggles third-person (default: camera 26u behind, 8u above, spring-lagged ~8/s, ship visible) ↔
  first-person (camera at nose, ship hidden). Tab scoreboard (preventDefault). M mute (SFX global). ESC = pointer unlock → pause menu.

### Combat
- Crosshair = screen center. Fire dir = camera forward through crosshair; projectiles spawn at ship nose
  (converge to crosshair point at 800u). Own projectiles simulated client-side (pos += dir·speed·dt, life
  = range/speed); sphere-test vs remote ships (radius SHIP_HIT_RADIUS×1.15 per ship scale) AND droids each
  frame → on hit: impact FX + `a:hit` + remove. Flak: 8 pellets one volley, aggregate pellet hits per
  target into one `a:hit {k}`. Rail: instant raycast vs ship spheres (manual sphere intersect, NOT
  THREE.Raycaster against meshes), draw beam (stretched mesh, fade 0.25s). Torp: lock-on — nearest target
  within lockCone of crosshair accumulates lockMs, then fire = homing (turn rate WEAPONS.torp.homing rad/s
  toward target), detonate within splash → `a:hit`.
- Remote `a:fire` → spawn visual-only projectile (no hit tests except: NONE — server-applied a:hp drives
  my damage; visuals may pass through). My own damage arrives via `a:hp` (id===me): flash vignette, shake,
  `hud.damageFrom(bearing)` computed from shooter's last known pos.
- Asteroid collision (me only): sphere tests vs Models asteroidSpheres; on contact push out along normal,
  reflect vel·0.5, damage = clamp(speed/vmax·25, 4, CRASH_MAX_DMG) with 0.8s i-frames between crashes →
  apply locally AND `a:crash`. Boundary: |pos| > RADIUS → hud.boundaryWarn + accelerate pushback toward
  origin (no damage).
- Death (`a:die` id===me): big explosion, deathScreen countdown, controls dead, camera slow-orbits wreck
  point; `a:respawn` → reset pos/quat/hp, protection chip, brief invuln glow (additive shield sphere on
  ships with active protection — also for remotes via `a:protect`).

### Remotes
- Map id→{group, snapshots:[{t,p,q,v}] (keep 12), hp, sh, name…}. Render at now−INTERP_MS: find bracketing
  snapshots, lerp pos / slerp quat; if newest older than render time, extrapolate p+v·dt capped EXTRAP_MS,
  then hold. Engine glow scale by |v|. Nametags + radar + edge indicators fed to hud each frame (reuse arrays).
- a:state SEND: 15Hz setInterval while alive; volatile not available client-side — plain emit fine.

### Loop & perf
- One rAF; dt clamp 0.05; pixelRatio min(devicePixelRatio,1.75); antialias true; no shadows.
- Pools: projectiles (own 40 + remote 80), explosion pool 10, muzzle pool 14. Scratch Vector3/Quat at
  module scope. HUD radar/tag updates every other frame.
- 3D-ish audio: reuse global `SFX` (classic script global): SFX.pew etc with volume scaled by 1/(1+dist/250)
  — add tiny wrapper locally; SFX may be missing → guard.
- FX: boost FOV 75→82 spring; light screen shake on own fire (0.5) hits (2) explosions (6, dist-scaled);
  engine trail for own ship optional (cheap: scaled engine sprites only).

### XP / profile
- Server awards xp; existing 'profile' events update the 2D hangar automatically. On kill toast "+100 XP".

## Integrator notes (lead does this — agents DON'T touch these files)
- index.html: importmap; `<canvas id="arena-canvas">` (display:none default) + `<div id="arena-ui">`;
  `<script src="/shared/arena-data.js">` after ships.js; `<link arena.css>`; `<script type="module" src="/js/arena/arena3d.js">`.
- game.js: hangar button "3D ARENA" → `Arena3D.enter({socket, profile, onExit})`; hide 2D ui; 2D frame()
  early-returns when `window.ARENA_ACTIVE`.
- server.js: `const createArena = require('./server/arena');` + bindSocket in connection handler + deps.
- style.css: body.arena-mode hides #ui>.screen, #bg, #game.
