// The courier's face: expressions, blinking and where the eyes look. Used by the game (js/courier.js builds one for every
// model it shows; js/v2/home.js drives it on the home screen) and by the look sample sample-face.js.
//
// Works on a courier model that has the head with expressions (assets/courier.glb): a mesh with the shape keys in SHAPES
// and two eyeballs that are their own objects on the head bone (Eye_L, Eye_R).
// With any other model (an older courier file, the placeholder, or no model at all) createFace() still returns the same
// object and every call does nothing, so the code that drives it never has to check.
//
//   const face = createFace(model);
//   face.set('happy')                 one of EXPRESSIONS, the face moves to it smoothly
//   face.setMix({ calm: 0.4, smiling: 0.6 })   or a blend of several (a scripted loop fades between them)
//   face.lookAt(worldPoint)           the eyes turn to it as far as they can; null = straight ahead
//   face.update(dt)                   every frame: easing, blinking, small eye movements
//   face.head()                       { pitch, yaw, tilt } the expression asks of the head (radians, eased): the caller
//                                     adds it to the head bone. An expression is never the mouth alone: brows, lids,
//                                     eyes and the set of the head all belong to it.
import * as THREE from '../../vendor/three.module.min.js';

export const SHAPES = ['smile', 'grin', 'jawOpen', 'mouthO', 'frown', 'lipsPress', 'blink', 'eyesWide', 'squint', 'browUp', 'browDown', 'browInnerUp'];

// The twelve expressions. w = shape weights; gaze = [to his left, down] the eyes add to where they look (radians);
// head = [nod down, turn to his left, tip to his right] (radians). Every shape is symmetric, so are the faces.
//
// SUBTLE ON PURPOSE (owner, 1.12.2026: the strong expressions looked odd, the eyes and the smile most of all). Every
// expression is the calm face with a small change: the eyes keep their resting shape in all of them (no wide eyes, hardly
// any squint, steady lids, only natural blinks), the mouth stays closed (no grin, no open jaw, no teeth), the smile is a clear closed
// one (the owner asked for it to be more noticeable, without teeth), the brows barely move, the head tilts are small, and no expression moves the eyes aside. The names and the
// API are unchanged, so the code that asks for 'laughing' or 'surprised' gets a quiet version of it.
export const EXPRESSIONS = {
  calm:         { he: 'רגוע',   w: { smile: 0.05 } },
  smiling:      { he: 'מחייך',  w: { smile: 0.9, squint: 0.05 } },
  happy:        { he: 'שמח',    w: { smile: 0.92, squint: 0.05 } },
  laughing:     { he: 'צוחק',   w: { smile: 0.95, squint: 0.06 } },
  excited:      { he: 'מתרגש',  w: { smile: 0.45, browUp: 0.08 } },
  surprised:    { he: 'מופתע',  w: { browUp: 0.12, smile: 0.04 } },
  curious:      { he: 'סקרן',   w: { browUp: 0.07, smile: 0.1 }, head: [0, 0, 0.04] },
  thinking:     { he: 'חושב',   w: { browDown: 0.08, lipsPress: 0.12 } },
  confused:     { he: 'מבולבל', w: { browInnerUp: 0.1, browDown: 0.06 }, head: [0, 0, 0.04] },
  sad:          { he: 'עצוב',   w: { browInnerUp: 0.16, frown: 0.12 }, head: [0.03, 0, 0] },
  disappointed: { he: 'מאוכזב', w: { browInnerUp: 0.08, frown: 0.1 }, head: [0.03, 0, 0] },
  worried:      { he: 'מודאג',  w: { browInnerUp: 0.16, frown: 0.05 } }
};
export const TWELVE = Object.keys(EXPRESSIONS);
// Three more for moments of a run that none of the twelve fits.
export const EXTRA = {
  focus:  { he: 'מרוכז (ריצה)',   w: { browDown: 0.1, smile: 0.03 } },
  effort: { he: 'מתאמץ (גלגול)',  w: { browDown: 0.14, lipsPress: 0.12 } },
  ouch:   { he: 'נפגע (מעידה)',   w: { browDown: 0.12, browInnerUp: 0.1, frown: 0.12, squint: 0.08 } }
};
const ALL = Object.assign({}, EXPRESSIONS, EXTRA);

