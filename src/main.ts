// Bubble Buddies — original-code bubble-capture platformer homage.
// Single-file canvas game: trap enemies in bubbles, pop for points, chain pops for fruit.
const cv = document.getElementById('game') as HTMLCanvasElement;
const ctx = cv.getContext('2d')!;
const W = 900, H = 640;

type Plat = { x: number; y: number; w: number; h: number };
const LAYOUTS: Plat[][] = [
  // layout 1: classic symmetric
  [
    { x: 0, y: 616, w: 900, h: 24 }, { x: 60, y: 520, w: 180, h: 16 }, { x: 660, y: 520, w: 180, h: 16 },
    { x: 270, y: 400, w: 360, h: 16 }, { x: 60, y: 280, w: 240, h: 16 }, { x: 600, y: 280, w: 240, h: 16 },
    { x: 330, y: 160, w: 240, h: 16 },
  ],
  // layout 2: steps
  [
    { x: 0, y: 616, w: 900, h: 24 }, { x: 40, y: 500, w: 140, h: 16 }, { x: 260, y: 420, w: 140, h: 16 },
    { x: 500, y: 340, w: 140, h: 16 }, { x: 710, y: 500, w: 150, h: 16 }, { x: 120, y: 240, w: 200, h: 16 },
    { x: 580, y: 180, w: 200, h: 16 }, { x: 360, y: 280, w: 180, h: 16 },
  ],
  // layout 3: towers
  [
    { x: 0, y: 616, w: 900, h: 24 }, { x: 90, y: 430, w: 90, h: 186 }, { x: 720, y: 430, w: 90, h: 186 },
    { x: 270, y: 320, w: 360, h: 16 }, { x: 180, y: 180, w: 150, h: 16 }, { x: 570, y: 180, w: 150, h: 16 },
    { x: 390, y: 480, w: 120, h: 16 },
  ],
];

interface Ent { x: number; y: number; vx: number; vy: number; w: number; h: number; dir: number; onGround: boolean }
interface Bubble { x: number; y: number; vx: number; vy: number; r: number; trapped: Enemy | null; age: number; hue: number }
type EKind = 'walker' | 'flyer' | 'hopper';
interface Enemy { x: number; y: number; vx: number; vy: number; kind: EKind; trapped: boolean; angry: boolean; t: number; squish: number; onGround: boolean }
interface Fruit { x: number; y: number; vy: number; t: number; pts: number; hue: number }
interface Player { x: number; y: number; vx: number; vy: number; dir: number; onGround: boolean; cd: number; hue: string; invuln: number; alive: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; hue: number }

const clamp = (v: number, a: number, b: number) => v < a ? a : v > b ? b : v;
const overlap = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number) =>
  ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;

// ---- audio (synth, no files) ----
let AC: AudioContext | null = null; let muted = false;
function ac(): AudioContext { if (!AC) AC = new AudioContext(); if (AC.state === 'suspended') void AC.resume(); return AC; }
function tone(f0: number, f1: number, dur: number, type: OscillatorType = 'square', gain = 0.05, delay = 0) {
  if (muted) return;
  try {
    const a = ac(), t = a.currentTime + delay;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  } catch { /* audio unavailable */ }
}
const sShoot = () => tone(880, 1320, 0.09, 'sine', 0.045);
const sPop = (chain: number) => { const b = 520 * Math.pow(1.12, chain); tone(b, b * 1.8, 0.07, 'triangle', 0.07); tone(b * 1.5, b * 2.4, 0.1, 'sine', 0.05, 0.03); };
const sFruit = (chain: number) => { const b = 660 * Math.pow(1.059, chain); [0, 4, 7, 12].forEach((s, i) => tone(b * Math.pow(2, s / 12), b * Math.pow(2, s / 12), 0.09, 'triangle', 0.055, i * 0.055)); };
const sJump = () => tone(300, 620, 0.12, 'sine', 0.05);
const sDie = () => { tone(500, 60, 0.5, 'sawtooth', 0.06); tone(250, 40, 0.6, 'triangle', 0.06, 0.08); };
const sLevel = () => [523, 659, 784, 1046].forEach((f, i) => tone(f, f, 0.14, 'triangle', 0.06, i * 0.09));

