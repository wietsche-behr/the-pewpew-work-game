/* ============================================================
   THE PEWPEW WORK GAME — server
   Express static host + Socket.IO relay, matchmaking,
   droid AI, powerup spawner and XP/profile persistence.
   ============================================================ */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { SHIPS, POWERUPS, XP, ROUNDS_TO_WIN, levelFromXp } = require('./shared/ships');
const createArena = require('./server/arena');

// how far past the screen boundary the practice droid "sits" — player beams
// must have at least this much range left when they cross over to hit it
const BOT_DEPTH = 0.22;

const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use('/shared', express.static(path.join(__dirname, 'shared')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

/* ---------------- profiles (persistent XP / ships) ---------------- */

// PEWPEW_DATA lets test instances use a throwaway profile store
const DATA_FILE = process.env.PEWPEW_DATA || path.join(__dirname, 'data', 'profiles.json');
let profiles = {};
try { profiles = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { profiles = {}; }

let saveTimer = null;
function saveProfiles() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify(profiles, null, 2));
    } catch (e) { console.error('Failed to save profiles:', e.message); }
  }, 400);
}

function getProfile(name) {
  const key = name.toLowerCase();
  if (!profiles[key]) {
    profiles[key] = {
      name,
      xp: 0,
      owned: ['xwing'],
      selected: 'xwing',
      stats: { kills: 0, deaths: 0, wins: 0, losses: 0, matches: 0 }
    };
    saveProfiles();
  }
  return profiles[key];
}

function sendProfile(socket) {
  const p = socket.data.profile;
  if (!p) return;
  socket.emit('profile', {
    name: p.name, xp: p.xp, owned: p.owned, selected: p.selected, stats: p.stats
  });
}

/* ---------------- matchmaking + rooms ---------------- */

let queue = [];                 // sockets waiting for a PvP match
const rooms = new Map();        // roomId -> room
let nextRoomId = 1;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const BOT_CONFIGS = {
  easy:   { label: 'T3 TRAINING DROID', ship: 'tiefighter',     hpMul: 0.8, fire: 1150, aimErr: 0.16, dodge: 0.15, speed: 0.22, xpMul: 0.35 },
  normal: { label: 'IG-88 COMBAT DROID', ship: 'tieinterceptor', hpMul: 1.0, fire: 780,  aimErr: 0.09, dodge: 0.35, speed: 0.40, xpMul: 0.5 },
  ace:    { label: 'VADER PROTOCOL',     ship: 'tiedefender',    hpMul: 1.2, fire: 540,  aimErr: 0.05, dodge: 0.60, speed: 0.58, xpMul: 0.75 }
};

function makePlayer(socket) {
  const prof = socket.data.profile;
  return {
    socket, bot: false,
    name: prof.name,
    shipId: SHIPS[prof.selected] ? prof.selected : 'xwing',
    hp: 0, maxHp: 0, x: 0.5, y: 0.88,
    score: 0, roundXp: 0
  };
}

function createRoom(p1, p2, botCfg) {
  const room = {
    id: 'r' + (nextRoomId++),
    players: [p1, p2],
    bot: null,
    round: 0,
    state: 'idle',           // idle | countdown | playing | over | closed
    xpMul: 1.0,
    timers: []
  };
  if (botCfg) {
    room.xpMul = botCfg.xpMul;
    room.bot = {
      cfg: botCfg,
      shipId: botCfg.ship,
      x: 0.5, tx: 0.5,
      nextFire: 0, lastPos: 0,
      hp: 0, maxHp: 0
    };
    p2.bot = true;
    p2.name = botCfg.label;
    p2.shipId = botCfg.ship;
  }
  rooms.set(room.id, room);
  for (const p of room.players) {
    if (!p.bot) p.socket.data.roomId = room.id;
  }
  return room;
}

function realPlayers(room) { return room.players.filter(p => !p.bot); }
function opponentOf(room, p) { return room.players[0] === p ? room.players[1] : room.players[0]; }
function playerOf(room, socket) { return room.players.find(p => !p.bot && p.socket === socket); }

function roomTimeout(room, fn, ms) {
  const t = setTimeout(() => { if (room.state !== 'closed') fn(); }, ms);
  room.timers.push(t);
  return t;
}

function closeRoom(room) {
  room.state = 'closed';
  room.timers.forEach(clearTimeout);
  if (room.botTimer) clearInterval(room.botTimer);
  for (const p of realPlayers(room)) {
    if (p.socket.data.roomId === room.id) p.socket.data.roomId = null;
  }
  rooms.delete(room.id);
}