// Which expression goes with which moment of a run. pose is what courier.update() gets; event is an optional short
// moment: 'pickup', 'power', 'refill', 'record'.
//   start screen: calm      running: focus (extra)      jump: excited      roll: effort (extra)      hit / stumble: ouch (extra)
//   game over: sad          coin streak, power-up: happy      refill: smiling      new record: laughing
export function expressionForGame(pose, event) {
  if (pose.dead) return 'sad';
  if (pose.stumble > 0.05) return 'ouch';
  if (event === 'record') return 'laughing';
  if (event === 'pickup' || event === 'power') return 'happy';
  if (event === 'refill') return 'smiling';
  if (pose.idle) return 'calm';
  if (pose.air) return 'excited';
  if (pose.slide > 0.3) return 'effort';
  return 'focus';
}

// how far an eye turns (radians). Small: the head does the looking, the eyes only follow a little, so they are never
// rolled aside, up or far down (it was 0.45 / 0.26 / 0.3, which looked odd)
const EYE_YAW = 0.14, EYE_UP = 0.05, EYE_DOWN = 0.1;
const EASE = 0.4, EASE_HEAD = 0.5, EASE_EYE = 0.16;       // seconds: faces change slowly and softly, the eyes move smoothly
const EYE_OUT = 0.12;          // radians, see update()
const REST_LID = 0.12;
const LID_FOLLOW = 1.05;      // blink weight per radian the eye looks down (the lid's whole travel is about 0.8 rad)

