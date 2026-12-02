// The courier: the animated character from Blender (assets/courier.glb).
//
// The rest of the game only uses what createCourier() returns:
//   root             THREE.Group, feet at y = 0, facing -z (away from the camera)
//   update(dt, pose) pose = { speed, y, air, slide (0..1), lean (-1..1), dead (-1 fell back .. 1 fell forward),
//                             nitro (0..1), stumble (0..1), idle (start screen), vy (vertical speed, optional) }
//   burst()          extra vapour puff (refill)
//   reset()
//   ready            promise, resolves to 'model' or 'placeholder': the one that is shown FIRST (never rejects)
//   onChange(fn)     fn('model' | 'placeholder') every time the shown courier changes, also when the model
//                    arrives late and replaces the placeholder
//   parts()          { dewar, feet, puffs } for the power-up effects (call after ready, and again after a change)
//   status()         { state, attempts, swapped, weights, home, face } for the automatic checks
//   react(event, s)  a short moment for the face: 'pickup', 'power', 'refill', 'record' (see expressionForGame in v2/face.js)
//   rig()            the bones of the model for code that poses him (js/v2/home.js); null with the placeholder
//   setPoser(p)      p = { bind(rig | null), begin(dt) -> time for the Idle clip, apply(dt) }. While pose.home is set the
//                    poser owns the body: the mixer only gives HOME_IDLE of the Idle clip and p.apply() poses the rest.
//
// The face (js/v2/face.js) is built for every model that is shown, also one that arrives late; with the placeholder it is
// an object whose calls do nothing. In a run the expression follows the game state.
//
// Animation: every clip is an action in one mixer and all of them are blended by weight each frame.
// The weights follow the game state at once (about 0.06 s of smoothing), so nothing waits for a clip to end.
// One-shot clips (jump start, landing, roll, fall, lean, stumble) are scrubbed by hand from game timers.
//
// Loading: the model download is never given up because it is slow. If it has not arrived after WAIT_MS the stage-1
// placeholder is shown so the game can start, the download goes on, and the model replaces the placeholder when it
// arrives (also in the middle of a run). A failed download (network error, HTTP error, a file that cannot be read)
// is tried again a few times; only when all tries fail does the placeholder stay.
import * as THREE from '../vendor/three.module.min.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { createPlaceholder } from './courier-placeholder.js';
import { createFace, expressionForGame } from './v2/face.js';

const MODEL_URL = 'assets/courier.glb';
const HEAD_SCALE = 0.82;            // head smaller (David, 01.12.2026; first 0.88, then a little more)
const JAW_ZONE = 0.4, JAW_NARROW = 0.16;   // softer jaw: the lower 40% of the head, up to 16% narrower at the chin
const SCALE = 1.0;                 // 1.87 m to the cap standing, about 1.75 m in the run pose; the hit box is 1.7 m
const PUFFS = 14;
const FADE = 0.06;                  // seconds for a weight to catch up with its target
const SLIDE_FROM = 0.1, SLIDE_TO = 0.62, SLIDE_TIME = 0.7;     // part of the roll clip used for a slide
const LAND_TIME = 0.2, LEAN_TIME = 0.26;
const HOME_IDLE = 0.3;               // home screen: this much of the Idle clip (a wide 'ready' stance) over the neutral standing pose
const HOME_YAW = 0.3;                // home screen: the placeholder stands turned to the player like the model does
const BLEND = 0.42, TURN = 0.5;      // seconds from the home pose into the run: the body, and the turn to face the hall
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const RETRY_AFTER = [700, 1500, 3000];                         // ms to wait before the 2nd, 3rd and 4th download try
// ms before the placeholder is shown while the model is still on its way. ?cwait=<ms> changes it (for the automatic checks).
const WAIT_MS = (() => {
  try { const v = parseFloat(new URLSearchParams(location.search).get('cwait')); return v >= 0 ? v : 12000; } catch (e) { return 12000; }
})();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Downloads the model file, however long that takes. Rejects on a network error or an HTTP error.
async function download() {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.arrayBuffer();
}

