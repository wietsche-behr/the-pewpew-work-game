# Arena tuning & best-practice guidance (for builders)

Engineering guidance distilled for the 3D arena build. Where ARENA-SPEC.md gives a number,
the spec wins; this doc explains feel/perf intent and fills gaps.

## Controls & game-feel

- **Pointer-lock 6DOF**: accumulate `movementX/Y`; apply as LOCAL quaternion rotations:
  `q.multiply(qYaw(-dx·sens)); q.multiply(qPitch(-dy·sens))`. Local composition = no gimbal lock,
  no unwanted roll drift. NEVER use Euler orders or world-space premultiply for 6DOF.
- **FPS-direct** rotation (ship follows mouse instantly) + light exponential smoothing
  (`smoothed += (target-smoothed)·(1-0.0001^dt)`) gives the "FPS in space" feel. Angular-velocity
  (sim-style) models feel sluggish to FPS players — don't.
- Sensitivity default 0.0023 rad/px; user slider ×0.5–2.0; invert-Y option. Persist localStorage.
- **Flight assist**: exponential velocity damping `vel *= 0.25^dt` (k≈1.4/s) makes ships settle without
  feeling like soup; accel ≈ 1.3–1.6 × vmax per second. Strafe/vertical thrust at ~75% of main thrust.
- **Juice numbers**: boost FOV 75→82° with spring (~10/s); fire shake 0.4; taking a hit 2.0; nearby
  explosion 4–8 scaled by 1/(1+dist/200). Third-person camera: position spring ~8/s, look-ahead by
  a few units of velocity. RMB zoom FOV 50, sens ×0.6.
- Low-hp (<25%) red pulsing vignette + warning beep loop is a beloved touch.

## Netcode

- ≤10 players: client send 15Hz; server relays per-event (no aggregation needed at this scale).
- Remote interpolation: render 120ms in the past; keep ~1s of snapshots; lerp pos / slerp quat between
  bracketing snapshots; extrapolate `p + v·dt` max 250ms when starved, then hold; hard-snap if
  position error > 80u (teleport, don't slide).
- Shooter-side hit claims + server validation is correct for casual play: zero perceived shooter lag.
  Server NEVER trusts client damage numbers — looks up the weapon table; enforces rate + range caps;
  hp/kills/score are server-authoritative.
- Round wire numbers to 2 decimals (`Math.round(x*100)/100`) to shrink JSON. Server uses
  `socket.volatile.emit`/`socket.to(room).volatile` for `a:state` rebroadcast (drop-tolerant).

## FFA features that players love (priority order)

1. **Hit markers**: white ✕ flash + click sound per confirmed hit; red, larger ✕ + chime on kill.
2. **Killfeed**: top-right, "KILLER ⚔ weapon ⚔ VICTIM", rows involving YOU highlighted, ~7s fade.
3. **Radar** (Elite-style): project contacts into ship-local space; top-down disc with a vertical
   tick up/down for elevation; 600u range; hostile=red, droid=orange. Plus screen-edge arrows for
   off-screen nearby enemies.
4. **Damage direction**: 8-sector red ring flash around crosshair pointing at the shooter.
5. **Spawn rules**: 4s respawn; 3s protection that ENDS THE MOMENT YOU FIRE; spawn farthest from enemies.
6. **Streaks/multikills**: 3/5/7/10 streak names, multikill window 4.5s (DOUBLE/TRIPLE KILL...), center
   banner + fanfare; FIRST BLOOD announcement. Bonus XP toasts ("+100 XP").
7. **Loot discipline**: fixed pickup locations (players learn map control), 25s respawn, visible
   holo-glow; on pickup show weapon name banner + ammo.
8. Tracer variety per weapon (color/size/speed) so you can READ a fight at a glance; death = big
   explosion + debris + lingering glow; engine glow scales with throttle; boost trail.

## three.js performance (target: 60fps mid-range laptop)

- Asteroids: ONE `InstancedMesh`, matrices set once at build (static field) — single draw call.
- Pools everywhere: preallocate projectile meshes (`visible=false` when free); particle bursts =
  fixed-size `BufferGeometry` + `THREE.Points`, mutate `position` array in place, `needsUpdate=true`.
- ZERO allocations in the render loop: module-scope scratch `Vector3`/`Quaternion`; no `.clone()`.
- Glow: additive-blended sprites (canvas radial-gradient textures), NOT UnrealBloomPass (2–4ms+).
- Share materials across all instances of a kind. No shadows. `renderer.setPixelRatio(min(dpr, 1.75))`,
  `powerPreference:'high-performance'`. Budget < 150 draw calls.
- HUD work (radar redraw, nametag projection) every OTHER frame.
