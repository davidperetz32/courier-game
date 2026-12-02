// Game glue: state, rules, collisions, camera, HUD and the main loop.
import { LANES, PLAYER, POWER, SPEED_MIN, SPEED_MAX, speedAt, tankSeconds, zoneIndexAt, mulberry32, lerp } from './config.js';
import { createGenerator } from './patterns.js';
import { createGfx } from './v2/gfx.js';
import { createWorld } from './v2/world.js';
import { createEntities, createCrowd as createSimpleCrowd } from './v2/entities.js';
import { createCrowd } from './v2/crowd.js';
import { createFx } from './v2/fx.js';
import { createPowers, POWERS } from './v2/powers.js';
import { createCourier } from './courier.js';
import { createHome } from './v2/home.js';
import { createInput } from './input.js';

const $ = (id) => document.getElementById(id);
const HOME_DIST = 64;                // where in the hall the home screen stands (check-in zone); a run that starts from it starts there
const INTRO = 1.15;                  // seconds the camera takes from the home view to the run view
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * x * (x * (x * 6 - 15) + 10); };
const canvas = $('game');
const BEST_KEY = 'runner-best-v1', COINS_KEY = 'runner-coins-v1';
const store = {
  get(k) { try { return parseInt(localStorage.getItem(k), 10) || 0; } catch (e) { return 0; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { /* private mode */ } }
};

// ---------- renderer, scene, world (the look lives in js/v2) ----------
const gfx = await createGfx(canvas);
const { scene, camera } = gfx;
const crowd = createCrowd(gfx, createSimpleCrowd(gfx));
const world = createWorld(gfx, crowd);
const ents = createEntities(gfx, crowd);
const fx = createFx(gfx);
// the model's shaders are built before it is shown, so a model that arrives late does not make a run stutter
const courier = createCourier({ prepare: (model) => gfx.prepare(model) });
window.__cs = 'loading';                              // which courier is shown: loading | model | placeholder (visible with ?fps=1)
courier.onChange((s) => { window.__cs = s; });        // also when the model arrives late and replaces the placeholder
scene.add(courier.root);
const powers = createPowers(gfx, courier);
const home = createHome(gfx, courier);                // the opening screen: the station beside him and the loop he goes through

let baseFov = 70;
function resize() {
  if (window.__fit) window.__fit();                     // installed iPhone app: full screen height (see index.html)
  gfx.resize();
  baseFov = camera.aspect < 0.8 ? 70 : camera.aspect < 1.3 ? 62 : 52;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));
window.addEventListener('pageshow', resize);
document.addEventListener('visibilitychange', () => { if (!document.hidden) resize(); });
resize();

// ---------- state ----------
const g = {
  state: 'start',            // start | playing | dying | over
  time: 0, dist: 0, idle: 0, speed: 0, speedMul: 1,
  lane: 1, prevLane: 1, px: 0, py: 0, vy: 0, air: false, slideT: 0, slideQueued: false,
  nitro: 100, coins: 0, best: store.get(BEST_KEY),
  stumbleT: 0, shake: 0, camX: 0, dieT: 0, cause: '', zone: 0, lean: 0, fovKick: 0, speedK: 0,
  grav: PLAYER.gravity, giant: false,      // the jump in progress: its gravity, and whether it is a giant jump
  safeT: 0,                                // nothing can hit the courier until this time (after a shield hit or a giant landing)
  worldOff: HOME_DIST,                     // the hall is drawn this far ahead of the distance run (a run from the home screen starts where he stood)
  introT: 99,                              // seconds since a run started from the home screen (the camera flies in during the first INTRO)
  streak: 0, streakT: 0, record: false,    // for the face: coins picked up in a row, and whether this run passed the best one
  autopilot: false, seed: 0
};
// power-ups: seconds left for each type (0 magnet, 1 shield, 2 never-empty tank, 3 giant jump). The shield holds 1 until it is used.
const pw = { t: [0, 0, 0, 0], on: [0, 0, 0, 0], picks: 0 };
const fxState = { px: 0, py: 0, vy: 0, air: false, speed: 0, on: pw.on };
const SHIELD_COL = [1.2, 2.2, 5], JUMP_COL = [4.2, 1.2, 4.8], MAGNET_COL = [5, 2.4, 1.2];
const powerSeed = (seed) => mulberry32((seed ^ 0x51ed270b) >>> 0);
const pose = { speed: 0, y: 0, air: false, slide: 0, lean: 0, dead: 0, nitro: 1, stumble: 0 };
const camAt = camera.position.clone();
let view = null;                     // a fixed camera for close-up pictures, set by the checks
let gen = null;
let rows = [];

