/* ============================================================
   THE PEWPEW WORK GAME — 3D ARENA shared data
   Loaded by the Node server (require) AND the browser (window.ArenaData)
   ============================================================ */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.ArenaData = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  const ARENA = {
    RADIUS: 1100,            // soft combat-zone boundary (units)
    MAX_PLAYERS: 10,
    TICK_HZ: 20,             // client → server state rate
    INTERP_MS: 120,          // remote-player interpolation delay
    EXTRAP_MS: 250,          // max extrapolation when snapshots run dry
    RESPAWN_MS: 4000,
    PROTECT_MS: 3000,        // spawn protection (ends early if you fire)
    PICKUP_RESPAWN_MS: 25000,
    PICKUP_RADIUS: 26,       // collect distance
    ASTEROID_COUNT: 70,
    ASTEROID_SEED: 1138,
    CRASH_MAX_DMG: 30,       // max self-reported asteroid crash damage
    SHIP_HIT_RADIUS: 14,     // base collision sphere for ships (matches the 1.45× visual scale)
    WEVENT_PERIOD_MS: 30000, // a global power-up window opens this often...
    WEVENT_MS: 10000,        // ...and lasts this long (everyone gets the same thing)
    DROIDS_MIN: 2,           // server keeps this many AI droids when humans <= 3
    MULTIKILL_MS: 4500,
    AIM_ASSIST_CONE: 0.09,   // rad — targets within this cone of the crosshair get magnetism
    AIM_ASSIST_RANGE: 950,
    KILL_TARGET: 10,         // first to this many kills wins the match
    MATCH_MS: 600000,        // ... or highest kills when 10 minutes run out
    INTERMISSION_MS: 9000    // victory screen before the next match starts
  };

  // rof in ms between shots; speed in units/s; range in units; ammo -1 = infinite
  const WEAPONS = {
    pulse:   { id: 'pulse',   name: 'PULSE LASER',     dmg: 10,  rof: 190,  speed: 1400, range: 1500, ammo: -1,  color: '#ff5349', auto: true,  pellets: 1 },
    flak:    { id: 'flak',    name: 'SCATTER FLAK',    dmg: 5,   rof: 750,  speed: 1100, range: 500,  ammo: 40,  color: '#ff9f0a', auto: false, pellets: 8, spread: 0.085 },
    rail:    { id: 'rail',    name: 'ION RAILGUN',     dmg: 200, rof: 1900, speed: 0,    range: 2200, ammo: 6,   color: '#5ac8fa', auto: false, pellets: 1, hitscan: true },
    torp:    { id: 'torp',    name: 'PROTON TORPEDO',  dmg: 60,  rof: 1600, speed: 560,  range: 1800, ammo: 5,   color: '#bf5af2', auto: false, pellets: 1, homing: 1.6, lockCone: 0.12, lockMs: 900, splash: 30 },
    swarm:   { id: 'swarm',   name: 'SWARM MISSILES',  dmg: 8,   rof: 1500, speed: 700,  range: 1500, ammo: 24,  color: '#ff6b9d', auto: false, pellets: 6, spread: 0.12, homing: 1.1 },
    conc:    { id: 'conc',    name: 'CONCUSSION MISSILE', dmg: 50, rof: 1000, speed: 1000, range: 1600, ammo: 10, color: '#7df9ff', auto: false, pellets: 1, splash: 40 },
    beam:    { id: 'beam',    name: 'DISRUPTOR BEAM',  dmg: 4,   rof: 100,  speed: 0,    range: 700,  ammo: 120, color: '#3dff6e', auto: true,  pellets: 1, hitscan: true }
  };

  // pickup pods scattered around the arena — one uniform pod colour so loot
  // reads as "a pickup" at a glance; only health (repair) keeps its own green
  const POD_COLOR = '#4da6ff';
  const PICKUPS = {
    flak:      { id: 'flak',      kind: 'weapon', weapon: 'flak',  name: 'SCATTER FLAK',       color: POD_COLOR },
    rail:      { id: 'rail',      kind: 'weapon', weapon: 'rail',  name: 'ION RAILGUN',        color: POD_COLOR },
    torp:      { id: 'torp',      kind: 'weapon', weapon: 'torp',  name: 'PROTON TORPEDO',     color: POD_COLOR },
    swarm:     { id: 'swarm',     kind: 'weapon', weapon: 'swarm', name: 'SWARM MISSILES',     color: POD_COLOR },
    conc:      { id: 'conc',      kind: 'weapon', weapon: 'conc',  name: 'CONCUSSION MISSILE', color: POD_COLOR },
    beam:      { id: 'beam',      kind: 'weapon', weapon: 'beam',  name: 'DISRUPTOR BEAM',     color: POD_COLOR },
    repair:    { id: 'repair',    kind: 'repair', heal: 40,        name: 'REPAIR KIT',         color: '#30d158' },
    shield:    { id: 'shield',    kind: 'shield', shield: 50,      name: 'DEFLECTOR CELL',     color: POD_COLOR },
    overdrive: { id: 'overdrive', kind: 'buff', buff: 'overdrive', dur: 10000, name: 'OVERDRIVE CORE', color: POD_COLOR },
    crystal:   { id: 'crystal',   kind: 'buff', buff: 'crystal',   dur: 12000, name: 'POWER CRYSTAL',  color: POD_COLOR }
  };

  // ---- per-ship default cannons ----
  // The 'pulse' weapon slot resolves to the shooter's ship cannon, so every
  // ship fires its own signature guns. barrels = ship-local muzzle points
  // (pre visual-scale). alt: true cycles barrels one bolt at a time; otherwise
  // all barrels fire together as one volley (hits aggregate into one event).
  const CANNONS = {
    xwing:          { name: 'KX9 WINGTIP LASERS',   rof: 150, dmg: 8.5,   speed: 1300, range: 1500, color: '#ff453a', size: 1.0,  pew: 0.3,  alt: true,
                      barrels: [[-7.1, 3.4, -1], [7.1, -3.4, -1], [7.1, 3.4, -1], [-7.1, -3.4, -1]] },
    tiefighter:     { name: 'L-s1 TWIN LASERS',     rof: 290, dmg: 8.5,   speed: 1300, range: 1450, color: '#3dff6e', size: 1.05, pew: 0.34,
                      barrels: [[-0.9, -1.6, -2.8], [0.9, -1.6, -2.8]] },
    ywing:          { name: 'HEAVY NOSE CANNONS',   rof: 430, dmg: 26,  speed: 1000, range: 1350, color: '#ffd60a', size: 1.5,  pew: 0.6,  alt: true,
                      barrels: [[-0.5, -0.35, -8.8], [0.5, -0.35, -8.8]] },
    awing:          { name: 'RG-9 ROTARY LASERS',   rof: 145, dmg: 8.5,   speed: 1390, range: 1450, color: '#ff453a', size: 0.95, pew: 0.28, alt: true,
                      barrels: [[-3.6, 0, 0.3], [3.6, 0, 0.3]] },
    tieinterceptor: { name: 'DAGGER-TIP LASERS',    rof: 125, dmg: 8.5,   speed: 1350, range: 1400, color: '#3dff6e', size: 0.95, pew: 0.26, alt: true,
                      barrels: [[-5.6, 0, -6.1], [5.6, 0, -6.1]] },
    n1:             { name: 'ROYAL TWIN BLASTERS',  rof: 130, dmg: 8.5,   speed: 1350, range: 1450, color: '#3dff6e', size: 0.95, pew: 0.27, alt: true,
                      barrels: [[-2.7, 0, -6.7], [2.7, 0, -6.7]] },
    bwing:          { name: 'HEAVY ASSAULT BLASTER', rof: 520, dmg: 36, speed: 950, range: 1350, color: '#4da6ff', size: 1.9,  pew: 0.75,
                      barrels: [[0, 0, -7.7]] },
    tieadvanced:    { name: 'X1 TWIN HEAVY LASERS', rof: 280, dmg: 10, speed: 1300, range: 1500, color: '#3dff6e', size: 1.15, pew: 0.4,
                      barrels: [[-0.55, -1.05, -4.0], [0.55, -1.05, -4.0]] },
    falcon:         { name: 'QUAD TURRET BURST',    rof: 180, dmg: 12,  speed: 1220, range: 1450, color: '#ffd166', size: 1.25, pew: 0.45, alt: true,
                      barrels: [[-2.05, 0, -8.3], [2.05, 0, -8.3]] },
    eta2:           { name: 'TWIN SABER CANNONS',   rof: 105, dmg: 8.5,   speed: 1440, range: 1400, color: '#ffe14d', size: 0.9,  pew: 0.22, alt: true,
                      barrels: [[-6.05, 0, -0.7], [6.05, 0, -0.7]] },
    tiedefender:    { name: 'TRI-CANNON ARRAY',     rof: 275, dmg: 8, speed: 1350, range: 1500, color: '#3dff6e', size: 1.0,  pew: 0.42,
                      barrels: [[-0.55, -1.1, -3.4], [0.55, -1.1, -3.4], [0, 1.3, -2.9]] },
    firespray:      { name: 'GJ-37 TWIN BLASTERS',  rof: 360, dmg: 14,  speed: 1090, range: 1400, color: '#ff5e3a', size: 1.4,  pew: 0.55,
                      barrels: [[-1.2, -0.4, -7.7], [1.2, -0.4, -7.7]] }
  };
  for (const c of Object.values(CANNONS)) {
    c.id = 'pulse';                                 // wire id stays 'pulse'
    c.auto = true;
    c.ammo = -1;
    c.pellets = c.alt ? 1 : c.barrels.length;       // salvo cannons hit as one volley
  }

  function cannonFor(shipId) {
    return CANNONS[shipId] || CANNONS.xwing;
  }

  const STREAKS = [
    { kills: 3,  name: 'KILLING SPREE', xp: 30 },
    { kills: 5,  name: 'RAMPAGE',       xp: 50 },
    { kills: 7,  name: 'UNSTOPPABLE',   xp: 75 },
    { kills: 10, name: 'GODLIKE',       xp: 150 }
  ];
  const MULTIKILLS = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'OVERKILL', 'KILLTACULAR'];

  const XP_ARENA = { HIT: 2, KILL: 100, ASSIST: 30, FIRST_BLOOD: 50, DROID_KILL: 50, MATCH_WIN: 300 };

  // derive 3D flight stats from a 2D ship definition ({hp, speed} fields)
  function arenaStats(ship) {
    return {
      hp: ship.hp,                          // 72..190
      accel: 300 + ship.speed * 350,        // units/s^2
      vmax: 190 + ship.speed * 190,         // units/s — deliberately unhurried dogfights
      align: 2.1 + ship.speed * 1.9,        // 1/s — how crisply velocity follows the nose
      boost: 1.6,                           // vmax multiplier
      roll: 2.4                             // rad/s
    };
  }

  // deterministic PRNG so every client builds the identical asteroid field
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  return { ARENA, WEAPONS, PICKUPS, CANNONS, cannonFor, STREAKS, MULTIKILLS, XP_ARENA, arenaStats, mulberry32 };
});
