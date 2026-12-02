// The home screen scene (the opening screen of the game). The courier stands in the hall beside a refill station and goes
// through a loop of idle actions: breathing, a wave to the player, a nitrogen refill at the
// station, a check of the gauge. main.js draws the buttons over it and flies the camera from here into the run.
//
//   const home = createHome(gfx, courier);
//   home.update(dt, dist)   every frame, after courier.update(): the station, hose, nozzle, vapour and the camera of the screen
//   home.cam                { pos, at, fov } the camera of the home screen (main.js applies it and blends it into the run camera)
//   home.leave()            a run starts: he lets go, the nozzle goes back to its hook and the station stays behind in the hall
//   home.hide()             takes the station away at once
//   home.visible, home.stations (for the vapour of js/v2/fx.js), home.probe(), home.seek(t) (checks and recordings)
//
// The body is the game's own courier (js/courier.js): this file is its "poser" while the home screen shows. The model's
// clips are run moves and its Idle is a wide 'ready' stance with fists, so courier.js mixes only 30 % of it over the
// neutral standing pose and everything else is posed here, in code, every frame:
//   - turns are walked: each foot has its own place on the floor and steps to the next one (leg IK), so nothing slides
//   - the whole loop is one function of the loop time T, so it can be stepped, scrubbed and recorded frame by frame
//   - the arms are solved towards a point (two-bone IK) and blended in and out with eased weights, shoulder first
//   - the head and spine follow a look target, with a little sway all the time; the eyes go there first
//   - the face (js/v2/face.js) stays calm, with a gentle smile at the wave and when the tank is full
// With the placeholder courier (the model is late or could not be loaded) there are no bones to pose: the loop waits at
// its start, the nozzle hangs on its hook, and the loop begins when the model arrives.
import * as THREE from '../../vendor/three.module.min.js';
import { Builder } from './geo.js';
import * as M from './models.js';

const PI = Math.PI, TAU = PI * 2;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sm = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };       // eased 0..1
const ramp = (t, a, b) => sm((t - a) / (b - a));
const win = (t, a, b, fi = 0.4, fo = fi) => ramp(t, a, a + fi) * (1 - ramp(t, b - fo, b));   // 0 .. 1 .. 0 between a and b

// ---------- the loop (seconds). Its length is a whole number of Idle clips (2.5 s), so the loop closes without a jump ----------
export const LOOP = 27.5;
const TL = {
  wave: [2.6, 6.4],
  // (there was a glance at his watch here; the owner found the move odd and it was taken out, 1.12.2026. He waits calmly.)
  turnA: [8.7, 10.4],           // turns his back (and the tank) to the camera, one step towards the station
  reach: 10.5, grab: 11.25, carry: [11.4, 12.5], fillOn: 12.6, letGo: [12.9, 13.7],
  fillOff: 17.0, reach2: [16.4, 17.4], carry2: [17.6, 18.7], drop2: [18.8, 19.5],
  turnB: [19.2, 20.7],          // back to the camera
  gauge: [20.8, 24.5], tap1: 21.85, tap2: 22.25, full: 22.8,       // full: he has read the gauge and turns to the player with a nod
  stepBack: [24.6, 25.7]
};
// everything that is tuned by eye lives here
const TUNE = {
  yaw0: 0.3, yawFill: 3.4, yawGauge: 0.72, step: 0.2,      // yawFill: all the way round, his back and the tank to the player
  station: [1.0, 0, -0.1], stationScale: 0.72,
  hook: [0.5, 1.1, -0.02],           // where the nozzle hangs
  boom: [0.7, 2.02, 0.3],            // where the hose leaves the station
  dial: [0.63, 1.46, 0.03], dialRy: -0.3,            // centre of the gauge face
  hoseLen: 1.22,
  cam: { pos: [0.25, 1.45, 6.4], at: [0.1, 1.03, 0], fov: 33, wide: [0.4, 0.03, 0.65], wideAt: 0.3 },
  palmAxis: 1, curlSign: 1, thumbSign: 1,
  armDown: 1.13, elbow: 0.3, sway: 0.016,
  chest: 0.05, shoulders: 0.09       // stands a little straighter than the clips: chest up, shoulders down
};
const FINGERS = ['index', 'middle', 'ring', 'pinky'];

