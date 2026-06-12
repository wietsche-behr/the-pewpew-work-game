/* Renders every ship's 2D sprite and 3D arena model to PNG files so a
   human (or agent) can eyeball the fleet. Usage:
     node test/ship-gallery.js [outDir] [id id id ...]
   Defaults: outDir=%TEMP%/pewpew-gallery, all ships in SHIP_ORDER.
   Requires the game server running on localhost:3000. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const outDir = process.argv[2] || path.join(process.env.TEMP || '/tmp', 'pewpew-gallery');
const onlyIds = process.argv.slice(3);
fs.mkdirSync(outDir, { recursive: true });

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
];
const exe = CANDIDATES.find(p => fs.existsSync(p));
if (!exe) { console.log('NO BROWSER FOUND'); process.exit(2); }

const PORT = 9334;
const proc = spawn(exe, [
  '--headless=new', '--remote-debugging-port=' + PORT,
  '--user-data-dir=' + (process.env.TEMP || '/tmp') + '/pewpew-cdp-gallery',
  '--no-first-run', '--mute-audio', '--enable-unsafe-swiftshader',
  '--window-size=900,900', 'about:blank'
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
  const send = (method, params) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); }
  };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://localhost:3000' });
  await sleep(3000);
  const ev = (expr) => send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });

  const idsRes = await ev(`JSON.stringify(GameData.SHIP_ORDER)`);
  let ids = JSON.parse(idsRes.result.value);
  if (onlyIds.length) ids = ids.filter(i => onlyIds.includes(i));

  // 2D sprites
  for (const sid of ids) {
    const r = await ev(`Art.sprite('${sid}', 220).toDataURL()`);
    const data = r.result.value.split(',')[1];
    fs.writeFileSync(path.join(outDir, sid + '-2d.png'), Buffer.from(data, 'base64'));
  }

  // 3D models — front-left three-quarter view, same lights as the arena
  await ev(`(async () => {
    const T = await import('three');
    const M = await import('/js/arena/models.js');
    const r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setSize(420, 420);
    const scene = new T.Scene();
    scene.background = new T.Color(0x0a0f1e);
    const cam = new T.PerspectiveCamera(38, 1, 0.1, 300);
    cam.position.set(15, 11, -19);
    cam.lookAt(0, 0, 0);
    scene.add(new T.DirectionalLight(0xfff1d6, 2.6).translateX(30).translateY(40).translateZ(20));
    scene.add(new T.AmbientLight(0x3a4a6b, 0.9));
    scene.add(new T.HemisphereLight(0x4a5f8a, 0x1c1612, 0.5));
    window.__shot = (sid) => {
      const old = scene.getObjectByName('ship');
      if (old) scene.remove(old);
      const g = M.buildShip(sid);
      g.name = 'ship';
      scene.add(g);
      r.render(scene, cam);
      return r.domElement.toDataURL();
    };
  })()`);
  for (const sid of ids) {
    const r = await ev(`window.__shot('${sid}')`);
    const data = r.result.value.split(',')[1];
    fs.writeFileSync(path.join(outDir, sid + '-3d.png'), Buffer.from(data, 'base64'));
  }

  console.log('saved', ids.length * 2, 'images to', outDir);
  try { proc.kill(); } catch (e) { /* gone */ }
  process.exit(0);
})().catch((e) => {
  console.error('gallery failed:', e.message);
  try { proc.kill(); } catch (e2) { /* gone */ }
  process.exit(2);
});