// ---------- HUD ----------
const hud = $('hud'), hudDist = $('hud-dist'), hudCoins = $('hud-coins'), gaugeFill = $('gauge-fill'), gauge = $('gauge'), toast = $('toast');
let shownDist = -1, shownCoins = -1, shownNitro = -1, toastT = 0, lowShown = false;

function showToast(text, cls, color) {
  toast.textContent = text;
  toast.className = 'show' + (cls ? ' ' + cls : '');
  toast.style.background = color || '';
  toastT = 1.9;
}
// one chip per power, shown while it is active (a full chip when it is the only one, compact when there are several)
const chipBox = $('powers');
const chips = POWERS.map((p) => {
  const el = document.createElement('div');
  el.className = 'chip';
  el.style.setProperty('--c', p.css);
  el.innerHTML = `<div class="ring"><div class="disc">${p.icon}</div></div><div class="txt"><span class="name">${p.name}</span><span class="sub">${p.sub}</span></div><span class="sec"></span>`;
  chipBox.appendChild(el);
  return { el, sec: el.querySelector('.sec'), on: false, pct: -1, text: '', ending: false };
});
let shownMulti = false, shownInf = false;
function updateChips() {
  let count = 0;
  for (let i = 0; i < 4; i++) {
    const c = chips[i], left = pw.t[i], on = left > 0;
    if (on !== c.on) { c.on = on; c.el.classList.toggle('on', on); }
    if (!on) continue;
    count++;
    const T = POWER.time[i];
    const pct = T ? Math.ceil(left / T * 50) * 2 : 100, text = T ? String(Math.ceil(left)) : '×1';
    if (pct !== c.pct) { c.pct = pct; c.el.style.setProperty('--p', pct); }
    if (text !== c.text) { c.text = text; c.sec.textContent = text; }
    const ending = T > 0 && left < 1.8;
    if (ending !== c.ending) { c.ending = ending; c.el.classList.toggle('ending', ending); }
  }
  const multi = count > 1;
  if (multi !== shownMulti) { shownMulti = multi; chipBox.classList.toggle('multi', multi); }
  const inf = pw.t[2] > 0;
  if (inf !== shownInf) { shownInf = inf; gauge.classList.toggle('inf', inf); }
}
function updateHud(dt) {
  const d = Math.floor(g.dist);
  if (d !== shownDist) { shownDist = d; hudDist.textContent = d + ' m'; }
  if (g.coins !== shownCoins) { shownCoins = g.coins; hudCoins.textContent = g.coins; }
  const n = Math.max(0, Math.round(g.nitro));
  if (n !== shownNitro) {
    shownNitro = n;
    gaugeFill.style.transform = `scaleX(${n / 100})`;
  }
  updateChips();
  const low = n < 28 && !shownInf;
  if (low !== lowShown) { lowShown = low; gauge.classList.toggle('low', low); }
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) toast.className = ''; }
}