// opts.prepare(model): optional, may return a promise. Called with the loaded model before it is shown
// (main.js builds its shaders there, so showing it in the middle of a run does not cause a hitch).
export function createCourier(opts = {}) {
  const root = new THREE.Group();
  const holder = new THREE.Group();                 // lean and roll of the whole body
  root.add(holder);

  let model = null, mixer = null, fallback = null, dewar = null;
  let rig = null, poser = null, face = createFace(null);
  // from the home pose into the run: a picture of the pose he was in, faded out over the clips
  const snap = [], snapPos = new THREE.Vector3();
  let homePosed = false, blendT = 9, yawFrom = Math.PI, xFrom = 0, fbYaw = 0;
  const ev = { name: null, t: 0 };
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _rq = new THREE.Quaternion(), _rqi = new THREE.Quaternion(), _e = new THREE.Euler();
  const act = {};                                   // clip name -> action
  const w = {};                                     // clip name -> current weight
  const NAMES = ['Run', 'Idle', 'Jump_Start', 'Jump_Air', 'Jump_Land', 'Slide', 'Fall', 'Stumble', 'Lean_L', 'Lean_R'];
  const st = { airT: 0, landT: 1, wasAir: false, slideT: 0, wasSlide: false, deadT: 0, leanT: 1, leanDir: 0, stumbleT: 0, first: true };

  // vapour: small white puffs that rise from the tank and drift back
  const puffMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false });
  const puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.09, 1), puffMat, PUFFS);
  puffs.frustumCulled = false; puffs.visible = false;
  root.add(puffs);
  const pf = [];
  for (let i = 0; i < PUFFS; i++) pf.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 1 });
  const dummy = new THREE.Object3D(), tank = new THREE.Vector3(0, 1.45, 0.3), tmp = new THREE.Vector3();
  let emit = 0, next = 0;
  function spawnPuff(power) {
    const p = pf[next]; next = (next + 1) % PUFFS;
    p.max = 0.55 + Math.random() * 0.35; p.life = p.max;
    p.x = tank.x + (Math.random() - 0.5) * 0.1; p.y = tank.y; p.z = tank.z;
    p.vx = (Math.random() - 0.5) * 0.5 * power; p.vy = 0.5 + Math.random() * 0.5 * power; p.vz = 1.6 + Math.random() * 1.0;
    p.size = (0.32 + Math.random() * 0.3) * power;
  }
  function updatePuffs(dt, pose) {
    if (pose.home) { /* the home screen has its own vapour (js/v2/home.js) */ }
    else if (Math.abs(pose.dead) < 0.5 && !pose.idle) {
      emit += dt * (4 + 7 * pose.nitro);
      while (emit > 1) { emit -= 1; spawnPuff(1); }
    } else if (pose.idle) { emit += dt * 3; while (emit > 1) { emit -= 1; spawnPuff(0.7); } }
    for (let i = 0; i < PUFFS; i++) {
      const p = pf[i];
      if (p.life > 0) {
        p.life -= dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt * (pose.idle ? 0.15 : 1);
        const k = Math.max(0, p.life / p.max);
        dummy.position.set(p.x, p.y, p.z); dummy.scale.setScalar(p.size * Math.sin(k * Math.PI) * 1.05 + 0.01);
      } else { dummy.position.set(0, -10, 0); dummy.scale.setScalar(0.001); }
      dummy.updateMatrix();
      puffs.setMatrixAt(i, dummy.matrix);
    }
    puffs.instanceMatrix.needsUpdate = true;
  }

  // ---------- loading ----------
  let state = 'loading', attempts = 0, swapped = false, settle = null;
  const listeners = [];
  const ready = new Promise((r) => { settle = r; });
  function show(s) {
    state = s;
    settle(s);                                     // only the first call counts
    for (const fn of listeners) { try { fn(s); } catch (e) { console.warn(e); } }
  }
  function showPlaceholder(why) {
    if (state !== 'loading') return;
    console.warn('courier model not shown yet, using the placeholder:', why);
    fallback = createPlaceholder();
    root.add(fallback.root);
    puffs.visible = false;
    show('placeholder');
  }
  const waitTimer = setTimeout(() => showPlaceholder('still loading after ' + WAIT_MS / 1000 + ' s (the download goes on)'), WAIT_MS);

  // Downloads and builds the model without touching what is on screen.
  async function loadModel() {
    const gltf = await new GLTFLoader().parseAsync(await download(), MODEL_URL.slice(0, MODEL_URL.lastIndexOf('/') + 1));
    const m = gltf.scene, built = { model: m, dewar: null, mixer: null, act: {}, rig: null };
    m.rotation.y = Math.PI;                        // the model looks along +z, the game runs towards -z
    m.scale.setScalar(SCALE);
    addWatch(m);
    softenJaw(m);
    m.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false;      // skinned: the rest-pose bounds are not where he is
        const mt = o.material;
        if (mt && mt.isMeshStandardMaterial) { mt.envMapIntensity = 1.15; if (mt.transparent) { o.castShadow = false; mt.depthWrite = false; } }
      }
      if (o.name === 'dewar') built.dewar = o;
    });
    built.mixer = new THREE.AnimationMixer(m);
    for (const name of NAMES) {
      const clip = THREE.AnimationClip.findByName(gltf.animations, name);
      if (!clip) throw new Error('courier clip missing: ' + name);
      const a = built.mixer.clipAction(clip);
      a.setEffectiveWeight(0); a.play();
      if (name !== 'Run' && name !== 'Idle' && name !== 'Jump_Air') a.paused = true;     // scrubbed by hand
      built.act[name] = a;
    }
    built.rig = buildRig(m);
    return built;
  }
  // The jaw was too square (David, 01.12.2026): the lower part of the head is narrowed and rounded a little, in the bind pose.
  // Only vertices that the Head bone owns are moved; the shape keys are offsets, so the expressions follow. Debug: window.__jaw.
  function softenJaw(m) {
    if (window.__noJaw) return;
    m.updateMatrixWorld(true);
    m.traverse((o) => {
      if (!o.isSkinnedMesh || !o.geometry.attributes.skinIndex) return;
      const head = o.skeleton.bones.findIndex((b) => b.name === 'Head');
      if (head < 0) return;
      const g = o.geometry, pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      const own = [];
      let lo = Infinity, hi = -Infinity, cx = 0, cz = 0;
      for (let i = 0; i < pos.count; i++) {
        let w = 0;
        for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === head) w += sw.getComponent(i, k);
        if (w < 0.9) continue;
        own.push(i);
        const y = pos.getY(i);
        if (y < lo) lo = y;
        if (y > hi) hi = y;
        cx += pos.getX(i); cz += pos.getZ(i);
      }
      if (own.length < 50) return;
      cx /= own.length; cz /= own.length;
      window.__jaw = { n: own.length, lo, hi };
      // the lower 40% of the head (chin up to the cheeks): the lower, the narrower; a little less deep front to back
      for (const i of own) {
        const t = (pos.getY(i) - lo) / (hi - lo);
        if (t > JAW_ZONE) continue;
        const k = 1 - JAW_NARROW * Math.pow(1 - t / JAW_ZONE, 1.5);
        pos.setX(i, cx + (pos.getX(i) - cx) * k);
        pos.setZ(i, cz + (pos.getZ(i) - cz) * (1 - (1 - k) * 0.6));
      }
      pos.needsUpdate = true;
    });
  }
  // The model wears a plain orange band on its left wrist (part of the gear mesh, rigid on the forearm bone). It is taken
  // away here and a wristwatch is put on in its place: built in code, a rigid child of the forearm bone, so it follows
  // the wrist in every pose, on the home screen and in a run. A model without that band gets no watch.
  function addWatch(m) {
    const arm = m.getObjectByName('lowerarm_l');
    let gear = null;
    m.traverse((o) => { if (!gear && o.isSkinnedMesh && o.material && o.material.name === 'Courier_Gear') gear = o; });
    const bi = gear && arm ? gear.skeleton.bones.indexOf(arm) : -1;
    if (bi < 0) return;
    const pos = gear.geometry.attributes.position, si = gear.geometry.attributes.skinIndex, sw = gear.geometry.attributes.skinWeight;
    const ids = [], min = new THREE.Vector3(1e9, 1e9, 1e9), max = new THREE.Vector3(-1e9, -1e9, -1e9), p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      for (let c = 0; c < 4; c++) {
        if (si.getComponent(i, c) === bi && sw.getComponent(i, c) > 0.99) { ids.push(i); p.fromBufferAttribute(pos, i); min.min(p); max.max(p); break; }
      }
    }
    if (ids.length < 12 || max.x - min.x > 0.06) return;                 // not the band we know
    const c = min.clone().add(max).multiplyScalar(0.5);
    for (const i of ids) pos.setXYZ(i, c.x, c.y, c.z);                    // the band shrinks to a point inside the wrist
    pos.needsUpdate = true;
    // In the pose the skin was bound in, the left arm points along x and the back of the hand is up (y).
    // The band hung loose like a bangle; the strap is fitted to the wrist itself: the body's own vertices under it.
    let ry = (max.y - min.y) / 2, rz = (max.z - min.z) / 2;
    {
      let body = null;
      m.traverse((o) => { if (!body && o.isSkinnedMesh && o.material && o.material.name === 'Courier_Body') body = o; });
      const hi = body ? body.skeleton.bones.indexOf(m.getObjectByName('hand_l')) : -1, ai = body ? body.skeleton.bones.indexOf(arm) : -1;
      if (ai >= 0) {
        const bp = body.geometry.attributes.position, bs = body.geometry.attributes.skinIndex, bw = body.geometry.attributes.skinWeight;
        const lo = new THREE.Vector3(1e9, 1e9, 1e9), hi2 = new THREE.Vector3(-1e9, -1e9, -1e9);
        let n = 0;
        for (let i = 0; i < bp.count; i++) {
          p.fromBufferAttribute(bp, i);
          if (Math.abs(p.x - c.x) > 0.011) continue;
          let wgt = 0;
          for (let k = 0; k < 4; k++) { const j = bs.getComponent(i, k); if (j === ai || j === hi) wgt += bw.getComponent(i, k); }
          if (wgt > 0.6) { lo.min(p); hi2.max(p); n++; }
        }
        if (n >= 8 && hi2.y - lo.y < 2 * ry && hi2.z - lo.z < 2 * rz) { c.y = (lo.y + hi2.y) / 2; c.z = (lo.z + hi2.z) / 2; ry = (hi2.y - lo.y) / 2; rz = (hi2.z - lo.z) / 2; }
      }
    }
    ry += 0.0018; rz += 0.0018;
    const top = ry + 0.0003;
    const col = (g, hex) => { const k = new THREE.Color(hex), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = k.r; a[i + 1] = k.g; a[i + 2] = k.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
    const DARK = 0x17191d, DIAL = 0xf3efe4, HAND = 0x1d2229;
    const soft = [], metal = [];
    soft.push(col(new THREE.CylinderGeometry(1, 1, 0.022, 28, 1, true).rotateZ(Math.PI / 2).scale(1, ry, rz), DARK));           // strap
    soft.push(col(new THREE.CircleGeometry(0.0172, 28).rotateX(-Math.PI / 2).translate(0, top + 0.0082, 0), DIAL));            // dial
    const hand = (len, w, ang) => col(new THREE.BoxGeometry(w, 0.0006, len).translate(0, top + 0.0088, -len / 2 + 0.0015).rotateY(ang), HAND);
    soft.push(hand(0.0095, 0.0019, -1.05), hand(0.0145, 0.0014, 1.15));                                                         // ten past ten
    for (let k = 0; k < 12; k++) soft.push(col(new THREE.BoxGeometry(k % 3 ? 0.0008 : 0.0015, 0.0005, k % 3 ? 0.0022 : 0.0036).translate(0, top + 0.0085, -0.0142).rotateY(k * Math.PI / 6), HAND));
    metal.push(new THREE.CylinderGeometry(0.0205, 0.0215, 0.0078, 28).translate(0, top + 0.004, 0));                              // case
    metal.push(new THREE.TorusGeometry(0.0188, 0.0019, 6, 28).rotateX(Math.PI / 2).translate(0, top + 0.0082, 0));               // bezel
    metal.push(new THREE.CylinderGeometry(0.0013, 0.0013, 0.0012, 8).translate(0, top + 0.009, 0));                              // pin of the hands
    metal.push(new THREE.CylinderGeometry(0.0027, 0.0027, 0.0045, 10).rotateZ(Math.PI / 2).translate(0.0232, top + 0.004, 0));    // crown, on the side of the hand
    const watch = new THREE.Group();
    watch.name = 'watch';
    watch.add(new THREE.Mesh(mergeGeometries(soft), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide })));
    watch.add(new THREE.Mesh(mergeGeometries(metal), new THREE.MeshStandardMaterial({ color: 0xcfd6de, roughness: 0.28, metalness: 0.9 })));
    // from the bound pose into the forearm bone's own space
    new THREE.Matrix4().copy(gear.skeleton.boneInverses[bi]).multiply(gear.bindMatrix).multiply(new THREE.Matrix4().makeTranslation(c.x, c.y, c.z))
      .decompose(watch.position, watch.quaternion, watch.scale);
    arm.add(watch);
  }
  // The bones that are also posed by code (home screen, head attitude of an expression), and the face.
  // `clean` holds what the mixer last wrote to each of them: the mixer only writes a bone again when its own result changed,
  // so a bone that code has turned is put back before every mixer update (otherwise the turn would stay, or add up).
  function buildRig(m) {
    const names = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'];
    for (const s of ['l', 'r']) {
      names.push('clavicle_' + s, 'upperarm_' + s, 'lowerarm_' + s, 'hand_' + s, 'thumb_01_' + s, 'thumb_02_' + s, 'thumb_03_' + s, 'thigh_' + s, 'calf_' + s, 'foot_' + s);
      for (const f of FINGERS) for (let k = 1; k <= 3; k++) names.push(f + '_0' + k + '_' + s);
    }
    const bones = {}, driven = [], clean = [];
    m.getObjectByName('Head')?.scale.multiplyScalar(HEAD_SCALE);
    for (const n of names.concat('dewar')) {
      const b = m.getObjectByName(n);
      if (!b) throw new Error('courier bone missing: ' + n);
      bones[n] = b;
      if (n !== 'dewar') { driven.push(b); clean.push(b.quaternion.clone()); }
    }
    // the tank is rigid on the 'dewar' bone: its top (the frosted cap) and middle in that bone's space
    // (through the bind matrix: the file's resting pose is not the pose the skin was bound in)
    let skinned = null;
    m.traverse((o) => { if (!skinned && o.isSkinnedMesh && o.skeleton.bones.indexOf(bones.dewar) >= 0) skinned = o; });
    if (!skinned) throw new Error('courier skin missing');
    const inv = skinned.skeleton.boneInverses[skinned.skeleton.bones.indexOf(bones.dewar)];
    return { model: m, bones, driven, clean, pelvisPos: bones.pelvis.position.clone(), face: createFace(m),
      tankTop: new THREE.Vector3(0, 1.475, -0.206).applyMatrix4(inv), tankMid: new THREE.Vector3(0, 1.27, -0.206).applyMatrix4(inv) };
  }
  function restoreClean() {
    for (let i = 0; i < rig.driven.length; i++) rig.driven[i].quaternion.copy(rig.clean[i]);
    rig.bones.pelvis.position.copy(rig.pelvisPos);
  }
  function captureClean() {
    for (let i = 0; i < rig.driven.length; i++) rig.clean[i].copy(rig.driven[i].quaternion);
    rig.pelvisPos.copy(rig.bones.pelvis.position);
  }
  // turns a bone by angles given in the character's own axes (x: nod forward, y: turn to his left, z: tip to his right)
  function bend(bone, ex, ey, ez) {
    model.getWorldQuaternion(_rq); _rqi.copy(_rq).invert();
    _e.set(ex, ey, ez, 'YXZ'); _q.setFromEuler(_e).premultiply(_rq).multiply(_rqi);
    bone.parent.getWorldQuaternion(_pq);
    _q2.copy(_pq).invert().multiply(_q).multiply(_pq);
    bone.quaternion.premultiply(_q2);
  }
  // Puts the model on screen, in place of the placeholder if that one is showing.
  function showModel(built) {
    clearTimeout(waitTimer);
    if (fallback) {
      root.remove(fallback.root);
      fallback.root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
        if (o.isInstancedMesh) o.dispose();
      });
      fallback = null; swapped = true;
    }
    model = built.model; dewar = built.dewar; mixer = built.mixer;
    rig = built.rig; face = rig.face;
    snap.length = 0; for (let i = 0; i < rig.driven.length; i++) snap.push(new THREE.Quaternion());
    homePosed = false; blendT = 9;
    if (poser) poser.bind(rig);
    for (const name of NAMES) { act[name] = built.act[name]; w[name] = 0; }
    holder.rotation.set(0, 0, 0);
    holder.add(model);
    for (const p of pf) p.life = 0;
    emit = 0;
    puffs.visible = true;
    st.first = true;                               // the first frame takes the weights of the current game state at once
    show('model');
  }
  (async () => {
    for (let i = 0; ; i++) {
      attempts = i + 1;
      try {
        const built = await loadModel();
        clearTimeout(waitTimer);                   // it is here: no placeholder for the moment the shaders take
        if (opts.prepare) { try { await Promise.race([opts.prepare(built.model), sleep(4000)]); } catch (e) { /* shown anyway */ } }
        showModel(built);
        return;
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        if (i >= RETRY_AFTER.length) { clearTimeout(waitTimer); showPlaceholder('the model could not be loaded (' + msg + ')'); return; }
        console.warn('courier model: try ' + (i + 1) + ' failed (' + msg + '), trying again');
        await sleep(RETRY_AFTER[i]);
      }
    }
  })().catch((err) => { console.warn('courier model:', err); showPlaceholder('error'); });

  const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  const scrub = (name, t01) => { const a = act[name]; a.time = a.getClip().duration * Math.min(0.999, Math.max(0, t01)); };

  function update(dt, pose) {
    root.position.y = pose.y;

    // ---- timers from the game state (they also run while the placeholder shows, so a model that arrives
    //      in the middle of a jump, a slide or a fall continues it and does not start it again) ----
    const dead = pose.dead !== 0, sliding = pose.slide > 0.5 && !pose.air;
    if (pose.air) { st.airT = st.wasAir ? st.airT + dt : 0; st.landT = 1; }
    else if (st.wasAir) st.landT = 0; else st.landT += dt;
    st.wasAir = pose.air;
    if (sliding) st.slideT = st.wasSlide ? st.slideT + dt : 0;
    st.wasSlide = sliding;
    st.deadT = dead ? st.deadT + dt : 0;
    const dir = pose.lean > 0.12 ? 1 : pose.lean < -0.12 ? -1 : 0;
    if (dir !== 0 && dir !== st.leanDir) { st.leanT = 0; if (mixer) act.Run.time = 0; }       // a lane change starts: lean from the top of the stride
    else st.leanT += dt;
    st.leanDir = dir !== 0 ? dir : (st.leanT > LEAN_TIME ? 0 : st.leanDir);
    st.stumbleT = pose.stumble > 0 ? st.stumbleT + dt : 0;

    const home = !!pose.home;
    if (fallback) {
      // home screen: he stands still, turned to the player; a run starts with a quick turn to the hall
      fbYaw = home ? Math.PI + HOME_YAW : fbYaw * Math.exp(-dt * 9);
      fallback.root.rotation.y = fbYaw < 0.002 ? 0 : fbYaw;
      fallback.root.position.y = 0; fallback.update(dt, Object.assign({}, pose, { y: 0, still: home })); return;
    }
    if (!mixer) return;

    // ---- home screen: the poser owns the body ----
    if (home && poser) {
      const T = poser.begin(dt);
      restoreClean();
      for (const n of NAMES) { w[n] = n === 'Idle' ? HOME_IDLE : 0; act[n].setEffectiveWeight(w[n]); }
      act.Idle.time = T % act.Idle.getClip().duration;
      mixer.update(0);
      captureClean();
      holder.rotation.set(0, 0, 0);
      poser.apply(dt);
      homePosed = true; st.first = true;
      updatePuffs(dt, pose);
      return;
    }
    if (homePosed) {                                 // the run starts from the home pose: remember it, fade it out below
      for (let i = 0; i < rig.driven.length; i++) snap[i].copy(rig.driven[i].quaternion);
      snapPos.copy(rig.bones.pelvis.position);
      yawFrom = model.rotation.y; xFrom = model.position.x;
      homePosed = false; blendT = 0;
    }

    // ---- target weights ----
    const t = { Run: 0, Idle: 0, Jump_Start: 0, Jump_Air: 0, Jump_Land: 0, Slide: 0, Fall: 0, Stumble: 0, Lean_L: 0, Lean_R: 0 };
    if (dead) t.Fall = 1;
    else if (pose.idle) t.Idle = 1;
    else if (pose.air) { const k = Math.max(0, 1 - st.airT / 0.13); t.Jump_Start = k; t.Jump_Air = 1 - k; }
    else if (pose.slide > 0.02) { t.Slide = Math.min(1, pose.slide * 1.25); t.Run = 1 - t.Slide; }
    else {
      const land = st.landT < LAND_TIME ? 1 - st.landT / LAND_TIME : 0;
      const lean = st.leanDir !== 0 && st.leanT < LEAN_TIME ? Math.min(1, Math.abs(pose.lean) * 2.2 + 0.35) * (1 - Math.pow(st.leanT / LEAN_TIME, 3)) : 0;
      const stum = Math.min(0.7, pose.stumble * 0.9);
      t.Jump_Land = land * 0.85;
      if (st.leanDir > 0) t.Lean_R = lean * (1 - land); else if (st.leanDir < 0) t.Lean_L = lean * (1 - land);
      t.Stumble = stum * (1 - land);
      t.Run = Math.max(0, 1 - t.Jump_Land - t.Lean_L - t.Lean_R - t.Stumble);
    }
    const k = st.first ? 1 : 1 - Math.exp(-dt / FADE);
    st.first = false;
    let sum = 0;
    for (const n of NAMES) { w[n] += (t[n] - w[n]) * k; if (w[n] < 0.002) w[n] = 0; sum += w[n]; }
    for (const n of NAMES) act[n].setEffectiveWeight(sum > 0 ? w[n] / sum : 0);

    // ---- clip times ----
    act.Run.timeScale = 0.82 + pose.speed / 40;                                   // 1.18 at the start, 1.47 at top speed
    scrub('Jump_Start', 0.14 + 0.16 * Math.min(1, st.airT / 0.13));
    scrub('Jump_Land', 0.1 + 0.5 * Math.min(1, st.landT / (LAND_TIME * 1.6)));
    scrub('Slide', SLIDE_FROM + (SLIDE_TO - SLIDE_FROM) * Math.min(1, st.slideT / SLIDE_TIME));
    scrub('Fall', Math.min(1, st.deadT * 1.25) * 0.72);
    scrub('Stumble', (st.stumbleT * 2.2) % 1);
    const lt = Math.min(1, st.leanT / LEAN_TIME) * 0.4;                            // the lean lives in the first 40 % of its clip
    scrub('Lean_L', lt); scrub('Lean_R', lt);
    if (w.Lean_L > 0 || w.Lean_R > 0) act.Run.time = act.Lean_L.time;             // keep the legs of both in step
    restoreClean();
    mixer.update(dt);
    captureClean();
    if (blendT < TURN) {
      blendT += dt;
      const kb = ease(blendT / BLEND), ky = ease(blendT / TURN);
      if (kb < 1) {
        for (let i = 0; i < rig.driven.length; i++) rig.driven[i].quaternion.slerpQuaternions(snap[i], rig.clean[i], kb);
        rig.bones.pelvis.position.lerpVectors(snapPos, rig.pelvisPos, kb);
      }
      model.rotation.y = yawFrom + (Math.PI - yawFrom) * ky;
      model.position.x = xFrom * (1 - ky);
    }

    // ---- face: the expression of the moment; the eyes look where he runs ----
    if (ev.t > 0) ev.t -= dt;
    face.set(expressionForGame(pose, ev.t > 0 ? ev.name : null));
    face.lookAt(null);
    face.update(dt);
    const fh = face.head();
    if (Math.abs(fh.pitch) + Math.abs(fh.yaw) + Math.abs(fh.tilt) > 0.002) {
      bend(rig.bones.neck_01, fh.pitch * 0.4, fh.yaw * 0.4, fh.tilt * 0.4);
      bend(rig.bones.Head, fh.pitch * 0.6, fh.yaw * 0.6, fh.tilt * 0.6);
    }

    // whole-body roll into the lane change: instant, on top of the clips
    holder.rotation.z = -pose.lean * 0.22;
    holder.rotation.y = -pose.lean * 0.3;

    // vapour from the top of the tank
    if (dewar) {
      dewar.getWorldPosition(tmp);
      tank.set(tmp.x - root.position.x, tmp.y - root.position.y + 0.24 * SCALE, tmp.z - root.position.z + 0.1);
    }
    updatePuffs(dt, pose);
  }

  function burst() {
    if (fallback) { fallback.burst(); return; }
    for (let i = 0; i < PUFFS; i++) spawnPuff(1.8);
  }
  function reset() {
    if (fallback) fallback.reset();
    for (const p of pf) p.life = 0;
    emit = 0;
    Object.assign(st, { airT: 0, landT: 1, wasAir: false, slideT: 0, wasSlide: false, deadT: 0, leanT: 1, leanDir: 0, stumbleT: 0, first: true });
    if (mixer) act.Run.time = 0;
    ev.t = 0;
  }
  function react(name, seconds = 1.2) { ev.name = name; ev.t = seconds; }
  function setPoser(p) { poser = p; if (p) p.bind(rig); }

  // For the power-up effects: the tank and feet nodes of the model (null / empty with the placeholder) and the vapour mesh.
  const parts = () => ({ dewar: model ? dewar : null, feet: model ? ['foot_l', 'foot_r'].map((n) => model.getObjectByName(n)).filter(Boolean) : [], puffs });

  const onChange = (fn) => { listeners.push(fn); };
  const status = () => ({ state, attempts, swapped, weights: Object.assign({}, w), home: homePosed, face: face.state() });

  return { root, update, burst, reset, ready, parts, onChange, status, react, setPoser, rig: () => rig };
}