function startMatch(room) {
  const [a, b] = room.players;
  for (const p of realPlayers(room)) {
    const opp = opponentOf(room, p);
    const oppLevel = opp.bot ? '?' : levelFromXp(opp.socket.data.profile.xp).level;
    p.socket.emit('matchFound', {
      mode: room.bot ? 'bot' : 'pvp',
      difficulty: room.bot ? room.bot.cfg.key : undefined,
      xpMul: room.xpMul,
      opp: { name: opp.name, ship: opp.shipId, level: oppLevel }
    });
  }
  if (room.bot) startBotLoop(room);
  schedulePowerup(room);
  startRound(room, 4200);
}

function startRound(room, startIn) {
  room.round++;
  room.state = 'countdown';
  for (const p of room.players) {
    const ship = SHIPS[p.shipId];
    p.maxHp = ship.hp;
    p.hp = ship.hp;
    p.roundXp = 0;
  }
  if (room.bot) {
    const ship = SHIPS[room.bot.shipId];
    room.bot.maxHp = Math.round(ship.hp * room.bot.cfg.hpMul);
    room.bot.hp = room.bot.maxHp;
    room.players[1].hp = room.bot.hp;
    room.players[1].maxHp = room.bot.maxHp;
  }
  for (const p of realPlayers(room)) {
    const opp = opponentOf(room, p);
    p.socket.emit('roundStart', {
      round: room.round,
      startIn,
      you: { hp: p.hp, max: p.maxHp },
      opp: { hp: opp.hp, max: opp.maxHp },
      scores: { you: p.score, opp: opp.score }
    });
  }
  roomTimeout(room, () => { room.state = 'playing'; }, startIn);
}

function awardXp(player, amount) {
  if (player.bot || amount <= 0) return 0;
  const prof = player.socket.data.profile;
  const before = levelFromXp(prof.xp).level;
  prof.xp += amount;
  player.roundXp += amount;
  if (levelFromXp(prof.xp).level > before) player.socket.emit('promoted');
  saveProfiles();
  return amount;
}

function endRound(room, winner) {
  if (room.state !== 'playing' && room.state !== 'countdown') return;
  room.state = 'over';
  const loser = opponentOf(room, winner);
  winner.score++;

  awardXp(winner, Math.round(XP.ROUND_WIN * room.xpMul));
  awardXp(loser, Math.round(XP.ROUND_LOSE * room.xpMul));
  if (!winner.bot) winner.socket.data.profile.stats.kills++;
  if (!loser.bot) loser.socket.data.profile.stats.deaths++;

  const matchDone = winner.score >= ROUNDS_TO_WIN;

  if (matchDone) {
    awardXp(winner, Math.round(XP.MATCH_WIN * room.xpMul));
    awardXp(loser, Math.round(XP.MATCH_LOSE * room.xpMul));
    for (const p of realPlayers(room)) {
      const prof = p.socket.data.profile;
      prof.stats.matches++;
      if (p === winner) prof.stats.wins++; else prof.stats.losses++;
    }
    saveProfiles();
    for (const p of realPlayers(room)) {
      const opp = opponentOf(room, p);
      p.socket.emit('matchOver', {
        youWon: p === winner,
        scores: { you: p.score, opp: opp.score },
        xpGained: p.roundXp,
        winnerName: winner.name
      });
      sendProfile(p.socket);
    }
    closeRoom(room);
  } else {
    for (const p of realPlayers(room)) {
      const opp = opponentOf(room, p);
      p.socket.emit('roundOver', {
        youWon: p === winner,
        scores: { you: p.score, opp: opp.score },
        xpGained: p.roundXp,
        winnerName: winner.name
      });
      sendProfile(p.socket);
    }
    roomTimeout(room, () => startRound(room, 3800), 2600);
  }
}

/* ---------------- powerups (server-spawned so both sides get the same drop) ---------------- */

const POWERUP_POOL = ['rapid', 'rapid', 'triple', 'triple', 'shield', 'shield', 'repair', 'repair', 'over'];

function schedulePowerup(room) {
  roomTimeout(room, () => {
    if (room.state === 'playing') {
      const type = POWERUP_POOL[Math.floor(Math.random() * POWERUP_POOL.length)];
      for (const p of realPlayers(room)) {
        p.socket.emit('powerup', { t: type, x: 0.1 + Math.random() * 0.8 });
      }
    }
    schedulePowerup(room);
  }, 8000 + Math.random() * 6000);
}

/* ---------------- droid AI ---------------- */