export function createHome(gfx, courier) {
  const { scene } = gfx, R = gfx.R;
  // everything of the station lives in this group; when a run starts it stays behind in the hall with the floor
  const props = new THREE.Group();
  scene.add(props);

  // ---------- the refill station: the game's station model plus a hose boom, a nozzle hook and a gauge ----------
  const needle = new THREE.Group();
  let pool = null;
  {
    const [sx, , sz] = TUNE.station, sc = TUNE.stationScale, STEEL = 0x2a2f37, CHROME = 0xc8d0d8;
    const b = new Builder().merge(M.station(R), sx, 0, sz, 0, sc);
    // boom: a post behind the tank with an arm that carries the hose over to the courier's side
    const [bx, by, bz] = TUNE.boom;
    const rr = 0.37 * sc, px = sx + 0.02, pz = sz - rr - 0.06;
    const from = (x, z, d = 0) => { const k = (rr + d) / Math.hypot(x - sx, z - sz); return [sx + (x - sx) * k, sz + (z - sz) * k]; };      // point on the tank wall towards x, z
    b.pbr(0.45, 0.7).cyl(0.035, 0.04, by + 0.02, STEEL, px, (by + 0.02) / 2, pz, 10);
    b.pbr(0.45, 0.7).tube([[px, by, pz], [(px + bx) / 2, by + 0.05, (pz + bz) / 2 - 0.02], [bx, by, bz]], 0.028, STEEL, 8);
    b.pbr(0.3, 0.9).cyl(0.04, 0.03, 0.07, CHROME, bx, by - 0.035, bz, 10);
    // hook for the nozzle, on a short arm from the tank
    const [hx, hy, hz] = TUNE.hook;
    { const [ax, az] = from(hx, hz, -0.02); b.pbr(0.45, 0.7).tube([[ax, hy - 0.12, az], [hx + 0.09, hy - 0.05, hz], [hx + 0.05, hy - 0.05, hz]], 0.018, STEEL, 6); }
    b.pbr(0.3, 0.9).torus(0.04, 0.011, CHROME, hx, hy - 0.05, hz, PI / 2, 14);
    // gauge: a round face on a bracket, turned to the player
    const [dx, dy, dz] = TUNE.dial;
    b.pbr(0.45, 0.7).tube([[sx - 0.1, 1.42 * sc, sz + 0.02], [dx + 0.16, dy - 0.03, dz - 0.06], [dx + 0.02, dy, dz - 0.05]], 0.022, STEEL, 6);
    const g = new Builder();
    g.pbr(0.3, 0.9).cyl(0.125, 0.125, 0.05, CHROME, 0, 0, -0.03, 24, PI / 2);
    g.pbr(0.5, 0, 0.9).cyl(0.108, 0.108, 0.012, 0xf8fafc, 0, 0, 0, 24, PI / 2);
    const arc = (a0, a1, color, e) => { g.pbr(0.5, 0, e).add(new THREE.RingGeometry(0.074, 0.098, 16, 1, a0, a1 - a0), color, 0, 0, 0.0075); };
    arc(PI * 0.82, PI * 1.25, 0xe5484d, 1.4);            // low (left)
    arc(PI * 0.3, PI * 0.82, 0x94a3b8, 0.6);
    arc(-PI * 0.25, PI * 0.3, 0x12b5d9, 2.2);            // full (right)
    g.pbr(0.4, 0.6).cyl(0.016, 0.016, 0.02, 0x1f2937, 0, 0, 0.012, 10, PI / 2);
    b.merge(g, dx, dy, dz, TUNE.dialRy);
    const mesh = new THREE.Mesh(b.build(), gfx.propMat);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
    props.add(mesh);
    const nb = new Builder();
    nb.pbr(0.4, 0.3, 0.3).box(0.012, 0.085, 0.006, 0x111827, 0, 0.034, 0);
    const nm = new THREE.Mesh(nb.build(), gfx.propMat);
    nm.frustumCulled = false;
    needle.add(nm);
    needle.position.set(dx + Math.sin(TUNE.dialRy) * 0.016, dy, dz + Math.cos(TUNE.dialRy) * 0.016); needle.rotation.y = TUNE.dialRy;
    props.add(needle);
    pool = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4).rotateX(-PI / 2),
      new THREE.MeshBasicMaterial({ map: gfx.soft, color: new THREE.Color(0x39d9ff).multiplyScalar(0.3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    pool.position.set(sx, 0.03, sz); pool.layers.set(1);
    props.add(pool);
  }

  // nozzle (follows the hand or sits on the hook / on the tank) and the hose
  const nozzle = new THREE.Group();
  {
    const b = new Builder(), CHROME = 0xd5dbe2;
    b.pbr(0.3, 0.9).cyl(0.03, 0.026, 0.1, CHROME, 0, 0.02, 0, 12);             // body (the hand closes around this)
    b.pbr(0.3, 0.9).cyl(0.042, 0.042, 0.035, CHROME, 0, -0.04, 0, 14);         // collar that sits on the tank neck
    b.pbr(0.45, 0.2, 0.25).cyl(0.036, 0.036, 0.022, 0xf97316, 0, -0.012, 0, 12); // orange ring
    b.pbr(0.9, 0, 0.5).torus(0.043, 0.012, 0xeaffff, 0, -0.056, 0, PI / 2, 12); // frost at the mouth
    b.pbr(0.3, 0.9).sph(0.03, CHROME, 0, 0.07, 0, 10, 6);
    b.pbr(0.3, 0.9).cyl(0.022, 0.022, 0.07, CHROME, 0.04, 0.035, 0, 10, 0, PI / 2);    // elbow to the hose, on the station's side
    const m = new THREE.Mesh(b.build(), gfx.propMat);
    m.castShadow = true; m.frustumCulled = false;
    nozzle.add(m);
    nozzle.position.fromArray(TUNE.hook);
    props.add(nozzle);
  }
  const HOSE_N = 22, HOSE_S = 7, HOSE_R = 0.017;
  const hoseGeo = new THREE.BufferGeometry();
  {
    const idx = [];
    for (let i = 0; i < HOSE_N; i++) for (let j = 0; j < HOSE_S; j++) {
      const a = i * HOSE_S + j, b = i * HOSE_S + (j + 1) % HOSE_S, c = a + HOSE_S, d = b + HOSE_S;
      idx.push(a, c, b, b, c, d);
    }
    hoseGeo.setIndex(idx);
    hoseGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((HOSE_N + 1) * HOSE_S * 3), 3));
    hoseGeo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array((HOSE_N + 1) * HOSE_S * 3), 3));
  }
  const hose = new THREE.Mesh(hoseGeo, new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.55, metalness: 0.35 }));
  hose.castShadow = true; hose.frustumCulled = false;
  props.add(hose);

  // cold vapour: white puffs like the courier's own in a run
  const PUFFS = 64;
  const puffMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.09, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false }), PUFFS);
  puffMesh.frustumCulled = false;
  props.add(puffMesh);
  const pf = [];
  for (let i = 0; i < PUFFS; i++) pf.push({ life: 0, max: 1, p: V3(), v: V3(), size: 1, fall: 0 });
  let rngState = 12345;
  const rnd = () => { rngState = (rngState + 0x6d2b79f5) >>> 0; let t = rngState; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // ---------- the courier's bones (js/courier.js gives them, again when the model arrives late) ----------
  let C = null;                                 // { model, bones, face, tankTop, ... } or null with the placeholder
  let F = null;                                 // the model node: character space (x = his left, y = up, z = the way he faces)

  // ---------- posing helpers ----------
  const rootQ = new THREE.Quaternion(), rootQi = new THREE.Quaternion();
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _e = new THREE.Euler(), _m4 = new THREE.Matrix4();
  const _a = V3(), _b = V3(), _c = V3(), _d = V3(), _n = V3(), _x = V3(), _y = V3(), _z = V3();
  const sync = () => { F.updateWorldMatrix(true, false); F.updateMatrixWorld(true); };

  // turns a bone by a rotation given in world space
  function worldRot(bone, dq) {
    bone.parent.getWorldQuaternion(_pq);
    _q2.copy(_pq).invert().multiply(dq).multiply(_pq);
    bone.quaternion.premultiply(_q2);
  }
  // turns a bone by angles given in character space (x: nod forward, y: turn to his left, z: tip to his right)
  function bend(bone, ex, ey, ez) {
    _e.set(ex, ey, ez, 'YXZ'); _q.setFromEuler(_e).premultiply(rootQ).multiply(rootQi);
    worldRot(bone, _q);
  }
  const toWorldDir = (v, out) => out.copy(v).applyQuaternion(rootQ);
  const charPoint = (x, y, z, out) => F.localToWorld(out.set(x, y, z));

  // Two-bone arm: puts the wrist on `target` (world), elbow towards `pole` (world direction). wU / wL blend the shoulder and the elbow in.
  const ikQU = new THREE.Quaternion(), ikQL = new THREE.Quaternion(), S = V3(), E = V3(), W = V3(), E2 = V3();
  function armIK(side, target, pole, wU, wL) {
    if (wU <= 0.0005 && wL <= 0.0005) return 0;
    return limbIK(C.bones['upperarm_' + side], C.bones['lowerarm_' + side], C.bones['hand_' + side], target, pole, wU, wL);
  }
  function limbIK(up, lo, hand, target, pole, wU, wL) {
    ikQU.copy(up.quaternion); ikQL.copy(lo.quaternion);
    up.updateWorldMatrix(true, false); lo.updateWorldMatrix(false, false); hand.updateWorldMatrix(false, false);
    S.setFromMatrixPosition(up.matrixWorld); E.setFromMatrixPosition(lo.matrixWorld); W.setFromMatrixPosition(hand.matrixWorld);
    const l1 = S.distanceTo(E), l2 = E.distanceTo(W);
    _d.subVectors(target, S);
    const far = _d.length(), d = clamp(far, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.004);
    _d.normalize();
    const ca = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sa = Math.sqrt(1 - ca * ca);
    _n.copy(pole).addScaledVector(_d, -pole.dot(_d));
    if (_n.lengthSq() < 1e-6) _n.set(0, -1, 0).addScaledVector(_d, _d.y);
    _n.normalize();
    E2.copy(S).addScaledVector(_d, l1 * ca).addScaledVector(_n, l1 * sa);
    _a.subVectors(E, S).normalize(); _b.subVectors(E2, S).normalize();
    worldRot(up, _q.setFromUnitVectors(_a, _b));
    up.updateWorldMatrix(false, false); lo.updateWorldMatrix(false, false); hand.updateWorldMatrix(false, false);
    E.setFromMatrixPosition(lo.matrixWorld); W.setFromMatrixPosition(hand.matrixWorld);
    _c.copy(S).addScaledVector(_d, d);                                           // the reachable target
    _a.subVectors(W, E).normalize(); _b.subVectors(_c, E).normalize();
    worldRot(lo, _q.setFromUnitVectors(_a, _b));
    _q.copy(up.quaternion); up.quaternion.copy(ikQU).slerp(_q, clamp(wU, 0, 1));
    _q.copy(lo.quaternion); lo.quaternion.copy(ikQL).slerp(_q, clamp(wL, 0, 1));
    return Math.max(0, far - (l1 + l2 - 0.004));                                 // how far out of reach the target was
  }
  // Legs: after the hips were moved, puts each foot back where it was (position and angle), knees forward.
  const footP = { l: V3(), r: V3() }, footQ = { l: new THREE.Quaternion(), r: new THREE.Quaternion() };
  const _qy = new THREE.Quaternion(), _up = V3(0, 1, 0);
  // Remembers where the clip puts each foot, then moves that spot to the foot's own place on the floor: during a turn each
  // foot has its own position and angle (st = { x, yaw, lift }), so he turns with real steps and nothing slides.
  function rememberFeet(steps) {
    for (const s of ['l', 'r']) {
      const f = C.bones['foot_' + s], st = steps[s];
      f.updateWorldMatrix(true, false); footP[s].setFromMatrixPosition(f.matrixWorld); f.getWorldQuaternion(footQ[s]);
      F.worldToLocal(footP[s]); footQ[s].premultiply(rootQi);
      _qy.setFromAxisAngle(_up, st.yaw);
      footP[s].applyQuaternion(_qy); footP[s].x += st.x; footP[s].y += st.lift;
      footQ[s].premultiply(_qy);
    }
  }
  function plantFeet(w) {
    if (w <= 0.0005) return;
    for (const s of ['l', 'r']) {
      const f = C.bones['foot_' + s];
      toWorldDir(pole.set(s === 'l' ? 0.25 : -0.25, 0, 1), pole);
      limbIK(C.bones['thigh_' + s], C.bones['calf_' + s], f, footP[s], pole, w, w);
      f.parent.getWorldQuaternion(_pq);
      _q.copy(_pq).invert().multiply(footQ[s]);
      f.quaternion.slerp(_q, w);
    }
  }
  // Turns the hand so the fingers point along `fingers` and the palm faces `palm` (world directions).
  function aimHand(side, fingersDir, palm, w) {
    if (w <= 0.0005) return;
    const hand = C.bones['hand_' + side];
    _y.copy(fingersDir).normalize();
    _x.copy(palm).addScaledVector(_y, -palm.dot(_y)).normalize().multiplyScalar(TUNE.palmAxis * (side === 'l' ? 1 : -1));
    _z.crossVectors(_x, _y);
    _q.setFromRotationMatrix(_m4.makeBasis(_x, _y, _z));
    hand.parent.getWorldQuaternion(_pq);
    _q.premultiply(_pq.invert());
    hand.quaternion.slerp(_q, clamp(w, 0, 1));
  }
  const _zAxis = V3(0, 0, 1);
  // closes the fingers: curl 0 = as in the clip, 1 = a fist. point = keep the index finger straight
  function fingers(side, curl, point = 0, thumb = curl) {
    const sgn = TUNE.curlSign * (side === 'l' ? 1 : -1);
    for (const f of FINGERS) {
      const k = f === 'index' ? curl * (1 - point) : curl;
      if (k <= 0.001) continue;
      C.bones[f + '_01_' + side].quaternion.multiply(_q.setFromAxisAngle(_zAxis, sgn * 1.25 * k));
      C.bones[f + '_02_' + side].quaternion.multiply(_q.setFromAxisAngle(_zAxis, sgn * 1.4 * k));
      C.bones[f + '_03_' + side].quaternion.multiply(_q.setFromAxisAngle(_zAxis, sgn * 0.9 * k));
    }
    if (thumb > 0.001) {
      const ts = TUNE.thumbSign * (side === 'l' ? 1 : -1);
      C.bones['thumb_02_' + side].quaternion.multiply(_q.setFromAxisAngle(_zAxis, ts * 0.6 * thumb));
      C.bones['thumb_03_' + side].quaternion.multiply(_q.setFromAxisAngle(_zAxis, ts * 0.7 * thumb));
    }
  }
  // yaw / pitch (character space) that make the head look at a world point
  const headPos = V3();
  function lookAt(target, out) {
    C.bones.Head.getWorldPosition(headPos);
    _a.subVectors(target, headPos).applyQuaternion(rootQi);
    out.yaw = Math.atan2(_a.x, _a.z); out.pitch = Math.atan2(-_a.y, Math.hypot(_a.x, _a.z));
    return out;
  }

  // ---------- the loop, as a function of the loop time ----------
  const St = { T: 0, level: 0.5, flow: 0, carryU: 0, nozzleHeld: 0, reachErr: 0, g1: 0, action: 'idle', yaw: TUNE.yaw0 };
  const cam = { pos: V3().fromArray(TUNE.cam.pos), at: V3().fromArray(TUNE.cam.at), fov: TUNE.cam.fov };
  const tgt = V3(), pole = V3(), vF = V3(), vP = V3(), nozPos = V3().fromArray(TUNE.hook), dockPos = V3(), hookPos = V3().fromArray(TUNE.hook), dialPos = V3().fromArray(TUNE.dial), tmp = V3(), tmp2 = V3();
  const lk = { yaw: 0, pitch: 0 }, lk2 = { yaw: 0, pitch: 0 }, gazeAt = V3();
  let active = true, visible = true, posed = false, homeDist = 0;
  const stations = [{ active: true, x: TUNE.station[0], s: -TUNE.station[2] }, { active: false, x: 0, s: 0 }, { active: false, x: 0, s: 0 }];

  function actionAt(T) {
    if (T >= TL.wave[0] && T < TL.wave[1]) return 'wave';
    if (T >= TL.turnA[0] && T < TL.turnB[1]) return 'refill';
    if (T >= TL.gauge[0] && T < TL.gauge[1]) return 'gauge';
    return 'idle';
  }
  // tank level shown on the gauge: fills during the refill, drains slowly over the rest of the loop
  function levelAt(T) {
    const lo = 0.24, drain = LOOP - (TL.fillOff - TL.fillOn);
    if (T >= TL.fillOn && T <= TL.fillOff) return lerp(lo, 1, ramp(T, TL.fillOn, TL.fillOff - 0.2) * 0.5 + 0.5 * clamp((T - TL.fillOn) / (TL.fillOff - 0.2 - TL.fillOn), 0, 1));
    const since = T > TL.fillOff ? T - TL.fillOff : T + LOOP - TL.fillOff;
    return lerp(1, lo, since / drain);
  }
  // The expression at loop time T: a mix of the named expressions of face.js (how much of each).
  // Kept very quiet (owner, 1.12.2026): the calm face is the base for the whole loop, and only two moments add the gentle
  // closed smile, fading in and out slowly: the wave, and the full tank after the gauge.
  function exprAt(T) {
    const smile = Math.min(1, win(T, TL.wave[0], TL.wave[1] + 0.6, 1.4, 1.8) + win(T, TL.full - 0.4, TL.gauge[1] + 1.6, 1.4, 2.0));
    return { smiling: smile, calm: 1 - smile };
  }

  // Poses the body for loop time St.T. courier.js has just put the mixer's pose (30 % Idle) on the bones.
  function apply(dt) {
    const T = St.T, b = C.bones, s = (k, ph = 0) => Math.sin(TAU * k * T / LOOP + ph);        // sway that closes with the loop
    St.action = actionAt(T);

    // --- where he stands and which way he faces
    const tA = ramp(T, TL.turnA[0], TL.turnA[1]), tB = ramp(T, TL.turnB[0], TL.turnB[1]), tC = ramp(T, TL.stepBack[0], TL.stepBack[1]);
    const yaw = TUNE.yaw0 + (TUNE.yawFill - TUNE.yaw0) * tA + (TUNE.yawGauge - TUNE.yawFill) * tB + (TUNE.yaw0 - TUNE.yawGauge) * tC + s(2, 1) * 0.02 * (1 - win(T, TL.turnA[0], TL.turnB[1], 0.4));
    St.yaw = yaw;
    F.position.set(TUNE.step * (tA - tC), 0, 0);
    F.rotation.y = yaw;
    sync();
    F.getWorldQuaternion(rootQ); rootQi.copy(rootQ).invert();

    // --- the turns are walked: each foot goes to its new place in two steps, the leading foot first
    const body = (a, bb, c) => ({ x: TUNE.step * (a - c), yaw: TUNE.yaw0 + (TUNE.yawFill - TUNE.yaw0) * a + (TUNE.yawGauge - TUNE.yawFill) * bb + (TUNE.yaw0 - TUNE.yawGauge) * c });
    const frac = (seg) => clamp((T - seg[0]) / (seg[1] - seg[0]), 0, 1);
    const lead = (f) => 0.36 * sm(f / 0.26) + 0.36 * sm((f - 0.34) / 0.26) + 0.28 * sm((f - 0.68) / 0.26), trail = (f) => 0.5 * sm((f - 0.16) / 0.24) + 0.3 * sm((f - 0.5) / 0.24) + 0.2 * sm((f - 0.76) / 0.22);
    const hop = (f, a, d) => { const x = (f - a) / d; return x > 0 && x < 1 ? Math.sin(x * PI) : 0; };
    const leadLift = (f) => hop(f, 0, 0.26) + hop(f, 0.34, 0.26) + 0.8 * hop(f, 0.68, 0.26), trailLift = (f) => hop(f, 0.16, 0.24) + 0.8 * hop(f, 0.5, 0.24) + 0.6 * hop(f, 0.76, 0.22);
    const fA = frac(TL.turnA), fB = frac(TL.turnB), fC = frac(TL.stepBack);
    const steps = { l: body(lead(fA), trail(fB), trail(fC)), r: body(trail(fA), lead(fB), lead(fC)) };      // turning left: left foot leads
    steps.l.lift = 0.065 * (leadLift(fA) + trailLift(fB)) + 0.04 * trailLift(fC); steps.r.lift = 0.065 * (trailLift(fA) + leadLift(fB)) + 0.04 * leadLift(fC);
    const stepping = hop(fA, 0, 1) + hop(fB, 0, 1) + hop(fC, 0, 1), bob = Math.abs(Math.sin(fA * TAU * 3)) * hop(fA, 0, 1) + Math.abs(Math.sin(fB * TAU * 3)) * hop(fB, 0, 1) + 0.5 * Math.abs(Math.sin(fC * TAU)) * hop(fC, 0, 1);

    // --- envelopes
    const wv = win(T, TL.wave[0], TL.wave[1], 0.9, 0.9);
    const back = win(T, TL.turnA[0] + 0.2, TL.turnB[1] - 0.3, 0.6, 0.6);           // 1 while his back is to the camera
    const fillLook = win(T, TL.carry[1] - 0.2, TL.reach2[0] + 0.3, 0.6, 0.5);
    const gz = win(T, TL.gauge[0], TL.gauge[1], 0.8, 0.8);
    const tap = (t0) => { const x = (T - t0) / 0.26; return x > 0 && x < 1 ? Math.sin(x * PI) : 0; };
    const taps = tap(TL.tap1) + tap(TL.tap2);
    const nod = win(T, TL.full, TL.full + 0.8, 0.3, 0.4);
    const off = ramp(T, TL.letGo[0], TL.letGo[1]) * (1 - ramp(T, TL.reach2[0], TL.reach2[1]));      // 1 = the hand is away from the docked nozzle
    const reachA = ramp(T, TL.reach, TL.grab + 0.1) * (1 - ramp(T, TL.letGo[0] + 0.3, TL.letGo[1] + 0.2));
    const reachB = ramp(T, TL.reach2[0] - 0.15, TL.reach2[0] + 0.5) * (1 - ramp(T, TL.drop2[0], TL.drop2[1]));
    const armNoz = Math.max(reachA, reachB);
    const carryU = T < (TL.fillOn + TL.fillOff) / 2 ? ramp(T, TL.carry[0], TL.carry[1]) : 1 - ramp(T, TL.carry2[0], TL.carry2[1]);      // 0 = on the hook, 1 = on the tank
    St.carryU = carryU;

    // --- hips: a slow shift of weight from one leg to the other, feet kept in place
    const leanToStation = 0.11 * win(T, TL.reach - 0.3, TL.carry[0] + 0.5, 0.6, 0.7) + 0.11 * win(T, TL.carry2[1] - 0.6, TL.drop2[1], 0.6, 0.5);
    rememberFeet(steps);
    {
      const side = TUNE.sway * (s(2, 0.5) + 0.5 * s(1, 2.1)) + 0.02 * wv - 0.04 * gz, breath = s(10);
      toWorldDir(tmp.set(side, -0.008 - 0.004 * Math.abs(side) / TUNE.sway + 0.005 * breath - 0.022 * bob - 0.012 * stepping, 0.004 * s(3, 1)), tmp);
      b.pelvis.parent.getWorldQuaternion(_pq);
      b.pelvis.position.add(tmp.applyQuaternion(_pq.invert()));
      bend(b.pelvis, 0, 0.02 * s(2, 0.2), -side * 1.6);
      plantFeet(1);
      // --- spine and shoulders: breathing
      bend(b.spine_01, -TUNE.chest, 0, 0); bend(b.spine_02, -TUNE.chest - 0.022 * breath, 0, 0); bend(b.spine_03, -0.02 * breath, 0, 0); bend(b.neck_01, -TUNE.chest * 0.6, 0, 0);
      bend(b.clavicle_l, 0, 0, 0.055 * breath - TUNE.shoulders); bend(b.clavicle_r, 0, 0, -0.055 * breath + TUNE.shoulders);
      // arms hang by his sides (the rest pose holds them out), a little bent
      const ad = TUNE.armDown, el = TUNE.elbow;
      bend(b.upperarm_l, 0.05, 0, -ad - 0.02 * breath + side * 0.8); bend(b.upperarm_r, 0.05, 0, ad + 0.02 * breath + side * 0.8);
      bend(b.lowerarm_l, -el, 0, 0.06); bend(b.lowerarm_r, -el, 0, -0.06);
    }
    // --- spine: sway always, plus what each action adds
    bend(b.spine_01, 0.012 * s(3) + 0.03 * gz, 0.03 * s(2) + 0.05 * wv + 0.1 * gz, 0.012 * s(1, 2) - 0.035 * wv + leanToStation * 0.5 - 0.035 * gz);
    bend(b.spine_02, 0.01 * s(3, 0.4) + 0.04 * gz, 0.03 * s(2, 0.3) + 0.06 * wv + 0.1 * gz, -0.03 * wv + leanToStation * 0.5 - 0.035 * gz);
    bend(b.spine_03, 0.03 * gz, 0.02 * s(2, 0.6), 0);

    // --- arms. Right: wave, nozzle. Left: gauge.
    let err = 0;
    b.dewar.updateWorldMatrix(true, false);
    dockPos.copy(C.tankTop).applyMatrix4(b.dewar.matrixWorld);
    // the nozzle path: hook -> out and up -> on the tank neck
    {
      const u = carryU, v = 1 - u;
      charPoint(-0.5, 1.62, 0.02, tmp);                                          // round the outside of his right shoulder
      nozPos.set(0, 0, 0).addScaledVector(hookPos, v * v).addScaledVector(tmp, 2 * u * v).addScaledVector(dockPos, u * u);
      nozPos.y += 0.045 * u * u;                                                 // the collar sits just above the neck
    }
    if (armNoz > 0) {
      // wrist beside the nozzle body: below and outside it on the hook, above and outside on the tank
      const u = carryU;
      // he holds it from above: palm down on its top, fingers over the far side
      toWorldDir(vF.set(lerp(0.25, 0.8, u), -0.35, lerp(0.9, -0.5, sm(u))), vF).normalize();
      tgt.copy(nozPos); tgt.y += 0.075; tgt.x -= vF.x * 0.075; tgt.z -= vF.z * 0.075;
      if (off > 0) {                                  // letting go / coming back: the hand swings down past the shoulder, not straight out
        const v = 1 - off;
        // out to the side first, then down (and the same way back up), so the arm never folds across his shoulder
        tgt.multiplyScalar(v * v * v);
        tgt.addScaledVector(charPoint(-0.5, 1.62, -0.05, tmp), 3 * v * v * off).addScaledVector(charPoint(-0.5, 1.2, 0, tmp), 3 * v * off * off).addScaledVector(charPoint(-0.21, 1.02, -0.06, tmp), off * off * off);
      }
      { const k = Math.sin(off * PI);               // while the arm is out to the side the elbow points down and back, never along the arm
        toWorldDir(pole.set(lerp(-0.85, -0.15, Math.max(k, off)), lerp(lerp(-0.3, 0.5, u), -0.9, Math.max(k, off)), lerp(lerp(-0.45, 0.25, u), -0.45, Math.max(k, off))), pole); }
      err = Math.max(err, armIK('r', tgt, pole, armNoz, sm(armNoz * 1.15 - 0.15)));
      vP.set(0, -1, 0);
      aimHand('r', vF, vP, sm(armNoz * 1.3 - 0.3) * 0.9 * Math.pow(1 - off, 3));
      bend(b.clavicle_r, 0, 0, -0.22 * u * armNoz);
    }
    if (wv > 0) {
      const sw = Math.sin((T - TL.wave[0] - 0.6) / 0.8 * TAU) * win(T, TL.wave[0] + 0.5, TL.wave[1] - 0.6, 0.5, 0.6);       // three swings, fading in and out
      charPoint(-0.37 - 0.085 * sw, 1.69 - 0.02 * sw * sw + 0.01 * s(6), 0.17, tgt);
      toWorldDir(pole.set(-0.75, -0.6, 0.05), pole);
      armIK('r', tgt, pole, wv, sm(wv * 1.2 - 0.2));
      toWorldDir(vF.set(-0.12 - 0.42 * sw, 1, 0.05), vF); toWorldDir(vP.set(0, 0, 1), vP);
      aimHand('r', vF, vP, sm(wv * 1.4 - 0.4));
      bend(b.clavicle_r, 0, 0, -0.18 * wv);
    }
    if (gz > 0) {
      // index finger on the glass, coming in from the side so the player sees the hand and the needle
      tmp2.set(Math.sin(TUNE.dialRy), 0, Math.cos(TUNE.dialRy));                 // the way the glass faces
      tgt.copy(dialPos).addScaledVector(tmp2, 0.075 - 0.04 * taps); tgt.x -= 0.165; tgt.y -= 0.035;
      toWorldDir(pole.set(0.7, -0.7, -0.2), pole);
      const g1 = win(T, TL.gauge[0] + 0.5, TL.gauge[1] - 0.5, 0.8, 0.8), away = ramp(T, TL.gauge[1] - 1.75, TL.gauge[1] - 0.85);
      if (away > 0) tgt.lerp(charPoint(0.34, 1.1, 0.14, tmp), away);            // the hand comes back round the outside, not through his side
      err = Math.max(err, armIK('l', tgt, pole, g1, sm(g1 * 1.2 - 0.2)));
      tmp.subVectors(dialPos, tgt); tmp.y += 0.015; tmp.normalize(); vP.copy(tmp2).multiplyScalar(-0.75); vP.y -= 0.6;
      aimHand('l', tmp, vP, sm(g1 * 1.4 - 0.4) * (1 - away));
      St.g1 = g1 * (1 - away);
    } else St.g1 = 0;
    St.reachErr = err;

    // fingers: a relaxed curl always; a grip on the nozzle; a pointing finger for the gauge
    const grip = Math.max(ramp(T, TL.grab - 0.15, TL.grab + 0.15) * (1 - ramp(T, TL.letGo[0] - 0.05, TL.letGo[0] + 0.25)), ramp(T, TL.reach2[1] - 0.1, TL.reach2[1] + 0.2) * (1 - ramp(T, TL.drop2[0] - 0.1, TL.drop2[0] + 0.2)));
    fingers('r', 0.2 + 0.55 * grip - 0.16 * wv, 0, 0.2 + 0.5 * grip);
    fingers('l', 0.2 + 0.6 * St.g1, St.g1, 0.2 + 0.4 * St.g1);
    St.nozzleHeld = grip;

    // --- head: looks at the player, or at what he is doing. While his back is to the player (the refill) he looks at his
    //     work; he does not look back over his shoulder.
    sync();
    lookAt(cam.pos, lk);
    const front = 1 - back;
    let yawH = clamp(lk.yaw, -1.1, 1.1) * front + 0.07 * s(1, 0.7) + 0.05 * s(3, 2), pitchH = clamp(lk.pitch, -0.5, 0.5) * front * 0.8 + 0.02 * s(2, 1.3);
    yawH += 0.1 * Math.sin((T - TL.wave[0]) * 2.2) * wv; pitchH -= 0.04 * wv;
    // the eyes go to the same things as the head, a little earlier and all the way (the head only goes part of the way)
    gazeAt.copy(cam.pos);
    if (back > 0) gazeAt.lerp(charPoint(0, 1.6, 4, tmp), back);                 // nothing behind him to look at: straight ahead
    const mix = (target, w, yOff = 0, pOff = 0, pK = 0.8) => { if (w <= 0) return; lookAt(target, lk2); yawH = lerp(yawH, clamp(lk2.yaw + yOff, -1.25, 1.25), w); pitchH = lerp(pitchH, clamp((lk2.pitch + pOff) * pK, -0.5, 0.36), w);
      gazeAt.lerp(target, sm(w * 1.6)); };
    mix(hookPos, win(T, TL.turnA[1] - 0.5, TL.carry[0] + 0.5, 0.5, 0.5));
    mix(dialPos, fillLook, 0, -0.05);
    mix(hookPos, win(T, TL.carry2[0] + 0.2, TL.turnB[0] + 0.5, 0.5, 0.5));
    mix(dialPos, win(T, TL.gauge[0] - 0.1, TL.full, 0.6, 0.45), 0, 0);              // after the taps he turns to the player
    pitchH += 0.13 * nod * Math.sin(clamp((T - TL.full) / 0.8, 0, 1) * TAU);
    let tilt = 0.09 * wv + 0.03 * s(1, 4) + 0.08 * nod;
    // what the expression itself asks of the head (a tilt for curiosity, a little back for a laugh ...)
    const fh = C.face.head();
    pitchH += fh.pitch; yawH += fh.yaw; tilt += fh.tilt;
    bend(b.spine_03, pitchH * 0.1, yawH * 0.14, 0);
    bend(b.neck_01, pitchH * 0.35, yawH * 0.36, tilt * 0.4);
    bend(b.Head, pitchH * 0.55, yawH * 0.5, tilt * 0.6);

    // --- face: the expression of the moment, eyes on what he looks at
    sync();
    if (C.face.ok) {
      C.face.setMix(exprAt(T));
      C.face.lookAt(gazeAt);
      C.face.update(dt);
    }
    b.dewar.updateWorldMatrix(true, false);
    dockPos.copy(C.tankTop).applyMatrix4(b.dewar.matrixWorld);
    posed = true;
  }

  // the hose: from the boom to the top of the nozzle, hanging in a curve
  const hp = [], hT = V3(), hN = V3(), hB = V3(), hPrev = V3();
  for (let i = 0; i <= HOSE_N; i++) hp.push(V3());
  function updateHose() {
    const a = tmp.fromArray(TUNE.boom); a.y -= 0.07;
    const ry = nozzle.rotation.y, ex = Math.cos(ry), ez = -Math.sin(ry);
    const z = tmp2.copy(nozzle.position); z.x += 0.078 * ex; z.z += 0.078 * ez; z.y += 0.035;
    const d = a.distanceTo(z), slack = Math.sqrt(Math.max(0.01, TUNE.hoseLen * TUNE.hoseLen - d * d)) * 0.5;
    // cubic: leaves the boom downwards, arrives at the nozzle from above
    const c1 = _a.copy(a); c1.y -= slack * 0.9 + 0.1;
    const c2 = _b.copy(z); c2.x += ex * (0.16 + slack * 0.15); c2.z += ez * (0.16 + slack * 0.15); c2.y -= slack * 0.55;
    for (let i = 0; i <= HOSE_N; i++) {
      const t = i / HOSE_N, u = 1 - t;
      hp[i].set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(c1, 3 * u * u * t).addScaledVector(c2, 3 * u * t * t).addScaledVector(z, t * t * t);
    }
    const pos = hoseGeo.attributes.position.array, nor = hoseGeo.attributes.normal.array;
    hPrev.set(0, 0, 1);
    for (let i = 0; i <= HOSE_N; i++) {
      hT.subVectors(hp[Math.min(HOSE_N, i + 1)], hp[Math.max(0, i - 1)]).normalize();
      hN.copy(hPrev).addScaledVector(hT, -hPrev.dot(hT));
      if (hN.lengthSq() < 1e-6) hN.set(1, 0, 0).addScaledVector(hT, -hT.x);
      hN.normalize(); hPrev.copy(hN);
      hB.crossVectors(hT, hN);
      for (let j = 0; j < HOSE_S; j++) {
        const an = j / HOSE_S * TAU, cx = Math.cos(an), sy = Math.sin(an), k = (i * HOSE_S + j) * 3;
        nor[k] = hN.x * cx + hB.x * sy; nor[k + 1] = hN.y * cx + hB.y * sy; nor[k + 2] = hN.z * cx + hB.z * sy;
        pos[k] = hp[i].x + nor[k] * HOSE_R; pos[k + 1] = hp[i].y + nor[k + 1] * HOSE_R; pos[k + 2] = hp[i].z + nor[k + 2] * HOSE_R;
      }
    }
    hoseGeo.attributes.position.needsUpdate = true; hoseGeo.attributes.normal.needsUpdate = true;
  }

  // vapour: a wisp from the tank all the time; while filling it pours from the neck and falls, as cold nitrogen does
  let nextPuff = 0, emitIdle = 0, emitFill = 0, wasFlow = false;
  const dummy = new THREE.Object3D();
  function spawnPuff(at, vx, vy, vz, size, life, fall) {
    const p = pf[nextPuff]; nextPuff = (nextPuff + 1) % PUFFS;
    p.max = life; p.life = life; p.p.copy(at); p.v.set(vx, vy, vz); p.size = size; p.fall = fall;
  }
  function updatePuffs(dt, emit) {
    if (dt > 0 && emit) {
      emitIdle += dt * 2.6;
      while (emitIdle > 1) { emitIdle -= 1; toWorldDir(tmp2.set((rnd() - 0.5) * 0.2, 0, -0.16 - rnd() * 0.14), tmp2); tmp.copy(dockPos); tmp.y += 0.05; spawnPuff(tmp, tmp2.x, 0.2 + rnd() * 0.22, tmp2.z, 0.26 + rnd() * 0.2, 0.7 + rnd() * 0.4, 0); }
      const flow = St.flow, on = flow > 0.5;
      emitFill += dt * 12 * flow;
      while (emitFill > 1) {
        emitFill -= 1;
        // it spills off the back of the tank and to the sides, away from his head, and sinks
        const an = (rnd() - 0.5) * 3.6, sp = 0.2 + rnd() * 0.35;
        toWorldDir(tmp2.set(Math.sin(an) * sp, 0, -Math.cos(an) * sp), tmp2);
        tmp.copy(dockPos).addScaledVector(tmp2, 0.12); tmp.y -= 0.02;
        spawnPuff(tmp, tmp2.x, 0.02 + rnd() * 0.12, tmp2.z, 0.42 + rnd() * 0.4, 0.9 + rnd() * 0.7, 1);
      }
      if (on !== wasFlow) {                           // a burst when the nozzle goes on and when it comes off
        for (let i = 0; i < 8; i++) { const an = (rnd() - 0.5) * 4; toWorldDir(tmp2.set(Math.sin(an) * 0.55, 0, -Math.cos(an) * 0.55), tmp2); tmp.copy(dockPos); spawnPuff(tmp, tmp2.x, 0.25 + rnd() * 0.3, tmp2.z, 0.7 + rnd() * 0.4, 0.6 + rnd() * 0.4, 0.5); }
        wasFlow = on;
      }
      // frost breath at the hook while the nozzle hangs there
      if (rnd() < dt * 0.8 && nozzle.position.distanceTo(hookPos) < 0.05) { tmp.copy(nozzle.position); tmp.y -= 0.06; spawnPuff(tmp, 0, -0.08, 0, 0.3, 0.7, 0); }
    }
    for (let i = 0; i < PUFFS; i++) {
      const p = pf[i];
      if (p.life > 0) {
        p.life -= dt;
        if (p.fall > 0) { p.v.y -= 1.5 * p.fall * dt; p.v.x *= 1 - 1.2 * dt; p.v.z *= 1 - 1.2 * dt; if (p.v.y < -0.55) p.v.y = -0.55; }
        p.p.addScaledVector(p.v, dt);
        const k = Math.max(0, p.life / p.max);
        dummy.position.copy(p.p); dummy.scale.setScalar(p.size * Math.sin(k * PI) * 1.05 + 0.01);
      } else { dummy.position.set(0, -10, 0); dummy.scale.setScalar(0.001); }
      dummy.updateMatrix();
      puffMesh.setMatrixAt(i, dummy.matrix);
    }
    puffMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- every frame ----------
  // dist = the game's distance run (0 while the home screen shows): the station is a thing in the hall and stays behind
  function update(dt, dist) {
    if (!visible) return;
    const T = St.T;
    if (active) {
      homeDist = dist;
      if (!C || !posed) { nozPos.copy(hookPos); St.carryU = 0; St.action = 'idle'; }      // nobody to carry it: it hangs on its hook
      nozzle.position.copy(nozPos);
      nozzle.rotation.set(0, -1.35 * sm(St.carryU), 0);            // the hose elbow points at the station on the hook, at the camera on the tank
      St.level = levelAt(T);
      St.flow = C && posed ? win(T, TL.fillOn, TL.fillOff, 0.35, 0.5) : 0;
      // camera: a slow drift, a little wider while he fills
      const s = (k, ph = 0) => Math.sin(TAU * k * T / LOOP + ph);
      const wide = win(T, TL.turnA[0] - 0.9, TL.stepBack[1] + 0.4, 2.0, 2.2), cm = TUNE.cam;
      cam.pos.set(cm.pos[0] + 0.08 * s(1) + cm.wide[0] * wide, cm.pos[1] + 0.03 * s(2, 1) + cm.wide[1] * wide, cm.pos[2] + 0.1 * s(1, 2) + cm.wide[2] * wide);
      cam.at.set(cm.at[0] + 0.02 * s(1, 0.5) + cm.wideAt * wide, cm.at[1] + 0.012 * s(2), cm.at[2]);
    } else {
      // a run has started: the nozzle springs back to its hook and the station slides away behind him with the floor
      const k = 1 - Math.exp(-dt * 16);
      nozzle.position.lerp(hookPos, k); nozzle.rotation.y *= 1 - k;
      St.flow *= 1 - k;
      props.position.z = dist - homeDist;
      if (props.position.z > 18) { hide(); return; }
    }
    updateHose();
    const wob = Math.sin((T - TL.tap1) * 38) * Math.exp(-Math.max(0, T - TL.tap1) * 7) * (T > TL.tap1 ? 1 : 0) + Math.sin((T - TL.tap2) * 38) * Math.exp(-Math.max(0, T - TL.tap2) * 7) * (T > TL.tap2 ? 1 : 0);
    needle.children[0].rotation.z = lerp(1.05, -1.05, St.level) + 0.13 * wob + 0.02 * St.flow * Math.sin(T * 31);
    pool.material.opacity = 0.8 + 0.2 * Math.sin(T * TAU * 6 / LOOP * 4) + 0.5 * St.flow;
    updatePuffs(dt, active && !!C && posed);
    posed = false;
  }

  function leave() { active = false; }
  function hide() { active = false; visible = false; props.visible = false; stations[0].active = false; }

  // courier.js calls these while the home screen shows and the model is on screen
  courier.setPoser({
    bind(rig) { C = rig; F = rig ? rig.model : null; posed = false; },
    begin(dt) { if (active) St.T = (St.T + dt) % LOOP; return St.T; },
    apply(dt) { if (C) apply(dt); }
  });

  updateHose();
  updatePuffs(0, false);

  return {
    update, leave, hide, cam, stations, loop: LOOP, timeline: TL, state: St,
    get visible() { return visible; },
    get active() { return active; },
    // jumps to loop second t (checks, pictures, the recording); the vapour starts again from nothing
    seek(t) { St.T = ((t % LOOP) + LOOP) % LOOP; for (const p of pf) p.life = 0; emitIdle = emitFill = 0; wasFlow = false; if (C) C.face.reset(); },
    // numbers for the checks: where the hose runs, where his head is, how far an arm target was out of reach
    probe() {
      const out = { T: +St.T.toFixed(3), action: St.action, active, visible, model: !!C, yaw: +St.yaw.toFixed(3), reachErr: +St.reachErr.toFixed(4), level: +St.level.toFixed(3), flow: +St.flow.toFixed(3),
        nozzle: nozzle.position.toArray().map((v) => +v.toFixed(4)), z: +props.position.z.toFixed(3) };
      out.hose = hp.map((p) => p.toArray().map((v) => +v.toFixed(4)));
      if (C) {
        const w = (o) => o.getWorldPosition(V3()).toArray().map((v) => +v.toFixed(4));
        out.head = w(C.bones.Head); out.neck = w(C.bones.neck_01); out.handR = w(C.bones.hand_r); out.idxL = w(C.bones.index_03_l);
        out.tankTop = dockPos.toArray().map((v) => +v.toFixed(4));
        out.face = C.face.state().name;
      }
      return out;
    }
  };
}
