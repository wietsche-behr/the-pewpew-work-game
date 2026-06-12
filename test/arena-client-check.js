/* Headless-browser smoke test of the 3D arena CLIENT.
   Launches Chrome/Edge headless via CDP (no dependencies, Node >= 21),
   logs in as "CDP Test", clicks 3D ARENA, lets the render loop run for
   ~8 seconds and reports any console errors / uncaught exceptions.
   Requires the game server running on localhost:3000. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
];
const exe = CANDIDATES.find(p => fs.existsSync(p));
if (!exe) { console.log('NO BROWSER FOUND'); process.exit(2); }

const PORT = 9333;
const proc = spawn(exe, [
  '--headless=new', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + (process.env.TEMP || '/tmp') + '/pewpew-cdp-profile',
  '--no-first-run', '--mute-audio', '--enable-unsafe-swiftshader',
  '--window-size=1280,800', 'about:blank'
], { stdio: 'ignore' });

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let targets = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      targets = await res.json();
      if (targets.some(t => t.type === 'page')) break;
    } catch (e) { /* browser still starting */ }
  }
  const page = targets && targets.find(t => t.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console.error: ' + m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 220));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push('EXCEPTION: ' + ((d.exception && (d.exception.description || d.exception.value)) || d.text).slice(0, 400));
    }
  };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://localhost:3000' });
  await sleep(3000);
  const ev = (expr) => send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  await ev(`document.getElementById('pilot-name').value = 'CDP Test'; document.getElementById('btn-login').click();`);
  await sleep(2500);

  // fleet check: every ship must render a store card, bake 2D art and build a 3D model
  const fleet = await ev(`(async () => {
    const out = { ships: GameData.SHIP_ORDER.length,
                  cards: document.querySelectorAll('#store-grid .ship-card').length,
                  artFail: [], modelFail: [] };
    for (const id of GameData.SHIP_ORDER) {
      try { Art.sprite(id, 96); } catch (e) { out.artFail.push(id + ': ' + e.message); }
    }
    try {
      const M = await import('/js/arena/models.js');
      for (const id of GameData.SHIP_ORDER) {
        try { M.buildShip(id); } catch (e) { out.modelFail.push(id + ': ' + e.message); }
      }
    } catch (e) { out.modelFail.push('import: ' + e.message); }
    return JSON.stringify(out);
  })()`);
  log('fleet check:', fleet && fleet.result && fleet.result.value);

  await ev(`document.getElementById('btn-arena').click();`);
  await sleep(8000);
  const state = await ev(`JSON.stringify({
    arenaActive: !!(window.Arena3D && window.Arena3D.active),
    hudShown: !!document.getElementById('ar-root') && document.getElementById('ar-root').style.display !== 'none',
    canvas: document.getElementById('arena-canvas').style.display
  })`);
  log('arena state:', state && state.result && state.result.value);

  // screenshot for visual review
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot && shot.data) {
    const out = path.join(process.env.TEMP || '/tmp', 'pewpew-arena-shot.png');
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    log('screenshot:', out);
  }
  if (errors.length) {
    log('PROBLEMS (' + errors.length + '):');
    for (const e of errors.slice(0, 12)) log(' -', e);
  } else {
    log('no console errors, no exceptions');
  }
  const bad = errors.some(e => e.startsWith('EXCEPTION'));
  const st = JSON.parse(state.result.value);
  const fl = JSON.parse(fleet.result.value);
  const fleetOk = fl.cards === fl.ships && fl.artFail.length === 0 && fl.modelFail.length === 0;
  const ok = !bad && st.arenaActive && fleetOk;
  log(ok ? 'CLIENT CHECK PASSED ✓' : 'CLIENT CHECK FAILED ✗');
  try { proc.kill(); } catch (e) { /* already gone */ }
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  console.error('driver failed:', e.message);
  try { proc.kill(); } catch (e2) { /* already gone */ }
  process.exit(2);
});