// ---------- home screen (the buttons and numbers over the scene of js/v2/home.js) ----------
const startBtn = $('btn-start'), how = $('how');
{
  const fmt = (n) => n.toLocaleString('en-US');
  $('home-best').textContent = fmt(g.best) + ' m';
  $('home-coins').textContent = fmt(store.get(COINS_KEY));
  // ?safe=1 pretends to have the iPhone safe areas (47 px top, 34 px bottom), for screenshots on a computer
  if (/[?&]safe=1/.test(location.search)) { document.documentElement.style.setProperty('--sat', '47px'); document.documentElement.style.setProperty('--sab', '34px'); }
  // How to Play: the texts come from the game's own numbers (config.js, powers.js)
  const secs = (i) => (POWER.time[i] > 0 ? POWER.time[i] + ' sec' : 'until it is hit');
  $('how-powers').innerHTML = POWERS.map((p, i) =>
    `<div class="pw" style="--c:${p.css}"><span class="dot">${p.icon}</span><b>${p.name}</b><i>${p.sub}</i><span class="sec">${secs(i)}</span></div>`).join('');
  $('how-tank').textContent = `Your nitrogen runs down as you run: a full tank lasts about ${Math.round(tankSeconds(0))} seconds at the start and less as you go faster.`;
  $('how-first').textContent = `They float in the lanes. The first one comes after ${POWER.first} m.`;
}
function showHow(v) { how.classList.toggle('open', v); $('home').classList.toggle('behind', v); }
$('btn-how').addEventListener('click', () => showHow(true));
$('how-close').addEventListener('click', () => showHow(false));
how.addEventListener('click', (e) => { if (e.target === how) showHow(false); });

// ---------- game flow ----------
function startGame(seed) {
  g.seed = seed || (Math.random() * 1e9) | 0;
  gen = createGenerator(mulberry32(g.seed), 30, powerSeed(g.seed));
  rows = [];
  ents.clear();
  powers.clear();
  pw.t[0] = pw.t[1] = pw.t[2] = pw.t[3] = 0; pw.picks = 0;
  if (g.state === 'start') {
    // from the home screen: no cut. The hall stays where it is, he turns and runs, the camera flies up behind him
    // and the station stays behind. The rules of the run are the same from its first frame.
    home.leave();
    g.introT = 0;
  } else {
    home.hide();
    g.worldOff = 0; g.introT = 99;
    world.reset(0);
  }
  courier.reset();
  Object.assign(g, {
    state: 'playing', dist: 0, speedMul: 1, lane: 1, prevLane: 1, px: 0, py: 0, vy: 0, air: false,
    slideT: 0, slideQueued: false, nitro: 100, coins: 0, stumbleT: 0, shake: 0, camX: 0, dieT: 0, cause: '', zone: zoneIndexAt(g.worldOff), lean: 0,
    grav: PLAYER.gravity, giant: false, safeT: 0, streak: 0, streakT: 0, record: false
  });
  shownDist = shownCoins = shownNitro = -1;
  showHow(false);
  $('home').classList.add('gone');
  $('over').classList.add('hidden');
  hud.classList.remove('hidden');
  showToast(world.zoneName(g.zone));
}

function die(cause) {
  if (g.state !== 'playing') return;
  g.state = 'dying'; g.cause = cause; g.dieT = 0;
  pw.t[0] = pw.t[1] = pw.t[2] = pw.t[3] = 0;          // every power ends with the run
  if (cause === 'crash') g.shake = 0.6;
}

function showOver() {
  g.state = 'over';
  const d = Math.floor(g.dist);
  const record = d > g.best;
  if (record) { g.best = d; store.set(BEST_KEY, d); }
  store.set(COINS_KEY, store.get(COINS_KEY) + g.coins);
  $('over-title').textContent = g.cause === 'empty' ? 'Out of nitrogen' : 'Crash!';
  $('over-score').textContent = d + ' m';
  $('over-coins').textContent = 'Coins: ' + g.coins;
  $('over-record').classList.toggle('hidden', !record);
  $('over-best').textContent = 'Best: ' + g.best + ' m';
  hud.classList.add('hidden');
  $('over').classList.remove('hidden');
}

