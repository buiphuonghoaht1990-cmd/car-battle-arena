const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/manifest.json', (req, res) => res.sendFile(path.join(__dirname, 'manifest.json')));
app.get('/sw.js', (req, res) => res.sendFile(path.join(__dirname, 'sw.js')));
app.get('/icon.png', (req, res) => res.sendFile(path.join(__dirname, 'icon.png')));

const DB_FILE = path.join(__dirname, 'car_db.json');
let users = {};
if (fs.existsSync(DB_FILE)) { try { users = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {} }
function saveDB() { try { fs.writeFileSync(DB_FILE, JSON.stringify(users, null, 2)); } catch (e) {} }

const CAR_SPECS = {
  1: { name: 'Xe Thường', price: 0, hp: 100, spd: 1.0, dmg: 1.0, color: '#00f5d4' },
  2: { name: 'Xe Cảnh Sát', price: 300, hp: 130, spd: 1.15, dmg: 1.2, color: '#3b82f6' },
  3: { name: 'Xe Đua F1', price: 800, hp: 115, spd: 1.4, dmg: 1.3, color: '#ef4444' },
  4: { name: 'Xe Bán Tải Giáp', price: 1800, hp: 200, spd: 1.05, dmg: 1.7, color: '#eab308' },
  5: { name: 'Siêu Xe Tương Lai', price: 4000, hp: 220, spd: 1.5, dmg: 2.0, color: '#a855f7' }
};

function getUser(name) {
  const clean = (name || 'Tay Đua').trim().slice(0, 14);
  if (!users[clean]) { users[clean] = { name: clean, gold: 0, rank: 0, owned: new Array(1), selected: 1 }; saveDB(); }
  return users[clean];
}

const rooms = {};
const BOT_COLORS = ['#ff0055', '#ffd700', '#ff9f1c', '#a855f7', '#00b4d8'];

function createCar(id, name, idx, carType = 1, isBot = false) {
  const spec = CAR_SPECS[carType] || CAR_SPECS[1];
  return {
    id, name, isBot, carType, x: 120 + (idx % 3) * 280, y: idx < 3 ? 130 : 410,
    vx: 0, vy: 0, angle: idx < 3 ? Math.PI / 2 : -Math.PI / 2,
    hp: spec.hp, maxHp: spec.hp, spdMult: spec.spd, dmgMult: spec.dmg,
    score: 0, dead: false, nitro: 0, nitroEnergy: 100, shield: 90, rockets: 1,
    color: isBot ? BOT_COLORS[idx % BOT_COLORS.length] : spec.color
  };
}

function getOrCreateRoom(roomId, mode) {
  if (!rooms[roomId]) {
    rooms[roomId] = { id: roomId, mode, cars: {}, items: new Array(), rockets: new Array(), itemId: 1, forceStart: false, zoneR: 460, finished: false };
    if (mode === 'bot') { for (let i = 1; i <= 5; i++) rooms[roomId].cars['bot_' + i] = createCar('bot_' + i, 'Bot #' + i, i, Math.min(5, Math.ceil(i / 2)), true); }
  }
  return rooms[roomId];
}

function rewardKill(car) {
  if (!car || car.isBot) return;
  const u = getUser(car.name); u.gold += 100; u.rank += 10; saveDB(); io.emit('db-update', Object.values(users));
}
setInterval(() => {
  Object.values(rooms).forEach(room => {
    const allCars = Object.values(room.cars);
    const humans = allCars.filter(c => !c.isBot);
    if (humans.length === 0) { delete rooms[room.id]; return; }
        const maxP = room.mode === 'survival' ? 20 : 6;
    if ((room.mode === 'online' || room.mode === 'survival') && humans.length < maxP && !room.forceStart) {
      io.to(room.id).emit('waiting', { cnt: humans.length, max: maxP, mode: room.mode });
      return;
    }
    if (room.mode === 'survival' && !room.finished) {
      if (room.zoneR > 75) room.zoneR -= 0.14;
      alive.forEach(c => {
        if (Math.hypot(c.x - 400, c.y - 270) > room.zoneR) {
          c.hp -= 0.4;
          if (c.hp <= 0) { c.hp = 0; c.dead = true; }
        }
      });
      if (allCars.length >= 2 && alive.length <= 1) {
        room.finished = true;
        const win = alive;
        if (win && !win.isBot) { const u = getUser(win.name); u.gold += 1000; u.rank += 100; saveDB(); io.emit('db-update', Object.values(users)); }
        io.to(room.id).emit('survival-win', win ? win.name : 'Không ai');
      }
    }
    if (room.items.length < 8 && Math.random() < 0.05) {
      const types = ['nitro', 'shield', 'rocket', 'repair'];
      room.items.push({ id: room.itemId++, x: 80 + Math.random() * 640, y: 80 + Math.random() * 380, type: types[Math.floor(Math.random() * types.length)] });
    }
    const alive = allCars.filter(c => !c.dead);
    alive.filter(c => c.isBot).forEach(bot => {
      let target = alive.find(o => o.id !== bot.id), minD = Infinity;
      alive.forEach(o => { if (o.id !== bot.id) { const d = Math.hypot(o.x - bot.x, o.y - bot.y); if (d < minD) { minD = d; target = o; } } });
      if (target) {
        const desired = Math.atan2(target.y - bot.y, target.x - bot.x);
        let diff = desired - bot.angle;
        while (diff > Math.PI) diff -= Math.PI * 2; while (diff < -Math.PI) diff += Math.PI * 2;
        bot.angle += Math.sign(diff) * Math.min(Math.abs(diff), 0.08);
        if (minD < 180 && bot.nitroEnergy >= 60 && bot.nitro <= 0) { bot.nitro = 45; bot.nitroEnergy -= 50; }
        const pwr = (bot.nitro > 0 ? 1.35 : 0.72) * bot.spdMult;
        bot.vx += Math.cos(bot.angle) * pwr; bot.vy += Math.sin(bot.angle) * pwr;
        if (bot.rockets > 0 && Math.abs(diff) < 0.2 && minD < 320 && Math.random() < 0.05) {
          bot.rockets--; room.rockets.push({ x: bot.x + Math.cos(bot.angle) * 28, y: bot.y + Math.sin(bot.angle) * 28, angle: bot.angle, owner: bot.id, dmg: bot.dmgMult });
        }
      }
    });
    alive.forEach(c => {
      c.x += c.vx; c.y += c.vy; c.vx *= 0.93; c.vy *= 0.93;
      if (c.shield > 0) c.shield--; if (c.nitro > 0) c.nitro--; else if (c.nitroEnergy < 100) c.nitroEnergy = Math.min(100, c.nitroEnergy + 0.4);
      if (c.x < 24) { c.x = 24; c.vx = Math.abs(c.vx) * 0.7; } if (c.x > 776) { c.x = 776; c.vx = -Math.abs(c.vx) * 0.7; }
      if (c.y < 24) { c.y = 24; c.vy = Math.abs(c.vy) * 0.7; } if (c.y > 516) { c.y = 516; c.vy = -Math.abs(c.vy) * 0.7; }
      for (let i = room.items.length - 1; i >= 0; i--) {
        if (Math.hypot(c.x - room.items[i].x, c.y - room.items[i].y) < 30) {
          const it = room.items[i].type;
          if (it === 'nitro') c.nitroEnergy = 100; else if (it === 'shield') c.shield = 180;
          else if (it === 'rocket') c.rockets = (c.rockets || 0) + 1; else if (it === 'repair') c.hp = Math.min(c.maxHp, c.hp + Math.round(c.maxHp * 0.35));
          room.items.splice(i, 1);
        }
      }
    });
    allCars.filter(c => c.isBot && c.dead).forEach(bot => {
      bot.respawnTimer = (bot.respawnTimer || 0) + 1;
      if (bot.respawnTimer > 90) { bot.dead = false; bot.hp = bot.maxHp; bot.shield = 90; bot.respawnTimer = 0; bot.x = 100 + Math.random() * 600; bot.y = 100 + Math.random() * 340; }
    });
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i], b = alive[j], dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        if (dist < 38 && dist > 0) {
          const nx = dx / dist, ny = dy / dist, speedA = Math.hypot(a.vx, a.vy), speedB = Math.hypot(b.vx, b.vy), force = 8 + (speedA + speedB) * 0.8;
          a.vx -= nx * force; a.vy -= ny * force; b.vx += nx * force; b.vy += ny * force;
          if (speedA > speedB + 0.8 && b.shield <= 0) { b.hp -= Math.round(speedA * 3.2 * a.dmgMult); if (b.hp <= 0) { b.hp = 0; b.dead = true; a.score += 1; rewardKill(a); } }
          if (speedB > speedA + 0.8 && a.shield <= 0) { a.hp -= Math.round(speedB * 3.2 * b.dmgMult); if (a.hp <= 0) { a.hp = 0; a.dead = true; b.score += 1; rewardKill(b); } }
          io.to(room.id).emit('crash', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        }
      }
    }
    for (let i = room.rockets.length - 1; i >= 0; i--) {
      const r = room.rockets[i]; r.x += Math.cos(r.angle) * 14; r.y += Math.sin(r.angle) * 14;
      if (r.x < 0 || r.x > 800 || r.y < 0 || r.y > 540) { room.rockets.splice(i, 1); continue; }
      for (const c of alive) {
        if (c.id !== r.owner && Math.hypot(r.x - c.x, r.y - c.y) < 26) {
          if (c.shield <= 0) { c.hp -= Math.round(40 * (r.dmg || 1)); c.vx += Math.cos(r.angle) * 12; c.vy += Math.sin(r.angle) * 12; if (c.hp <= 0) { c.hp = 0; c.dead = true; const killer = room.cars[r.owner]; if (killer) { killer.score += 1; rewardKill(killer); } } }
          io.to(room.id).emit('crash', { x: r.x, y: r.y }); room.rockets.splice(i, 1); break;
        }
      }
    }
    io.to(room.id).emit('state', { cars: room.cars, items: room.items, rockets: room.rockets, zoneR: room.mode === 'survival' ? room.zoneR : 0 });
  });
}, 33);

