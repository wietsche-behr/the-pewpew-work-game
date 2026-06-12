/* ============================================================
   THE PEWPEW WORK GAME — client
   Canvas renderer, input, match logic and Socket.IO networking.
   ============================================================ */
'use strict';

const { SHIPS, SHIP_ORDER, POWERUPS, BEAM_RANGE, levelFromXp, rankForLevel, dps } = GameData;

/* ---------------- tiny helpers ---------------- */

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const fmt = (n) => n.toLocaleString('en-US');

/* ---------------- canvases ---------------- */

const bgCanvas = $('bg');
const gameCanvas = $('game');
const bgCtx = bgCanvas.getContext('2d');
const ctx = gameCanvas.getContext('2d');

let W = 0, H = 0;

// vertical flight envelope (px)
const minShipY = () => H * 0.42;
const maxShipY = () => H - 70;

function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  for (const c of [bgCanvas, gameCanvas]) { c.width = W; c.height = H; }
  buildNebula();
  if (M.active) M.y = clamp(M.y, minShipY(), maxShipY());
}

/* ---------------- starfield + nebula ---------------- */

const STARS = [];
let nebula = null;

function buildStars() {
  STARS.length = 0;
  const layers = [
    { n: 90, size: [0.5, 1.1], speed: [8, 16], a: [0.25, 0.5] },
    { n: 50, size: [1.0, 1.8], speed: [22, 40], a: [0.4, 0.8] },
    { n: 22, size: [1.6, 2.6], speed: [55, 85], a: [0.7, 1.0] }
  ];
  for (const L of layers) {
    for (let i = 0; i < L.n; i++) {
      STARS.push({
        x: Math.random(), y: Math.random(),
        size: rand(L.size[0], L.size[1]),
        speed: rand(L.speed[0], L.speed[1]),
        a: rand(L.a[0], L.a[1]),
        tw: rand(0, Math.PI * 2)
      });
    }
  }
}