function act(a) {
  if (a === 'confirm') { if (g.state === 'start' || g.state === 'over') startGame(); return; }
  if (g.state !== 'playing') return;
  if (a === 'left' || a === 'right') {
    const to = g.lane + (a === 'left' ? -1 : 1);
    if (to < 0 || to > 2) { g.lean = a === 'left' ? -0.6 : 0.6; return; }
    g.prevLane = g.lane; g.lane = to;
  } else if (a === 'up') {
    if (!g.air) {
      // the kind of jump is fixed at take-off, so a giant jump that outlasts its power still lands the same way
      g.giant = pw.t[3] > 0;
      g.air = true; g.vy = g.giant ? POWER.jumpV : PLAYER.jumpV; g.grav = g.giant ? POWER.jumpG : PLAYER.gravity;
      g.slideT = 0; g.slideQueued = false;
      if (g.giant) { powers.ring(0, g.px); fx.burst(g.px, 0.15, g.dist, 14, JUMP_COL); }
    }
  } else if (a === 'down') {
    if (g.air) { g.vy = -22; g.slideQueued = true; } else g.slideT = PLAYER.slideTime;
  }
}

function givePower(type, x, s) {
  pw.t[type] = POWER.time[type] || 1;                  // picking up an active power starts its time again
  powers.picked(type);
  courier.react('power', 1.4);
  fx.burst(x, 1.2, s, 26, powers.burstCol[type]);
  showToast(POWERS[type].name + '!', 'pw', POWERS[type].css);
}

function stumble(bounce) {
  if (!(pw.t[2] > 0)) g.nitro -= 10;                   // the never-empty tank does not spill either
  g.speedMul = 0.62;
  g.stumbleT = 0.5;
  g.shake = 0.3;
  if (bounce) { const back = g.prevLane; g.prevLane = g.lane; g.lane = back; }
}

function spawnRow(r) {
  rows.push(r);
  for (let l = 0; l < 3; l++) {
    const t = r.cells[l];
    if (t && t !== 'walk') ents.spawnObstacle(t, LANES[l], r.s);
  }
  if (r.walk) {
    const a = LANES[r.walk.a], b = LANES[r.walk.b];
    ents.spawnObstacle('passenger', lerp(a, b, r.walk.phase), r.s, a, b, r.walk.dir * r.walk.speed);
  }
  if (r.station) ents.spawnStation(LANES[r.safe], r.s);
  if (r.power >= 0) powers.spawn(r.power, LANES[r.safe], r.powerS);
  for (let i = 0; i < r.coins.length; i++) { const c = r.coins[i]; ents.spawnCoin(LANES[c.lane], c.s, c.y); }
}

// Test pilot: follows the guaranteed safe lane. Used only by the automatic checks (window.__game).
function pilot() {
  let i = 0;
  while (i < rows.length && rows[i].s + 1.5 <= g.dist) i++;
  const r = rows[i];
  if (!r) return;
  if (g.lane !== r.safe) act(r.safe < g.lane ? 'left' : 'right');
  const rel = r.s - g.dist;
  if (r.safeKind === 'low' && !g.air && rel > 0 && rel - 0.45 < g.speed * 0.16) act('up');
  if (r.safeKind === 'high' && g.slideT < 0.3 && rel > -0.5 && rel - 0.2 < g.speed * 0.12) act('down');
}

