# THE PEWPEW WORK GAME

A Star Wars-themed multiplayer space shooter for the office — **two games in one**:

1. **2D DUEL** — 1v1: you fly a starfighter at the bottom of your screen and shoot beams *up* — when a beam flies off the top of your screen, it materializes on your opponent's screen (on their PC!) at the mirrored horizontal position and rains down on them.
2. **3D ARENA** — free-for-all (max 10 players): full 6-degrees-of-freedom space combat with FPS-style mouse controls, lootable weapons, kill streaks, radar, and AI droids. Same XP, same ships, same server.

## Tech stack

- **Node.js + Express** — serves the game
- **Socket.IO** — realtime relay between players (WebSockets)
- **HTML5 Canvas** — 2D rendering, particles, procedural vector ship art
- **Three.js (vendored)** — 3D arena rendering, procedural low-poly ships, instanced asteroids
- **WebAudio** — all sound effects synthesized live, no audio files

No build step. No database. One `npm install` and you fly.

## Quick start

```
npm install
npm start
```

The console prints your addresses:

```
Local:  http://localhost:3000
LAN:    http://192.168.x.x:3000   <-- share this with coworkers
```

## Playing on LAN

1. Run the server on one PC.
2. Both players open the **LAN address** in a browser (Chrome/Edge/Firefox).
3. Enter a pilot name, click **FIND MATCH** on both PCs. Fight.

> If the other PC can't connect, allow Node.js through Windows Firewall
> (Windows usually prompts the first time you run the server — click *Allow*).

## Playing over the internet

Pick whichever is easiest:

- **Quick tunnel (zero setup):** while the server is running, in another terminal:
  ```
  npx localtunnel --port 3000
  ```
  Share the printed `https://….loca.lt` URL with your opponent.
  (Or use cloudflared: `cloudflared tunnel --url http://localhost:3000`.)
- **Port forwarding:** forward TCP port 3000 on your router to your PC, share your public IP.
- **Deploy it:** any Node host with WebSocket support works great — Render, Railway, Fly.io, a $5 VPS. `npm start` is the only command needed. (Serverless platforms are not ideal for Socket.IO's persistent connections.)

  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/wietsche-behr/the-pewpew-work-game)

  This repo ships a `render.yaml` blueprint (free plan, Frankfurt). Free-tier caveats: the
  service sleeps after ~15 min idle (first visitor waits ~1 min while it wakes), and the
  disk is ephemeral — player profiles reset whenever it redeploys or restarts. For permanent
  XP and the lowest latency, a PC on your office LAN is still the best home for the server.

## How to play — 2D DUEL

| Action | Keys |
|---|---|
| Move | WASD / arrow keys / mouse (all directions) |
| Fire | Space (hold) or click/hold |
| Mute | M |
| Fullscreen | F |

- First to **3 kills** wins the match.
- **Beam range:** beams carry a limited total range across both screens. Fly **forward (W)** and your beams reach deeper into enemy territory; hang back and they fizzle out early — but you'll have more time to dodge incoming fire (which also runs out of range and can dissipate above you if you duck low).
- **Powerups** drop from the top — catch them: ⚡ Rapid Fire, Ⅲ Triple Shot, ◉ Deflector Shield (absorbs 3 hits), ✚ Repair Kit, ✦ Overcharge (double damage).
- **XP:** +3 per hit, +120 per kill, +250 per match win (losers get consolation XP). Practice vs droids pays reduced XP (35–75% by difficulty).
- **Ranks:** your level/rank is computed from your *current* XP — buying a ship **spends** XP and can demote you. Glory has a price.
- **Store:** 12 ships from the free T-65B X-wing up to the 5,400 XP Firespray-31 gunship — including the Y-wing bomber, chrome N-1 Starfighter, Vader's TIE Advanced x1 and the Eta-2 Jedi Interceptor — each with different hull/speed/fire-rate/firepower tradeoffs.
- **Practice:** fight the training droid (TRAINING / COMBAT / VADER difficulty) when no coworker is around.

## How to play — 3D ARENA (free-for-all)

Click **🌌 3D ARENA** in the hangar. Click the screen to capture the mouse.

| Action | Keys |
|---|---|
| Aim / turn ship | Mouse (FPS-style) |
| Throttle up / brake | W / S (throttle all the way down to hover) |
| Strafe | A / D · Space (up) · C (down) |
| Roll | Q / E |
| Flip 180° (reverse heading) | R |
| Boost | Shift (drains energy) |
| Fire | Left click (hold for auto weapons) |
| Zoom | Right click |
| Camera (3rd ↔ 1st person) | V |
| Scoreboard | Tab (hold) |
| Pause / settings / leave | Esc |

- **Drone-style arcade flight:** your aim moves only when you move the mouse — no auto-banking, no auto-leveling. W/S sets your throttle (cut it to zero and you hover in place); open it up and your flight path carves smoothly after your nose. Tap **R** to flip 180° and re-engage instantly instead of flying a big circle. Right-click zoom steadies your aim with much slower mouse sensitivity.
- **Every ship fires its own signature cannon** — the X-wing cycles its four wingtips, the TIE Defender volleys a tri-cannon array, the B-wing thumps one massive blue blast. Different colours, fire rates and punch per ship.
- **Max 10 players**, free-for-all. When the arena is quiet, AI combat droids keep it warm.
- **Matches: first to 10 kills, or highest kills when the 10-minute clock runs out.** Winner takes +300 XP; the mini leaderboard (top right) and match clock (top center) track the race. Short victory intermission, then it all resets.
- **Synchronized power-up windows:** every 30 seconds the whole arena gets the SAME power-up for 10 seconds — Scatter Flak, **Ion Railgun (one-shot kill sniper)**, Proton Torpedo (lock-on homing), **Swarm Missiles**, **Concussion Missile**, **Disruptor Beam**, or (rarely) **Overdrive** / **Power Crystal** for everyone — with free ammo, then everyone reverts to their ship cannon. A countdown under the match clock shows when the next window opens. Chaos is fair when it's mutual.
- **Health stays on the map:** four green Repair Kit pods sit at fixed spots and respawn after ~25s — learn the locations.
- **The skyline is Imperial:** the Death Star looms on the horizon and two Star Destroyers patrol the far edge of the field. Enemy ships glow with a red outline (orange for droids) so they pop at any distance.
- **Aim assist** bends your shots toward targets near the crosshair (with velocity lead), the reticle turns red when an enemy is in your sights, and your turn rate eases off over a target so tracking feels sticky — pewing feels great, you still have to aim.
- **Kill streaks** (Killing Spree / Rampage / Unstoppable / Godlike), multikills, and First Blood pay bonus XP — the same XP you spend in the hangar store, shared with the 2D game.
- Watch the **radar** (bottom): red dots are pilots, ticks show above/below. Red diamonds mark enemies at any distance. Don't hit asteroids at speed. Don't leave the combat zone.
- 4s respawn with 3s spawn protection (protection drops the moment you fire).

## Notes

- Profiles (XP, owned ships, stats) persist in `data/profiles.json` on the server, keyed by pilot name — use the same name to keep your progress.
- The ship art is original Star-Wars-*inspired* vector art rendered procedurally (no copyrighted sprites, no external assets, crisp at any resolution, works offline).
- Tested with two browser windows on one PC too — handy for trying it solo.
