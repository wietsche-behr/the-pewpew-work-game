/* ============================================================
   THE PEWPEW WORK GAME — shared game data
   Loaded by the Node server (require) AND the browser (window.GameData)
   ============================================================ */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.GameData = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  // speed   = max horizontal speed, in screen-widths per second
  // fire    = ms between volleys
  // dmg     = damage per beam
  // shots   = beams per volley
  // spread  = px between parallel beams in a volley
  // beam.speed = screen-heights per second
  const SHIPS = {
    xwing: {
      id: 'xwing', name: 'T-65B X-WING', cls: 'Rebel Starfighter', cost: 0,
      hp: 100, speed: 0.52, fire: 320, dmg: 10, shots: 1, spread: 0,
      beam: { color: '#ff453a', w: 4, speed: 1.15 },
      engine: '#7fd4ff',
      blurb: 'The dependable workhorse of the Rebellion. Balanced hull, balanced guns, zero excuses.'
    },
    tiefighter: {
      id: 'tiefighter', name: 'TIE/LN FIGHTER', cls: 'Imperial Starfighter', cost: 350,
      hp: 80, speed: 0.66, fire: 240, dmg: 8, shots: 1, spread: 0,
      beam: { color: '#3dff6e', w: 3, speed: 1.25 },
      engine: '#9fb4ff',
      blurb: 'Mass-produced terror. No shields, no deflectors, no fear. Scream included.'
    },
    ywing: {
      id: 'ywing', name: 'BTL-A4 Y-WING', cls: 'Rebel Bomber', cost: 500,
      hp: 120, speed: 0.44, fire: 420, dmg: 16, shots: 1, spread: 0,
      beam: { color: '#ffd60a', w: 6, speed: 1.0 },
      engine: '#ffc46b',
      blurb: 'The Rebellion’s old warhorse. Slow, stubborn, and still flying after everything the Empire threw at it.'
    },
    awing: {
      id: 'awing', name: 'RZ-1 A-WING', cls: 'Rebel Interceptor', cost: 700,
      hp: 72, speed: 0.84, fire: 200, dmg: 7, shots: 1, spread: 0,
      beam: { color: '#ff453a', w: 3, speed: 1.35 },
      engine: '#ffd29f',
      blurb: 'The fastest thing in the hangar. If they cannot hit you, they cannot hurt you.'
    },
    tieinterceptor: {
      id: 'tieinterceptor', name: 'TIE INTERCEPTOR', cls: 'Imperial Interceptor', cost: 1100,
      hp: 78, speed: 0.86, fire: 260, dmg: 6, shots: 2, spread: 18,
      beam: { color: '#3dff6e', w: 3, speed: 1.3 },
      engine: '#9fb4ff',
      blurb: 'Dagger wings and twin cannons. The Emperor’s scalpel.'
    },
    n1: {
      id: 'n1', name: 'N-1 STARFIGHTER', cls: 'Naboo Royal Fighter', cost: 1350,
      hp: 85, speed: 0.78, fire: 260, dmg: 6, shots: 2, spread: 14,
      beam: { color: '#3dff6e', w: 3, speed: 1.3 },
      engine: '#cfe8ff',
      blurb: 'Handcrafted chrome from a planet that considers war gauche. Elegant, agile, surprisingly mean.'
    },
    bwing: {
      id: 'bwing', name: 'A/SF-01 B-WING', cls: 'Rebel Assault Fighter', cost: 1600,
      hp: 135, speed: 0.40, fire: 500, dmg: 24, shots: 1, spread: 0,
      beam: { color: '#4da6ff', w: 7, speed: 1.0 },
      engine: '#7fd4ff',
      blurb: 'A flying cannon. Slow to turn, devastating to meet. One beam, big regrets.'
    },
    tieadvanced: {
      id: 'tieadvanced', name: 'TIE ADVANCED X1', cls: 'Sith Lord Prototype', cost: 2100,
      hp: 110, speed: 0.70, fire: 270, dmg: 8, shots: 2, spread: 16,
      beam: { color: '#3dff6e', w: 4, speed: 1.3 },
      engine: '#ff8a8a',
      blurb: 'The Dark Lord’s personal prototype. Bent wings, twin cannons, and a presence you can feel.'
    },
    falcon: {
      id: 'falcon', name: 'YT-1300 FREIGHTER', cls: 'Smuggler Special', cost: 2600,
      hp: 175, speed: 0.48, fire: 380, dmg: 9, shots: 2, spread: 28,
      beam: { color: '#ffd166', w: 5, speed: 1.1 },
      engine: '#9fd8ff',
      blurb: 'She may not look like much, but she’s got it where it counts. Thick hull, quad bursts.'
    },
    eta2: {
      id: 'eta2', name: 'ETA-2 ACTIS', cls: 'Jedi Interceptor', cost: 3300,
      hp: 76, speed: 0.95, fire: 210, dmg: 7, shots: 2, spread: 14,
      beam: { color: '#ffe14d', w: 3, speed: 1.4 },
      engine: '#9fffe0',
      blurb: 'This is where the fun begins. Blistering speed, paper hull — fly it like a lightsaber.'
    },
    tiedefender: {
      id: 'tiedefender', name: 'TIE DEFENDER', cls: 'Imperial Prototype', cost: 4200,
      hp: 120, speed: 0.74, fire: 280, dmg: 7, shots: 3, spread: 24,
      beam: { color: '#3dff6e', w: 4, speed: 1.3 },
      engine: '#b8a4ff',
      blurb: 'The Empire’s ultimate fighter. Tri-cannon spread, shields, speed. Costs a fortune. Worth it.'
    },
    firespray: {
      id: 'firespray', name: 'FIRESPRAY-31', cls: 'Bounty Hunter Gunship', cost: 5400,
      hp: 190, speed: 0.56, fire: 360, dmg: 12, shots: 2, spread: 22,
      beam: { color: '#ff5e3a', w: 5, speed: 1.1 },
      engine: '#8be9fd',
      blurb: 'The bounty hunter’s flying fortress. Your opponents are no good to you alive.'
    }
  };

  const SHIP_ORDER = [
    'xwing', 'tiefighter', 'ywing', 'awing', 'tieinterceptor', 'n1',
    'bwing', 'tieadvanced', 'falcon', 'eta2', 'tiedefender', 'firespray'
  ];

  const POWERUPS = {
    rapid:  { id: 'rapid',  name: 'RAPID FIRE',  glyph: '⚡', color: '#ffd60a', dur: 8000 },
    triple: { id: 'triple', name: 'TRIPLE SHOT', glyph: 'Ⅲ', color: '#ff9f0a', dur: 8000 },
    shield: { id: 'shield', name: 'DEFLECTOR',   glyph: '◉', color: '#4da6ff', dur: 12000, charges: 3 },
    repair: { id: 'repair', name: 'REPAIR KIT',  glyph: '✚', color: '#30d158', heal: 35 },
    over:   { id: 'over',   name: 'OVERCHARGE',  glyph: '✦', color: '#bf5af2', dur: 6000 }
  };

  const RANKS = [
    'Youngling', 'Padawan', 'Cadet', 'Ensign', 'Flight Officer', 'Lieutenant',
    'Captain', 'Commander', 'Wing Commander', 'Major', 'Colonel', 'General',
    'Admiral', 'High Admiral', 'Grand Moff', 'Jedi Knight', 'Jedi Master', 'Grand Master'
  ];

  // XP awards (server multiplies by the room's xpMul — practice pays less than PvP)
  const XP = { HIT: 3, ROUND_WIN: 120, ROUND_LOSE: 30, MATCH_WIN: 250, MATCH_LOSE: 60 };

  const ROUNDS_TO_WIN = 3;

  // Total distance a beam can travel, in screen-heights, summed across BOTH
  // screens. Flying forward (up) spends less range on your own screen, so
  // your beams reach deeper into enemy territory before fizzling out.
  const BEAM_RANGE = 1.55;

  // Level is derived from CURRENT xp — spending xp in the store can demote you.
  function levelFromXp(xp) {
    let level = 1, need = 150, cum = 0;
    while (xp >= cum + need && level < 60) {
      cum += need;
      level++;
      need = Math.round(need * 1.32);
    }
    return { level, into: xp - cum, need, floor: cum };
  }

  function rankForLevel(level) {
    return RANKS[Math.min(level - 1, RANKS.length - 1)];
  }

  function dps(ship) {
    return Math.round(ship.dmg * ship.shots / (ship.fire / 1000));
  }

  return { SHIPS, SHIP_ORDER, POWERUPS, RANKS, XP, ROUNDS_TO_WIN, BEAM_RANGE, levelFromXp, rankForLevel, dps };
});
