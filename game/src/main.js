// House Call — an original top-down curling duel against a computer skip.
// Four ends, eight stones a side per end, hammer, sweeping, takeouts and
// guards. Plain canvas, no libraries, no network, sounds made with WebAudio.
'use strict';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

// Sheet geometry (logical pixels). The hack is on the left, the house right.
const SHEET = { x0: 64, x1: 1216, y0: 168, y1: 592, cy: 380 };
const HACK = { x: 168, y: SHEET.cy };
const HOUSE = { x: 1028, y: SHEET.cy, r: 152 };
const HOG_FAR = 884;            // a delivered stone must cross this line
const STONE_R = 17;
const FRICTION = 54;            // px/s^2 of ice drag
const SWEEP_FRICTION = 30;      // sweeping warms the ice: the stone runs on
const ENDS = 4, STONES_PER_END = 8;
const TEAMS = [
  { name: 'YOU', short: 'RED', handle: '#d92b2b', dark: '#8f1414', light: '#ff7a6b' },
  { name: 'CPU SKIP', short: 'YEL', handle: '#f2b705', dark: '#9a7200', light: '#ffe066' },
];

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');           // start | play | end (screenshots)
let seed = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;
function rand() {                              // deterministic for screenshots
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Pebble texture on the ice, fixed so the sheet never shimmers.
const pebbles = [];
for (let i = 0; i < 900; i++) {
  pebbles.push({ x: SHEET.x0 + rand() * (SHEET.x1 - SHEET.x0),
                 y: SHEET.y0 + rand() * (SHEET.y1 - SHEET.y0), r: 0.6 + rand() * 1.5 });
}

const G = {
  state: 'title',          // title | aim | charge | sliding | aiWait | endScore | matchEnd
  paused: false, muted: false,
  end: 1, hammer: 1,       // CPU holds the hammer in the first end
  score: [0, 0], endScores: [],
  stones: [],              // {x,y,vx,vy,team,spin,moving,delivered}
  thrown: [0, 0], turn: 0,
  aimAngle: 0, power: 0, powerDir: 1, spin: 1,
  sweeping: false, sweepMeter: 1,
  message: '', messageT: 0,
  aiTimer: 0, aiPlan: null,
  trail: [], chips: [], shake: 0,
  lastEndText: '', winnerText: '',
  time: 0,
};

function say(text) {
  G.message = text; G.messageT = 4;
  if (statusEl) statusEl.textContent = text;
}
function stonesLeft(team) { return STONES_PER_END - G.thrown[team]; }
function currentTeam() {
  // The hammer team throws last, so the other team leads off every end.
  const lead = 1 - G.hammer;
  const total = G.thrown[0] + G.thrown[1];
  return total % 2 === 0 ? lead : G.hammer;
}
function inHouse(s) { return dist(s, HOUSE) <= HOUSE.r + STONE_R * 0.4; }
function houseStones() {
  return G.stones.filter(inHouse).sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE));
}
function countingTeam() {
  const hs = houseStones();
  return hs.length ? hs[0].team : -1;
}

function newMatch() {
  G.end = 1; G.hammer = 1; G.score = [0, 0]; G.endScores = [];
  startEnd();
}
function startEnd() {
  G.stones = []; G.thrown = [0, 0]; G.trail = []; G.chips = [];
  G.sweepMeter = 1; G.spin = 1; G.aimAngle = 0; G.power = 0;
  say(`End ${G.end} of ${ENDS} — ${TEAMS[G.hammer].name} hold${G.hammer ? 's' : ''} the hammer.`);
  nextTurn();
}
function nextTurn() {
  if (G.thrown[0] >= STONES_PER_END && G.thrown[1] >= STONES_PER_END) return scoreEnd();
  G.turn = currentTeam();
  G.power = 0; G.sweeping = false;
  if (G.turn === 0) {
    G.state = 'aim';
    say(stonesLeft(0) === 1 && G.hammer === 0
      ? 'Last stone of the end — the hammer is yours. Make it count.'
      : 'Your stone. Aim, then hold and release to throw.');
  } else {
    G.state = 'aiWait'; G.aiTimer = 1.15; G.aiPlan = planAiShot();
    say('The CPU skip is reading the house…');
  }
}