io.on('connection', (socket) => {
  socket.emit('init-data', { specs: CAR_SPECS, users: Object.values(users) });
  socket.on('login-user', (name) => socket.emit('user-profile', getUser(name)));
  socket.on('buy-car', ({ name, carId }) => {
    const u = getUser(name), spec = CAR_SPECS[carId]; if (!spec) return;
    if (u.owned.includes(carId)) { u.selected = carId; saveDB(); socket.emit('user-profile', u); return; }
    if (u.gold >= spec.price) { u.gold -= spec.price; u.owned.push(carId); u.selected = carId; saveDB(); socket.emit('user-profile', u); io.emit('db-update', Object.values(users)); }
  });
  socket.on('join-mode', ({ mode, name1, name2 }) => {
    const u1 = getUser(name1), roomId = mode === 'online' ? 'online_arena_6p' : ('room_' + socket.id);
    socket.join(roomId); socket.roomId = roomId; const room = getOrCreateRoom(roomId, mode);
    if (mode === 'local2p') { const u2 = getUser(name2 || 'Người 2'); room.cars[socket.id + '_p1'] = createCar(socket.id + '_p1', u1.name, 0, u1.selected, false); room.cars[socket.id + '_p2'] = createCar(socket.id + '_p2', u2.name, 4, u2.selected, false); }
    else { room.cars[socket.id] = createCar(socket.id, u1.name, Object.keys(room.cars).length, u1.selected, false); }
  });
  socket.on('force-start', () => { const r = rooms[socket.roomId]; if (r) r.forceStart = true; });
    socket.on('drive', ({ carId, gas, turn, targetAngle }) => {
    const room = rooms[socket.roomId]; if (!room) return;
    const c = room.cars[carId]; if (!c || c.dead) return;
    if (typeof targetAngle === 'number') {
      let diff = targetAngle - c.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      c.angle += Math.sign(diff) * Math.min(Math.abs(diff), 0.14);
    } else {
      c.angle += turn * 0.09;
    }
    const p = (c.nitro > 0 ? 1.45 : 0.75) * gas * c.spdMult;
    c.vx += Math.cos(c.angle) * p; c.vy += Math.sin(c.angle) * p;
  });
  socket.on('boost', (carId) => { const room = rooms[socket.roomId]; if (!room) return; const c = room.cars[carId]; if (c && !c.dead && c.nitroEnergy >= 35 && c.nitro <= 0) { c.nitro = 45; c.nitroEnergy -= 35; c.vx += Math.cos(c.angle) * 7 * c.spdMult; c.vy += Math.sin(c.angle) * 7 * c.spdMult; } });
  socket.on('fire', (carId) => { const room = rooms[socket.roomId]; if (!room) return; const c = room.cars[carId]; if (c && !c.dead && c.rockets > 0) { c.rockets--; room.rockets.push({ x: c.x + Math.cos(c.angle) * 28, y: c.y + Math.sin(c.angle) * 28, angle: c.angle, owner: carId, dmg: c.dmgMult }); } });
  socket.on('respawn', (carId) => { const room = rooms[socket.roomId]; if (!room) return; const c = room.cars[carId]; if (c) { c.dead = false; c.hp = c.maxHp; c.shield = 90; c.nitroEnergy = 100; c.rockets = 1; c.x = 150 + Math.random() * 500; c.y = 120 + Math.random() * 300; c.vx = 0; c.vy = 0; } });
  socket.on('disconnect', () => { const room = rooms[socket.roomId]; if (room) { delete room.cars[socket.id]; delete room.cars[socket.id + '_p1']; delete room.cars[socket.id + '_p2']; } });
});
server.listen(process.env.PORT || 3003, () => console.log('CAR BATTLE ARENA FULL SHOP & RANK DANG CHAY TAI http://localhost:3003'));



