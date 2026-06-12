/* ============================================================
   THE PEWPEW WORK GAME — 3D arena HUD
   Vitals, radar, killfeed, scoreboard, announcements, lock ring,
   nametags, edge arrows, death screen, pause menu, toasts.
   Pure DOM + 2D canvas (no three.js). Styles: public/css/arena.css.
   ============================================================ */
/* global GameData */

const TAG_POOL_SIZE = 12;
const ARROW_POOL_SIZE = 12;
const SB_ROW_POOL_SIZE = 12;
const TOAST_POOL_SIZE = 6;
const KILLFEED_MAX = 6;
const MINI_ROWS = 5;
const KILLFEED_TTL_MS = 7000;
const RADAR_SIZE = 170;
const RADAR_RANGE = 600;
const EDGE_MARGIN = 74;
const LOCK_RADIUS = 30;
const LOCK_CIRC = 2 * Math.PI * LOCK_RADIUS;
const TAU = Math.PI * 2;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function el(tag, cls, parent) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (parent) parent.appendChild(n);
  return n;
}

function restartAnim(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}

function lsGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    // storage unavailable (private mode) — settings just won't persist
  }
}

function buildRadarBackground(dpr) {
  const c = document.createElement('canvas');
  c.width = c.height = RADAR_SIZE * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const cx = RADAR_SIZE / 2;
  const r = RADAR_SIZE / 2 - 4;

  const grad = g.createRadialGradient(cx, cx, 0, cx, cx, r);
  grad.addColorStop(0, 'rgba(12, 22, 44, 0.85)');
  grad.addColorStop(0.8, 'rgba(8, 14, 30, 0.88)');
  grad.addColorStop(1, 'rgba(12, 28, 50, 0.95)');
  g.beginPath();
  g.arc(cx, cx, r, 0, TAU);
  g.fillStyle = grad;
  g.fill();

  g.lineWidth = 1;
  g.strokeStyle = 'rgba(111, 227, 255, 0.22)';
  for (const f of [1 / 3, 2 / 3]) {
    g.beginPath();
    g.arc(cx, cx, r * f, 0, TAU);
    g.stroke();
  }
  g.strokeStyle = 'rgba(111, 227, 255, 0.45)';
  g.beginPath();
  g.arc(cx, cx, r, 0, TAU);
  g.stroke();

  g.strokeStyle = 'rgba(111, 227, 255, 0.14)';
  g.beginPath();
  g.moveTo(cx - r, cx);
  g.lineTo(cx + r, cx);
  g.moveTo(cx, cx - r);
  g.lineTo(cx, cx + r);
  g.stroke();

  // faint forward cone (ship nose = up)
  g.fillStyle = 'rgba(111, 227, 255, 0.05)';
  g.beginPath();
  g.moveTo(cx, cx);
  g.arc(cx, cx, r, -Math.PI / 2 - 0.32, -Math.PI / 2 + 0.32);
  g.closePath();
  g.fill();

  // own-ship marker
  g.fillStyle = '#6fe3ff';
  g.beginPath();
  g.moveTo(cx, cx - 5);
  g.lineTo(cx + 3.6, cx + 4);
  g.lineTo(cx - 3.6, cx + 4);
  g.closePath();
  g.fill();

  return c;
}