function throwStone(team, angle, power, spin) {
  const speed = 250 + power * 390;             // draw ≈ 0.18, takeout ≈ 0.75+
  const s = {
    x: HACK.x, y: HACK.y,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    team, spin, moving: true, delivered: true, crossedHog: false,
  };
  G.stones.push(s);
  G.thrown[team]++;
  G.state = 'sliding'; G.sweeping = false;
  rumbleStart();
  return s;
}

// Predicted path of a stone thrown with the current aim (no collisions),
// so the curl can be read before committing to the shot.
function predictPath(angle, power, spin) {
  const pts = [];
  let x = HACK.x, y = HACK.y;
  let vx = Math.cos(angle) * (250 + power * 390);
  let vy = Math.sin(angle) * (250 + power * 390);
  const dt = 1 / 30;
  for (let i = 0; i < 420; i++) {
    const sp = Math.hypot(vx, vy);
    if (sp < 4) break;
    const curl = spin * 7.5 * (1 - sp / 760);
    const px = -vy / sp, py = vx / sp;
    vx += px * curl * dt; vy += py * curl * dt;
    const drag = Math.max(0, sp - FRICTION * dt) / sp;
    vx *= drag; vy *= drag;
    x += vx * dt; y += vy * dt;
    if (i % 4 === 0) pts.push({ x, y });
    if (x > SHEET.x1 || y < SHEET.y0 - 20 || y > SHEET.y1 + 20) break;
  }
  pts.push({ x, y });
  return pts;
}
// Angle that lands a draw on (tx,ty) after curl, found by trying a fan of
// angles against the same simulation the aim guide uses.
function solveDraw(tx, ty, spin, extraSpeed) {
  const d = Math.hypot(tx - HACK.x, ty - HACK.y);
  const speed = Math.sqrt(2 * FRICTION * d) + (extraSpeed || 0);
  const power = clamp((speed - 250) / 390, 0.02, 1);
  const base = Math.atan2(ty - HACK.y, tx - HACK.x);
  let best = base, bestErr = 1e9;
  for (let k = -40; k <= 40; k++) {
    const a = base + k * 0.0022;
    const pts = predictPath(a, power, spin);
    const end = pts[pts.length - 1];
    const err = Math.hypot(end.x - tx, end.y - ty);
    if (err < bestErr) { bestErr = err; best = a; }
  }
  return { angle: best, power };
}

// The CPU skip: take out a counting stone it can reach, guard its own
// counter, or draw to the button — with human-sized error either way.
function planAiShot() {
  const hs = houseStones();
  const mine = stonesLeft(1), theirs = stonesLeft(0);
  const spin = rand() < 0.5 ? -1 : 1;
  const err = () => (rand() - 0.5) * 0.011;
  const pErr = () => (rand() - 0.5) * 0.045;
  let plan = null;
  if (hs.length && hs[0].team === 0 && (mine > 1 || theirs === 0)) {
    // Peel the shot stone out of the house.
    const t = hs[0];
    const shot = solveDraw(t.x, t.y, spin, 150 + rand() * 60);
    plan = { ...shot, spin, note: 'takeout' };
  } else if (hs.length && hs[0].team === 1 && mine > 1 && theirs > 0) {
    // Guard the counter, short of the house on the centre line side.
    const gx = HOUSE.x - HOUSE.r - 92;
    const gy = clamp(hs[0].y, SHEET.cy - 70, SHEET.cy + 70);
    plan = { ...solveDraw(gx, gy, spin, 0), spin, note: 'guard' };
  } else {
    // Draw toward the button, favouring the side away from traffic.
    const side = hs.length && hs[0].y < SHEET.cy ? 46 : -46;
    const tx = HOUSE.x + (rand() - 0.5) * 40;
    const ty = HOUSE.y + side * rand();
    plan = { ...solveDraw(tx, ty, spin, 0), spin, note: 'draw' };
  }
  plan.angle += err();
  plan.power = clamp(plan.power + pErr(), 0.03, 1);
  return plan;
}