function updatePlaying(dt) {
  if (g.autopilot) pilot();

  g.speedMul += (1 - g.speedMul) * Math.min(1, dt * 1.8);
  g.speed = speedAt(g.dist) * g.speedMul;
  const step = g.speed * dt;
  g.dist += step;

  if (pw.t[0] > 0) pw.t[0] = Math.max(0, pw.t[0] - dt);
  if (pw.t[2] > 0) pw.t[2] = Math.max(0, pw.t[2] - dt);
  if (pw.t[3] > 0) pw.t[3] = Math.max(0, pw.t[3] - dt);

  if (!(pw.t[2] > 0)) g.nitro -= (100 / tankSeconds(g.dist)) * dt;
  if (g.nitro <= 0) { g.nitro = 0; die('empty'); return; }

  // sideways and vertical movement
  const tx = LANES[g.lane];
  g.px += (tx - g.px) * (1 - Math.exp(-PLAYER.laneRate * dt));
  if (g.air) {
    g.vy -= g.grav * dt;
    g.py += g.vy * dt;
    if (g.py <= 0) {
      g.py = 0; g.vy = 0; g.air = false;
      if (g.slideQueued) { g.slideT = PLAYER.slideTime; g.slideQueued = false; }
      if (g.giant) {                                   // a giant jump can come down anywhere: a moment of safety to find a lane
        g.giant = false; g.safeT = Math.max(g.safeT, g.time + POWER.landGrace);
        powers.ring(1, g.px); fx.burst(g.px, 0.15, g.dist, 10, JUMP_COL); g.shake = Math.max(g.shake, 0.12);
      }
    }
  }
  if (g.slideT > 0) g.slideT -= dt;
  if (g.stumbleT > 0) g.stumbleT -= dt;
  const h = g.slideT > 0 && !g.air ? PLAYER.slideH : PLAYER.standH;

  while (gen.s < g.dist + 178) spawnRow(gen.next());      // beyond the fog (165 m), so obstacles never appear in view
  while (rows.length > 3 && rows[1].s < g.dist - 6) rows.shift();

  // obstacles
  const obs = ents.obstacles;
  for (let i = 0; i < obs.length; i++) {
    const o = obs[i];
    if (!o.active) continue;
    const def = o.def;
    if (o.vx) {
      o.x += o.vx * dt;
      if (o.x > o.maxX) { o.x = o.maxX; o.vx = -o.vx; } else if (o.x < o.minX) { o.x = o.minX; o.vx = -o.vx; }
    }
    const near = o.s - def.hl - g.dist, far = o.s + def.hl - g.dist;
    if (far < -9) { o.active = false; continue; }
    if (near < PLAYER.hd && far > -PLAYER.hd && Math.abs(g.px - o.x) < def.hw + PLAYER.hw && g.py < def.y1 && g.py + h > def.y0) {
      if (g.time < o.hitT) continue;
      // in a giant jump he flies over everything; right after it, or after a shield hit, nothing touches him.
      // The obstacle is marked so it cannot hit once that moment is over.
      if (g.giant || g.time < g.safeT) { o.hitT = g.time + 1.5; continue; }
      if (pw.t[1] > 0) {                               // the shield takes this hit, whatever it would have been
        pw.t[1] = 0; o.hitT = g.time + 1.5; g.safeT = g.time + POWER.shieldGrace; g.shake = 0.3;
        powers.pop(); fx.burst(g.px, 1.1, g.dist, 40, SHIELD_COL);
        continue;
      }
      // the obstacle front reached us just now = head-on; otherwise we moved into its side or top
      if (near > PLAYER.hd - step - 0.3) { die('crash'); return; }
      o.hitT = g.time + 0.6;
      stumble(Math.abs(g.px - tx) > 0.12);
      if (g.nitro <= 0) { g.nitro = 0; die('empty'); return; }
    }
  }

  // coins
  const coins = ents.coins, pull = pw.t[0] > 0, pullK = pull ? 1 - Math.exp(-dt * POWER.magnetRate) : 0, had = g.coins;
  for (let i = 0; i < coins.length; i++) {
    const c = coins[i];
    if (!c.active) continue;
    const rel = c.s - g.dist;
    if (rel < -7) { c.active = false; continue; }
    if (pull) {                                        // the magnet draws in the coins of every lane
      if (rel < POWER.magnetReach && rel > -0.8) { c.x += (g.px - c.x) * pullK; c.y += (g.py + 1.05 - c.y) * pullK; }
      if (rel < 0.7 && rel > -0.8 && Math.abs(g.px - c.x) < 0.9) { c.active = false; g.coins++; fx.burst(c.x, c.y, c.s, 4, MAGNET_COL); }
    } else if (rel < 0.8 && rel > -0.8 && Math.abs(g.px - c.x) < 0.8 && Math.abs(g.py + 0.9 - c.y) < 1.05) { c.active = false; g.coins++; fx.burst(c.x, c.y, c.s, 5); }
  }
  // for the face only: a row of coins, and the moment this run passes the best one
  if (g.coins > had) { g.streak += g.coins - had; g.streakT = 0.6; if (g.streak >= 4) courier.react('pickup', 0.9); }
  else if (g.streakT > 0) { g.streakT -= dt; if (g.streakT <= 0) g.streak = 0; }
  if (!g.record && g.best > 0 && g.dist > g.best) { g.record = true; courier.react('record', 2.2); }

  // power-up pickups (taken at any height, so a jump does not miss one)
  const pks = powers.pickups;
  for (let i = 0; i < pks.length; i++) {
    const p = pks[i];
    if (!p.active) continue;
    const rel = p.s - g.dist;
    if (rel < -9) { p.active = false; continue; }
    if (rel < 1 && rel > -1 && Math.abs(g.px - p.x) < 0.95) { p.active = false; pw.picks++; givePower(p.type, p.x, p.s); }
  }

  // refill stations
  const sts = ents.stations;
  for (let i = 0; i < sts.length; i++) {
    const st = sts[i];
    if (!st.active) continue;
    const rel = st.s - g.dist;
    if (rel < -9) { st.active = false; continue; }
    if (rel < 1 && rel > -1 && Math.abs(g.px - st.x) < 0.95) {
      st.active = false; g.nitro = 100; courier.burst(); courier.react('refill', 1.6); fx.burst(st.x, 1.2, st.s, 22, [0.9, 2.0, 2.6]); g.fovKick = 1; showToast('Refilled!', 'fill');
    }
  }

  const z = zoneIndexAt(g.dist + g.worldOff);
  if (z !== g.zone) { g.zone = z; showToast(world.zoneName(z)); }
}