// ---- state ----
let mode: 'title' | 'play' | 'over' = 'title';
let twoP = false;
let plat: Plat[] = LAYOUTS[0];
let players: Player[] = [];
let enemies: Enemy[] = [];
let bubbles: Bubble[] = [];
let fruits: Fruit[] = [];
let parts: Particle[] = [];
let score = 0, best = +(localStorage.getItem('bubblebuddies-best') || 0);
let lives = 3, level = 1, levelT = 0, wardenT = 0, warden: Enemy | null = null;
let chain = 0, chainT = 0, shakeT = 0, flashT = 0, paused = false, nextExtra = 20000;
const keys = new Set<string>();
const touchBtn = { left: false, right: false, jump: false, fire: false };

function spawnPlayer(x: number, hue: string): Player {
  return { x, y: 560, vx: 0, vy: 0, dir: 1, onGround: false, cd: 0, hue, invuln: 1.2, alive: true };
}
function enemyFromPlat(kind: EKind, p: Plat): Enemy {
  const dir = Math.random() < 0.5 ? -1 : 1;
  if (kind === 'flyer') return { x: 120 + Math.random() * 660, y: 90 + Math.random() * 160, vx: dir * 70, vy: 0, kind, trapped: false, angry: false, t: Math.random() * 6, squish: 0, onGround: false };
  return { x: p.x + 20 + Math.random() * Math.max(10, p.w - 60), y: p.y - 30, vx: dir * (kind === 'hopper' ? 60 : 85), vy: 0, kind, trapped: false, angry: false, t: 0, squish: 0, onGround: false };
}
function loadLevel(n: number) {
  plat = LAYOUTS[(n - 1) % LAYOUTS.length];
  enemies = []; bubbles = []; fruits = []; parts = []; warden = null; wardenT = 0; levelT = 0;
  const speedUp = 1 + (n - 1) * 0.12;
  const skies = plat.filter(p => p.y > 200 && p.w < 400);
  const kinds: EKind[] = ['walker', 'walker', 'flyer', 'walker', 'hopper', 'flyer'];
  const count = Math.min(4 + n, 9);
  for (let i = 0; i < count; i++) {
    const k = kinds[i % kinds.length];
    const p = skies[i % skies.length] || plat[0];
    const e = enemyFromPlat(k, p);
    e.vx *= speedUp;
    enemies.push(e);
  }
  players.forEach((pl, i) => { pl.x = 200 + i * 440; pl.y = 560; pl.vx = 0; pl.vy = 0; pl.invuln = 1.2; pl.alive = true; });
}
function startGame(tp: boolean) {
  twoP = tp; score = 0; lives = 3; level = 1; chain = 0; chainT = 0; nextExtra = 20000;
  players = [spawnPlayer(200, '#00d9ff')];
  if (tp) players.push(spawnPlayer(640, '#00ff88'));
  loadLevel(1);
  mode = 'play'; paused = false;
  sLevel();
}
function burst(x: number, y: number, hue: number, n = 14) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 220;
    parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, life: 0.5 + Math.random() * 0.4, hue });
  }
}
function loseLife(pl: Player) {
  if (pl.invuln > 0) return;
  lives--; sDie(); shakeT = 0.35; flashT = 0.18;
  burst(pl.x + 14, pl.y + 14, pl.hue === '#00d9ff' ? 190 : 140, 22);
  if (lives < 0) { mode = 'over'; if (score > best) { best = score; localStorage.setItem('bubblebuddies-best', String(best)); } return; }
  players.forEach(p => { p.invuln = 1.6; });
  enemies = enemies.filter(e => e !== warden); warden = null; wardenT = 0;
}