// ---- physics -------------------------------------------------------------
function stepPhysics(dt) {
  let anyMoving = false;
  for (const s of G.stones) {
    if (!s.moving) continue;
    anyMoving = true;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > 0.01) {
      const isDelivered = s.delivered && G.state === 'sliding';
      const sweeping = isDelivered && G.sweeping && G.sweepMeter > 0;
      const fric = sweeping ? SWEEP_FRICTION : FRICTION;
      const curl = s.spin * 7.5 * (1 - sp / 760) * (sweeping ? 0.55 : 1);
      s.vx += (-s.vy / sp) * curl * dt;
      s.vy += (s.vx / sp) * curl * dt;
      const drag = Math.max(0, sp - fric * dt) / sp;
      s.vx *= drag; s.vy *= drag;
      s.x += s.vx * dt; s.y += s.vy * dt;
      if (sweeping) {
        G.sweepMeter = Math.max(0, G.sweepMeter - dt * 0.42);
        G.trail.push({ x: s.x + 26, y: s.y, life: 1 });
      }
      if (Math.hypot(s.vx, s.vy) < 5) { s.vx = 0; s.vy = 0; s.moving = false; }
    } else s.moving = false;
    if (s.x > HOG_FAR) s.crossedHog = true;
  }
  // Stone-on-stone: equal masses, near-elastic, with a little energy loss.
  for (let i = 0; i < G.stones.length; i++) {
    for (let j = i + 1; j < G.stones.length; j++) {
      const a = G.stones[i], b = G.stones[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy), min = STONE_R * 2;
      if (d === 0 || d >= min) continue;
      const nx = dx / d, ny = dy / d, push = (min - d) / 2;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const along = rvx * nx + rvy * ny;
      if (along < 0) {
        const impulse = -along * 0.94;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        a.moving = b.moving = true;
        a.delivered = b.delivered = false;
        clack(Math.min(1, -along / 320));
        spawnChips((a.x + b.x) / 2, (a.y + b.y) / 2, Math.min(14, 4 + -along / 28));
        if (-along > 240) G.shake = Math.min(5, -along / 90);
      }
    }
  }
  return anyMoving;
}
function spawnChips(x, y, n) {
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, v = 30 + rand() * 110;
    G.chips.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.55 });
  }
}
function settleStones() {
  const before = G.stones.length;
  G.stones = G.stones.filter(s => {
    if (s.y < SHEET.y0 + 4 || s.y > SHEET.y1 - 4 || s.x > SHEET.x1 - 6) return false;
    if (s.delivered && !s.crossedHog) return false;   // hog-line violation
    return true;
  });
  for (const s of G.stones) s.delivered = false;
  return before - G.stones.length;
}
function scoreEnd() {
  const hs = houseStones();
  let text, scorer = -1, points = 0;
  if (!hs.length) {
    text = 'Blank end — nobody counts.';
  } else {
    scorer = hs[0].team;
    const bestOther = hs.find(s => s.team !== scorer);
    const limit = bestOther ? dist(bestOther, HOUSE) : Infinity;
    points = hs.filter(s => s.team === scorer && dist(s, HOUSE) < limit).length;
    G.score[scorer] += points;
    text = `${TEAMS[scorer].name} score${scorer ? 's' : ''} ${points} in end ${G.end}.`;
  }
  G.endScores.push([scorer === 0 ? points : 0, scorer === 1 ? points : 0]);
  G.lastEndText = text;
  if (scorer >= 0) G.hammer = 1 - scorer;              // blank: hammer stays
  if (G.end >= ENDS) {
    G.state = 'matchEnd';
    G.winnerText = G.score[0] === G.score[1]
      ? 'A dead heat on the sheet.'
      : G.score[0] > G.score[1] ? 'You take the match!' : 'The CPU skip takes the match.';
    say(G.winnerText);
  } else {
    G.state = 'endScore';
    say(text + ' Press Enter for the next end.');
  }
  rumbleStop();
}