export function createFace(model) {
  let mesh = null;
  const eyes = [];
  if (model) {
    model.traverse((o) => {
      if (o.isMesh && o.morphTargetDictionary && 'blink' in o.morphTargetDictionary && 'grin' in o.morphTargetDictionary) mesh = o;
      if (o.name === 'Eye_L' || o.name === 'Eye_R') eyes.push({ node: o, rest: o.quaternion.clone() });
    });
  }
  const ok = !!mesh;
  const idx = {}, cur = {}, tgt = {};
  for (const s of SHAPES) { idx[s] = ok && s in mesh.morphTargetDictionary ? mesh.morphTargetDictionary[s] : -1; cur[s] = 0; tgt[s] = 0; }
  // the part of an expression that is not a shape: where the eyes go and how the head sits
  const pose = { gy: 0, gp: 0, hp: 0, hy: 0, ht: 0 }, poseT = { gy: 0, gp: 0, hp: 0, hy: 0, ht: 0 };
  let name = 'calm', frozen = false, first = true;

  function setMix(mix) {
    for (const s of SHAPES) tgt[s] = 0;
    for (const k in poseT) poseT[k] = 0;
    let top = 0;
    for (const n in mix) {
      const ex = ALL[n], k = mix[n];
      if (!ex || !(k > 0)) continue;
      if (k > top) { top = k; name = n; }
      for (const s in ex.w) tgt[s] += ex.w[s] * k;
      if (ex.gaze) { poseT.gy += ex.gaze[0] * k; poseT.gp += ex.gaze[1] * k; }
      if (ex.head) { poseT.hp += ex.head[0] * k; poseT.hy += ex.head[1] * k; poseT.ht += ex.head[2] * k; }
    }
    for (const s of SHAPES) tgt[s] = Math.max(0, Math.min(1, tgt[s]));
  }
  function set(n, strength = 1) { setMix({ [ALL[n] ? n : 'calm']: strength }); }
  set('calm');

  // blinking: its own little clock with a fixed random sequence, so a recording is the same every time
  let seed = 9871, blinkT = 9, nextBlink = 1.6, time = 0;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const blinkCurve = (t) => (t < 0.07 ? t / 0.07 : t < 0.11 ? 1 : t < 0.25 ? 1 - (t - 0.11) / 0.14 : 0);
  const smooth = (x) => x * x * (3 - 2 * x);

  // eyes: both always turn by the same angles (parallel), so they can never cross
  const gaze = { yaw: 0, pitch: 0 };
  const target = new THREE.Vector3(), v = new THREE.Vector3(), t0 = new THREE.Vector3(), q = new THREE.Quaternion(), qi = new THREE.Quaternion(), e = new THREE.Euler();
  let hasTarget = false;
  function lookAt(p) { hasTarget = !!p; if (p) target.copy(p); }
  function blink() { blinkT = 0; }

  function update(dt) {
    if (!ok || frozen) return;
    time += dt;
    const k = first ? 1 : 1 - Math.exp(-dt / EASE), kh = first ? 1 : 1 - Math.exp(-dt / EASE_HEAD);
    for (const n in pose) pose[n] += (poseT[n] - pose[n]) * (n[0] === 'h' ? kh : k);
    // --- where the eyes want to look, in the eyes' own resting frame (x: his left, y: up, z: forward)
    let wantYaw = 0, wantPitch = 0;
    if (hasTarget && eyes.length) {
      const head = eyes[0].node.parent;
      head.updateWorldMatrix(true, false);
      v.set(0, 0, 0);
      for (const ey of eyes) v.add(ey.node.getWorldPosition(t0));
      v.multiplyScalar(1 / eyes.length);
      head.getWorldQuaternion(q); qi.copy(q).multiply(eyes[0].rest).invert();
      v.subVectors(target, v).applyQuaternion(qi);
      wantYaw = Math.atan2(v.x, v.z); wantPitch = Math.atan2(-v.y, Math.hypot(v.x, v.z));
    }
    // small movements that never stop: the eyes of someone standing still are not still
    // a target far to the side or behind him is not looked at with the eyes at all: they stay ahead (the head turns)
    if (Math.abs(wantYaw) > 1.2) { wantYaw = 0; wantPitch = 0; }
    const drift = 0.006 * Math.sin(time * 1.7) + 0.003 * Math.sin(time * 4.3 + 1);
    const wy = Math.max(-EYE_YAW, Math.min(EYE_YAW, wantYaw * 0.5 + pose.gy + drift)), wp = Math.max(-EYE_UP, Math.min(EYE_DOWN, wantPitch * 0.5 + pose.gp + 0.003 * Math.sin(time * 2.9)));
    const ke = first ? 1 : 1 - Math.exp(-dt / EASE_EYE);
    gaze.yaw += (wy - gaze.yaw) * ke; gaze.pitch += (wp - gaze.pitch) * ke;
    // Each eyeball sits a little nearer the nose than the middle of its lid opening (that is how the head is built), so with
    // truly parallel eyes both irises sit towards the nose and he looks cross-eyed. Each eye is turned out by EYE_OUT so
    // the iris is in the middle of its opening when he looks straight ahead.
    for (const ey of eyes) {
      e.set(gaze.pitch, gaze.yaw + (ey.node.name === 'Eye_L' ? EYE_OUT : -EYE_OUT), 0, 'YXZ');
      ey.node.quaternion.copy(ey.rest).multiply(q.setFromEuler(e));
    }

    // --- blinking (not in the middle of wide eyes)
    blinkT += dt; nextBlink -= dt;
    if (nextBlink <= 0) {                             // (never on top of a blink that is still going: the lid would jump open)
      if (blinkT > 0.3) blinkT = 0;
      nextBlink = 2.4 + rnd() * 3.2; if (rnd() < 0.15) nextBlink = 0.45;
    }
    const bl = smooth(blinkCurve(blinkT));

    // --- shapes ease to their targets
    first = false;
    const inf = mesh.morphTargetInfluences;
    for (const s of SHAPES) { cur[s] += (tgt[s] - cur[s]) * k; if (idx[s] >= 0) inf[idx[s]] = cur[s]; }
    // the upper lid rides on the iris: it comes down with the eye exactly as far as the eye turns (so the iris always
    // shows under it, never a blank white eye) and goes up a little when the eye looks up
    const down = Math.max(0, gaze.pitch), up = Math.max(0, -gaze.pitch);
    // REST_LID: the upper lids rest a little lower than the head was modelled with, in every expression. Fully open they
    // show the whole iris, which reads as a stare.
    if (idx.blink >= 0) inf[idx.blink] = Math.min(1, Math.max(cur.blink + REST_LID + LID_FOLLOW * down, bl));
    if (idx.eyesWide >= 0) inf[idx.eyesWide] = Math.min(1, cur.eyesWide + 0.5 * up);      // (up is at most EYE_UP: the lids stay steady)
  }

  function reset() { seed = 9871; blinkT = 9; nextBlink = 1.6; time = 0; first = true; }
  // freeze(true): update() leaves the shapes and eyes alone
  function freeze(f = true) { frozen = f; }
  // jumps to the targets at once, with no blink in the way (pictures). Call it after lookAt() and set().
  function settle() {
    if (!ok) return;
    Object.assign(pose, poseT);
    for (const s of SHAPES) cur[s] = tgt[s];
    const keep = nextBlink;
    first = true; blinkT = 9; nextBlink = 9; update(0); nextBlink = keep;
  }
  const head = () => ({ pitch: pose.hp, yaw: pose.hy, tilt: pose.ht });
  const state = () => ({ ok, name, weights: Object.assign({}, cur), gaze: { yaw: gaze.yaw, pitch: gaze.pitch }, head: head(), eyes: eyes.length });

  return { ok, set, setMix, lookAt, blink, update, reset, freeze, settle, head, state, mesh, eyeNodes: eyes.map((x) => x.node) };
}