function moveEnt(e: Ent, dt: number) {
  e.x += e.vx * dt;
  if (e.x < 8) { e.x = 8; e.dir = 1; e.vx = Math.abs(e.vx); }
  if (e.x + e.w > W - 8) { e.x = W - 8 - e.w; e.dir = -1; e.vx = -Math.abs(e.vx); }
  e.y += e.vy * dt;
  e.onGround = false;
  for (const p of plat) {
    if (overlap(e.x, e.y, e.w, e.h, p.x, p.y, p.w, p.h)) {
      if (e.vy >= 0 && e.y + e.h - e.vy * dt <= p.y + 6) { e.y = p.y - e.h; e.vy = 0; e.onGround = true; }
      else if (e.vy < 0 && e.y - e.vy * dt >= p.y + p.h - 6) { e.y = p.y + p.h; e.vy = 0; }
      else { e.x += e.vx > 0 ? -2 : 2; e.vx = -e.vx; e.dir = -e.dir; }
    }
  }
  if (e.y > H + 40) { e.y = 40; e.vy = 0; }
}

const P_CTRL = [
  { left: 'a', right: 'd', jump: 'w', fire: 'g' },
  { left: 'arrowleft', right: 'arrowright', jump: 'arrowup', fire: '/' },
];
const GRAV = 2100;

function updatePlayer(pl: Player, idx: number, dt: number) {
  if (!pl.alive) return;
  pl.cd -= dt; pl.invuln -= dt;
  const c = P_CTRL[idx];
  const isP1 = idx === 0;
  const left = keys.has(c.left) || (isP1 && touchBtn.left);
  const right = keys.has(c.right) || (isP1 && touchBtn.right);
  const jumpK = keys.has(c.jump) || (isP1 && touchBtn.jump);
  const fireK = keys.has(c.fire) || (isP1 && touchBtn.fire);
  const SPD = 275;
  pl.vx = (right ? SPD : 0) - (left ? SPD : 0);
  if (pl.vx !== 0) pl.dir = pl.vx > 0 ? 1 : -1;
  pl.vy += GRAV * dt;
  const wasGround = pl.onGround;
  const ent = pl as unknown as Ent & { w: number; h: number };
  (ent as Ent).w = 28; (ent as Ent).h = 30;
  moveEnt(ent, dt);
  if (jumpK && wasGround) { pl.vy = -820; sJump(); }
  if (!jumpK && pl.vy < -330) pl.vy = -330;
  if (fireK && pl.cd <= 0) {
    pl.cd = 0.28;
    bubbles.push({ x: pl.x + 14 + pl.dir * 22, y: pl.y + 12, vx: pl.dir * 420, vy: -30, r: 15, trapped: null, age: 0, hue: idx === 0 ? 190 : 140 });
    sShoot();
  }
  // enemy touch
  const hit = (ex: number, ey: number, ew: number, eh: number) => overlap(pl.x + 3, pl.y + 3, 22, 24, ex, ey, ew, eh);
  for (const e of enemies) {
    if (!e.trapped && hit(e.x, e.y, 26, 26)) { loseLife(pl); return; }
  }
  if (warden && hit(warden.x, warden.y, 34, 30)) { loseLife(pl); return; }
  // trapped-bubble pop by touch
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    if (b.trapped && Math.hypot(b.x - (pl.x + 14), b.y - (pl.y + 15)) < 26) popBubble(i);
  }
  // fruit pickup
  for (let i = fruits.length - 1; i >= 0; i--) {
    const f = fruits[i];
    if (Math.hypot(f.x - (pl.x + 14), f.y - (pl.y + 15)) < 24) { score += f.pts; sFruit(chain); burst(f.x, f.y, f.hue, 10); fruits.splice(i, 1); }
  }
}

function popBubble(i: number) {
  const b = bubbles[i];
  if (!b.trapped) return;
  const e = b.trapped;
  chain = chainT > 0 ? chain + 1 : 0;
  chainT = 1.4;
  const base = e.kind === 'flyer' ? 200 : e.kind === 'hopper' ? 300 : 100;
  const pts = base * (1 + chain);
  score += pts;
  burst(b.x, b.y, b.hue, 16);
  sPop(chain);
  fruits.push({ x: b.x, y: b.y, vy: -40, t: 8, pts: 300 * (1 + chain) + pts, hue: chain % 2 ? 45 : 320 });
  const ei = enemies.indexOf(e);
  if (ei >= 0) enemies.splice(ei, 1);
  bubbles.splice(i, 1);
  if (score >= nextExtra) { nextExtra += 20000; lives = Math.min(6, lives + 1); tone(784, 784, 0.12, 'triangle', 0.06); tone(1046, 1046, 0.18, 'triangle', 0.06, 0.09); }
}