// ---- sound (all synthesised, nothing loaded) -----------------------------
let audio = null, rumble = null;
function ensureAudio() {
  if (audio || G.muted) return;
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
}
function clack(strength) {
  if (!audio || G.muted) return;
  const t = audio.currentTime;
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = 'triangle'; osc.frequency.setValueAtTime(1900 + strength * 900, t);
  osc.frequency.exponentialRampToValueAtTime(700, t + 0.07);
  gain.gain.setValueAtTime(0.22 * strength + 0.02, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  osc.connect(gain).connect(audio.destination);
  osc.start(t); osc.stop(t + 0.13);
}
function rumbleStart() {
  if (!audio || G.muted || rumble) return;
  const len = audio.sampleRate;
  const buffer = audio.createBuffer(1, len, audio.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { last = last * 0.94 + (Math.random() * 2 - 1) * 0.06; data[i] = last * 2.4; }
  const src = audio.createBufferSource(); src.buffer = buffer; src.loop = true;
  const filter = audio.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 420;
  const gain = audio.createGain(); gain.gain.value = 0.05;
  src.connect(filter).connect(gain).connect(audio.destination);
  src.start();
  rumble = { src, gain };
}
function rumbleStop() {
  if (!rumble) return;
  try { rumble.gain.gain.linearRampToValueAtTime(0.0001, audio.currentTime + 0.25); rumble.src.stop(audio.currentTime + 0.3); } catch { /* already stopped */ }
  rumble = null;
}

// ---- input ---------------------------------------------------------------
const keys = new Set();
let mouse = { x: HOUSE.x, y: HOUSE.y, down: false };
function toLogical(e) {
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(r.width / W, r.height / H);
  const ox = (r.width - W * scale) / 2, oy = (r.height - H * scale) / 2;
  return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale };
}
canvas.addEventListener('pointermove', e => { mouse = { ...mouse, ...toLogical(e) }; });
canvas.addEventListener('pointerdown', e => {
  ensureAudio(); mouse.down = true; mouse = { ...mouse, ...toLogical(e) };
  pressAction();
});
window.addEventListener('pointerup', () => { mouse.down = false; releaseAction(); });
window.addEventListener('keydown', e => {
  if (e.repeat) return;
  keys.add(e.code); ensureAudio();
  if (e.code === 'Space') { e.preventDefault(); pressAction(); }
  if (e.code === 'KeyQ') G.spin = -1;
  if (e.code === 'KeyE') G.spin = 1;
  if (e.code === 'KeyP') G.paused = !G.paused;
  if (e.code === 'KeyM') { G.muted = !G.muted; if (G.muted) rumbleStop(); }
  if (e.code === 'KeyR' && G.state !== 'title') { newMatch(); say('New match. End 1.'); }
  if (e.code === 'Enter') advance();
});
window.addEventListener('keyup', e => {
  keys.delete(e.code);
  if (e.code === 'Space') releaseAction();
});
function pressAction() {
  if (G.state === 'title' || G.state === 'endScore' || G.state === 'matchEnd') return advance();
  if (G.state === 'aim' && G.turn === 0) { G.state = 'charge'; G.power = 0; G.powerDir = 1; }
  else if (G.state === 'sliding') G.sweeping = true;
}
function releaseAction() {
  if (G.state === 'charge') throwStone(0, G.aimAngle, Math.max(0.04, G.power), G.spin);
  else G.sweeping = false;
}
function advance() {
  if (G.state === 'title' || G.state === 'matchEnd') newMatch();
  else if (G.state === 'endScore') { G.end++; startEnd(); }
}

// ---- update --------------------------------------------------------------
function update(dt) {
  G.time += dt;
  if (G.messageT > 0) G.messageT -= dt;
  G.shake = Math.max(0, G.shake - dt * 14);
  for (const t of G.trail) t.life -= dt * 0.8;
  G.trail = G.trail.filter(t => t.life > 0);
  for (const c of G.chips) { c.x += c.vx * dt; c.y += c.vy * dt; c.life -= dt; }
  G.chips = G.chips.filter(c => c.life > 0);
  if (G.paused) return;

  if ((G.state === 'aim' || G.state === 'charge') && G.turn === 0) {
    const kb = (keys.has('ArrowDown') ? 1 : 0) - (keys.has('ArrowUp') ? 1 : 0);
    if (kb) G.aimAngle = clamp(G.aimAngle + kb * dt * 0.14, -0.34, 0.34);
    else if (mouse.x > HACK.x + 40) {
      G.aimAngle = clamp(Math.atan2(mouse.y - HACK.y, mouse.x - HACK.x), -0.34, 0.34);
    }
  }
  if (G.state === 'charge') {
    G.power += G.powerDir * dt * 0.85;
    if (G.power >= 1) { G.power = 1; G.powerDir = -1; }
    if (G.power <= 0) { G.power = 0; G.powerDir = 1; }
  }
  if (G.state === 'aiWait') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0 && G.aiPlan) {
      throwStone(1, G.aiPlan.angle, G.aiPlan.power, G.aiPlan.spin);
      say(G.aiPlan.note === 'takeout' ? 'The CPU skip calls the takeout…'
        : G.aiPlan.note === 'guard' ? 'The CPU skip puts up a guard…'
        : 'The CPU skip draws toward the button…');
    }
  }
  if (G.state === 'sliding') {
    G.sweeping = G.sweeping || keys.has('KeyS');
    if (!keys.has('KeyS') && !mouse.down) G.sweeping = false;
    let moving = true;
    const steps = 4;                       // sub-step so takeouts never tunnel
    for (let i = 0; i < steps; i++) moving = stepPhysics(dt / steps);
    if (!moving) {
      const removed = settleStones();
      rumbleStop();
      G.sweepMeter = Math.min(1, G.sweepMeter + 0.55);
      const lead = countingTeam();
      say(removed && lead < 0 ? 'Stone out of play. The house is empty.'
        : lead === 0 ? 'You are counting. ' + (stonesLeft(1) ? 'CPU to throw.' : '')
        : lead === 1 ? 'CPU is counting. ' + (stonesLeft(0) ? 'Your throw.' : '')
        : 'The house is empty.');
      nextTurn();
    }
  }
}