function update(dt) {
  g.time += dt;
  if (g.state === 'playing') {
    updatePlaying(dt);
  } else if (g.state === 'dying') {
    g.dieT += dt;
    if (g.cause === 'empty') { g.speed *= Math.exp(-dt * 4); g.dist += g.speed * dt; }
    else { g.speed = 0; g.dist -= dt * 3.2 * Math.max(0, 1 - g.dieT * 3); }      // knocked back a little
    if (g.air) { g.vy -= g.grav * dt; g.py = Math.max(0, g.py + g.vy * dt); }
    if (g.dieT > 1.0) showOver();
  } else if (g.state === 'start') {
    g.speed = 0;                                                                  // the home screen: he stands in the hall
    startBtn.style.transform = 'scale(' + (1 + 0.025 * Math.sin(g.time * 5.03)).toFixed(4) + ')';      // a slow pulse
  }
  if (g.state !== 'start' && g.introT < 99) g.introT += dt;
  const visualDist = g.dist + g.worldOff;                                         // where in the hall he is

  if (g.shake > 0) g.shake = Math.max(0, g.shake - dt);
  g.lean += (((LANES[g.lane] - g.px) / 2) - g.lean) * Math.min(1, dt * 14);
  g.camX += (g.px - g.camX) * (1 - Math.exp(-dt * 5));    // camera lags a touch behind, so the lane change reads on screen

  pose.speed = g.speed; pose.y = g.py; pose.air = g.air; pose.vy = g.vy; pose.idle = pose.home = g.state === 'start';
  const slideTarget = g.slideT > 0 && !g.air ? 1 : 0;
  pose.slide += (slideTarget - pose.slide) * Math.min(1, dt * 22);
  pose.lean = g.lean;
  pose.dead = g.state === 'dying' || g.state === 'over' ? Math.min(1, g.dieT * 3) * (g.cause === 'crash' ? -1 : 1) : 0;
  pose.nitro = g.nitro / 100;
  pose.stumble = Math.max(0, g.stumbleT * 2);
  courier.root.position.x = g.px;
  courier.update(dt, pose);
  home.update(dt, g.dist);
  for (let i = 0; i < 4; i++) pw.on[i] = pw.t[i] > 0 ? 1 : 0;
  fxState.px = g.px; fxState.py = g.py; fxState.vy = g.vy; fxState.air = g.air; fxState.speed = g.state === 'playing' ? g.speed : 0;
  powers.update(dt, g.time, fxState);

  crowd.begin();
  world.update(visualDist, dt, g.time);
  ents.sync(g.state === 'start' ? -1000 : g.dist, g.time);
  powers.sync(g.dist, g.time);
  crowd.end();

  // sense of speed: wider view, camera a little further back, speed lines, a slight tremble
  const playing = g.state === 'playing';
  const speedK = playing ? Math.max(0, Math.min(1, (g.speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN))) : 0;
  g.speedK += (speedK - g.speedK) * Math.min(1, dt * 3);
  if (g.fovKick > 0) g.fovKick = Math.max(0, g.fovKick - dt * 2.2);
  // (distances of things on the track count from the start of the run; while the home station is in view its vapour is drawn)
  fx.update(dt, g.time, g.dist, playing ? g.speed : 0, g.speedK, home.visible ? home.stations : ents.stations, camera);
  let fov = baseFov + (playing ? 2.5 : 0) + 8 * g.speedK + 4 * g.fovKick * g.fovKick;
  const sh = g.shake * 0.5, tr = playing ? 0.008 + 0.022 * g.speedK : 0;
  const tx2 = Math.sin(g.time * 31) * 0.6 + Math.sin(g.time * 47.3) * 0.4, ty2 = Math.sin(g.time * 37.7) * 0.6 + Math.sin(g.time * 53.1) * 0.4;
  camera.position.set(g.camX * 0.6 + (Math.random() - 0.5) * sh + tx2 * tr, 4.6 + (Math.random() - 0.5) * sh + ty2 * tr, 7.6 + 0.5 * g.speedK);
  camAt.set(g.camX * 0.8, 1.3, -9);
  // the home screen has its own camera; a run that starts from it flies from that view into the run view
  const hk = g.state === 'start' ? 0 : ease(g.introT / INTRO);
  if (hk < 1) { camera.position.lerpVectors(home.cam.pos, camera.position, hk); camAt.lerpVectors(home.cam.at, camAt, hk); fov = lerp(home.cam.fov, fov, hk); }
  if (view) { camera.position.fromArray(view.pos); camAt.fromArray(view.at); fov = view.fov; }      // pictures only (window.__game.view)
  if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.lookAt(camAt);

  if (g.state === 'playing' || g.state === 'dying') updateHud(dt);
}

