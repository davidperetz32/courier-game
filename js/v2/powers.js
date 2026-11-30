// Power-ups, the part you see: the floating pickups and the effect each power has on the courier.
// The rules (timers, collisions, what a power does) live in main.js; the numbers in config.js (POWER).
// The look is the one approved in sample-powers.html.
//
// Types by index: 0 magnet, 1 shield, 2 never-empty tank, 3 giant jump.
// Everything is created once and reused; update() and sync() allocate nothing.
import * as THREE from '../../vendor/three.module.min.js';
import { Builder } from './geo.js';

const PI = Math.PI, SLOTS = 3, MOTES = 18;
const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

// colours: gold already means coin and cyan means refill station, so the powers use red, blue, green and magenta
export const POWERS = [
  { id: 'magnet', name: 'Magnet', sub: 'Pulls in coins', color: 0xff3326, css: '#ff4d42', tilt: 0.3,
    icon: '<svg viewBox="0 0 24 24"><path d="M4.5 3.5h5v8.7a2.5 2.5 0 0 0 5 0V3.5h5v8.7a7.5 7.5 0 0 1-15 0z" fill="#fff"/><path d="M4.5 3.5h5v3.4h-5zM14.5 3.5h5v3.4h-5z" fill="currentColor" opacity=".55"/></svg>' },
  { id: 'shield', name: 'Shield', sub: 'Blocks one hit', color: 0x2f6bff, css: '#4d8dff', tilt: 0,
    icon: '<svg viewBox="0 0 24 24"><path d="M12 2l8.5 3v6.2c0 5-3.6 8.6-8.5 10.8C7.100 19.8 3.5 16.200 3.5 11.200V5z" fill="#fff"/><path d="M12 6.300l1.500 3.200 3.500.4-2.600 2.400.7 3.400L12 14l-3.100 1.700.7-3.400L7 9.900l3.500-.4z" fill="currentColor"/></svg>' },
  { id: 'tank', name: 'Endless Tank', sub: 'Nitrogen never drops', color: 0x22c55e, css: '#3ddc74', tilt: 0,
    icon: '<svg viewBox="0 0 24 24"><rect x="6" y="7" width="12" height="15" rx="4" fill="#fff"/><rect x="9.500" y="2.500" width="5" height="5" rx="1.200" fill="#fff"/><path d="M8.800 14.500c0-1.100.8-1.900 1.800-1.900 1.500 0 1.900 3.800 3.400 3.800 1 0 1.800-.8 1.800-1.900s-.8-1.900-1.800-1.900c-1.500 0-1.900 3.800-3.400 3.800-1 0-1.800-.8-1.800-1.900z" fill="none" stroke="currentColor" stroke-width="1.500"/></svg>' },
  { id: 'jump', name: 'Mega Jump', sub: 'Higher and farther', color: 0xd633f0, css: '#e05cf5', tilt: 0,
    icon: '<svg viewBox="0 0 24 24"><path d="M12 1.500l6.500 6.800h-3.900v3.200H9.400V8.300H5.500z" fill="#fff"/><path d="M7.500 14h9l-9 3.200h9l-9 3.300h9" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' }
];

// ---------- pickup models (built from simple shapes, like every prop in the game) ----------
function extrude(shape, depth, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10, steps: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}
function halo(b, color) { return b.pbr(0.4, 0, 3.2).torus(0.7, 0.028, color, 0, 0, 0, 0, 40); }