function startBotLoop(room) {
  room.botTimer = setInterval(() => {
    if (room.state !== 'playing') return;
    const bot = room.bot;
    const player = room.players[0];
    const now = Date.now();
    const dt = 0.05;

    // movement: glide toward target, occasionally pick a new spot
    const d = bot.tx - bot.x;
    const step = bot.cfg.speed * dt;
    if (Math.abs(d) <= step) {
      bot.x = bot.tx;
      if (Math.random() < 0.06) bot.tx = 0.08 + Math.random() * 0.84;
    } else {
      bot.x += Math.sign(d) * step;
    }

    // fire a volley at the player's last known position
    if (now >= bot.nextFire) {
      const ship = SHIPS[bot.shipId];
      bot.nextFire = now + bot.cfg.fire * (0.75 + Math.random() * 0.5);
      const aim = clamp((player.x ?? 0.5) + (Math.random() - 0.5) * 2 * bot.cfg.aimErr, 0.04, 0.96);
      const reach = 0.75 + Math.random() * 0.35;   // ducking low can let bot beams fizzle above you
      for (let i = 0; i < ship.shots; i++) {
        const off = (i - (ship.shots - 1) / 2) * 0.035;
        player.socket.emit('incoming', {
          x: clamp(aim + off, 0.02, 0.98),
          d: ship.dmg, s: ship.beam.speed, c: ship.beam.color, w: ship.beam.w, r: reach
        });
      }
    }

    if (now - bot.lastPos > 100) {
      bot.lastPos = now;
      player.socket.emit('oppPos', { x: bot.x });
    }
  }, 50);
}

function botHandleIncomingFire(room, beam) {
  const bot = room.bot;
  // beam ran out of range before reaching the droid's position
  if (beam.r < BOT_DEPTH) return;
  // chance to dodge: dart away from the predicted impact point
  if (Math.random() < bot.cfg.dodge) {
    const impactX = 1 - beam.x;
    const dir = Math.sign(bot.x - impactX) || (Math.random() < 0.5 ? -1 : 1);
    bot.tx = clamp(bot.x + dir * (0.10 + Math.random() * 0.14), 0.04, 0.96);
  }
  // adjudicate the hit when the beam would arrive (~0.85 screen-heights of travel)
  const travelMs = 850 / (beam.s || 1.15);
  roomTimeout(room, () => {
    if (room.state !== 'playing') return;
    const impactX = 1 - beam.x;
    if (Math.abs(bot.x - impactX) < 0.05) {
      bot.hp -= beam.d;
      room.players[1].hp = bot.hp;
      const player = room.players[0];
      awardXp(player, Math.round(XP.HIT * room.xpMul));
      player.socket.emit('oppHp', { hp: Math.max(0, bot.hp), max: bot.maxHp });
      if (bot.hp <= 0) endRound(room, player);
    }
  }, travelMs);
}

/* ---------------- 3D arena ---------------- */

const arena = createArena(io, {
  SHIPS,
  getProfile: (socket) => socket.data && socket.data.profile,
  awardXp: (socket, amount) => {
    const prof = socket.data && socket.data.profile;
    if (!prof || !(amount > 0)) return;
    prof.xp += Math.round(amount);
    saveProfiles();
  },
  sendProfile: (socket) => sendProfile(socket)
});

/* ---------------- socket wiring ---------------- */