export function createHUD(container) {
  const root = el('div', null, container);
  root.id = 'ar-root';
  root.style.display = 'none';

  let vw = window.innerWidth;
  let vh = window.innerHeight;
  window.addEventListener('resize', () => {
    vw = window.innerWidth;
    vh = window.innerHeight;
  });

  /* ---------------- vignettes ---------------- */

  const vignette = el('div', null, root);
  vignette.id = 'ar-vignette';

  const dmgFlash = el('div', null, root);
  dmgFlash.id = 'ar-dmgflash';

  /* ---------------- center group (crosshair & friends) ---------------- */

  const center = el('div', null, root);
  center.id = 'ar-center';

  const dmgRing = el('div', null, center);
  dmgRing.id = 'ar-dmgring';
  const dmgSectors = [];
  for (let i = 0; i < 8; i++) {
    const s = el('div', 'ar-dmg-sector', dmgRing);
    s.style.transform = 'rotate(' + i * 45 + 'deg)';
    dmgSectors.push(s);
  }

  const lockWrap = el('div', null, center);
  lockWrap.id = 'ar-lock';
  lockWrap.innerHTML =
    '<svg viewBox="0 0 72 72" width="72" height="72">' +
    '<circle class="ar-lock-track" cx="36" cy="36" r="' + LOCK_RADIUS + '"/>' +
    '<circle class="ar-lock-ring" cx="36" cy="36" r="' + LOCK_RADIUS + '"/>' +
    '</svg><div id="ar-lock-label">LOCKING</div>';
  const lockRing = lockWrap.querySelector('.ar-lock-ring');
  const lockLabel = lockWrap.querySelector('#ar-lock-label');
  lockRing.style.strokeDasharray = LOCK_CIRC.toFixed(1);
  lockRing.style.strokeDashoffset = LOCK_CIRC.toFixed(1);

  const cross = el('div', null, center);
  cross.id = 'ar-crosshair';
  el('div', 'ar-ch-dot', cross);
  el('div', 'ar-ch-tick ar-ch-t', cross);
  el('div', 'ar-ch-tick ar-ch-b', cross);
  el('div', 'ar-ch-tick ar-ch-l', cross);
  el('div', 'ar-ch-tick ar-ch-r', cross);

  const hitmark = el('div', null, center);
  hitmark.id = 'ar-hitmark';
  for (let i = 0; i < 4; i++) el('div', 'ar-hm-tick ar-hm-' + i, hitmark);

  const speedBox = el('div', null, center);
  speedBox.id = 'ar-speed';
  const speedNum = el('span', 'ar-speed-num', speedBox);
  speedNum.textContent = '0';
  const speedUnit = el('span', 'ar-speed-unit', speedBox);
  speedUnit.textContent = 'u/s';
  const speedBoost = el('span', 'ar-speed-boost', speedBox);
  speedBoost.textContent = 'BOOST';

  /* ---------------- vitals (bottom-left) ---------------- */

  const vitals = el('div', null, root);
  vitals.id = 'ar-vitals';

  const hullRow = el('div', 'ar-vrow', vitals);
  el('label', null, hullRow).textContent = 'HULL';
  const hullBar = el('div', 'ar-bar', hullRow);
  const hullFill = el('div', null, hullBar);
  hullFill.id = 'ar-hull-fill';
  const hullNum = el('span', 'ar-vnum', hullRow);
  hullNum.textContent = '—';

  const shieldRow = el('div', 'ar-vrow', vitals);
  el('label', null, shieldRow).textContent = 'SHLD';
  const shieldBar = el('div', 'ar-bar', shieldRow);
  const shieldFill = el('div', null, shieldBar);
  shieldFill.id = 'ar-shield-fill';
  shieldFill.style.width = '0%';
  const shieldNum = el('span', 'ar-vnum', shieldRow);
  shieldNum.textContent = '0';

  const energyRow = el('div', 'ar-vrow', vitals);
  el('label', null, energyRow).textContent = 'BOOST';
  const energyBar = el('div', 'ar-bar', energyRow);
  const energyFill = el('div', null, energyBar);
  energyFill.id = 'ar-energy-fill';
  el('span', 'ar-vnum', energyRow).textContent = '';

  /* ---------------- weapon (bottom-right) ---------------- */

  const weaponBox = el('div', null, root);
  weaponBox.id = 'ar-weapon';
  const weaponName = el('div', null, weaponBox);
  weaponName.id = 'ar-weapon-name';
  weaponName.textContent = 'PULSE LASER';
  const weaponAmmoRow = el('div', 'ar-weapon-ammo-row', weaponBox);
  el('span', 'ar-weapon-ammo-label', weaponAmmoRow).textContent = 'AMMO';
  const weaponAmmo = el('span', null, weaponAmmoRow);
  weaponAmmo.id = 'ar-weapon-ammo';
  weaponAmmo.textContent = '∞';

  /* ---------------- radar (bottom-center) ---------------- */

  const radarWrap = el('div', null, root);
  radarWrap.id = 'ar-radar-wrap';
  const radar = el('canvas', null, radarWrap);
  radar.id = 'ar-radar';
  el('div', 'ar-radar-label', radarWrap).textContent = 'SCOPE · 600u';

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  radar.width = radar.height = RADAR_SIZE * dpr;
  radar.style.width = radar.style.height = RADAR_SIZE + 'px';
  const rctx = radar.getContext('2d');
  rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const radarBg = buildRadarBackground(dpr);
  const RADAR_R = RADAR_SIZE / 2 - 8;
  const RADAR_C = RADAR_SIZE / 2;

  /* ---------------- mini leaderboard (top-right) ---------------- */

  const mini = el('div', null, root);
  mini.id = 'ar-mini';
  const miniTitle = el('div', 'ar-mini-title', mini);
  miniTitle.textContent = 'FIRST TO 10';
  const miniRows = [];
  for (let i = 0; i < MINI_ROWS; i++) {
    const row = el('div', 'ar-mini-row', mini);
    row.style.display = 'none';
    const rank = el('span', 'ar-mini-rank', row);
    const name = el('span', 'ar-mini-name', row);
    const kills = el('span', 'ar-mini-kills', row);
    miniRows.push({ row, rank, name, kills, last: '' });
  }

  /* ---------------- match timer (top-center) ---------------- */

  const matchT = el('div', null, root);
  matchT.id = 'ar-matchtimer';
  matchT.style.display = 'none';
  let matchLast = '';

  /* ---------------- power-up window countdown (top-center) ---------------- */

  const powerT = el('div', null, root);
  powerT.id = 'ar-power';
  powerT.style.display = 'none';
  let powerLast = '';

  /* ---------------- buff chips (bottom-center) ---------------- */

  const buffWrap = el('div', null, root);
  buffWrap.id = 'ar-buffs';
  const buffChips = [];
  for (let i = 0; i < 3; i++) {
    const chip = el('div', 'ar-buff-chip', buffWrap);
    buffChips.push({ chip, last: '' });
  }

  /* ---------------- killfeed (top-right) ---------------- */

  const feed = el('div', null, root);
  feed.id = 'ar-killfeed';

  /* ---------------- announce / boundary / protect (top-center) ---------------- */

  const ann = el('div', null, root);
  ann.id = 'ar-announce';
  const annMain = el('div', null, ann);
  annMain.id = 'ar-announce-main';
  const annSub = el('div', null, ann);
  annSub.id = 'ar-announce-sub';
  let annTimer = null;

  const bWarn = el('div', null, root);
  bWarn.id = 'ar-boundary';
  const bTitle = el('div', 'ar-bw-title', bWarn);
  bTitle.textContent = '⚠ LEAVING COMBAT ZONE ⚠';
  const bSub = el('div', 'ar-bw-sub', bWarn);
  bSub.textContent = 'TURN BACK';

  const protectChip = el('div', null, root);
  protectChip.id = 'ar-protect';
  el('span', 'ar-protect-icon', protectChip).textContent = '◈';
  const protectText = el('span', null, protectChip);
  protectText.textContent = 'SPAWN PROTECTION';

  /* ---------------- nametags (pooled) ---------------- */

  const tagLayer = el('div', null, root);
  tagLayer.id = 'ar-tags';
  const tagPool = [];
  for (let i = 0; i < TAG_POOL_SIZE; i++) {
    const t = el('div', 'ar-tag', tagLayer);
    const name = el('div', 'ar-tag-name', t);
    const bar = el('div', 'ar-tag-bar', t);
    const fill = el('div', 'ar-tag-fill', bar);
    const dist = el('div', 'ar-tag-dist', t);
    t.style.display = 'none';
    tagPool.push({ root: t, name, fill, dist, shown: false, lastName: '', lastHp: -1, lastDist: '' });
  }

  /* ---------------- edge arrows (pooled) ---------------- */

  const arrowLayer = el('div', null, root);
  arrowLayer.id = 'ar-edges';
  const arrowPool = [];
  for (let i = 0; i < ARROW_POOL_SIZE; i++) {
    const a = el('div', 'ar-edge', arrowLayer);
    el('div', 'ar-edge-glyph', a);
    a.style.display = 'none';
    arrowPool.push({ root: a, shown: false, hostile: false });
  }

  /* ---------------- toasts (pooled, bottom-center) ----------------
     Parented to document.body (NOT root/container) so exit-reason toasts
     like "ARENA FULL" stay visible after hud.hide() and after the
     arena-mode body class is removed on the way back to the hangar. */

  const toastWrap = el('div', null, document.body);
  toastWrap.id = 'ar-toasts';
  const toastPool = [];
  for (let i = 0; i < TOAST_POOL_SIZE; i++) {
    toastPool.push({ node: el('div', 'ar-toast', toastWrap), timer: null });
  }
  let toastIdx = 0;

  /* ---------------- scoreboard ---------------- */

  const sb = el('div', null, root);
  sb.id = 'ar-scoreboard';
  const sbBox = el('div', 'ar-sb-box', sb);
  el('div', 'ar-sb-title', sbBox).textContent = 'COMBAT ZONE — FREE FOR ALL';
  const sbHead = el('div', 'ar-sb-row ar-sb-head', sbBox);
  el('span', 'ar-sb-name', sbHead).textContent = 'PILOT';
  el('span', 'ar-sb-ship', sbHead).textContent = 'SHIP';
  el('span', 'ar-sb-k', sbHead).textContent = 'K';
  el('span', 'ar-sb-d', sbHead).textContent = 'D';
  el('span', 'ar-sb-score', sbHead).textContent = 'SCORE';
  const sbRows = [];
  for (let i = 0; i < SB_ROW_POOL_SIZE; i++) {
    const row = el('div', 'ar-sb-row', sbBox);
    const r = {
      root: row,
      name: el('span', 'ar-sb-name', row),
      ship: el('span', 'ar-sb-ship', row),
      k: el('span', 'ar-sb-k', row),
      d: el('span', 'ar-sb-d', row),
      score: el('span', 'ar-sb-score', row),
      shown: false
    };
    row.style.display = 'none';
    sbRows.push(r);
  }

  /* ---------------- death screen ---------------- */

  const death = el('div', null, root);
  death.id = 'ar-death';
  const deathTitle = el('div', 'ar-death-title', death);
  deathTitle.textContent = 'YOU WERE DESTROYED';
  const deathBy = el('div', null, death);
  deathBy.id = 'ar-death-by';
  const deathCount = el('div', null, death);
  deathCount.id = 'ar-death-count';

  /* ---------------- pause menu ---------------- */

  const pause = el('div', null, root);
  pause.id = 'ar-pause';
  const pauseBox = el('div', 'ar-pause-box', pause);
  el('div', 'ar-pause-title', pauseBox).textContent = 'PAUSED';

  const resumeBtn = el('button', 'ar-btn ar-btn-primary', pauseBox);
  resumeBtn.id = 'ar-btn-resume';
  resumeBtn.textContent = 'RESUME';

  const sensOpt = el('div', 'ar-opt', pauseBox);
  const sensLabel = el('div', 'ar-opt-label', sensOpt);
  el('span', null, sensLabel).textContent = 'MOUSE SENSITIVITY';
  const sensVal = el('span', null, sensLabel);
  sensVal.id = 'ar-sens-val';
  const sensSlider = el('input', null, sensOpt);
  sensSlider.id = 'ar-sens';
  sensSlider.type = 'range';
  sensSlider.min = '0.5';
  sensSlider.max = '2';
  sensSlider.step = '0.05';

  const invyOpt = el('label', 'ar-check', pauseBox);
  const invertChk = el('input', null, invyOpt);
  invertChk.id = 'ar-invy';
  invertChk.type = 'checkbox';
  el('span', null, invyOpt).textContent = 'INVERT Y-AXIS';

  const viewBtn = el('button', 'ar-btn', pauseBox);
  viewBtn.id = 'ar-btn-view';
  viewBtn.textContent = 'TOGGLE VIEW (V)';

  const exitBtn = el('button', 'ar-btn ar-btn-danger', pauseBox);
  exitBtn.id = 'ar-btn-exit';
  exitBtn.textContent = 'RETURN TO HANGAR';

  el('div', 'ar-pause-hint', pauseBox).textContent =
    'ESC RESUME · TAB SCOREBOARD · V VIEW · SHIFT BOOST · R FLIP 180° · M MUTE';

  let pauseHandlers = {};
  function syncPauseInputs() {
    const s = clamp(parseFloat(lsGet('arena-sens', '1')) || 1, 0.5, 2);
    sensSlider.value = String(s);
    sensVal.textContent = s.toFixed(2) + '×';
    invertChk.checked = lsGet('arena-invy', '0') === '1';
  }
  syncPauseInputs();

  resumeBtn.addEventListener('click', () => {
    if (pauseHandlers.onResume) pauseHandlers.onResume();
  });
  viewBtn.addEventListener('click', () => {
    if (pauseHandlers.onToggleView) pauseHandlers.onToggleView();
  });
  exitBtn.addEventListener('click', () => {
    if (pauseHandlers.onExit) pauseHandlers.onExit();
  });
  sensSlider.addEventListener('input', () => {
    const v = clamp(parseFloat(sensSlider.value) || 1, 0.5, 2);
    sensVal.textContent = v.toFixed(2) + '×';
    lsSet('arena-sens', String(v));
    if (pauseHandlers.onSensitivity) pauseHandlers.onSensitivity(v);
  });
  invertChk.addEventListener('change', () => {
    lsSet('arena-invy', invertChk.checked ? '1' : '0');
  });

  /* ---------------- per-frame state caches ---------------- */

  let lastHullPct = -1, lastHullNum = -1, hullState = '', lowOn = false;
  let lastShPct = -1, lastShNum = -1, lastEnPct = -1;
  let lastSpd = -1, lastBoost = false;
  let lastGap = -1;
  let lockShown = false, lastLockT = -1, lastLocked = false;
  let bShown = false, bLastTxt = '';
  let pShown = false, pLastTxt = '';
  let deathShown = false, deathLastBy = null, deathLastCount = -1;

  /* ---------------- the hud object ---------------- */

  const hud = {
    show() {
      root.style.display = '';
      vw = window.innerWidth;
      vh = window.innerHeight;
    },

    hide() {
      root.style.display = 'none';
    },

    setVitals(hp, maxHp, shield, energy01) {
      const frac = maxHp > 0 ? clamp(hp / maxHp, 0, 1) : 0;
      const pct = Math.round(frac * 1000) / 10;
      if (pct !== lastHullPct) {
        hullFill.style.width = pct + '%';
        lastHullPct = pct;
      }
      const hpN = Math.max(0, Math.round(hp));
      if (hpN !== lastHullNum) {
        hullNum.textContent = hpN;
        lastHullNum = hpN;
      }
      const state = frac < 0.25 ? 'ar-crit' : (frac < 0.5 ? 'ar-warn' : '');
      if (state !== hullState) {
        hullFill.classList.remove('ar-warn', 'ar-crit');
        if (state) hullFill.classList.add(state);
        hullState = state;
      }
      const shN = Math.max(0, Math.round(shield || 0));
      const shPct = Math.round(clamp(shN / 100, 0, 1) * 1000) / 10;
      if (shPct !== lastShPct) {
        shieldFill.style.width = shPct + '%';
        lastShPct = shPct;
      }
      if (shN !== lastShNum) {
        shieldNum.textContent = shN;
        lastShNum = shN;
      }
      const enPct = Math.round(clamp(energy01 || 0, 0, 1) * 1000) / 10;
      if (enPct !== lastEnPct) {
        energyFill.style.width = enPct + '%';
        lastEnPct = enPct;
      }
      const low = frac < 0.25;
      if (low !== lowOn) {
        vignette.classList.toggle('ar-low', low);
        lowOn = low;
      }
    },

    setWeapon(name, ammo, color) {
      weaponName.textContent = name;
      weaponAmmo.textContent = ammo === -1 ? '∞' : String(ammo);
      weaponAmmo.classList.toggle('ar-low', ammo !== -1 && ammo <= 5);
      if (color) weaponBox.style.setProperty('--ar-wcol', color);
    },

    setSpeed(uPerSec, boosting) {
      const v = Math.round(uPerSec);
      if (v !== lastSpd) {
        speedNum.textContent = v;
        lastSpd = v;
      }
      const b = !!boosting;
      if (b !== lastBoost) {
        speedBox.classList.toggle('ar-boost', b);
        lastBoost = b;
      }
    },

    hitmarker(kill) {
      hitmark.classList.toggle('ar-kill', !!kill);
      restartAnim(hitmark, 'ar-on');
    },

    damageFrom(bearingRad) {
      const idx = ((Math.round(bearingRad / (Math.PI / 4)) % 8) + 8) % 8;
      restartAnim(dmgSectors[idx], 'ar-on');
      restartAnim(dmgFlash, 'ar-on');
    },

    killfeed(killerName, victimName, weaponName_, killerIsMe, victimIsMe) {
      while (feed.children.length >= KILLFEED_MAX) {
        const old = feed.firstChild;
        if (old._t) clearTimeout(old._t);
        feed.removeChild(old);
      }
      const row = el('div', 'ar-kf-row', feed);
      if (killerIsMe) row.classList.add('ar-kf-mine');
      if (victimIsMe) row.classList.add('ar-kf-death');
      el('span', 'ar-kf-name ar-kf-killer', row).textContent = killerName;
      el('span', 'ar-kf-wpn', row).textContent = '⚔ ' + weaponName_ + ' ⚔';
      el('span', 'ar-kf-name ar-kf-victim', row).textContent = victimName;
      row._t = setTimeout(() => {
        row.classList.add('ar-kf-out');
        row._t = setTimeout(() => {
          if (row.parentNode) feed.removeChild(row);
        }, 450);
      }, KILLFEED_TTL_MS);
    },

    announce(main, sub = '', ms = 1800) {
      annMain.textContent = main;
      annSub.textContent = sub || '';
      ann.classList.add('ar-on');
      annMain.style.animation = 'none';
      void annMain.offsetWidth;
      annMain.style.animation = '';
      if (annTimer) clearTimeout(annTimer);
      annTimer = setTimeout(() => ann.classList.remove('ar-on'), ms);
    },

    lockProgress(t01OrNull, locked) {
      const on = !!locked || (t01OrNull !== null && t01OrNull !== undefined);
      if (on !== lockShown) {
        lockWrap.classList.toggle('ar-on', on);
        lockShown = on;
      }
      if (!on) {
        lastLockT = -1;
        return;
      }
      const t = locked ? 1 : clamp(t01OrNull, 0, 1);
      const q = Math.round(t * 200) / 200;
      if (q !== lastLockT) {
        lockRing.style.strokeDashoffset = (LOCK_CIRC * (1 - q)).toFixed(1);
        lastLockT = q;
      }
      const lk = !!locked;
      if (lk !== lastLocked) {
        lockWrap.classList.toggle('ar-locked', lk);
        lockLabel.textContent = lk ? 'LOCKED' : 'LOCKING';
        lastLocked = lk;
      }
    },

    // contacts arrive already in ship-local space (rel), so the inverse-quat
    // helper isn't needed here — kept in the signature per the module API.
    updateRadar(meQuatInvFn, contacts) {
      rctx.clearRect(0, 0, RADAR_SIZE, RADAR_SIZE);
      rctx.drawImage(radarBg, 0, 0, RADAR_SIZE, RADAR_SIZE);
      if (!contacts) return;
      for (let i = 0; i < contacts.length; i++) {
        const c = contacts[i];
        const rel = c.rel;
        if (!rel) continue;
        // ship forward = -Z → forward is "up" on the disc
        let px = (rel.x / RADAR_RANGE) * RADAR_R;
        let pz = (rel.z / RADAR_RANGE) * RADAR_R;
        const d = Math.sqrt(px * px + pz * pz);
        let alpha = 1;
        if (d > RADAR_R) {
          const s = RADAR_R / d;
          px *= s;
          pz *= s;
          alpha = 0.4;
        }
        const fx = RADAR_C + px;
        const fy = RADAR_C + pz;
        const ty = clamp((-rel.y / RADAR_RANGE) * RADAR_R, -RADAR_R * 0.6, RADAR_R * 0.6);
        const color = c.droid ? '#ff9f0a' : (c.hostile ? '#ff453a' : '#6fe3ff');
        rctx.globalAlpha = alpha;
        rctx.fillStyle = color;
        rctx.strokeStyle = color;
        if (Math.abs(ty) > 1.5) {
          rctx.lineWidth = 1;
          rctx.beginPath();
          rctx.moveTo(fx, fy);
          rctx.lineTo(fx, fy + ty);
          rctx.stroke();
          rctx.fillRect(fx - 2, fy - 1, 4, 2);
          rctx.beginPath();
          rctx.arc(fx, fy + ty, 2.6, 0, TAU);
          rctx.fill();
        } else {
          rctx.beginPath();
          rctx.arc(fx, fy, 2.6, 0, TAU);
          rctx.fill();
        }
      }
      rctx.globalAlpha = 1;
    },

    setTags(tags) {
      for (let i = 0; i < TAG_POOL_SIZE; i++) {
        const node = tagPool[i];
        const tag = tags && i < tags.length ? tags[i] : null;
        if (!tag || !tag.visible) {
          if (node.shown) {
            node.root.style.display = 'none';
            node.shown = false;
          }
          continue;
        }
        if (!node.shown) {
          node.root.style.display = '';
          node.shown = true;
        }
        node.root.style.transform =
          'translate(' + Math.round(tag.x) + 'px,' + Math.round(tag.y) + 'px)';
        if (tag.name !== node.lastName) {
          node.name.textContent = tag.name;
          node.lastName = tag.name;
        }
        const hpPct = Math.round(clamp(tag.hpFrac || 0, 0, 1) * 100);
        if (hpPct !== node.lastHp) {
          node.fill.style.width = hpPct + '%';
          node.fill.classList.toggle('ar-low', hpPct < 35);
          node.lastHp = hpPct;
        }
        const distTxt = Math.round((tag.dist || 0) / 10) * 10 + 'u';
        if (distTxt !== node.lastDist) {
          node.dist.textContent = distTxt;
          node.lastDist = distTxt;
        }
      }
    },

    setEdgeIndicators(arrows) {
      const rx = vw / 2 - EDGE_MARGIN;
      const ry = vh / 2 - EDGE_MARGIN;
      for (let i = 0; i < ARROW_POOL_SIZE; i++) {
        const node = arrowPool[i];
        const a = arrows && i < arrows.length ? arrows[i] : null;
        if (!a || !a.visible) {
          if (node.shown) {
            node.root.style.display = 'none';
            node.shown = false;
          }
          continue;
        }
        if (!node.shown) {
          node.root.style.display = '';
          node.shown = true;
        }
        // angle 0 = up (top of screen), clockwise positive
        const x = vw / 2 + Math.sin(a.angleRad) * rx;
        const y = vh / 2 - Math.cos(a.angleRad) * ry;
        node.root.style.transform =
          'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) rotate(' +
          a.angleRad.toFixed(3) + 'rad)';
        const hostile = !!a.hostile;
        if (hostile !== node.hostile) {
          node.root.classList.toggle('ar-hostile', hostile);
          node.hostile = hostile;
        }
      }
    },

    scoreboard(visible, rows) {
      sb.classList.toggle('ar-on', !!visible);
      if (!visible || !rows) return;
      for (let i = 0; i < SB_ROW_POOL_SIZE; i++) {
        const r = sbRows[i];
        const data = i < rows.length ? rows[i] : null;
        if (!data) {
          if (r.shown) {
            r.root.style.display = 'none';
            r.shown = false;
          }
          continue;
        }
        if (!r.shown) {
          r.root.style.display = '';
          r.shown = true;
        }
        r.root.classList.toggle('ar-sb-me', !!data.me);
        r.root.classList.toggle('ar-sb-droid', !!data.droid);
        r.name.textContent = data.name;
        const def = typeof GameData !== 'undefined' && GameData.SHIPS && GameData.SHIPS[data.ship];
        r.ship.textContent = def ? def.name : String(data.ship || '').toUpperCase();
        r.k.textContent = data.kills;
        r.d.textContent = data.deaths;
        r.score.textContent = data.score;
      }
    },

    deathScreen(byName, secondsLeft) {
      const on = byName !== null && byName !== undefined;
      if (on !== deathShown) {
        death.classList.toggle('ar-on', on);
        deathShown = on;
        if (on) {
          deathTitle.style.animation = 'none';
          void deathTitle.offsetWidth;
          deathTitle.style.animation = '';
        } else {
          deathLastBy = null;
          deathLastCount = -1;
        }
      }
      if (!on) return;
      if (byName !== deathLastBy) {
        deathBy.textContent = 'DESTROYED BY ' + String(byName).toUpperCase();
        deathLastBy = byName;
      }
      const c = Math.max(0, Math.ceil(secondsLeft || 0));
      if (c !== deathLastCount) {
        deathCount.textContent = c > 0 ? 'RESPAWN IN ' + c : 'RESPAWNING…';
        deathLastCount = c;
      }
    },

    boundaryWarn(visible, secondsToTurn) {
      const on = !!visible;
      if (on !== bShown) {
        bWarn.classList.toggle('ar-on', on);
        bShown = on;
        if (!on) bLastTxt = '';
      }
      if (!on) return;
      const txt =
        typeof secondsToTurn === 'number' && isFinite(secondsToTurn)
          ? 'TURN BACK — ' + Math.max(0, Math.ceil(secondsToTurn)) + 's'
          : 'TURN BACK';
      if (txt !== bLastTxt) {
        bSub.textContent = txt;
        bLastTxt = txt;
      }
    },

    protect(msLeft) {
      const on = msLeft > 0;
      if (on !== pShown) {
        protectChip.classList.toggle('ar-on', on);
        pShown = on;
        if (!on) pLastTxt = '';
      }
      if (!on) return;
      const txt = 'SPAWN PROTECTION ' + (Math.ceil(msLeft / 100) / 10).toFixed(1) + 's';
      if (txt !== pLastTxt) {
        protectText.textContent = txt;
        pLastTxt = txt;
      }
    },

    pauseMenu(visible, opts) {
      if (opts) pauseHandlers = opts;
      pause.classList.toggle('ar-on', !!visible);
      if (visible) syncPauseInputs();
    },

    // persistent mini leaderboard, top-right — rows: [{name, kills, me, droid}] sorted desc
    miniBoard(rows, killTarget) {
      const title = 'FIRST TO ' + (killTarget || 10);
      if (miniTitle.textContent !== title) miniTitle.textContent = title;
      for (let i = 0; i < MINI_ROWS; i++) {
        const m = miniRows[i];
        const r = rows[i];
        if (!r) {
          if (m.last !== '') { m.row.style.display = 'none'; m.last = ''; }
          continue;
        }
        const sig = i + '|' + r.name + '|' + r.kills + '|' + (r.me ? 1 : 0) + '|' + (r.droid ? 1 : 0);
        if (sig === m.last) continue;
        m.last = sig;
        m.row.style.display = 'flex';
        m.row.classList.toggle('ar-me', !!r.me);
        m.row.classList.toggle('ar-droid', !!r.droid);
        m.rank.textContent = (i + 1) + '.';
        m.name.textContent = r.name;
        m.kills.textContent = r.kills;
      }
    },

    // match clock: "⏱ 7:42 · FIRST TO 10"; red pulse under a minute; hide=true conceals it
    matchTimer(msLeft, killTarget, hide) {
      if (hide) {
        if (matchLast !== 'hidden') { matchT.style.display = 'none'; matchLast = 'hidden'; }
        return;
      }
      const s = Math.max(0, Math.ceil(msLeft / 1000));
      const txt = '⏱ ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (txt === matchLast) return;
      matchLast = txt;
      matchT.style.display = 'block';
      matchT.textContent = txt;
      matchT.classList.toggle('ar-low', s <= 60);
    },

    // arena-wide power-up window: countdown to the next one, or the active one
    powerTimer(text, color, active) {
      if (!text) {
        if (powerLast !== '') { powerT.style.display = 'none'; powerLast = ''; }
        return;
      }
      const sig = text + '|' + (color || '') + (active ? 1 : 0);
      if (sig === powerLast) return;
      powerLast = sig;
      powerT.style.display = 'block';
      powerT.textContent = text;
      powerT.style.color = active ? (color || '') : '';
      powerT.classList.toggle('ar-active', !!active);
    },

    // active power-up chips — list: [{name, color, secs}]
    buffs(list) {
      for (let i = 0; i < buffChips.length; i++) {
        const b = buffChips[i];
        const it = list[i];
        if (!it) {
          if (b.last !== '') { b.chip.style.display = 'none'; b.last = ''; }
          continue;
        }
        const sig = it.name + '|' + it.secs;
        if (sig === b.last) continue;
        b.last = sig;
        b.chip.style.display = 'block';
        b.chip.style.color = it.color;
        b.chip.textContent = '✦ ' + it.name + ' ' + it.secs + 's';
      }
    },

    toast(msg) {
      const t = toastPool[toastIdx];
      toastIdx = (toastIdx + 1) % TOAST_POOL_SIZE;
      if (t.timer) clearTimeout(t.timer);
      t.node.textContent = msg;
      toastWrap.appendChild(t.node); // move to the head of the stack
      t.node.classList.remove('ar-on', 'ar-out');
      void t.node.offsetWidth;
      t.node.classList.add('ar-on');
      t.timer = setTimeout(() => {
        t.node.classList.add('ar-out');
        t.timer = setTimeout(() => {
          t.node.classList.remove('ar-on', 'ar-out');
          t.timer = null;
        }, 400);
      }, 2200);
    },

    crosshair(spread01) {
      const gap = Math.round((7 + clamp(spread01 || 0, 0, 1) * 16) * 2) / 2;
      if (gap !== lastGap) {
        cross.style.setProperty('--ar-gap', gap + 'px');
        lastGap = gap;
      }
    },

    // reticle goes hot (red) when an enemy sits near the crosshair
    crosshairHot(on) {
      cross.classList.toggle('ar-hot', !!on);
    }
  };

  hud.crosshair(0);
  return hud;
}