// ---------- loop ----------
let last = 0, running = true;
// ?fps=1 shows frames per second and the quality step in the corner (for checking smoothness on a device)
const fpsEl = /[?&]fps=1/.test(location.search) ? Object.assign(document.body.appendChild(document.createElement('div')), {
  style: 'position:fixed;left:8px;bottom:8px;z-index:99;background:rgba(0,0,0,.6);color:#fff;font:600 13px/1.3 system-ui;padding:4px 8px;border-radius:8px;direction:ltr;pointer-events:none'
}) : null;
let fpsN = 0, fpsT = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  if (!running) { last = ts; return; }
  let dt = (ts - last) / 1000;
  last = ts;
  if (!(dt > 0)) return;
  if (fpsEl) {
    fpsN++; fpsT += dt;
    if (fpsT >= 0.5) {
      let q = '?'; try { q = localStorage.getItem('runner-quality-v2') ?? 'auto'; } catch (e) { /* ignore */ }
      fpsEl.textContent = Math.round(fpsN / fpsT) + ' fps · q' + q + ' · ' + window.__cs;
      fpsN = 0; fpsT = 0;
    }
  }
  if (dt > 0.25) dt = 1 / 60;              // coming back from a pause
  gfx.measure(dt, g.state !== 'start');    // the home screen can step the quality down, only a run settles it
  update(Math.min(dt, 1 / 30));
  gfx.render(dt, g.time);
}
document.addEventListener('visibilitychange', () => { running = !document.hidden; });

createInput(canvas, act);
$('btn-start').addEventListener('click', () => { if (g.state === 'start') startGame(); });
$('btn-again').addEventListener('click', () => startGame());
window.__ready = true;