function update(dt: number) {
  levelT += dt;
  if (!warden) {
    wardenT += dt;
    if (wardenT > 25 && enemies.length > 0) {
      warden = { x: 440, y: 60, vx: 150, vy: 0, kind: 'flyer', trapped: false, angry: true, t: 0, squish: 0, onGround: false };
      tone(180, 90, 0.4, 'sawtooth', 0.06);
    }
  }
  players.forEach((pl, i) => updatePlayer(pl, i, dt));
  if (mode !== 'play') return;
  if (chainT > 0) { chainT -= dt; if (chainT <= 0) chain = 0; }
  // bubbles
  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    b.age += dt;
    if (!b.trapped) {
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.vy -= 60 * dt;
      if (b.x < 22 || b.x > W - 22) { b.x = clamp(b.x, 22, W - 22); b.vx = 0; }
      if (b.y < 40) { b.y = 40; b.vy = 0; }
      // trap check
      for (const e of enemies) {
        if (e.trapped) continue;
        if (!warden || e !== warden) {
          if (Math.hypot(b.x - (e.x + 13), b.y - (e.y + 13)) < 26) { b.trapped = e; e.trapped = true; e.t = 0; break; }
        }
      }
      if (b.age > 2.2) { b.vx = 0; }
    } else {
      const e = b.trapped;
      e.t += dt;
      b.y -= (e.angry ? 46 : 66) * dt;
      b.x += Math.sin(b.age * 3) * 14 * dt;
      e.x = b.x - 13; e.y = b.y - 13;
      if (e.t > 6) { // break out angry
        e.trapped = false; e.angry = true;
        e.vx = (Math.random() < 0.5 ? -1 : 1) * 190; e.vy = -260;
        burst(b.x, b.y, b.hue, 10);
        bubbles.splice(i, 1); continue;
      }
      if (b.y < 36) { // reached top -> auto pop score
        popBubble(i); continue;
      }
    }
    if (b.age > 14 && !b.trapped) bubbles.splice(i, 1);
  }
  // enemies
  const target = players.filter(p => p.alive).sort((a, b2) => Math.abs(a.x - 450) - Math.abs(b2.x - 450))[0];
  for (const e of enemies) {
    if (e.trapped) continue;
    e.t += dt; e.squish = Math.max(0, e.squish - dt);
    const ent = e as unknown as Ent & { w: number; h: number; onGround: boolean };
    (ent as Ent).w = 26; (ent as Ent).h = 26;
    if (e.kind === 'walker') {
      e.vy += GRAV * 0.9 * dt;
      moveEnt(ent, dt);
      if (e.onGround && Math.random() < dt * 0.4) e.vx = (Math.random() < 0.5 ? -1 : 1) * Math.abs(e.vx);
    } else if (e.kind === 'flyer') {
      e.x += e.vx * dt; e.y += Math.sin(e.t * 3.1) * 55 * dt + (e.angry ? 30 : 0) * dt;
      if (e.x < 20 || e.x > W - 46) e.vx = -e.vx;
      e.y = clamp(e.y, 50, 560);
    } else { // hopper
      e.vy += GRAV * dt;
      moveEnt(ent, dt);
      if (ent.onGround && target) {
        e.vy = -620; e.vx = clamp((target.x - e.x) * 1.4, -210, 210);
      }
    }
    if (e.y > H + 30) { e.x = 100 + Math.random() * 700; e.y = 60; e.vy = 0; }
  }
  // warden
  if (warden) {
    const w = warden;
    w.t += dt;
    if (target) {
      const dx = target.x - w.x, dy = (target.y - 170) - w.y;
      const d = Math.hypot(dx, dy) || 1;
      const sp = 165 + level * 6;
      w.x += (dx / d) * sp * dt; w.y += (dy / d) * sp * dt;
    }
    w.x = clamp(w.x, 24, W - 58); w.y = clamp(w.y, 50, 400);
    if (w.t > 30) { warden = null; wardenT = 0; }
  }
  // fruits
  for (let i = fruits.length - 1; i >= 0; i--) {
    const f = fruits[i];
    f.t -= dt; f.vy += 300 * dt; f.y += f.vy * dt;
    for (const p of plat) if (overlap(f.x - 8, f.y - 8, 16, 16, p.x, p.y, p.w, p.h) && f.vy > 0) { f.y = p.y - 10; f.vy = 0; }
    if (f.t <= 0) fruits.splice(i, 1);
  }
  // particles
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 500 * dt;
    if (p.life <= 0) parts.splice(i, 1);
  }
  if (enemies.length === 0 && mode === 'play') {
    level++; sLevel();
    score += 200 * level;
    loadLevel(level);
  }
  if (score > best) { best = score; localStorage.setItem('bubblebuddies-best', String(best)); }
}