function buildNebula() {
  nebula = document.createElement('canvas');
  nebula.width = W; nebula.height = H;
  const nctx = nebula.getContext('2d');
  const blobs = [
    { x: 0.2, y: 0.25, r: 0.5, c: 'rgba(64, 36, 110, 0.16)' },
    { x: 0.8, y: 0.7, r: 0.55, c: 'rgba(20, 60, 110, 0.16)' },
    { x: 0.6, y: 0.15, r: 0.35, c: 'rgba(110, 30, 60, 0.10)' }
  ];
  for (const b of blobs) {
    const r = b.r * Math.max(W, H);
    const g = nctx.createRadialGradient(b.x * W, b.y * H, 0, b.x * W, b.y * H, r);
    g.addColorStop(0, b.c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    nctx.fillStyle = g;
    nctx.fillRect(0, 0, W, H);
  }
}

function drawBackground(dt, t) {
  bgCtx.fillStyle = '#04060f';
  bgCtx.fillRect(0, 0, W, H);
  if (nebula) bgCtx.drawImage(nebula, 0, 0);
  const mul = M.active ? 3 : 1;
  for (const s of STARS) {
    s.y += (s.speed * mul * dt) / H;
    if (s.y > 1) { s.y -= 1; s.x = Math.random(); }
    const tw = 0.75 + 0.25 * Math.sin(t * 0.004 + s.tw);
    bgCtx.globalAlpha = s.a * tw;
    bgCtx.fillStyle = '#cfe2ff';
    bgCtx.fillRect(s.x * W, s.y * H, s.size, s.size);
  }
  bgCtx.globalAlpha = 1;
}

/* ---------------- screens / UI state ---------------- */

const SCREENS = ['screen-login', 'screen-hangar', 'screen-store', 'screen-queue'];
function showScreen(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  $('hud').classList.toggle('hidden', id !== null);
  if (id !== null) {
    $('hud').classList.add('hidden');
    $('overlay').classList.add('hidden');
  }
}
function showMatchUI() {
  for (const s of SCREENS) $(s).classList.add('hidden');
  $('hud').classList.remove('hidden');
}

let announceTimer = null;
function announce(main, sub = '', ms = 1200) {
  const el = $('announce');
  el.classList.remove('hidden');
  const m = $('announce-main');
  m.textContent = main;
  m.style.animation = 'none';
  void m.offsetWidth;            // restart the pop-in animation
  m.style.animation = '';
  $('announce-sub').textContent = sub;
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

/* ---------------- profile ---------------- */

let profile = null;
let lastLevel = null;
let hangarShipIdx = 0;

function applyProfile(p) {
  profile = p;
  const { level, into, need } = levelFromXp(p.xp);
  if (lastLevel !== null && level > lastLevel) {
    SFX.levelUp();
    announce('PROMOTED', `RANK: ${rankForLevel(level).toUpperCase()} · LEVEL ${level}`, 2200);
  }
  lastLevel = level;

  $('h-name').textContent = p.name.toUpperCase();
  $('h-rank').textContent = rankForLevel(level);
  $('h-level').textContent = level;
  $('h-xpfill').style.width = Math.round((into / need) * 100) + '%';
  $('h-xptext').textContent = `${fmt(p.xp)} XP · ${fmt(need - into)} TO NEXT RANK`;
  $('h-stats').textContent = `W ${p.stats.wins} · L ${p.stats.losses} · K ${p.stats.kills} · D ${p.stats.deaths}`;
  $('store-xp').textContent = fmt(p.xp);
  $('my-name').textContent = p.name.toUpperCase();

  const idx = SHIP_ORDER.indexOf(p.selected);
  if (idx >= 0) hangarShipIdx = idx;
  renderHangarShip();
  renderStore();
}

/* ---------------- hangar ---------------- */

function ownedList() {
  return SHIP_ORDER.filter(id => profile && profile.owned.includes(id));
}

function renderHangarShip() {
  if (!profile) return;
  const ship = SHIPS[profile.selected];
  $('h-ship-name').textContent = ship.name;
  $('h-ship-class').textContent = ship.cls;
  $('h-bar-hull').style.width = Math.round(ship.hp / 190 * 100) + '%';
  $('h-bar-spd').style.width = Math.round(ship.speed / 0.95 * 100) + '%';
  $('h-bar-fire').style.width = Math.round((1000 / ship.fire) / 5.2 * 100) + '%';
  $('h-bar-dmg').style.width = Math.round(dps(ship) / 75 * 100) + '%';
}

function cycleShip(dir) {
  const owned = ownedList();
  if (owned.length < 2) { SFX.deny(); return; }
  let i = owned.indexOf(profile.selected);
  i = (i + dir + owned.length) % owned.length;
  profile.selected = owned[i];
  SFX.ui();
  renderHangarShip();
  socket.emit('selectShip', { id: owned[i] });
}

// hangar preview painter (called from the main rAF loop)
const prevCanvas = $('h-prev');
const prevCtx = prevCanvas.getContext('2d');
function paintHangarPreview(t) {
  if (!profile) return;
  const c = prevCanvas;
  prevCtx.clearRect(0, 0, c.width, c.height);
  const bob = Math.sin(t * 0.0014) * 7;
  const x = c.width / 2, y = c.height / 2 + bob;
  Art.drawFlames(prevCtx, profile.selected, x, y, 190, t, 0.55);
  Art.drawShip(prevCtx, profile.selected, x, y, 190);
}

/* ---------------- store ---------------- */

function renderStore() {
  if (!profile) return;
  const grid = $('store-grid');
  grid.innerHTML = '';
  for (const id of SHIP_ORDER) {
    const ship = SHIPS[id];
    const owned = profile.owned.includes(id);
    const equipped = profile.selected === id;
    const card = document.createElement('div');
    card.className = 'ship-card' + (equipped ? ' equipped' : '');

    const cv = document.createElement('canvas');
    cv.width = 130; cv.height = 130;
    const cctx = cv.getContext('2d');
    Art.drawShip(cctx, id, 65, 65, 100);
    card.appendChild(cv);

    const name = document.createElement('div');
    name.className = 'card-name'; name.textContent = ship.name;
    card.appendChild(name);

    const cls = document.createElement('div');
    cls.className = 'card-class'; cls.textContent = ship.cls;
    card.appendChild(cls);

    const blurb = document.createElement('div');
    blurb.className = 'card-blurb'; blurb.textContent = ship.blurb;
    card.appendChild(blurb);

    const stats = document.createElement('div');
    stats.className = 'card-stats';
    const rows = [
      ['HULL', ship.hp / 190], ['SPEED', ship.speed / 0.95],
      ['RATE', (1000 / ship.fire) / 5.2], ['POWER', dps(ship) / 75]
    ];
    for (const [label, v] of rows) {
      const st = document.createElement('div'); st.className = 'stat';
      st.innerHTML = `<label>${label}</label><div class="bar"><div style="width:${Math.round(clamp(v, 0.05, 1) * 100)}%"></div></div>`;
      stats.appendChild(st);
    }
    card.appendChild(stats);

    const action = document.createElement('div');
    action.className = 'card-action';
    if (equipped) {
      action.innerHTML = `<div class="owned-tag" style="text-align:center;padding:10px">★ EQUIPPED</div>`;
    } else if (owned) {
      const b = document.createElement('button');
      b.className = 'btn'; b.textContent = 'EQUIP';
      b.onclick = () => { SFX.ui(); socket.emit('selectShip', { id }); };
      action.appendChild(b);
    } else {
      const b = document.createElement('button');
      b.className = 'btn ' + (profile.xp >= ship.cost ? 'btn-primary' : '');
      b.innerHTML = `BUY — <span class="cost-tag">${fmt(ship.cost)} XP</span>`;
      b.onclick = () => {
        if (profile.xp < ship.cost) { SFX.deny(); announce('NOT ENOUGH XP', 'WIN MORE BATTLES, PILOT', 1400); return; }
        socket.emit('buyShip', { id });
      };
      action.appendChild(b);
    }
    card.appendChild(action);
    grid.appendChild(card);
  }
}

/* ---------------- match state ---------------- */

const M = {
  active: false,        // match screen is live
  playing: false,       // round is in progress (can fire / take damage)
  alive: true,
  mode: 'pvp',
  difficulty: 'normal',
  ship: null,           // my ship def
  shipId: 'xwing',
  x: 0.5,               // my normalized x
  y: 0,                 // my y in px (free vertical flight)
  vx: 0, vy: 0,
  hp: 100, maxHp: 100,
  fireHeld: false,
  nextFire: 0,
  pointerX: null, pointerY: null,
  opp: { name: '—', shipId: 'xwing', x: 0.5, drawX: 0.5, y: 0.88, drawY: 108, hp: 100, max: 100, flash: 0 },
  beams: [],            // mine, going up
  incoming: [],         // theirs, coming down
  pows: [],             // falling powerups
  parts: [],            // particles
  texts: [],            // floating texts
  fx: { rapid: 0, triple: 0, over: 0, shield: 0 },   // expiry timestamps
  shieldCharges: 0,
  scores: { you: 0, opp: 0 },
  shake: 0,
  cdToken: 0
};

function resetRoundEntities() {
  M.beams.length = 0;
  M.incoming.length = 0;
  M.pows.length = 0;
  M.texts.length = 0;
  M.fx.rapid = M.fx.triple = M.fx.over = M.fx.shield = 0;
  M.shieldCharges = 0;
  M.x = 0.5;
  M.y = H - 110;
  M.vx = 0; M.vy = 0;
}

function enterMatch(data) {
  M.active = true;
  M.playing = false;
  M.alive = true;
  M.mode = data.mode;
  M.difficulty = data.difficulty || M.difficulty;
  M.shipId = profile.selected;
  M.ship = SHIPS[M.shipId];
  M.y = H - 110;
  M.scores = { you: 0, opp: 0 };
  M.opp.name = data.opp.name;
  M.opp.shipId = data.opp.ship;
  M.opp.x = 0.5; M.opp.drawX = 0.5;
  M.opp.y = 0.88; M.opp.drawY = 108;
  M.parts.length = 0;
  resetRoundEntities();

  $('opp-name').textContent = String(data.opp.name).toUpperCase() +
    (data.opp.level !== '?' ? ` · LVL ${data.opp.level}` : '');
  updateScoreUI();
  updateHpUI();
  $('overlay').classList.add('hidden');
  showMatchUI();
  announce('OPPONENT FOUND', `${data.opp.name.toUpperCase()} — PREPARE FOR BATTLE`, 2000);
}

function leaveMatch() {
  M.active = false;
  M.playing = false;
  socket.emit('leaveRoom');
  $('overlay').classList.add('hidden');
  showScreen('screen-hangar');
}

/* ---------------- HUD ---------------- */

function updateHpUI() {
  $('my-hp').style.width = clamp(M.hp / M.maxHp * 100, 0, 100) + '%';
  $('opp-hp').style.width = clamp(M.opp.hp / M.opp.max * 100, 0, 100) + '%';
}

function updateScoreUI() {
  $('score-text').textContent = `${M.scores.you} — ${M.scores.opp}`;
  const mk = (n) => Array.from({ length: GameData.ROUNDS_TO_WIN },
    (_, i) => `<div class="pip${i < n ? ' on' : ''}"></div>`).join('');
  $('pips-you').innerHTML = mk(M.scores.you);
  $('pips-opp').innerHTML = mk(M.scores.opp);
}

function updateEffectChips() {
  const el = $('effects');
  const now = performance.now();
  let html = '';
  for (const key of ['rapid', 'triple', 'over', 'shield']) {
    if (M.fx[key] > now) {
      const p = POWERUPS[key];
      const secs = Math.ceil((M.fx[key] - now) / 1000);
      const extra = key === 'shield' ? ` ×${M.shieldCharges}` : ` ${secs}s`;
      html += `<div class="fx-chip" style="color:${p.color}">${p.glyph} ${p.name}${extra}</div>`;
    }
  }
  el.innerHTML = html;
}

/* ---------------- particles & floating text ---------------- */

const MAX_PARTS = 700;

function spawnParts(x, y, n, opts = {}) {
  for (let i = 0; i < n; i++) {
    if (M.parts.length >= MAX_PARTS) break;
    const a = rand(0, Math.PI * 2);
    const sp = rand(opts.spMin ?? 40, opts.spMax ?? 260);
    M.parts.push({
      x, y,
      vx: Math.cos(a) * sp + (opts.vx ?? 0),
      vy: Math.sin(a) * sp + (opts.vy ?? 0),
      life: rand(opts.lifeMin ?? 0.25, opts.lifeMax ?? 0.7),
      t: 0,
      size: rand(opts.sizeMin ?? 1.5, opts.sizeMax ?? 3.5),
      color: opts.color || '#ffd29f',
      drag: opts.drag ?? 0.985
    });
  }
}

function explosion(x, y, color, big = false) {
  spawnParts(x, y, big ? 70 : 26, {
    color, spMin: 60, spMax: big ? 420 : 260,
    lifeMin: 0.3, lifeMax: big ? 1.1 : 0.7,
    sizeMin: 2, sizeMax: big ? 5 : 3.5
  });
  spawnParts(x, y, big ? 30 : 10, {
    color: '#ffffff', spMin: 30, spMax: 160,
    lifeMin: 0.15, lifeMax: 0.4
  });
  M.parts.push({ ring: true, x, y, t: 0, life: big ? 0.55 : 0.3, color, size: big ? 240 : 100 });
  M.shake = Math.min(M.shake + (big ? 18 : 7), 24);
}

function floatText(x, y, str, color, size = 18) {
  M.texts.push({ x, y, str, color, size, t: 0, life: 0.9 });
}

/* ---------------- shooting / damage ---------------- */

function tryFire(now) {
  if (!M.playing || !M.alive || now < M.nextFire) return;
  const rapid = M.fx.rapid > performance.now();
  const triple = M.fx.triple > performance.now();
  const over = M.fx.over > performance.now();
  const ship = M.ship;

  M.nextFire = now + ship.fire / (rapid ? 2 : 1);

  let shots = ship.shots + (triple ? 2 : 0);
  const spread = Math.max(ship.spread, triple ? 22 : 0);
  const dmg = ship.dmg * (over ? 2 : 1);
  const sx = M.x * W;

  for (let i = 0; i < shots; i++) {
    const off = (i - (shots - 1) / 2) * spread;
    M.beams.push({
      x: sx + off, y: M.y - 34,
      vy: -ship.beam.speed * H,
      w: ship.beam.w, dmg,
      dist: 0, maxDist: BEAM_RANGE * H, fade: 1,
      color: over ? '#e7b6ff' : ship.beam.color,
      core: over
    });
  }
  spawnParts(sx, M.y - 36, 3, { color: ship.beam.color, spMin: 20, spMax: 90, lifeMin: 0.08, lifeMax: 0.2, vy: -80 });
  SFX.pew(clamp(dmg / 30, 0.1, 1));
}

function takeDamage(dmg, atX) {
  if (!M.alive) return;
  const now = performance.now();
  if (M.fx.shield > now && M.shieldCharges > 0) {
    M.shieldCharges--;
    if (M.shieldCharges <= 0) M.fx.shield = 0;
    SFX.shield();
    spawnParts(atX, M.y - 20, 14, { color: '#4da6ff', spMin: 60, spMax: 240, lifeMin: 0.15, lifeMax: 0.4 });
    floatText(atX, M.y - 60, 'DEFLECTED', '#4da6ff', 15);
    return;
  }
  M.hp = Math.max(0, M.hp - dmg);
  updateHpUI();
  socket.emit('hit', { d: dmg });
  SFX.hitMe();
  M.shake = Math.min(M.shake + 6, 24);
  flashScreen();
  spawnParts(atX, M.y, 10, { color: '#ff9f5a', spMin: 50, spMax: 200 });
  floatText(atX, M.y - 56, `-${dmg}`, '#ff6b5e', 18);

  if (M.hp <= 0) {
    M.alive = false;
    explosion(M.x * W, M.y, '#ff9f5a', true);
    SFX.boom(true);
    socket.emit('died');
  }
}

let flashTimer = null;
function flashScreen() {
  const f = $('flash');
  f.style.opacity = '1';
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { f.style.opacity = '0'; }, 90);
}

/* ---------------- powerups ---------------- */

function applyPowerup(type) {
  const p = POWERUPS[type];
  const now = performance.now();
  switch (type) {
    case 'rapid': M.fx.rapid = now + p.dur; break;
    case 'triple': M.fx.triple = now + p.dur; break;
    case 'over': M.fx.over = now + p.dur; break;
    case 'shield': M.fx.shield = now + p.dur; M.shieldCharges = p.charges; break;
    case 'repair':
      M.hp = Math.min(M.maxHp, M.hp + p.heal);
      socket.emit('heal', { amount: p.heal });
      updateHpUI();
      break;
  }
  SFX.pickup();
  floatText(M.x * W, M.y - 70, p.name, p.color, 17);
}

/* ---------------- input ---------------- */

const keys = {};
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Space') { M.fireHeld = true; e.preventDefault(); }
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'KeyF') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }
});
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Space') M.fireHeld = false;
});