// ---- drawing -------------------------------------------------------------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawSheet() {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#12283d'); bg.addColorStop(1, '#0b1622');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // boards around the ice
  ctx.fillStyle = '#1d3a55'; roundRect(SHEET.x0 - 16, SHEET.y0 - 16, SHEET.x1 - SHEET.x0 + 32, SHEET.y1 - SHEET.y0 + 32, 18); ctx.fill();
  const ice = ctx.createLinearGradient(SHEET.x0, SHEET.y0, SHEET.x1, SHEET.y1);
  ice.addColorStop(0, '#eaf4fb'); ice.addColorStop(0.55, '#dceef8'); ice.addColorStop(1, '#eef7fd');
  ctx.fillStyle = ice; roundRect(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 10); ctx.fill();
  ctx.save();
  roundRect(SHEET.x0, SHEET.y0, SHEET.x1 - SHEET.x0, SHEET.y1 - SHEET.y0, 10); ctx.clip();
  ctx.fillStyle = 'rgba(120,170,210,0.20)';
  for (const p of pebbles) { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
  // house rings, painted under the ice
  const rings = [[HOUSE.r, '#2f6fb4'], [HOUSE.r * 0.68, '#f4f9fc'], [HOUSE.r * 0.38, '#c93a3a'], [24, '#f4f9fc']];
  for (const [r, c] of rings) {
    ctx.fillStyle = c; ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, 7); ctx.fill();
  }
  // lines: centre, tee, back, hog lines, hack
  ctx.strokeStyle = 'rgba(47,111,180,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(SHEET.x0, SHEET.cy); ctx.lineTo(SHEET.x1, SHEET.cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(HOUSE.x, SHEET.y0); ctx.lineTo(HOUSE.x, SHEET.y1); ctx.stroke();
  ctx.strokeStyle = 'rgba(201,58,58,0.75)'; ctx.lineWidth = 5;
  for (const x of [356, HOG_FAR]) {
    ctx.beginPath(); ctx.moveTo(x, SHEET.y0); ctx.lineTo(x, SHEET.y1); ctx.stroke();
  }
  ctx.fillStyle = '#33475c';
  ctx.fillRect(HACK.x - 26, HACK.y - 20, 10, 40);
  ctx.fillStyle = 'rgba(51,71,92,0.75)';
  ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('HOG LINE', HOG_FAR, SHEET.y0 + 20);
  ctx.fillText('THE HOUSE', HOUSE.x, SHEET.y1 - 14);
  ctx.restore();
  // brush trail left by sweeping
  for (const t of G.trail) {
    ctx.fillStyle = `rgba(255,255,255,${0.5 * t.life})`;
    ctx.beginPath(); ctx.ellipse(t.x, t.y, 30, 13, 0, 0, 7); ctx.fill();
  }
}
function drawStone(s, ghost) {
  ctx.save();
  if (ghost) ctx.globalAlpha = 0.55;
  ctx.fillStyle = 'rgba(30,60,90,0.28)';
  ctx.beginPath(); ctx.ellipse(s.x + 4, s.y + 7, STONE_R, STONE_R * 0.72, 0, 0, 7); ctx.fill();
  const body = ctx.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, STONE_R + 2);
  body.addColorStop(0, '#9fb2c1'); body.addColorStop(0.55, '#5d7183'); body.addColorStop(1, '#33475c');
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(20,35,50,0.65)'; ctx.lineWidth = 2; ctx.stroke();
  // running band + handle in team colours
  ctx.strokeStyle = TEAMS[s.team].handle; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R - 4.5, 0, 7); ctx.stroke();
  ctx.fillStyle = TEAMS[s.team].dark;
  roundRect(s.x - 11, s.y - 4.5, 22, 9, 4.5); ctx.fill();
  ctx.fillStyle = TEAMS[s.team].light;
  roundRect(s.x - 11, s.y - 4.5, 22, 3.4, 2); ctx.fill();
  ctx.restore();
}
function drawAimGuide() {
  const charging = G.state === 'charge';
  const power = charging ? G.power : 0.34;
  const pts = predictPath(G.aimAngle, power, G.spin);
  ctx.save();
  for (let i = 0; i < pts.length; i++) {
    ctx.fillStyle = `rgba(217,43,43,${0.25 + 0.6 * (i / pts.length)})`;
    ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y, 3.2, 0, 7); ctx.fill();
  }
  const end = pts[pts.length - 1];
  ctx.strokeStyle = '#d92b2b'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(end.x, end.y, STONE_R, 0, 7); ctx.stroke();
  ctx.restore();
  drawStone({ x: HACK.x, y: HACK.y, team: 0 }, false);
  // spin arrow: which way the stone will curl
  ctx.save();
  ctx.strokeStyle = '#d92b2b'; ctx.fillStyle = '#d92b2b'; ctx.lineWidth = 3;
  const cx = HACK.x + 6, cy = HACK.y - 44, r = 15;
  ctx.beginPath();
  if (G.spin > 0) ctx.arc(cx, cy, r, -0.4, 2.4); else ctx.arc(cx, cy, r, Math.PI + 0.4, Math.PI - 2.4, true);
  ctx.stroke();
  const tipA = G.spin > 0 ? 2.4 : Math.PI - 2.4;
  const tx = cx + Math.cos(tipA) * r, ty = cy + Math.sin(tipA) * r;
  ctx.beginPath(); ctx.moveTo(tx, ty);
  ctx.lineTo(tx - 9, ty - (G.spin > 0 ? 2 : -2)); ctx.lineTo(tx - 2, ty - (G.spin > 0 ? 10 : -10));
  ctx.closePath(); ctx.fill();
  ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(G.spin > 0 ? 'CURLS DOWN (E)' : 'CURLS UP (Q)', cx + 8, cy - 24);
  ctx.restore();
}
function drawHud() {
  ctx.save();
  ctx.fillStyle = 'rgba(8,20,33,0.82)';
  roundRect(40, 26, W - 80, 104, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,230,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f4f9fc'; ctx.font = '800 34px system-ui, sans-serif';
  ctx.fillText('HOUSE CALL', 64, 70);
  ctx.font = '600 15px system-ui, sans-serif'; ctx.fillStyle = '#9fc3de';
  ctx.fillText(`End ${Math.min(G.end, ENDS)} of ${ENDS}   ·   hammer: ${TEAMS[G.hammer].name}`, 64, 98);
  // scoreboard with per-end scores
  ctx.textAlign = 'center';
  for (let t = 0; t < 2; t++) {
    const x = 600 + t * 210;
    ctx.fillStyle = TEAMS[t].handle;
    ctx.beginPath(); ctx.arc(x - 78, 58, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#f4f9fc'; ctx.font = '800 26px system-ui, sans-serif';
    ctx.fillText(`${TEAMS[t].short}  ${G.score[t]}`, x, 68);
    ctx.font = '600 14px system-ui, sans-serif'; ctx.fillStyle = '#9fc3de';
    const ends = G.endScores.map(e => e[t]).join(' · ') || '—';
    ctx.fillText(`ends: ${ends}`, x, 92);
    // stones still to throw, as pips
    for (let i = 0; i < STONES_PER_END; i++) {
      ctx.fillStyle = i < stonesLeft(t) ? TEAMS[t].handle : 'rgba(255,255,255,0.16)';
      ctx.beginPath(); ctx.arc(x - 56 + i * 16, 114, 5.5, 0, 7); ctx.fill();
    }
  }
  // power + sweep meters
  const mx = 1030;
  ctx.textAlign = 'left'; ctx.fillStyle = '#9fc3de';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillText(G.state === 'charge' ? 'POWER — release!' : 'POWER', mx, 52);
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; roundRect(mx, 60, 180, 14, 7); ctx.fill();
  const pw = G.state === 'charge' ? G.power : 0;
  const grad = ctx.createLinearGradient(mx, 0, mx + 180, 0);
  grad.addColorStop(0, '#57c785'); grad.addColorStop(0.6, '#f2b705'); grad.addColorStop(1, '#d92b2b');
  ctx.fillStyle = grad; roundRect(mx, 60, 180 * pw, 14, 7); ctx.fill();
  ctx.fillStyle = '#9fc3de'; ctx.fillText('SWEEP (hold / S)', mx, 98);
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; roundRect(mx, 106, 180, 10, 5); ctx.fill();
  ctx.fillStyle = G.sweeping ? '#7fd4ff' : '#3d7ea6';
  roundRect(mx, 106, 180 * G.sweepMeter, 10, 5); ctx.fill();
  // message + controls footer
  ctx.textAlign = 'center';
  if (G.message && G.messageT > 0) {
    ctx.font = '700 21px system-ui, sans-serif';
    const w = ctx.measureText(G.message).width + 44;
    ctx.fillStyle = 'rgba(8,20,33,0.78)'; roundRect(W / 2 - w / 2, 618, w, 40, 20); ctx.fill();
    ctx.fillStyle = '#f4f9fc'; ctx.fillText(G.message, W / 2, 646);
  }
  ctx.font = '600 14px system-ui, sans-serif'; ctx.fillStyle = '#7fa6c4';
  ctx.fillText('Mouse / ↑↓ aim · hold + release throw · Q/E curl · hold or S sweep · P pause · M mute · R new match', W / 2, 700);
  if (G.paused) {
    ctx.fillStyle = 'rgba(8,20,33,0.6)'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f4f9fc'; ctx.font = '800 52px system-ui, sans-serif';
    ctx.fillText('PAUSED', W / 2, H / 2);
  }
  ctx.restore();
}
function panel(title, lines, prompt) {
  ctx.save();
  ctx.fillStyle = 'rgba(8,20,33,0.72)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(10,28,45,0.96)'; roundRect(300, 150, 680, 420, 22); ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,230,0.5)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f4f9fc'; ctx.font = '800 56px system-ui, sans-serif';
  ctx.fillText(title, W / 2, 240);
  ctx.font = '600 20px system-ui, sans-serif'; ctx.fillStyle = '#c7dff0';
  lines.forEach((line, i) => ctx.fillText(line, W / 2, 300 + i * 34));
  ctx.fillStyle = '#f2b705'; ctx.font = '800 23px system-ui, sans-serif';
  ctx.fillText(prompt, W / 2, 520);
  ctx.restore();
}
function draw() {
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(r.width * dpr)) {
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
  }
  const scale = Math.min(canvas.width / W, canvas.height / H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b1622'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale,
    (canvas.width - W * scale) / 2 + (G.shake ? (rand() - 0.5) * G.shake : 0),
    (canvas.height - H * scale) / 2);
  drawSheet();
  const lead = countingTeam();
  for (const s of G.stones) {
    if (lead >= 0 && s === houseStones()[0]) {
      ctx.strokeStyle = 'rgba(255,214,64,0.95)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R + 6 + Math.sin(G.time * 5) * 1.6, 0, 7); ctx.stroke();
    }
    drawStone(s, false);
  }
  for (const c of G.chips) {
    ctx.fillStyle = `rgba(255,255,255,${clamp(c.life * 1.6, 0, 1)})`;
    ctx.beginPath(); ctx.arc(c.x, c.y, 2.2, 0, 7); ctx.fill();
  }
  const sliding = G.stones.find(s => s.moving && s.delivered);
  if (sliding && G.sweeping) {                     // the brush at work
    ctx.save();
    ctx.translate(sliding.x + 34, sliding.y + Math.sin(G.time * 26) * 9);
    ctx.rotate(0.5);
    ctx.fillStyle = '#8a5a2b'; ctx.fillRect(-3, -46, 6, 46);
    ctx.fillStyle = '#f2b705'; roundRect(-16, -4, 32, 12, 4); ctx.fill();
    ctx.restore();
  }
  if ((G.state === 'aim' || G.state === 'charge') && G.turn === 0) drawAimGuide();
  if (G.state === 'aiWait') drawStone({ x: HACK.x, y: HACK.y, team: 1 }, false);
  drawHud();
  if (G.state === 'title') {
    panel('HOUSE CALL', [
      'A four-end curling duel against the CPU skip.',
      'Eight stones each per end. Closest to the button counts,',
      'and every stone nearer than their best scores a point.',
      'Aim with the mouse, hold and release to throw,',
      'Q / E sets the curl, and sweeping makes a stone run on.',
      'Takeouts, guards and draws — the hammer throws last.',
    ], 'Click or press Enter to play');
  } else if (G.state === 'endScore') {
    panel(`END ${G.end} DONE`, [
      G.lastEndText,
      `Match score — RED ${G.score[0]} : ${G.score[1]} YEL`,
      `Hammer passes to ${TEAMS[G.hammer].name} for end ${G.end + 1}.`,
    ], 'Click or press Enter for the next end');
  } else if (G.state === 'matchEnd') {
    panel('MATCH OVER', [
      G.winnerText,
      `Final score — RED ${G.score[0]} : ${G.score[1]} YEL`,
      'Ends: ' + G.endScores.map((e, i) => `E${i + 1} ${e[0]}–${e[1]}`).join('   '),
    ], 'Click or press Enter to play again');
  }
}

