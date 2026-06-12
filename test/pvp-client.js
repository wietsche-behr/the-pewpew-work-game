/* Headless second player for verifying the PvP relay path.
   Logs in as "Gold Leader", queues, fires a beam at x=0.25 each
   second, and logs every event it receives. Exits after 25s. */
'use strict';
const { io } = require('socket.io-client');

const socket = io('http://localhost:3000');
const log = (...a) => console.log(new Date().toISOString().slice(17, 23), ...a);

let inMatch = false;
let playing = false;

socket.on('connect', () => {
  log('connected, logging in');
  socket.emit('login', { name: 'Gold Leader' });
});

socket.on('profile', (p) => {
  log('profile:', JSON.stringify({ xp: p.xp, owned: p.owned.length }));
  if (!inMatch) {
    socket.emit('findMatch');
    log('queued for match');
  }
});

socket.on('queued', () => log('waiting in queue…'));

socket.on('matchFound', (d) => {
  inMatch = true;
  log('MATCH FOUND vs', d.opp.name, 'ship:', d.opp.ship, 'mode:', d.mode);
});

socket.on('roundStart', (d) => {
  log('ROUND', d.round, 'starts in', d.startIn, 'ms — hp', d.you.hp);
  playing = false;
  setTimeout(() => { playing = true; }, d.startIn);
});

socket.on('incoming', (b) => log('<< INCOMING beam at x=' + b.x.toFixed(3), 'dmg', b.d));
socket.on('oppPos', () => {});
socket.on('oppHp', (d) => log('opp hp now', d.hp + '/' + d.max));
socket.on('powerup', (d) => log('powerup drop:', d.t, 'at x=' + d.x.toFixed(2)));
socket.on('roundOver', (d) => log('ROUND OVER — won:', d.youWon, 'scores', JSON.stringify(d.scores), '+', d.xpGained, 'xp'));
socket.on('matchOver', (d) => log('MATCH OVER — won:', d.youWon, '+', d.xpGained, 'xp'));

// fire a beam every second while playing; wiggle position too
setInterval(() => {
  if (!playing) return;
  socket.emit('pos', { x: 0.3 + Math.random() * 0.4 });
  socket.emit('fire', { x: 0.25, d: 10, s: 1.15, c: '#ff453a', w: 4 });
  log('>> fired beam at x=0.250');
}, 1000);

setTimeout(() => { log('test window over, disconnecting'); socket.close(); process.exit(0); }, 60000);