function magnetModel() {
  const b = new Builder(), RED = 0xff2a1f, TIP = 0xf1f4f7, R = 0.27, r = 0.125;
  b.pbr(0.32, 0.1, 0.55).add(new THREE.TorusGeometry(R, r, 10, 20, PI), RED, 0, -0.1, 0, 0, 0, PI);      // the bend of the horseshoe, legs point up
  for (const x of [-R, R]) {
    b.pbr(0.32, 0.1, 0.55).cyl(r, r, 0.22, RED, x, 0.01, 0, 16);
    b.pbr(0.22, 0.85, 0.35).cyl(r * 1.03, r * 1.03, 0.2, TIP, x, 0.22, 0, 16);
    for (const a of [-0.55, 0, 0.55]) b.pbr(0.4, 0, 3).box(0.035, 0.13, 0.035, 0xfff3c4, x + Math.sin(a) * 0.19, 0.4 + Math.cos(a) * 0.1, 0, 0, 0, -a);   // pull lines above the tips
  }
  return b;
}
function shieldShape(s) {
  const sh = new THREE.Shape();
  sh.moveTo(0, 0.5 * s); sh.quadraticCurveTo(0.22 * s, 0.4 * s, 0.42 * s, 0.4 * s); sh.lineTo(0.42 * s, 0.02 * s);
  sh.bezierCurveTo(0.42 * s, -0.26 * s, 0.2 * s, -0.44 * s, 0, -0.55 * s); sh.bezierCurveTo(-0.2 * s, -0.44 * s, -0.42 * s, -0.26 * s, -0.42 * s, 0.02 * s);
  sh.lineTo(-0.42 * s, 0.4 * s); sh.quadraticCurveTo(-0.22 * s, 0.4 * s, 0, 0.5 * s);
  return sh;
}
function shieldModel() {
  const b = new Builder();
  b.pbr(0.22, 0.85, 0.3).add(extrude(shieldShape(1), 0.1, 0.03), 0xf1f4f7, 0, 0.02, 0);           // bright metal rim
  b.pbr(0.3, 0.2, 0.6).add(extrude(shieldShape(0.8), 0.18, 0.03), 0x2f6bff, 0, 0.03, 0);            // blue face, both sides
  const st = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = PI / 2 + i * PI / 5, rr = i % 2 ? 0.075 : 0.18; if (i) st.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else st.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  b.pbr(0.3, 0, 1.6).add(extrude(st, 0.25, 0.012), 0xffffff, 0, 0.06, 0);
  return b;
}
function tankModel() {
  const b = new Builder(), GREEN = 0x1fd45c, STEEL = 0xe6ebf0;
  b.pbr(0.3, 0.25, 0.5).cyl(0.25, 0.25, 0.46, GREEN, 0, -0.1, 0, 20).sph(0.25, GREEN, 0, 0.13, 0, 20, 10, 1, 0.5, 1).sph(0.25, GREEN, 0, -0.33, 0, 20, 10, 1, 0.4, 1);
  b.pbr(0.22, 0.85, 0.3).cyl(0.11, 0.13, 0.14, STEEL, 0, 0.3, 0, 14).torus(0.252, 0.022, STEEL, 0, 0.12, 0, PI / 2, 20).torus(0.252, 0.022, STEEL, 0, -0.3, 0, PI / 2, 20);
  b.pbr(0.4, 0.1, 0.2).cyl(0.15, 0.15, 0.08, 0x1c2b22, 0, 0.4, 0, 14);
  for (const z of [0.25, -0.25]) for (const x of [-0.088, 0.088]) b.pbr(0.4, 0, 2.6).torus(0.078, 0.024, 0xffffff, x, -0.09, z, 0, 18);    // the "never empty" mark, front and back
  return b;
}
function jumpModel() {
  const b = new Builder(), STEEL = 0xe6ebf0, MAG = 0xd633f0, y0 = -0.5, y1 = -0.1;
  b.pbr(0.25, 0.85, 0.3).cyl(0.23, 0.23, 0.06, STEEL, 0, y0 - 0.02, 0, 18).cyl(0.23, 0.23, 0.06, STEEL, 0, y1 + 0.02, 0, 18);
  const pts = [];
  for (let i = 0; i <= 30; i++) { const t = i / 30, a = t * PI * 2 * 3; pts.push([Math.cos(a) * 0.17, y0 + t * (y1 - y0), Math.sin(a) * 0.17]); }
  b.tube(pts, 0.04, STEEL, 6);
  const ar = new THREE.Shape();                                              // fat arrow pointing up
  ar.moveTo(0, 0.56); ar.lineTo(0.36, 0.2); ar.lineTo(0.15, 0.2); ar.lineTo(0.15, -0.03); ar.lineTo(-0.15, -0.03); ar.lineTo(-0.15, 0.2); ar.lineTo(-0.36, 0.2); ar.closePath();
  b.pbr(0.3, 0.1, 0.75).add(extrude(ar, 0.16, 0.03), MAG, 0, 0, 0);
  return b;
}
function markTexture() {                                                     // the "never empty" loop that hovers behind the tank
  const c = document.createElement('canvas'); c.width = 128; c.height = 80; const g = c.getContext('2d');
  g.lineCap = 'round'; g.lineJoin = 'round';
  const path = () => { g.beginPath(); for (let i = 0; i <= 64; i++) { const t = i / 64 * PI * 2, d = 1 + Math.sin(t) * Math.sin(t), x = 64 + 44 * Math.cos(t) / d, y = 40 + 44 * Math.sin(t) * Math.cos(t) / d * 1.25; if (i) g.lineTo(x, y); else g.moveTo(x, y); } };
  g.strokeStyle = 'rgba(40,255,120,0.55)'; g.lineWidth = 17; path(); g.stroke();
  g.strokeStyle = '#ffffff'; g.lineWidth = 8; path(); g.stroke();
  return new THREE.CanvasTexture(c);
}
function streakTexture() {                                                   // bright at the top, narrowing to a point
  const c = document.createElement('canvas'); c.width = 32; c.height = 64; const g = c.getContext('2d'), img = g.createImageData(32, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
    const u = x / 31, v = y / 63, a = Math.pow(Math.sin(u * PI), 1.6 + v * 5) * Math.pow(1 - v, 1.3);
    const i = (y * 32 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = a * 255;
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

// courier = what createCourier() returns; its parts (tank, feet, vapour) are looked up when the model has loaded.
export function createPowers(gfx, courier) {
  const { scene, soft, propMat } = gfx;

  function glowSprite(color, k, size) {                 // one soft additive sprite, used for every glow
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color: hdr(color, k), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    s.scale.setScalar(size); s.layers.set(1);
    return s;
  }
  function additive(color, k, extra = {}) {
    return new THREE.MeshBasicMaterial(Object.assign({ color: hdr(color, k), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }, extra));
  }

  // ---------- pickups on the track ----------
  const models = [magnetModel(), shieldModel(), tankModel(), jumpModel()];
  const pickupGeos = POWERS.map((p, i) => halo(new Builder().merge(models[i]), p.color).build());
  const magnetGeo = models[0].build();
  const glowCol = POWERS.map((p) => hdr(p.color, 0.3)), poolCol = POWERS.map((p) => hdr(p.color, 0.4));
  const burstCol = POWERS.map((p) => { const c = new THREE.Color(p.color); return [c.r * 3 + 0.5, c.g * 3 + 0.5, c.b * 3 + 0.5]; });
  const poolGeo = new THREE.PlaneGeometry(2.6, 2.6).rotateX(-PI / 2);
  const pickups = [], slots = [];
  for (let i = 0; i < SLOTS; i++) {
    const grp = new THREE.Group();
    const mesh = new THREE.Mesh(pickupGeos[0], propMat);
    mesh.castShadow = true; mesh.frustumCulled = false;
    const glow = glowSprite(0xffffff, 0.3, 2.3);
    const pool = new THREE.Mesh(poolGeo, additive(0xffffff, 0.35, { map: soft }));
    pool.position.y = 0.03; pool.layers.set(1);
    grp.add(mesh, glow, pool); scene.add(grp);
    slots.push({ grp, mesh, glow, pool });
    pickups.push({ active: false, type: 0, x: 0, s: 0, seed: i * 2.1 });
  }
  function spawn(type, x, s) {
    for (let i = 0; i < SLOTS; i++) {
      const p = pickups[i];
      if (p.active) continue;
      p.active = true; p.type = type; p.x = x; p.s = s;
      const sl = slots[i];
      sl.mesh.geometry = pickupGeos[type];
      sl.glow.material.color.copy(glowCol[type]); sl.pool.material.color.copy(poolCol[type]);
      return p;
    }
    return null;
  }
  // Places the pickups that are alive. Called once per frame, like ents.sync().
  function sync(dist, time) {
    for (let i = 0; i < SLOTS; i++) {
      const p = pickups[i], sl = slots[i];
      sl.grp.visible = p.active || warming;
      if (!sl.grp.visible) continue;
      const y = 1.2 + Math.sin(time * 3 + p.seed) * 0.09;
      sl.grp.position.set(p.x, 0, dist - p.s);
      sl.mesh.position.y = y; sl.glow.position.y = y;
      sl.mesh.rotation.set(0, Math.sin(time * 2.3 + p.seed) * 0.55, POWERS[p.type].tilt);
      sl.mesh.scale.setScalar(1.15 + Math.sin(time * 6 + p.seed) * 0.045);
    }
  }

  // ---------- effects on the courier ----------
  const aura = new THREE.Group();                    // follows the courier
  scene.add(aura);

  // magnet: a small magnet over his head, pull waves that close in on him
  const mg = { mini: new THREE.Mesh(magnetGeo, propMat), glow: glowSprite(0xff3326, 0.5, 1.3), rings: [] };
  mg.mini.castShadow = true; mg.mini.frustumCulled = false;
  aura.add(mg.mini, mg.glow);
  {
    const g = new THREE.TorusGeometry(1, 0.022, 6, 48);
    for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(g, additive(0xff3326, 1.5)); r.layers.set(1); r.frustumCulled = false; aura.add(r); mg.rings.push(r); }
  }

  // shield: a bubble with a bright rim
  const sh = {};
  sh.mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uK: { value: 0 }, uFlash: { value: 0 }, uColor: { value: hdr(0x2f6bff, 1.5) } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vP = position; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime, uK, uFlash; uniform vec3 uColor; varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4);
        float a = atan(vP.z, vP.x);
        float cells = smoothstep(0.9, 1.0, abs(sin(a * 5.0 + vP.y * 2.6))) + smoothstep(0.9, 1.0, abs(sin(a * 5.0 - vP.y * 2.6)));    // faint diamond lattice
        float sweep = smoothstep(0.75, 1.0, sin(vP.y * 2.2 - uTime * 2.6));
        float v = rim * 1.25 + 0.05 + cells * 0.07 * (0.4 + rim) + sweep * 0.12;
        vec3 c = mix(uColor, vec3(2.4), clamp(rim * rim * 0.55 + uFlash, 0.0, 1.0));
        gl_FragColor = vec4(c * v * uK * (1.0 + uFlash * 2.0), 0.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor
  });
  sh.ball = new THREE.Mesh(new THREE.SphereGeometry(1.18, 40, 24), sh.mat);
  sh.ball.layers.set(1); sh.ball.frustumCulled = false;
  sh.pool = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6).rotateX(-PI / 2), additive(0x2f6bff, 0.5, { map: soft }));
  sh.pool.layers.set(1);
  aura.add(sh.ball, sh.pool);

  // never-empty tank: the dewar glows green, two rings turn around it, frost sparkles rise, a mark hovers behind it
  const tk = { glow: glowSprite(0x22c55e, 0.75, 1.7), rings: [], pos: new THREE.Vector3(0, 1.4, 0.3) };
  tk.mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: markTexture(), color: hdr(0xd9ffe6, 1.5), transparent: true, depthWrite: false, fog: false }));
  tk.mark.layers.set(1);
  {
    const g = new THREE.TorusGeometry(0.36, 0.016, 6, 40);
    for (let i = 0; i < 2; i++) { const r = new THREE.Mesh(g, additive(0x4dff8e, 2.2)); r.layers.set(1); r.frustumCulled = false; aura.add(r); tk.rings.push(r); }
  }
  aura.add(tk.glow, tk.mark);

  // giant jump: glowing feet, a streak under him in the air, rings on the floor at take-off and landing
  const jp = { feet: [glowSprite(0xd633f0, 0.9, 0.75), glowSprite(0xd633f0, 0.9, 0.75)], rings: [], fp: [new THREE.Vector3(), new THREE.Vector3()] };
  jp.streak = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), additive(0xd633f0, 1.5, { map: streakTexture() }));
  jp.streak.layers.set(1); jp.streak.frustumCulled = false;
  {
    const g = new THREE.RingGeometry(0.8, 1, 48).rotateX(-PI / 2);
    for (let i = 0; i < 2; i++) { const r = new THREE.Mesh(g, additive(0xd633f0, 2)); r.layers.set(1); r.frustumCulled = false; scene.add(r); jp.rings.push({ mesh: r, t: 9, x: 0, z: 0 }); }
  }
  aura.add(jp.streak);
  scene.add(jp.feet[0], jp.feet[1]);

  // sparkles: rising frost for the tank, falling glitter for the jump (one small draw call each, only while active)
  function moteCloud(color) {
    const pos = new Float32Array(MOTES * 3), geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    const base = hdr(color, 1.6);
    const mat = new THREE.PointsMaterial({ map: soft, size: 0.16, color: base.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, sizeAttenuation: true });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false; pts.layers.set(1);
    scene.add(pts);
    return { pos, geo, mat, pts, base };
  }
  const frost = moteCloud(0x9dffc0), glitter = moteCloud(0xf0a0ff);

  // parts of the courier model (missing when the placeholder courier is shown: the effects then use fixed spots)
  let dewarNode = null, feet = [], puffMesh = null;
  const findParts = () => { const p = courier.parts(); dewarNode = p.dewar; feet = p.feet; puffMesh = p.puffs; };
  courier.ready.then(findParts);
  if (courier.onChange) courier.onChange(findParts);          // the model can arrive late and replace the placeholder, also while a power is on

  // ---------- per-frame ----------
  const k = [0, 0, 0, 0];                            // how much of each effect is showing, 0..1
  let popT = 9, shT = 9;                             // seconds since the shield popped / was picked up
  let warming = false;
  const tmpV = new THREE.Vector3();

  // The shield took a hit: the bubble bursts.
  function pop() { popT = 0; k[1] = 0; }
  // A power was just picked up (the shield flashes as it appears).
  function picked(type) { if (type === 1) { shT = 0; popT = 9; } }
  // Ring on the floor where a giant jump starts (kind 0) or lands (kind 1).
  // While on, everything is drawn (fully transparent) whether active or not. main.js draws one such frame at start-up,
  // so the shaders of the effects are built then and not in the middle of a run.
  function warm(on) { warming = on; }
  function ring(kind, x) { const r = jp.rings[kind]; r.t = 0; r.x = x; r.z = 0; }

  // st = { px, py, vy, air, speed, on: [magnet, shield, tank, jump] as 0/1 }
  function update(dt, t, st) {
    const px = st.px, py = st.py;
    for (let i = 0; i < 4; i++) k[i] += (st.on[i] - k[i]) * Math.min(1, dt * (st.on[i] ? 9 : 6));
    popT += dt; shT += dt;
    aura.position.set(px, py, 0);

    // magnet
    const m = k[0], mOn = m > 0.01 || warming;
    mg.mini.visible = mg.glow.visible = mOn;
    if (mOn) {
      mg.mini.position.set(0, 2.42 + Math.sin(t * 4) * 0.05, -0.05);
      mg.mini.rotation.set(-PI / 2 + 0.35, Math.sin(t * 2) * 0.25, 0);               // tips point ahead, where the coins come from
      mg.mini.scale.setScalar(0.5 * m);
      mg.glow.position.copy(mg.mini.position); mg.glow.material.opacity = m * (0.7 + 0.3 * Math.sin(t * 9));
    }
    for (let i = 0; i < 3; i++) {
      const r = mg.rings[i], p = (t * 0.85 + i / 3) % 1;
      r.visible = mOn;
      if (!mOn) continue;
      r.position.set(0, 1.05, -7.5 + 7 * p);
      r.scale.setScalar(0.45 + 2.3 * (1 - p) * (1 - p));
      r.material.opacity = Math.sin(p * PI) * 0.5 * m;
    }

    // shield (the bubble pops when it absorbs the hit)
    const popK = Math.min(1, popT / 0.35), popping = popT < 0.35;
    const s = popping ? 1 - popK : k[1];
    sh.ball.visible = sh.pool.visible = s > 0.01 || warming;
    if (sh.ball.visible) {
      sh.ball.position.set(0, 0.98, 0);
      const sc = popping ? 1 + popK * 0.7 : 0.6 + 0.4 * k[1] + Math.sin(t * 3) * 0.012;
      sh.ball.scale.set(sc, sc * 1.07, sc);
      sh.mat.uniforms.uTime.value = t; sh.mat.uniforms.uK.value = s; sh.mat.uniforms.uFlash.value = popping ? 1 - popK : Math.max(0, 1 - shT * 4) * 0.6;
      sh.pool.position.set(0, 0.03 - py, 0); sh.pool.material.opacity = s * (0.8 + 0.2 * Math.sin(t * 3));
    }

    // never-empty tank
    const n = k[2], nOn = n > 0.01 || warming;
    if (dewarNode) { dewarNode.getWorldPosition(tmpV); tk.pos.set(tmpV.x - px, tmpV.y - py + 0.05, tmpV.z); }
    tk.glow.visible = tk.mark.visible = nOn;
    if (nOn) {
      tk.glow.position.copy(tk.pos); tk.glow.material.opacity = n * (0.75 + 0.25 * Math.sin(t * 5));
      tk.mark.position.set(tk.pos.x, tk.pos.y + 0.02, tk.pos.z + 0.32); tk.mark.scale.set(0.5 * n, 0.31 * n, 1);
      tk.mark.material.opacity = n;
    }
    for (let i = 0; i < 2; i++) {
      const r = tk.rings[i];
      r.visible = nOn;
      if (!nOn) continue;
      r.position.copy(tk.pos);
      r.rotation.set(PI / 2 + (i ? -0.5 : 0.5), t * (i ? -2.6 : 2.6), 0, 'YXZ');
      r.scale.setScalar(n); r.material.opacity = n;
    }
    if (puffMesh) puffMesh.material.color.setRGB(1 - 0.5 * n, 1, 1 - 0.3 * n);       // the tank's own vapour turns green

    // giant jump
    const j = k[3], jOn = j > 0.01 || warming;
    for (let i = 0; i < 2; i++) {
      const f = jp.feet[i];
      f.visible = jOn;
      if (!jOn) continue;
      if (feet[i]) feet[i].getWorldPosition(jp.fp[i]); else jp.fp[i].set(px + (i ? 0.15 : -0.15), py + 0.1, 0);
      f.position.copy(jp.fp[i]); f.material.opacity = j * (st.air ? 1 : 0.7); f.scale.setScalar(st.air ? 0.95 : 0.7);
    }
    const up = st.air ? Math.min(1, py / 0.8) : 0;
    jp.streak.visible = j * up > 0.01 || warming;
    if (jp.streak.visible) {
      jp.streak.position.set(0, 0.25, 0.05);
      jp.streak.scale.set(0.95, Math.max(0.3, Math.min(py + 0.2, 1.2 + Math.abs(st.vy) * 0.16)), 1);
      jp.streak.material.opacity = j * up * 0.9;
    }
    for (let i = 0; i < 2; i++) {
      const r = jp.rings[i];
      r.t += dt; r.z += st.speed * dt;
      const q = r.t / 0.55;
      r.mesh.visible = q < 1 || warming;
      if (!r.mesh.visible) continue;
      r.mesh.position.set(r.x, 0.04, r.z);
      r.mesh.scale.setScalar(0.4 + 2.4 * Math.min(1, q)); r.mesh.material.opacity = q < 1 ? (1 - q) * (1 - q) : 0;
    }

    // sparkles
    frost.pts.visible = nOn;
    if (nOn) {
      frost.mat.color.copy(frost.base).multiplyScalar(n);
      const a = frost.pos;
      for (let i = 0; i < MOTES; i++) {
        const ph = (t * (0.55 + (i % 5) * 0.07) + i * 0.618) % 1, an = i * 2.4 + t * 1.6, r = 0.2 + 0.22 * ph;
        a[i * 3] = px + tk.pos.x + Math.cos(an) * r; a[i * 3 + 1] = py + tk.pos.y - 0.25 + ph * 1.1; a[i * 3 + 2] = tk.pos.z + Math.sin(an) * r;
      }
      frost.geo.attributes.position.needsUpdate = true;
    }
    glitter.pts.visible = jOn;
    if (jOn) {
      glitter.mat.color.copy(glitter.base).multiplyScalar(j);
      const a = glitter.pos;
      for (let i = 0; i < MOTES; i++) {
        const ph = (t * (0.55 + (i % 5) * 0.07) + i * 0.618) % 1, an = i * 2.4 + t * 0.4, f = jp.fp[i % 2], r = 0.1 + 0.25 * ph;     // shed by the feet, left behind
        a[i * 3] = f.x + Math.cos(an) * r; a[i * 3 + 1] = Math.max(0.05, f.y - ph * (st.air ? 1.6 : 0.3)); a[i * 3 + 2] = f.z + ph * (st.air ? 1.5 : 2.6);
      }
      glitter.geo.attributes.position.needsUpdate = true;
    }
  }

  // Removes the pickups and switches every effect off at once (new game).
  function clear() {
    for (const p of pickups) p.active = false;
    k[0] = k[1] = k[2] = k[3] = 0; popT = 9; shT = 9;
    for (const r of jp.rings) r.t = 9;
    if (puffMesh) puffMesh.material.color.setRGB(1, 1, 1);
  }

  // For the automatic checks: whether the effects follow the real model, and where the tank and feet effects are (world).
  const probe = () => ({ dewar: !!dewarNode, feet: feet.length, tank: tk.glow.getWorldPosition(new THREE.Vector3()).toArray(), tankOn: tk.glow.visible,
    feetFx: jp.feet.map((f) => f.position.toArray()), feetOn: jp.feet[0].visible, puffColor: puffMesh ? puffMesh.material.color.toArray() : null });

  return { pickups, spawn, sync, update, pop, picked, ring, clear, warm, burstCol, probe, levels: k };
}