// ---- screenshot scenes (?shot=start|play|end&seed=1) ---------------------
function placeStone(x, y, team, extra) {
  const s = { x, y, vx: 0, vy: 0, team, spin: 1, moving: false, delivered: false, crossedHog: true, ...extra };
  G.stones.push(s);
  return s;
}
function setupShot(kind) {
  G.score = [3, 2]; G.endScores = [[2, 0], [0, 2], [1, 0]];
  G.end = 4; G.hammer = 0;
  if (kind === 'start') {
    G.state = 'title'; G.end = 1; G.hammer = 1; G.score = [0, 0]; G.endScores = [];
    placeStone(HOUSE.x - 30, HOUSE.y - 18, 0);
    placeStone(HOUSE.x + 58, HOUSE.y + 44, 1);
    placeStone(HOUSE.x - 196, HOUSE.y + 6, 0);          // a guard
    placeStone(HOUSE.x + 96, HOUSE.y - 72, 1);
    say('Four ends. Eight stones a side. Closest to the button counts.');
  } else if (kind === 'play') {
    G.state = 'sliding'; G.turn = 0; G.sweeping = true; G.sweepMeter = 0.62;
    G.thrown = [6, 6];
    placeStone(HOUSE.x - 24, HOUSE.y + 10, 1);          // CPU counting
    placeStone(HOUSE.x + 44, HOUSE.y - 38, 0);
    placeStone(HOUSE.x + 88, HOUSE.y + 62, 1);
    placeStone(HOUSE.x - 118, HOUSE.y - 84, 0);
    placeStone(HOUSE.x - 204, HOUSE.y - 4, 0);          // guard on the centre line
    placeStone(HOUSE.x + 128, HOUSE.y - 30, 1);
    placeStone(742, SHEET.cy + 26, 0, { moving: true, delivered: true, vx: 210, vy: -8 });
    for (let i = 0; i < 16; i++) {
      G.trail.push({ x: 742 + 26 - i * 17, y: SHEET.cy + 26 + i * 0.7, life: 1 - i / 18 });
    }
    say('Sweeping! Your draw is curling toward the button…');
    G.messageT = 99;
  } else if (kind === 'end') {
    G.state = 'matchEnd'; G.thrown = [8, 8];
    G.score = [5, 3]; G.endScores = [[2, 0], [0, 2], [1, 0], [2, 1]];
    G.winnerText = 'You take the match!';
    placeStone(HOUSE.x - 16, HOUSE.y + 6, 0);
    placeStone(HOUSE.x + 52, HOUSE.y - 40, 1);
    placeStone(HOUSE.x - 70, HOUSE.y + 66, 0);
    say('You take the match, 5–3.');
    G.messageT = 99;
  }
}

if (shotMode) setupShot(shotMode);
else say('Welcome to House Call.');

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (shotMode) { G.time += dt; }        // frozen scene, live highlight ring
  else update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
