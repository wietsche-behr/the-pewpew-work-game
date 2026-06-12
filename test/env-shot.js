/* Renders the arena environment from the center toward the Death Star and
   toward the Star Destroyers, saving PNGs for visual review.
   Requires the game server on localhost:3000. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const outDir = path.join(process.env.TEMP || '/tmp', 'pewpew-gallery');
fs.mkdirSync(outDir, { recursive: true });

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
];
const exe = CANDIDATES.find(p => fs.existsSync(p));
if (!exe) { console.log('NO BROWSER'); process.exit(2); }

const PORT = 9335;
const proc = spawn(exe, [
  '--headless=new', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + (process.env.TEMP || '/tmp') + '/pewpew-cdp-env',
  '--no-first-run', '--mute-audio', '--enable-unsafe-swiftshader',
  '--window-size=900,600', 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let targets = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      targets = await res.json();
      if (targets.some(t => t.type === 'page')) break;
    } catch (e) { /* starting */ }
  }
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (m, p) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p || {} })); });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); } };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://localhost:3000' });
  await sleep(3000);
  const ev = (expr) => send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });

  await ev(`(async () => {
    const T = await import('three');
    const M = await import('/js/arena/models.js');
    const r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setSize(880, 560);
    const scene = new T.Scene();
    scene.background = new T.Color(0x05070f);
    M.buildEnvironment(scene);
    const cam = new T.PerspectiveCamera(60, 880 / 560, 0.5, 9000);
    window.__envShot = (tx, ty, tz) => {
      cam.position.set(0, 0, 0);
      cam.lookAt(tx, ty, tz);
      r.render(scene, cam);
      return r.domElement.toDataURL();
    };
  })()`);
  const save = async (name, x, y, z) => {
    const res = await ev(`window.__envShot(${x}, ${y}, ${z})`);
    fs.writeFileSync(path.join(outDir, name), Buffer.from(res.result.value.split(',')[1], 'base64'));
  };
  await save('env-deathstar.png', 3350, 950, -2550);
  await save('env-destroyers.png', -2900, -400, 2500);
  console.log('saved env shots to', outDir);
  try { proc.kill(); } catch (e) { /* gone */ }
  process.exit(0);
})().catch((e) => { console.error('failed:', e.message); try { proc.kill(); } catch (e2) {} process.exit(2); });