// Hooks for the automatic checks (stepping the game without waiting for real time).
window.__game = {
  state: g,
  rows: () => rows,
  start: startGame,
  act,
  info: () => gfx.info(),
  dropped: () => world.dropped,
  courier: () => courier.ready,
  // which courier is on screen, how the download went, and whether the power effects sit on the real model
  courierInfo() {
    let puffs = 0, skinned = 0, meshes = 0;
    const seen = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
    courier.root.traverse((o) => { if (o.isInstancedMesh && seen(o)) puffs++; if (o.isSkinnedMesh) skinned++; if (o.isMesh) meshes++; });
    const p = courier.parts(), at = (o) => { const v = o.getWorldPosition(camera.position.clone()); return [v.x, v.y, v.z]; };
    const rig = courier.rig();
    return Object.assign(courier.status(), { cs: window.__cs, puffs, skinned, meshes, top: courier.root.children.length, headQ: rig ? rig.bones.Head.quaternion.toArray() : null,
      dewar: p.dewar ? at(p.dewar) : null, feet: p.feet.map(at), fx: powers.probe() });
  },
  crowd: () => crowd.ready,
  crowdStats: () => crowd.stats,
  quality: (l) => gfx.setLevel(l),
  tris() { const out = []; scene.traverse((o) => { if (o.isMesh && o.visible) { const n = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3, c = o.isInstancedMesh ? o.count : 1; if (c) out.push([Math.round(n * c), Math.round(n), c, o.castShadow ? 'cast' : '', 'L' + o.layers.mask]); } }); return out.sort((a, b) => b[0] - a[0]).slice(0, 28); },
  // the home screen: its loop second, what he is doing, where the hose runs; homeSeek(t) jumps to a loop second
  home: () => home.probe(),
  homeSeek: (t) => home.seek(t),
  how: showHow,
  // close-up pictures: a fixed camera { pos, at, fov } (null gives the game's camera back); where a part of the courier is
  view(v) { view = v || null; },
  bone(name) { const r = courier.rig(), o = r && r.model.getObjectByName(name); return o ? o.getWorldPosition(camAt.clone()).toArray() : null; },
  jump(dist) { g.dist = dist; g.nitro = 100; world.reset(dist + g.worldOff); ents.clear(); for (const p of powers.pickups) p.active = false; rows = []; gen = createGenerator(mulberry32(g.seed), dist + 30, powerSeed(g.seed)); },
  // power-ups: give(type) hands one over as if picked up, power() reports what is active, place() puts a pickup ahead
  give(type, seconds) { givePower(type, g.px, g.dist); if (seconds) pw.t[type] = seconds; },
  power: () => ({ t: pw.t.slice(), picks: pw.picks, giant: g.giant, safe: g.time < g.safeT, levels: powers.levels.slice(), pickups: powers.pickups.filter((p) => p.active).map((p) => ({ type: p.type, x: p.x, s: p.s })) }),
  place(type, lane, ahead) { return !!powers.spawn(type, LANES[lane], g.dist + ahead); },
  obstacle(type, lane, ahead) { return !!ents.spawnObstacle(type, LANES[lane], g.dist + ahead); },
  coin(lane, ahead, y = 0.9) { return !!ents.spawnCoin(LANES[lane], g.dist + ahead, y); },
  step(dt = 1 / 60, n = 1, draw = true) {
    for (let i = 0; i < n; i++) update(dt);
    if (draw) gfx.render(dt, g.time);
    return g.state;
  },
  pause(v) { running = !v; }
};

gfx.compile();
powers.warm(true);                         // one hidden frame with every power effect in it: their shaders are built now
update(1 / 60);
gfx.render(1 / 60, g.time);
powers.warm(false);
update(1 / 60);
gfx.render(1 / 60, g.time);
requestAnimationFrame((ts) => { last = ts; requestAnimationFrame(frame); });

if ('serviceWorker' in navigator && !/[?&]nosw/.test(location.search)) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
