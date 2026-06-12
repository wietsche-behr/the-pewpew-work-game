/* ============================================================
   THE PEWPEW WORK GAME — procedural ship art
   Original Star-Wars-inspired vector starfighters, rendered once
   into offscreen sprite canvases (glow baked in) for fast drawing.
   All ships are drawn facing UP in a unit space of roughly [-1,1].
   ============================================================ */
const Art = (() => {

  const HULL_LIGHT = '#dde1ee';
  const HULL_MID = '#b9c0d4';
  const HULL_DARK = '#8d93a8';
  const HULL_LINE = '#5d6478';
  const REBEL_RED = '#c1273d';
  const TIE_PANEL = '#2e3852';
  const TIE_PANEL_LINE = '#5e6c91';
  const TIE_HULL = '#828ca6';
  const GLASS = '#1d2740';

  // engine flame anchor points per ship, in unit coords (y+ = rear)
  const ENGINES = {
    xwing: [[-0.28, 0.40], [0.28, 0.40], [-0.52, 0.62], [0.52, 0.62]],
    tiefighter: [[-0.11, 0.30], [0.11, 0.30]],
    ywing: [[-0.55, 0.97], [0.55, 0.97]],
    awing: [[-0.30, 0.86], [0.30, 0.86]],
    tieinterceptor: [[-0.10, 0.28], [0.10, 0.28]],
    n1: [[-0.34, 0.40], [0.34, 0.40]],
    bwing: [[-0.13, 0.94], [0.13, 0.94]],
    tieadvanced: [[-0.10, 0.52], [0.10, 0.52]],
    falcon: [[-0.42, 0.84], [-0.21, 0.87], [0, 0.88], [0.21, 0.87], [0.42, 0.84]],
    eta2: [[-0.52, 0.55], [0.52, 0.55]],
    tiedefender: [[-0.10, 0.30], [0.10, 0.30]],
    firespray: [[-0.30, 0.82], [-0.10, 0.85], [0.10, 0.85], [0.30, 0.82]]
  };

  function poly(ctx, pts, fill, line) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (line) { ctx.strokeStyle = line; ctx.lineWidth = 0.035; ctx.stroke(); }
  }
  const mirror = (pts) => pts.map(p => [-p[0], p[1]]);

  function circle(ctx, x, y, r, fill, line) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (line) { ctx.strokeStyle = line; ctx.lineWidth = 0.035; ctx.stroke(); }
  }

  /* -------- individual ships (unit space, facing up) -------- */

  function drawXwing(ctx) {
    // lower S-foils (behind)
    const wingLo = [[-0.10, 0.20], [-0.99, 0.50], [-0.99, 0.64], [-0.08, 0.36]];
    poly(ctx, wingLo, HULL_MID, HULL_LINE);
    poly(ctx, mirror(wingLo), HULL_MID, HULL_LINE);
    // upper S-foils
    const wingUp = [[-0.10, 0.04], [-0.99, -0.34], [-0.99, -0.20], [-0.08, 0.20]];
    poly(ctx, wingUp, HULL_LIGHT, HULL_LINE);
    poly(ctx, mirror(wingUp), HULL_LIGHT, HULL_LINE);
    // red squadron stripes
    poly(ctx, [[-0.88, -0.31], [-0.66, -0.225], [-0.66, -0.16], [-0.88, -0.245]], REBEL_RED);
    poly(ctx, [[0.88, -0.31], [0.66, -0.225], [0.66, -0.16], [0.88, -0.245]], REBEL_RED);
    poly(ctx, [[-0.88, 0.535], [-0.66, 0.465], [-0.66, 0.53], [-0.88, 0.60]], REBEL_RED);
    poly(ctx, [[0.88, 0.535], [0.66, 0.465], [0.66, 0.53], [0.88, 0.60]], REBEL_RED);
    // wingtip cannons
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.985, -0.62, 0.035, 0.34);
    ctx.fillRect(0.950, -0.62, 0.035, 0.34);
    ctx.fillRect(-0.985, 0.28, 0.035, 0.34);
    ctx.fillRect(0.950, 0.28, 0.035, 0.34);
    // engines (wing roots)
    circle(ctx, -0.28, 0.30, 0.10, HULL_DARK, HULL_LINE);
    circle(ctx, 0.28, 0.30, 0.10, HULL_DARK, HULL_LINE);
    circle(ctx, -0.52, 0.55, 0.085, HULL_DARK, HULL_LINE);
    circle(ctx, 0.52, 0.55, 0.085, HULL_DARK, HULL_LINE);
    // fuselage — long nose
    poly(ctx, [[-0.085, 0.55], [-0.085, -0.2], [-0.045, -1.04], [0.045, -1.04], [0.085, -0.2], [0.085, 0.55]], HULL_LIGHT, HULL_LINE);
    poly(ctx, [[-0.045, -1.04], [0.045, -1.04], [0.03, -0.75], [-0.03, -0.75]], HULL_DARK);
    // canopy
    poly(ctx, [[-0.06, -0.18], [0.06, -0.18], [0.05, 0.10], [-0.05, 0.10]], GLASS, HULL_LINE);
    ctx.strokeStyle = '#6fa9ff'; ctx.lineWidth = 0.02;
    ctx.beginPath(); ctx.moveTo(-0.04, -0.12); ctx.lineTo(0.04, -0.12); ctx.stroke();
    // astromech droid
    circle(ctx, 0, 0.24, 0.065, '#ff9f0a', HULL_LINE);
    circle(ctx, 0, 0.225, 0.025, '#2b3550');
  }

  function drawTiePanel(ctx, side, pts) {
    poly(ctx, side < 0 ? pts : mirror(pts), TIE_PANEL, TIE_PANEL_LINE);
  }

  function drawTieFighter(ctx) {
    // hex solar panels
    const panel = [[-1.0, -0.74], [-0.80, -0.92], [-0.62, -0.92], [-0.62, 0.92], [-0.80, 0.92], [-1.0, 0.74]];
    drawTiePanel(ctx, -1, panel);
    drawTiePanel(ctx, 1, panel);
    // panel center spars
    ctx.strokeStyle = TIE_PANEL_LINE; ctx.lineWidth = 0.025;
    [-0.81, 0.81].forEach(x => {
      ctx.beginPath(); ctx.moveTo(x, -0.88); ctx.lineTo(x, 0.88); ctx.stroke();
    });
    // pylons
    poly(ctx, [[-0.62, -0.06], [-0.30, -0.05], [-0.30, 0.05], [-0.62, 0.06]], TIE_HULL, HULL_LINE);
    poly(ctx, [[0.62, -0.06], [0.30, -0.05], [0.30, 0.05], [0.62, 0.06]], TIE_HULL, HULL_LINE);
    // ball cockpit
    circle(ctx, 0, 0, 0.34, TIE_HULL, HULL_LINE);
    circle(ctx, 0, -0.06, 0.17, GLASS, TIE_PANEL_LINE);
    // viewport spokes
    ctx.strokeStyle = TIE_PANEL_LINE; ctx.lineWidth = 0.02;
    for (let a = 0; a < 8; a++) {
      const ang = a * Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * 0.06, -0.06 + Math.sin(ang) * 0.06);
      ctx.lineTo(Math.cos(ang) * 0.17, -0.06 + Math.sin(ang) * 0.17);
      ctx.stroke();
    }
  }

  function drawAwing(ctx) {
    // wedge body
    poly(ctx, [[0, -1.0], [-0.62, 0.55], [-0.46, 0.78], [0.46, 0.78], [0.62, 0.55]], '#b03346', '#6e1f2c');
    // center hull stripe
    poly(ctx, [[0, -0.92], [-0.13, 0.62], [0.13, 0.62]], HULL_LIGHT, HULL_LINE);
    // engine pods
    poly(ctx, [[-0.40, 0.50], [-0.20, 0.50], [-0.20, 0.88], [-0.40, 0.88]], HULL_DARK, HULL_LINE);
    poly(ctx, [[0.40, 0.50], [0.20, 0.50], [0.20, 0.88], [0.40, 0.88]], HULL_DARK, HULL_LINE);
    // stabilizer fins
    poly(ctx, [[-0.50, 0.52], [-0.62, 0.86], [-0.46, 0.80]], '#b03346', '#6e1f2c');
    poly(ctx, [[0.50, 0.52], [0.62, 0.86], [0.46, 0.80]], '#b03346', '#6e1f2c');
    // canopy
    poly(ctx, [[-0.07, -0.30], [0.07, -0.30], [0.09, 0.10], [-0.09, 0.10]], GLASS, HULL_LINE);
    // wingtip guns
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.56, 0.20, 0.045, 0.28);
    ctx.fillRect(0.515, 0.20, 0.045, 0.28);
  }

  function drawTieInterceptor(ctx) {
    // dagger panels with forward points
    const panel = [[-0.55, -0.34], [-1.06, -0.62], [-0.84, -0.05], [-1.06, 0.62], [-0.55, 0.34]];
    drawTiePanel(ctx, -1, panel);
    drawTiePanel(ctx, 1, panel);
    ctx.strokeStyle = TIE_PANEL_LINE; ctx.lineWidth = 0.025;
    [-1, 1].forEach(s => {
      ctx.beginPath(); ctx.moveTo(s * 0.60, -0.30); ctx.lineTo(s * 0.95, -0.55); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.60, 0.30); ctx.lineTo(s * 0.95, 0.55); ctx.stroke();
    });
    // pylons
    poly(ctx, [[-0.58, -0.05], [-0.28, -0.045], [-0.28, 0.045], [-0.58, 0.05]], TIE_HULL, HULL_LINE);
    poly(ctx, [[0.58, -0.05], [0.28, -0.045], [0.28, 0.045], [0.58, 0.05]], TIE_HULL, HULL_LINE);
    // ball cockpit
    circle(ctx, 0, 0, 0.30, TIE_HULL, HULL_LINE);
    circle(ctx, 0, -0.05, 0.15, GLASS, TIE_PANEL_LINE);
    // wing cannons
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-1.075, -0.74, 0.04, 0.2);
    ctx.fillRect(1.035, -0.74, 0.04, 0.2);
  }

  function drawBwing(ctx) {
    // S-foils
    const foil = [[-0.08, -0.06], [-0.78, 0.06], [-0.78, 0.20], [-0.08, 0.14]];
    poly(ctx, foil, HULL_MID, HULL_LINE);
    poly(ctx, mirror(foil), HULL_MID, HULL_LINE);
    // foil tip cannons
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.80, -0.14, 0.05, 0.26);
    ctx.fillRect(0.75, -0.14, 0.05, 0.26);
    // main vertical blade
    poly(ctx, [[-0.10, 0.60], [-0.10, -0.70], [-0.05, -1.06], [0.05, -1.06], [0.10, -0.70], [0.10, 0.60]], HULL_LIGHT, HULL_LINE);
    // blade detail
    poly(ctx, [[-0.06, -0.95], [0.06, -0.95], [0.05, -0.55], [-0.05, -0.55]], HULL_DARK);
    poly(ctx, [[-0.14, -0.30], [0.14, -0.30], [0.12, -0.10], [-0.12, -0.10]], HULL_MID, HULL_LINE);
    // gyro cockpit pod
    circle(ctx, 0, 0.74, 0.27, TIE_HULL, HULL_LINE);
    circle(ctx, 0, 0.74, 0.20, HULL_MID, HULL_LINE);
    circle(ctx, 0, 0.68, 0.10, GLASS, HULL_LINE);
    // pod-to-blade joint
    poly(ctx, [[-0.08, 0.46], [0.08, 0.46], [0.06, 0.58], [-0.06, 0.58]], HULL_DARK);
  }

  function drawFalcon(ctx) {
    // saucer
    circle(ctx, 0, 0.10, 0.76, HULL_MID, HULL_LINE);
    // plating arcs
    ctx.strokeStyle = HULL_LINE; ctx.lineWidth = 0.022;
    [0.58, 0.40, 0.22].forEach(r => {
      ctx.beginPath(); ctx.arc(0, 0.10, r, Math.PI * 0.15, Math.PI * 1.6); ctx.stroke();
    });
    // mandibles
    poly(ctx, [[-0.36, -0.42], [-0.36, -1.04], [-0.15, -1.04], [-0.15, -0.50]], HULL_MID, HULL_LINE);
    poly(ctx, [[0.36, -0.42], [0.36, -1.04], [0.15, -1.04], [0.15, -0.50]], HULL_MID, HULL_LINE);
    // mandible tips
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.36, -1.04, 0.21, 0.07);
    ctx.fillRect(0.15, -1.04, 0.21, 0.07);
    // center notch shadow
    poly(ctx, [[-0.15, -0.50], [0.15, -0.50], [0.10, -0.10], [-0.10, -0.10]], '#a3aabf');
    // offset cockpit (starboard, like she should be)
    poly(ctx, [[0.34, -0.18], [0.62, -0.32], [0.70, -0.24], [0.46, -0.02]], HULL_MID, HULL_LINE);
    circle(ctx, 0.64, -0.27, 0.115, HULL_MID, HULL_LINE);
    circle(ctx, 0.64, -0.27, 0.065, GLASS, HULL_LINE);
    // radar dish
    circle(ctx, -0.20, -0.10, 0.105, HULL_LIGHT, HULL_LINE);
    circle(ctx, -0.20, -0.10, 0.035, HULL_DARK);
    // rear engine strip
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.46, 0.80, 0.92, 0.055);
    // hull greebles
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.08, 0.28, 0.16, 0.10);
    ctx.fillRect(0.22, 0.42, 0.12, 0.08);
    ctx.fillRect(-0.34, 0.40, 0.10, 0.08);
  }

  function drawTieDefender(ctx) {
    // bottom panel (the third wing, pointing aft)
    poly(ctx, [[-0.16, 0.42], [0, 1.04], [0.16, 0.42]], TIE_PANEL, TIE_PANEL_LINE);
    // side panels
    const panel = [[-0.55, -0.30], [-1.02, -0.52], [-1.02, 0.52], [-0.55, 0.30]];
    drawTiePanel(ctx, -1, panel);
    drawTiePanel(ctx, 1, panel);
    ctx.strokeStyle = TIE_PANEL_LINE; ctx.lineWidth = 0.025;
    [-1, 1].forEach(s => {
      ctx.beginPath(); ctx.moveTo(s * 0.78, -0.42); ctx.lineTo(s * 0.78, 0.42); ctx.stroke();
    });
    // pylons
    poly(ctx, [[-0.58, -0.05], [-0.28, -0.045], [-0.28, 0.045], [-0.58, 0.05]], TIE_HULL, HULL_LINE);
    poly(ctx, [[0.58, -0.05], [0.28, -0.045], [0.28, 0.045], [0.58, 0.05]], TIE_HULL, HULL_LINE);
    poly(ctx, [[-0.05, 0.28], [0.05, 0.28], [0.04, 0.52], [-0.04, 0.52]], TIE_HULL, HULL_LINE);
    // ball cockpit with regal trim
    circle(ctx, 0, 0, 0.31, TIE_HULL, HULL_LINE);
    circle(ctx, 0, 0, 0.31, null, '#b8a4ff');
    circle(ctx, 0, -0.05, 0.155, GLASS, TIE_PANEL_LINE);
    // chin cannons
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.10, -0.42, 0.05, 0.16);
    ctx.fillRect(0.05, -0.42, 0.05, 0.16);
  }

  function drawYwing(ctx) {
    // outrigger nacelles — long cylinders flanking the body
    for (const s of [-1, 1]) {
      poly(ctx, [[s * 0.46, -0.30], [s * 0.64, -0.30], [s * 0.64, 0.95], [s * 0.46, 0.95]], HULL_MID, HULL_LINE);
      // intake dome + red ring detail
      circle(ctx, s * 0.55, -0.32, 0.105, HULL_LIGHT, HULL_LINE);
      circle(ctx, s * 0.55, -0.32, 0.05, HULL_DARK);
      ctx.fillStyle = REBEL_RED;
      ctx.fillRect(s < 0 ? -0.64 : 0.46, 0.18, 0.18, 0.06);
      // nacelle tail cone
      poly(ctx, [[s * 0.48, 0.95], [s * 0.62, 0.95], [s * 0.55, 1.04]], HULL_DARK, HULL_LINE);
    }
    // rear crossbar joining the nacelles
    poly(ctx, [[-0.50, 0.30], [0.50, 0.30], [0.50, 0.42], [-0.50, 0.42]], HULL_DARK, HULL_LINE);
    // exposed central spar (the Y-wing flies stripped of its fairing)
    poly(ctx, [[-0.07, 0.55], [-0.07, -0.40], [0.07, -0.40], [0.07, 0.55]], HULL_MID, HULL_LINE);
    ctx.strokeStyle = HULL_LINE; ctx.lineWidth = 0.02;
    for (const yy of [-0.2, 0, 0.2]) {
      ctx.beginPath(); ctx.moveTo(-0.07, yy); ctx.lineTo(0.07, yy); ctx.stroke();
    }
    // bulbous cockpit pod up front
    poly(ctx, [[-0.16, -0.38], [-0.10, -0.96], [0.10, -0.96], [0.16, -0.38]], HULL_LIGHT, HULL_LINE);
    poly(ctx, [[-0.10, -0.96], [0.10, -0.96], [0.06, -1.04], [-0.06, -1.04]], HULL_DARK);
    poly(ctx, [[-0.07, -0.80], [0.07, -0.80], [0.06, -0.55], [-0.06, -0.55]], GLASS, HULL_LINE);
    // astromech behind the canopy
    circle(ctx, 0, -0.30, 0.07, '#4da6ff', HULL_LINE);
    circle(ctx, 0, -0.315, 0.027, '#1d2740');
  }

  function drawN1(ctx) {
    const CHROME = '#e8ecf5', NABOO_GOLD = '#ffd34d';
    // forward engine prongs
    for (const s of [-1, 1]) {
      poly(ctx, [[s * 0.27, -0.72], [s * 0.41, -0.72], [s * 0.41, 0.40], [s * 0.27, 0.40]], CHROME, HULL_LINE);
      poly(ctx, [[s * 0.27, -0.72], [s * 0.41, -0.72], [s * 0.34, -0.88]], NABOO_GOLD, HULL_LINE);   // gold prong tip
      ctx.fillStyle = NABOO_GOLD;
      ctx.fillRect(s < 0 ? -0.41 : 0.27, 0.28, 0.14, 0.05);
    }
    // main hull — sleek teardrop, gold spine
    poly(ctx, [[0, -1.02], [-0.20, -0.30], [-0.16, 0.40], [0.16, 0.40], [0.20, -0.30]], CHROME, HULL_LINE);
    poly(ctx, [[0, -0.95], [-0.05, -0.2], [0.05, -0.2]], NABOO_GOLD);
    // bubble canopy
    poly(ctx, [[-0.07, -0.16], [0.07, -0.16], [0.085, 0.12], [-0.085, 0.12]], GLASS, HULL_LINE);
    // astromech socket behind the canopy
    circle(ctx, 0, 0.26, 0.06, '#7fd4ff', HULL_LINE);
    // signature long tail spike
    poly(ctx, [[-0.05, 0.38], [0.05, 0.38], [0.015, 1.04], [-0.015, 1.04]], CHROME, HULL_LINE);
    circle(ctx, 0, 1.04, 0.03, NABOO_GOLD);
  }

  function drawTieAdvanced(ctx) {
    // bent wings — wide swept panels with the x1's pinched waist
    const panel = [[-0.40, -0.22], [-0.78, -0.58], [-1.04, -0.30], [-1.04, 0.30], [-0.78, 0.58], [-0.40, 0.22]];
    drawTiePanel(ctx, -1, panel);
    drawTiePanel(ctx, 1, panel);
    ctx.strokeStyle = TIE_PANEL_LINE; ctx.lineWidth = 0.025;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(s * 0.78, -0.54); ctx.lineTo(s * 0.78, 0.54); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s * 0.44, 0); ctx.lineTo(s * 1.0, 0); ctx.stroke();
    }
    // pylons
    poly(ctx, [[-0.46, -0.05], [-0.28, -0.045], [-0.28, 0.045], [-0.46, 0.05]], TIE_HULL, HULL_LINE);
    poly(ctx, [[0.46, -0.05], [0.28, -0.045], [0.28, 0.045], [0.46, 0.05]], TIE_HULL, HULL_LINE);
    // elongated rear hull — the x1 carries a hyperdrive
    poly(ctx, [[-0.14, 0.10], [0.14, 0.10], [0.10, 0.56], [-0.10, 0.56]], TIE_HULL, HULL_LINE);
    // ball cockpit
    circle(ctx, 0, -0.04, 0.30, TIE_HULL, HULL_LINE);
    circle(ctx, 0, -0.09, 0.15, GLASS, TIE_PANEL_LINE);
    // chin cannons
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.09, -0.46, 0.05, 0.16);
    ctx.fillRect(0.04, -0.46, 0.05, 0.16);
  }

  function drawEta2(ctx) {
    const JEDI_GOLD = '#e8c14a', WING_RED = '#8e2b35';
    // big forward-swept triangular wings
    for (const s of [-1, 1]) {
      poly(ctx, [[s * 0.10, -0.78], [s * 1.02, 0.42], [s * 0.16, 0.56]], WING_RED, '#5d1d24');
      // hinged radiator flap line + gold leading stripe
      ctx.strokeStyle = '#5d1d24'; ctx.lineWidth = 0.025;
      ctx.beginPath(); ctx.moveTo(s * 0.45, -0.18); ctx.lineTo(s * 0.85, 0.38); ctx.stroke();
      poly(ctx, [[s * 0.10, -0.78], [s * 0.30, -0.52], [s * 0.20, -0.46], [s * 0.10, -0.62]], JEDI_GOLD);
      // wingtip cannon
      ctx.fillStyle = HULL_DARK;
      ctx.fillRect(s * 0.99 - 0.0225, 0.16, 0.045, 0.30);
    }
    // slim central spine + nose
    poly(ctx, [[-0.06, 0.30], [-0.04, -1.02], [0.04, -1.02], [0.06, 0.30]], HULL_LIGHT, HULL_LINE);
    // cockpit pod at the rear
    circle(ctx, 0, 0.38, 0.17, JEDI_GOLD, HULL_LINE);
    circle(ctx, 0, 0.34, 0.10, GLASS, HULL_LINE);
    // astromech set into the port wing root
    circle(ctx, -0.26, 0.10, 0.065, '#6fb8ff', HULL_LINE);
    circle(ctx, -0.26, 0.085, 0.025, '#1d2740');
  }

  function drawFirespray(ctx) {
    const FS_HULL = '#97a18c', FS_DARK = '#6e7766', FS_MAROON = '#7d2230';
    // egg-shaped main hull
    ctx.beginPath();
    ctx.ellipse(0, 0.06, 0.50, 0.74, 0, 0, Math.PI * 2);
    ctx.fillStyle = FS_HULL; ctx.fill();
    ctx.strokeStyle = HULL_LINE; ctx.lineWidth = 0.035; ctx.stroke();
    // plating seams
    ctx.strokeStyle = FS_DARK; ctx.lineWidth = 0.022;
    ctx.beginPath(); ctx.ellipse(0, 0.10, 0.36, 0.55, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -0.66); ctx.lineTo(0, 0.78); ctx.stroke();
    // side blade fins (the rotating wings)
    for (const s of [-1, 1]) {
      poly(ctx, [[s * 0.44, -0.02], [s * 1.02, 0.10], [s * 1.02, 0.26], [s * 0.44, 0.24]], FS_DARK, HULL_LINE);
      poly(ctx, [[s * 0.94, 0.085], [s * 1.02, 0.10], [s * 1.02, 0.26], [s * 0.94, 0.27]], FS_MAROON);
    }
    // maroon nose chevron + cockpit glass
    poly(ctx, [[-0.20, -0.50], [0.20, -0.50], [0.13, -0.24], [-0.13, -0.24]], FS_MAROON, HULL_LINE);
    poly(ctx, [[-0.10, -0.62], [0.10, -0.62], [0.07, -0.42], [-0.07, -0.42]], GLASS, HULL_LINE);
    // twin blaster ports at the nose
    ctx.fillStyle = HULL_DARK;
    ctx.fillRect(-0.16, -0.82, 0.05, 0.18);
    ctx.fillRect(0.11, -0.82, 0.05, 0.18);
    // rear engine bank
    poly(ctx, [[-0.40, 0.72], [0.40, 0.72], [0.34, 0.86], [-0.34, 0.86]], FS_DARK, HULL_LINE);
    // hull greebles
    ctx.fillStyle = FS_DARK;
    ctx.fillRect(-0.26, 0.34, 0.12, 0.09);
    ctx.fillRect(0.16, 0.42, 0.10, 0.08);
  }

  const DRAW = {
    xwing: drawXwing,
    tiefighter: drawTieFighter,
    ywing: drawYwing,
    awing: drawAwing,
    tieinterceptor: drawTieInterceptor,
    n1: drawN1,
    bwing: drawBwing,
    tieadvanced: drawTieAdvanced,
    falcon: drawFalcon,
    eta2: drawEta2,
    tiedefender: drawTieDefender,
    firespray: drawFirespray
  };

  /* -------- sprite baking -------- */

  const cache = new Map();

  // returns an offscreen canvas: ship rendered with glow baked in
  function sprite(shipId, px) {
    const key = shipId + ':' + px;
    if (cache.has(key)) return cache.get(key);

    const pad = Math.round(px * 0.22);
    const size = px + pad * 2;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const ship = GameData.SHIPS[shipId];
    const glow = ship ? ship.beam.color : '#6fe3ff';

    ctx.save();
    ctx.translate(size / 2, size / 2);
    const s = px * 0.46;
    ctx.scale(s, s);
    ctx.lineJoin = 'round';

    // pass 1: soft glow silhouette
    ctx.shadowColor = glow;
    ctx.shadowBlur = px * 0.16;
    ctx.globalAlpha = 0.9;
    (DRAW[shipId] || drawXwing)(ctx);
    // pass 2: crisp detail on top
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    (DRAW[shipId] || drawXwing)(ctx);
    ctx.restore();

    cache.set(key, c);
    return c;
  }

  // draw a baked sprite centered at (x, y); rot in radians (PI = facing down)
  function drawShip(ctx, shipId, x, y, px, rot = 0) {
    const img = sprite(shipId, px);
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();
  }

  // animated engine flames — drawn live each frame (cheap)
  function drawFlames(ctx, shipId, x, y, px, t, thrust = 0.5, rot = 0) {
    const pts = ENGINES[shipId] || ENGINES.xwing;
    const ship = GameData.SHIPS[shipId];
    const color = ship ? ship.engine : '#7fd4ff';
    const s = px * 0.46;
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < pts.length; i++) {
      const ex = pts[i][0] * s, ey = pts[i][1] * s;
      const flick = 0.7 + 0.3 * Math.sin(t * 0.032 + i * 1.7);
      const len = s * (0.32 + thrust * 0.5) * flick;
      const w = s * 0.13 * flick;
      const g = ctx.createLinearGradient(ex, ey, ex, ey + len);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.25, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(ex - w, ey);
      ctx.lineTo(ex + w, ey);
      ctx.lineTo(ex, ey + len);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  return { sprite, drawShip, drawFlames, ENGINES };
})();