gameCanvas.addEventListener('pointermove', (e) => {
  if (M.active) { M.pointerX = e.clientX / W; M.pointerY = e.clientY / H; }
});
gameCanvas.addEventListener('pointerdown', (e) => {
  if (M.active) {
    M.pointerX = e.clientX / W;
    M.pointerY = e.clientY / H;
    M.fireHeld = true;
    gameCanvas.setPointerCapture(e.pointerId);
  }
});
gameCanvas.addEventListener('pointerup', () => { M.fireHeld = false; });
gameCanvas.addEventListener('pointercancel', () => { M.fireHeld = false; });

function toggleMute() {
  const muted = SFX.toggleMute();
  $('btn-mute').textContent = muted ? '🔇' : '🔊';
}

/* ---------------- main loop ---------------- */

let lastT = performance.now();
let lastPosSent = 0;
let lastSentX = -1;
let lastSentY = -1;
let chipTimer = 0;

function frame(t) {
  requestAnimationFrame(frame);
  let dt = (t - lastT) / 1000;
  lastT = t;
  if (dt > 0.05) dt = 0.05;

  if (window.ARENA_ACTIVE) return;     // 3D arena owns the screen — skip all 2D work

  drawBackground(dt, t);
  ctx.clearRect(0, 0, W, H);

  if (!$('screen-hangar').classList.contains('hidden')) paintHangarPreview(t);
  if (!M.active) return;

  /* ----- update my ship ----- */
  const ship = M.ship;
  const maxSpd = ship.speed * W;
  const maxSpdY = ship.speed * W * 0.65;
  let move = 0, moveY = 0;
  if (keys.ArrowLeft || keys.KeyA) move -= 1;
  if (keys.ArrowRight || keys.KeyD) move += 1;
  if (keys.ArrowUp || keys.KeyW) moveY -= 1;
  if (keys.ArrowDown || keys.KeyS) moveY += 1;

  if (move !== 0) {
    M.pointerX = null;
    M.vx = lerp(M.vx, move * maxSpd, 1 - Math.pow(0.0008, dt));
  } else if (M.pointerX !== null) {
    const d = M.pointerX * W - M.x * W;
    M.vx = clamp(d * 10, -maxSpd, maxSpd);
  } else {
    M.vx = lerp(M.vx, 0, 1 - Math.pow(0.0005, dt));
  }
  if (moveY !== 0) {
    M.pointerY = null;
    M.vy = lerp(M.vy, moveY * maxSpdY, 1 - Math.pow(0.0008, dt));
  } else if (M.pointerY !== null) {
    const d = M.pointerY * H - M.y;
    M.vy = clamp(d * 10, -maxSpdY, maxSpdY);
  } else {
    M.vy = lerp(M.vy, 0, 1 - Math.pow(0.0005, dt));
  }
  if (M.alive) {
    M.x = clamp(M.x + (M.vx * dt) / W, 0.025, 0.975);
    M.y = clamp(M.y + M.vy * dt, minShipY(), maxShipY());
  } else { M.vx = 0; M.vy = 0; }

  // report position (throttled)
  const yn = M.y / H;
  if (t - lastPosSent > 80 && (Math.abs(M.x - lastSentX) > 0.003 || Math.abs(yn - lastSentY) > 0.004)) {
    lastPosSent = t; lastSentX = M.x; lastSentY = yn;
    socket.emit('pos', { x: M.x, y: yn });
  }

  if (M.fireHeld || keys.Space) tryFire(t);

  /* ----- update my beams (limited range: fizzle when spent) ----- */
  for (let i = M.beams.length - 1; i >= 0; i--) {
    const b = M.beams[i];
    const step = Math.abs(b.vy) * dt;
    b.y += b.vy * dt;
    b.dist += step;
    b.fade = clamp((b.maxDist - b.dist) / (0.18 * b.maxDist), 0, 1);
    if (b.dist >= b.maxDist) {
      spawnParts(b.x, b.y, 4, { color: b.color, spMin: 15, spMax: 70, lifeMin: 0.08, lifeMax: 0.22 });
      M.beams.splice(i, 1);
    } else if (b.y < -40) {
      // remaining range carries over onto the opponent's screen
      const r = (b.maxDist - b.dist) / H;
      if (r > 0.03) {
        socket.emit('fire', {
          x: clamp(b.x / W, 0, 1), d: b.dmg,
          s: Math.abs(b.vy) / H, c: b.color, w: b.w, r
        });
      }
      M.beams.splice(i, 1);
    }
  }

  /* ----- update incoming beams ----- */
  const sx = M.x * W;
  for (let i = M.incoming.length - 1; i >= 0; i--) {
    const b = M.incoming[i];
    const step = Math.abs(b.vy) * dt;
    b.y += b.vy * dt;
    b.dist += step;
    b.fade = clamp((b.maxDist - b.dist) / (0.18 * b.maxDist), 0, 1);
    if (b.dist >= b.maxDist) {
      // out of juice — dissipates before reaching you
      spawnParts(b.x, b.y, 4, { color: b.color, spMin: 15, spMax: 70, lifeMin: 0.08, lifeMax: 0.22 });
      M.incoming.splice(i, 1);
    } else if (M.playing && M.alive &&
        Math.abs(b.x - sx) < 30 && Math.abs(b.y - M.y) < 26) {
      takeDamage(b.dmg, b.x);
      M.incoming.splice(i, 1);
    } else if (b.y > H + 50) {
      M.incoming.splice(i, 1);
    }
  }

  /* ----- update powerups ----- */
  for (let i = M.pows.length - 1; i >= 0; i--) {
    const p = M.pows[i];
    p.y += p.vy * dt;
    p.phase += dt * 3;
    p.x += Math.sin(p.phase) * 24 * dt;
    if (M.alive && Math.abs(p.x - sx) < 38 && Math.abs(p.y - M.y) < 38) {
      applyPowerup(p.type);
      spawnParts(p.x, p.y, 12, { color: POWERUPS[p.type].color, spMin: 40, spMax: 180 });
      M.pows.splice(i, 1);
    } else if (p.y > H + 40) {
      M.pows.splice(i, 1);
    }
  }

  /* ----- update particles / texts / opp ----- */
  for (let i = M.parts.length - 1; i >= 0; i--) {
    const p = M.parts[i];
    p.t += dt;
    if (p.t >= p.life) { M.parts.splice(i, 1); continue; }
    if (!p.ring) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= p.drag; p.vy *= p.drag;
    }
  }
  for (let i = M.texts.length - 1; i >= 0; i--) {
    const ft = M.texts[i];
    ft.t += dt; ft.y -= 36 * dt;
    if (ft.t >= ft.life) M.texts.splice(i, 1);
  }
  M.opp.drawX = lerp(M.opp.drawX, M.opp.x, 1 - Math.pow(0.0001, dt));
  // ghost dips toward you when the opponent pushes forward on their screen
  const fwd = clamp((0.88 - M.opp.y) / 0.46, 0, 1);
  M.opp.drawY = lerp(M.opp.drawY, 80 + fwd * 90, 1 - Math.pow(0.001, dt));
  M.opp.flash = Math.max(0, M.opp.flash - dt * 4);
  M.shake = Math.max(0, M.shake - dt * 40);

  chipTimer += dt;
  if (chipTimer > 0.2) { chipTimer = 0; updateEffectChips(); }

  /* ================= RENDER ================= */

  ctx.save();
  if (M.shake > 0.5) ctx.translate(rand(-M.shake, M.shake) * 0.5, rand(-M.shake, M.shake) * 0.5);

  // opponent ghost (mirrored, facing down; dips closer when they advance)
  const gx = (1 - M.opp.drawX) * W;
  const gy = M.opp.drawY;
  ctx.globalAlpha = 0.85;
  Art.drawFlames(ctx, M.opp.shipId, gx, gy, 56, t, 0.4, Math.PI);
  Art.drawShip(ctx, M.opp.shipId, gx, gy, 56, Math.PI);
  if (M.opp.flash > 0) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = M.opp.flash * 0.6;
    ctx.fillStyle = '#ff8a7a';
    ctx.beginPath(); ctx.arc(gx, gy, 38, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.globalAlpha = 1;

  // beams (additive)
  ctx.globalCompositeOperation = 'lighter';
  for (const b of M.beams) drawBeam(b, 26);
  for (const b of M.incoming) drawBeam(b, 26);

  // particles
  for (const p of M.parts) {
    const k = 1 - p.t / p.life;
    if (p.ring) {
      ctx.globalAlpha = k * 0.8;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3 * k;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (1 - k) * p.size, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.globalAlpha = k;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // powerups
  for (const p of M.pows) {
    const def = POWERUPS[p.type];
    const pulse = 1 + 0.12 * Math.sin(t * 0.008 + p.phase);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 26 * pulse);
    g.addColorStop(0, def.color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 26 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#0a0f1e';
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = def.color; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = def.color;
    ctx.font = '700 14px Orbitron, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(def.glyph, 0, 1);
    ctx.restore();
  }

  // my ship
  if (M.alive) {
    const thrust = clamp((Math.abs(M.vx) + Math.abs(M.vy)) / (ship.speed * W), 0, 1);
    Art.drawFlames(ctx, M.shipId, sx, M.y, 64, t, 0.35 + thrust * 0.65);
    Art.drawShip(ctx, M.shipId, sx, M.y, 64);
    // shield bubble
    if (M.fx.shield > performance.now() && M.shieldCharges > 0) {
      ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t * 0.01);
      ctx.strokeStyle = '#4da6ff';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(sx, M.y - 4, 46, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  // floating texts
  for (const ft of M.texts) {
    const k = 1 - ft.t / ft.life;
    ctx.globalAlpha = k;
    ctx.fillStyle = ft.color;
    ctx.font = `700 ${ft.size}px Orbitron, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(ft.str, ft.x, ft.y);
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

function drawBeam(b, len) {
  const dir = b.vy < 0 ? 1 : -1;     // tail extends opposite to travel
  const tail = b.y + dir * len;
  const fade = b.fade ?? 1;          // beams dim and thin out as their range runs dry
  // outer glow
  const g = ctx.createLinearGradient(b.x, b.y, b.x, tail);
  g.addColorStop(0, b.color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.strokeStyle = g;
  ctx.lineWidth = b.w * 2.6 * (0.4 + 0.6 * fade);
  ctx.globalAlpha = 0.35 * fade;
  ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, tail); ctx.stroke();
  // hot core
  ctx.globalAlpha = fade;
  ctx.strokeStyle = b.core ? '#ffffff' : b.color;
  ctx.lineWidth = b.w * (0.5 + 0.5 * fade);
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, tail); ctx.stroke();
  // white tip
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(b.x, b.y, b.w * 0.7 * fade, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
}

/* ---------------- networking ---------------- */

const socket = io();

socket.on('connect', () => {
  $('login-status').textContent = '';
  const savedName = localStorage.getItem('pewpew-name');
  if (profile || savedName && $('screen-login').classList.contains('hidden')) {
    socket.emit('login', { name: profile ? profile.name : savedName });
  }
});

socket.on('disconnect', () => {
  if (M.active) {
    M.active = false;
    showScreen('screen-hangar');
  }
  announce('CONNECTION LOST', 'RECONNECTING…', 2000);
});

socket.on('profile', (p) => {
  const firstLogin = profile === null;
  applyProfile(p);
  if (firstLogin) {
    showScreen('screen-hangar');
    announce(`WELCOME, ${p.name.toUpperCase()}`, rankForLevel(levelFromXp(p.xp).level).toUpperCase(), 1800);
  }
});

socket.on('queued', () => {
  showScreen('screen-queue');
});

socket.on('matchFound', (data) => enterMatch(data));

socket.on('roundStart', (data) => {
  resetRoundEntities();
  M.alive = true;
  M.playing = false;
  M.hp = data.you.hp; M.maxHp = data.you.max;
  M.opp.hp = data.opp.hp; M.opp.max = data.opp.max;
  M.scores = data.scores;
  updateHpUI();
  updateScoreUI();
  updateEffectChips();
  $('overlay').classList.add('hidden');

  const token = ++M.cdToken;
  const startIn = data.startIn;
  announce(`ROUND ${data.round}`, `${M.scores.you} — ${M.scores.opp}`, 1100);
  const steps = [[startIn - 3000, '3'], [startIn - 2000, '2'], [startIn - 1000, '1']];
  for (const [delay, txt] of steps) {
    if (delay > 0) setTimeout(() => { if (M.cdToken === token && M.active) { announce(txt, '', 700); SFX.ui(); } }, delay);
  }
  setTimeout(() => {
    if (M.cdToken === token && M.active) {
      M.playing = true;
      announce('ENGAGE!', data.round === 1 ? 'TIP: PUSH FORWARD (W) TO EXTEND BEAM RANGE' : '', data.round === 1 ? 2000 : 650);
      SFX.pickup();
    }
  }, startIn);
});

socket.on('incoming', (b) => {
  if (!M.active) return;
  M.incoming.push({
    x: clamp(b.x, 0, 1) * W, y: -40,
    vy: clamp(b.s, 0.5, 2) * H,
    dist: 0, maxDist: clamp(b.r ?? 1.2, 0.05, 2) * H + 40, fade: 1,
    dmg: b.d, w: b.w || 4, color: b.c || '#ff453a'
  });
});

socket.on('oppPos', (d) => {
  M.opp.x = clamp(d.x, 0, 1);
  if (typeof d.y === 'number') M.opp.y = clamp(d.y, 0, 1);
});

socket.on('oppHp', (d) => {
  if (!M.active) return;
  if (d.hp < M.opp.hp) {
    M.opp.flash = 1;
    SFX.hitThem();
    const gx = (1 - M.opp.drawX) * W;
    spawnParts(gx, M.opp.drawY, 8, { color: '#ffd29f', spMin: 40, spMax: 170 });
    floatText(gx, M.opp.drawY + 42, `-${M.opp.hp - d.hp}`, '#ffd60a', 16);
  }
  M.opp.hp = d.hp; M.opp.max = d.max;
  updateHpUI();
});

socket.on('powerup', (d) => {
  if (!M.active || !M.playing) return;
  M.pows.push({ type: d.t, x: clamp(d.x, 0.05, 0.95) * W, y: -30, vy: 0.20 * H, phase: rand(0, 6) });
});

socket.on('roundOver', (data) => {
  M.playing = false;
  M.cdToken++;
  M.scores = data.scores;
  updateScoreUI();
  if (data.youWon && M.alive) {
    const gx = (1 - M.opp.drawX) * W;
    explosion(gx, M.opp.drawY, '#9fffc0', true);
    SFX.boom(true);
  }
  announce(
    data.youWon ? 'KILL CONFIRMED' : 'SHIP DESTROYED',
    `+${fmt(data.xpGained)} XP · ${data.scores.you} — ${data.scores.opp}`,
    2200
  );
});

socket.on('matchOver', (data) => {
  M.playing = false;
  M.cdToken++;
  M.scores = data.scores;
  updateScoreUI();
  if (data.youWon) SFX.victory(); else SFX.defeat();
  if (data.youWon && M.alive) {
    explosion((1 - M.opp.drawX) * W, M.opp.drawY, '#9fffc0', true);
  }
  const title = $('ov-title');
  title.textContent = data.youWon ? 'VICTORY' : 'DEFEAT';
  title.classList.toggle('defeat', !data.youWon);
  $('ov-sub').textContent = data.reason ||
    (data.youWon ? 'THE FORCE IS STRONG WITH YOU' : 'YOU HAVE MUCH TO LEARN, PADAWAN') +
    ` · ${data.scores.you} — ${data.scores.opp}`;
  $('ov-xp').textContent = `+${fmt(data.xpGained)} XP EARNED`;
  $('btn-again').textContent = M.mode === 'bot' ? 'REMATCH DROID' : 'FIND NEW MATCH';
  $('overlay').classList.remove('hidden');
});

socket.on('purchased', (d) => {
  SFX.buy();
  announce('SHIP ACQUIRED', SHIPS[d.id].name, 1800);
});

socket.on('promoted', () => { /* fanfare handled in applyProfile via level change */ });

socket.on('errorMsg', (d) => {
  SFX.deny();
  announce(d.msg || 'ERROR', '', 1400);
});

/* ---------------- buttons ---------------- */

$('btn-login').onclick = doLogin;
$('pilot-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });

function doLogin() {
  SFX.init();
  const name = $('pilot-name').value.trim() || 'Rookie';
  localStorage.setItem('pewpew-name', name);
  $('login-status').textContent = 'CONTACTING COMMAND…';
  socket.emit('login', { name });
}

$('btn-find').onclick = () => { SFX.ui(); socket.emit('findMatch'); };
$('btn-cancel-queue').onclick = () => { SFX.ui(); socket.emit('cancelQueue'); showScreen('screen-hangar'); };

$('btn-arena').onclick = () => {
  if (!profile || !window.Arena3D) return;
  SFX.ui();
  document.body.classList.add('arena-mode');
  Arena3D.enter({
    socket,
    profile,
    onExit() {
      document.body.classList.remove('arena-mode');
      showScreen('screen-hangar');
    }
  });
};

$('btn-practice').onclick = () => { SFX.ui(); $('diff-row').classList.toggle('hidden'); };
document.querySelectorAll('.btn-diff').forEach(b => {
  b.onclick = () => {
    SFX.ui();
    $('diff-row').classList.add('hidden');
    socket.emit('practice', { difficulty: b.dataset.diff });
  };
});

$('btn-store').onclick = () => { SFX.ui(); renderStore(); showScreen('screen-store'); };
$('btn-store-back').onclick = () => { SFX.ui(); showScreen('screen-hangar'); };

$('btn-prev-ship').onclick = () => cycleShip(-1);
$('btn-next-ship').onclick = () => cycleShip(1);

$('btn-mute').onclick = toggleMute;

$('btn-hangar').onclick = () => { SFX.ui(); leaveMatch(); };
$('btn-again').onclick = () => {
  SFX.ui();
  $('overlay').classList.add('hidden');
  M.active = false;
  if (M.mode === 'bot') socket.emit('practice', { difficulty: M.difficulty });
  else { socket.emit('findMatch'); }
};

/* ---------------- boot ---------------- */

window.addEventListener('resize', resize);
resize();
buildStars();

const savedName = localStorage.getItem('pewpew-name');
if (savedName) $('pilot-name').value = savedName;

showScreen('screen-login');
requestAnimationFrame(frame);