io.on('connection', (socket) => {
  socket.data = { profile: null, roomId: null, fireStamps: [] };
  arena.bindSocket(socket);

  socket.on('login', (data) => {
    let name = String((data && data.name) || '').replace(/[^\w \-']/g, '').trim().slice(0, 16);
    if (!name) name = 'Rookie';
    socket.data.profile = getProfile(name);
    sendProfile(socket);
  });

  socket.on('findMatch', () => {
    if (!socket.data.profile || socket.data.roomId) return;
    queue = queue.filter(s => s.connected && s !== socket);
    const other = queue.shift();
    if (other) {
      const room = createRoom(makePlayer(other), makePlayer(socket), null);
      startMatch(room);
    } else {
      queue.push(socket);
      socket.emit('queued');
    }
  });

  socket.on('cancelQueue', () => {
    queue = queue.filter(s => s !== socket);
  });

  socket.on('practice', (data) => {
    if (!socket.data.profile || socket.data.roomId) return;
    const key = (data && data.difficulty) || 'normal';
    const cfg = BOT_CONFIGS[key] || BOT_CONFIGS.normal;
    cfg.key = key;
    const botSeat = { socket: null, bot: true, name: cfg.label, shipId: cfg.ship, hp: 0, maxHp: 0, x: 0.5, score: 0, roundXp: 0 };
    const room = createRoom(makePlayer(socket), botSeat, cfg);
    startMatch(room);
  });

  socket.on('fire', (data) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.state !== 'playing') return;
    const me = playerOf(room, socket);
    if (!me) return;

    // light rate limiting: max ~30 beams/sec per player
    const now = Date.now();
    socket.data.fireStamps = socket.data.fireStamps.filter(t => now - t < 1000);
    if (socket.data.fireStamps.length > 30) return;
    socket.data.fireStamps.push(now);

    const beam = {
      x: clamp(Number(data && data.x) || 0.5, 0, 1),
      d: clamp(Number(data && data.d) || 5, 1, 80),
      s: clamp(Number(data && data.s) || 1.15, 0.5, 2.0),
      w: clamp(Number(data && data.w) || 4, 2, 12),
      r: clamp(Number(data && data.r) || 1, 0, 2),
      c: typeof (data && data.c) === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(data.c) ? data.c : '#ff453a'
    };

    if (room.bot) {
      botHandleIncomingFire(room, beam);
    } else {
      const opp = opponentOf(room, me);
      // mirror: my left is their right
      opp.socket.emit('incoming', { x: 1 - beam.x, d: beam.d, s: beam.s, c: beam.c, w: beam.w, r: beam.r });
    }
  });

  socket.on('pos', (data) => {
    const room = rooms.get(socket.data.roomId);
    if (!room) return;
    const me = playerOf(room, socket);
    if (!me) return;
    me.x = clamp(Number(data && data.x) || 0.5, 0, 1);
    me.y = clamp(Number(data && data.y) || 0.88, 0, 1);
    if (!room.bot) {
      const opp = opponentOf(room, me);
      opp.socket.emit('oppPos', { x: me.x, y: me.y });
    }
  });

  // sender reports damage they took (shielded hits are not reported)
  socket.on('hit', (data) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.state !== 'playing') return;
    const me = playerOf(room, socket);
    if (!me) return;
    const dmg = clamp(Number(data && data.d) || 0, 0, 100);
    me.hp = clamp(me.hp - dmg, 0, me.maxHp);
    const opp = opponentOf(room, me);
    awardXp(opp, Math.round(XP.HIT * room.xpMul));
    if (!opp.bot) opp.socket.emit('oppHp', { hp: me.hp, max: me.maxHp });
    if (me.hp <= 0) endRound(room, opp);
  });

  socket.on('died', () => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.state !== 'playing') return;
    const me = playerOf(room, socket);
    if (!me) return;
    me.hp = 0;
    endRound(room, opponentOf(room, me));
  });

  socket.on('heal', (data) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.state !== 'playing') return;
    const me = playerOf(room, socket);
    if (!me) return;
    me.hp = clamp(me.hp + clamp(Number(data && data.amount) || 0, 0, 50), 0, me.maxHp);
    const opp = opponentOf(room, me);
    if (!opp.bot) opp.socket.emit('oppHp', { hp: me.hp, max: me.maxHp });
  });

  socket.on('buyShip', (data) => {
    const prof = socket.data.profile;
    const id = data && data.id;
    if (!prof || !SHIPS[id]) return;
    if (prof.owned.includes(id)) return;
    if (prof.xp < SHIPS[id].cost) {
      socket.emit('errorMsg', { msg: 'NOT ENOUGH XP, PILOT' });
      return;
    }
    prof.xp -= SHIPS[id].cost;   // spending XP can drop your level — by design
    prof.owned.push(id);
    prof.selected = id;
    saveProfiles();
    sendProfile(socket);
    socket.emit('purchased', { id });
  });

  socket.on('selectShip', (data) => {
    const prof = socket.data.profile;
    const id = data && data.id;
    if (!prof || !SHIPS[id] || !prof.owned.includes(id)) return;
    prof.selected = id;
    saveProfiles();
    sendProfile(socket);
  });

  socket.on('leaveRoom', () => abandonRoom(socket));
  socket.on('disconnect', () => {
    queue = queue.filter(s => s !== socket);
    abandonRoom(socket);
    arena.onDisconnect(socket);
  });

  function abandonRoom(sock) {
    const room = rooms.get(sock.data.roomId);
    if (!room) return;
    const me = playerOf(room, sock);
    const opp = me ? opponentOf(room, me) : null;
    if (opp && !opp.bot && opp.socket.connected) {
      awardXp(opp, Math.round(XP.MATCH_WIN * room.xpMul * 0.6));
      opp.socket.data.profile.stats.wins++;
      opp.socket.data.profile.stats.matches++;
      saveProfiles();
      opp.socket.emit('matchOver', {
        youWon: true,
        scores: { you: opp.score, opp: me.score },
        xpGained: Math.round(XP.MATCH_WIN * room.xpMul * 0.6),
        winnerName: opp.name,
        reason: 'YOUR OPPONENT FLED THE BATTLE'
      });
      sendProfile(opp.socket);
    }
    closeRoom(room);
  }
});

/* ---------------- liftoff ---------------- */

server.listen(PORT, () => {
  const nets = os.networkInterfaces();
  const addrs = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) addrs.push(net.address);
    }
  }
  console.log('');
  console.log('  ============================================');
  console.log('   THE PEWPEW WORK GAME — server online');
  console.log('  ============================================');
  console.log(`   Local:    http://localhost:${PORT}`);
  for (const a of addrs) {
    console.log(`   LAN:      http://${a}:${PORT}   <-- share this with coworkers`);
  }
  console.log('');
  console.log('   May the Force be with your KPIs.');
  console.log('');
});