// ---- drawing ----
function rr(x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawPlayer(pl: Player, idx: number) {
  if (!pl.alive) return;
  if (pl.invuln > 0 && Math.floor(performance.now() / 90) % 2 === 0) return;
  const cx = pl.x + 14, cy = pl.y + 15;
  ctx.save(); ctx.translate(cx, cy); ctx.scale(pl.dir, 1);
  ctx.shadowColor = idx === 0 ? '#00d9ff' : '#00ff88'; ctx.shadowBlur = 14;
  // body (round bubble-dragon blob)
  ctx.fillStyle = idx === 0 ? '#0e4d66' : '#0e5c3a';
  ctx.beginPath(); ctx.ellipse(0, 2, 14, 12, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = pl.hue; ctx.lineWidth = 2; ctx.stroke();
  // snout
  ctx.fillStyle = idx === 0 ? '#7fe7ff' : '#8dffc4';
  ctx.beginPath(); ctx.ellipse(11, 4, 6, 4, 0, 0, Math.PI * 2); ctx.fill();
  // eye
  ctx.fillStyle = '#eaffff'; ctx.beginPath(); ctx.arc(5, -3, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#06222e'; ctx.beginPath(); ctx.arc(6.2, -3, 1.7, 0, Math.PI * 2); ctx.fill();
  // horns
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath(); ctx.moveTo(-6, -9); ctx.lineTo(-9, -16); ctx.lineTo(-2, -11); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(2, -11); ctx.lineTo(1, -18); ctx.lineTo(7, -12); ctx.closePath(); ctx.fill();
  // feet
  ctx.fillStyle = pl.hue;
  ctx.fillRect(-10, 11, 7, 4); ctx.fillRect(4, 11, 7, 4);
  ctx.restore();
  ctx.save();
  ctx.font = '700 11px "Courier New",monospace'; ctx.textAlign = 'center';
  ctx.fillStyle = pl.hue;
  ctx.fillText(idx === 0 ? 'PIP' : 'POP', cx, pl.y - 8);
  ctx.restore();
}
function drawEnemy(e: Enemy) {
  const cx = e.x + 13, cy = e.y + 13;
  ctx.save(); ctx.translate(cx, cy);
  const col = e.angry ? '#ff5470' : e.kind === 'walker' ? '#ffb347' : e.kind === 'flyer' ? '#7fe7ff' : '#c792ff';
  ctx.strokeStyle = col; ctx.lineWidth = 2.4; ctx.shadowColor = col; ctx.shadowBlur = 12;
  if (e.kind === 'walker') {
    // round blob with feet
    ctx.beginPath(); ctx.ellipse(0, 0, 12, 10, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-8, 9); ctx.lineTo(-5, 13); ctx.lineTo(-1, 10); ctx.lineTo(2, 13); ctx.lineTo(6, 10); ctx.lineTo(9, 13); ctx.stroke();
  } else if (e.kind === 'flyer') {
    // bat-ish wings
    const f = Math.sin(e.t * 14) * 5;
    ctx.beginPath();
    ctx.moveTo(-14, -4 - f); ctx.quadraticCurveTo(-7, -9, 0, -3); ctx.quadraticCurveTo(7, -9, 14, -4 - f);
    ctx.quadraticCurveTo(7, 1, 0, 0); ctx.quadraticCurveTo(-7, 1, -14, -4 - f);
    ctx.stroke();
  } else {
    // hopper: diamond hopper
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(11, 0); ctx.lineTo(0, 13); ctx.lineTo(-11, 0); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.stroke();
  }
  // eyes
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(-4, -2, 2.2, 0, Math.PI * 2); ctx.arc(4, -2, 2.2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function draw() {
  ctx.save();
  if (shakeT > 0) { const m = shakeT * 14; ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m); }
  // bg
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#071120'); g.addColorStop(0.7, '#050a14'); g.addColorStop(1, '#04060c');
  ctx.fillStyle = g; ctx.fillRect(-20, -20, W + 40, H + 40);
  // grid dots
  ctx.fillStyle = 'rgba(0,217,255,0.05)';
  for (let x = 30; x < W; x += 30) for (let y = 30; y < H; y += 30) { ctx.beginPath(); ctx.arc(x, y, 1.4, 0, Math.PI * 2); ctx.fill(); }
  // platforms
  for (const p of plat) {
    ctx.fillStyle = '#12263f'; ctx.fillRect(p.x, p.y, p.w, p.h);
    ctx.fillStyle = '#1d4b74'; ctx.fillRect(p.x, p.y, p.w, 4);
    ctx.strokeStyle = 'rgba(0,217,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
  }
  // side walls
  ctx.fillStyle = '#12263f'; ctx.fillRect(0, 0, 8, H); ctx.fillRect(W - 8, 0, 8, H);
  // fruits
  for (const f of fruits) {
    ctx.save(); ctx.translate(f.x, f.y);
    ctx.shadowColor = `hsl(${f.hue} 100% 65%)`; ctx.shadowBlur = 12;
    ctx.fillStyle = `hsl(${f.hue} 90% 60%)`;
    ctx.beginPath(); ctx.arc(0, 2, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a2e16'; ctx.fillRect(-1, -11, 2, 6);
    ctx.restore();
  }
  // bubbles
  for (const b of bubbles) {
    ctx.save();
    const wob = 1 + Math.sin(b.age * 6) * 0.04;
    ctx.translate(b.x, b.y); ctx.scale(wob, 2 - wob);
    const hue = b.trapped ? (b.trapped.angry ? 350 : 190) : 200;
    ctx.strokeStyle = `hsla(${hue},100%,75%,0.9)`; ctx.lineWidth = 2;
    ctx.shadowColor = `hsla(${hue},100%,70%,0.8)`; ctx.shadowBlur = 10;
    ctx.beginPath(); ctx.arc(0, 0, b.r, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(160,230,255,0.10)'; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.arc(-b.r * 0.35, -b.r * 0.4, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (b.trapped) {
      // draw captive inside (offset draw via save/restore around enemy)
      const e = b.trapped;
      const sx = e.x, sy = e.y;
      ctx.save(); ctx.translate(b.x, b.y); ctx.translate(-b.x, -b.y);
      drawEnemy(e);
      ctx.restore();
      void sx; void sy;
      if (e.t > 4.5) { // about to break out
        ctx.fillStyle = '#ff5470'; ctx.font = '700 13px "Courier New",monospace'; ctx.textAlign = 'center';
        ctx.fillText('!', b.x, b.y - 22);
      }
    }
  }
  // enemies
  for (const e of enemies) if (!e.trapped) drawEnemy(e);
  // warden
  if (warden) {
    const w = warden;
    ctx.save(); ctx.translate(w.x + 17, w.y + 15);
    ctx.strokeStyle = '#ff5470'; ctx.lineWidth = 3; ctx.shadowColor = '#ff5470'; ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ff5470';
    ctx.beginPath(); ctx.arc(-5, -3, 3, 0, Math.PI * 2); ctx.arc(5, -3, 3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-8, 7); ctx.lineTo(0, 12); ctx.lineTo(8, 7); ctx.stroke();
    ctx.restore();
  }
  // players
  players.forEach((pl, i) => drawPlayer(pl, i));
  // particles
  for (const p of parts) {
    ctx.fillStyle = `hsla(${p.hue},100%,70%,${Math.max(0, p.life * 1.6)})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2); ctx.fill();
  }
  // HUD
  ctx.font = '700 13px "Courier New",monospace'; ctx.textAlign = 'left';
  ctx.fillStyle = '#8fb8d8'; ctx.fillText('SCORE', 16, 24);
  ctx.fillStyle = '#eaffff'; ctx.font = '700 22px "Courier New",monospace';
  ctx.fillText(String(score).padStart(6, '0'), 16, 48);
  ctx.font = '700 12px "Courier New",monospace'; ctx.textAlign = 'center';
  ctx.fillStyle = '#8fb8d8'; ctx.fillText('WAVE', W / 2, 24);
  ctx.fillStyle = '#eaffff'; ctx.font = '700 22px "Courier New",monospace';
  ctx.fillText(String(level), W / 2, 48);
  ctx.textAlign = 'right';
  ctx.font = '700 12px "Courier New",monospace'; ctx.fillStyle = '#8fb8d8';
  ctx.fillText('BEST', W - 16, 24);
  ctx.fillStyle = '#eaffff'; ctx.font = '700 22px "Courier New",monospace';
  ctx.fillText(String(best).padStart(6, '0'), W - 16, 48);
  // lives
  for (let i = 0; i < Math.max(0, lives); i++) {
    const x = W - 130 + i * 26, y = 66;
    ctx.fillStyle = '#ff7ab0'; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x - 2, y - 2, 2, 0, Math.PI * 2); ctx.fill();
  }
  if (chain > 0 && chainT > 0) {
    ctx.textAlign = 'center'; ctx.font = '700 20px "Courier New",monospace';
    ctx.fillStyle = '#ffe9a8';
    ctx.fillText('CHAIN x' + (chain + 1), W / 2, 96);
  }
  if (flashT > 0) { ctx.fillStyle = `rgba(255,60,80,${flashT * 0.5})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();

  if (mode === 'title') drawTitle();
  if (mode === 'over') drawOver();
  if (paused && mode === 'play') {
    ctx.fillStyle = 'rgba(4,8,16,0.72)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.fillStyle = '#eaffff';
    ctx.font = '700 44px "Courier New",monospace'; ctx.fillText('PAUSED', W / 2, H / 2);
    ctx.font = '400 16px "Courier New",monospace'; ctx.fillStyle = '#8fb8d8';
    ctx.fillText('P to resume · M to ' + (muted ? 'unmute' : 'mute'), W / 2, H / 2 + 36);
  }
}
function panel() {
  ctx.fillStyle = 'rgba(4,8,16,0.78)';
  rr(W / 2 - 320, 120, 640, 400, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(0,217,255,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function drawTitle() {
  panel();
  ctx.textAlign = 'center';
  const pulse = 1 + Math.sin(performance.now() / 500) * 0.02;
  ctx.save(); ctx.translate(W / 2, 205); ctx.scale(pulse, pulse);
  ctx.font = '700 54px "Courier New",monospace';
  ctx.shadowColor = '#00d9ff'; ctx.shadowBlur = 22;
  ctx.fillStyle = '#7fe7ff'; ctx.fillText('BUBBLE', 0, 0);
  ctx.shadowColor = '#00ff88'; ctx.fillStyle = '#8dffc4'; ctx.fillText('BUDDIES', 0, 58);
  ctx.restore();
  ctx.font = '400 16px "Courier New",monospace'; ctx.fillStyle = '#8fb8d8';
  ctx.fillText('Trap the critters. Pop the bubbles. Mind the Warden.', W / 2, 292);
  ctx.font = '700 20px "Courier New",monospace'; ctx.fillStyle = '#eaffff';
  ctx.fillText('[1] ONE PLAYER      [2] TWO PLAYERS', W / 2, 340);
  ctx.font = '400 15px "Courier New",monospace'; ctx.fillStyle = '#9fc4e0';
  ctx.fillText('PIP: A/D move · W jump · G bubble      POP: ←/→ move · ↑ jump · / bubble', W / 2, 386);
  ctx.fillText('P pause · M mute · touch buttons on mobile', W / 2, 412);
  ctx.fillStyle = '#ffe9a8'; ctx.font = '700 15px "Courier New",monospace';
  ctx.fillText('BEST ' + String(best).padStart(6, '0'), W / 2, 456);
}
function drawOver() {
  panel();
  ctx.textAlign = 'center';
  ctx.font = '700 42px "Courier New",monospace';
  ctx.shadowColor = '#ff5470'; ctx.shadowBlur = 18; ctx.fillStyle = '#ffb3c2';
  ctx.fillText('GAME OVER', W / 2, 230);
  ctx.shadowBlur = 0;
  ctx.font = '400 19px "Courier New",monospace'; ctx.fillStyle = '#eaffff';
  ctx.fillText('SCORE  ' + String(score).padStart(6, '0'), W / 2, 300);
  ctx.fillStyle = '#ffe9a8';
  ctx.fillText('BEST  ' + String(best).padStart(6, '0'), W / 2, 336);
  ctx.font = '700 18px "Courier New",monospace'; ctx.fillStyle = '#7fe7ff';
  ctx.fillText(score >= best && score > 0 ? '★ NEW BEST! ★' : 'PRESS ENTER TO RETRY', W / 2, 396);
}

// ---- input ----
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k);
  if (k === 'm') { muted = !muted; }
  if (k === 'p' && mode === 'play') paused = !paused;
  if (mode === 'title' && k === '1') startGame(false);
  if (mode === 'title' && k === '2') startGame(true);
  if (mode === 'over' && (k === 'enter' || k === ' ')) startGame(twoP);
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
cv.addEventListener('pointerdown', () => {
  if (mode === 'title') startGame(false);
  else if (mode === 'over') startGame(twoP);
});
document.querySelectorAll<HTMLButtonElement>('#touch button').forEach(btn => {
  const k = btn.dataset.k as keyof typeof touchBtn;
  const on = (e: Event) => { e.preventDefault(); touchBtn[k] = true; if (mode === 'title') startGame(false); else if (mode === 'over') startGame(twoP); };
  const off = (e: Event) => { e.preventDefault(); touchBtn[k] = false; };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointerleave', off);
  btn.addEventListener('pointercancel', off);
});

// attract-mode backdrop on title: a few decorative enemies wandering
players = [spawnPlayer(200, '#00d9ff')];
plat = LAYOUTS[0];
loadLevel(1);
mode = 'title';

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  if (shakeT > 0) shakeT -= dt;
  if (flashT > 0) flashT -= dt;
  if (mode === 'play' && !paused) update(dt);
  else if (mode === 'title') {
    // gentle attract drift: enemies wander, player idle-bobs
    for (const e of enemies) {
      if (e.trapped) continue;
      e.t += dt;
      const ent = e as unknown as Ent & { w: number; h: number; onGround: boolean };
      (ent as Ent).w = 26; (ent as Ent).h = 26;
      if (e.kind === 'flyer') { e.x += e.vx * dt; e.y += Math.sin(e.t * 3.1) * 40 * dt; if (e.x < 20 || e.x > W - 46) e.vx = -e.vx; e.y = clamp(e.y, 50, 560); }
      else { e.vy += GRAV * 0.9 * dt; moveEnt(ent, dt); }
    }
  }
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// debug/testing hooks (used by verification scripts)
export const __bb = {
  get mode() { return mode; },
  get score() { return score; },
  get level() { return level; },
  get enemies() { return enemies.length; },
  start: (tp = false) => startGame(tp),
  spawnTrap: () => {
    const e = enemies.find(x => !x.trapped);
    if (e) bubbles.push({ x: e.x + 13, y: e.y + 13, vx: 0, vy: 0, r: 16, trapped: e, age: 0, hue: 190 });
    const idx = bubbles.length - 1;
    if (idx >= 0) popBubble(idx);
  },
};
(window as unknown as { __bb: typeof __bb }).__bb = __bb;
