/**
 * Sonified Affordances
 *
 * Invisible surfaces sit in the camera frame. When a fingertip crosses one, it plays a note.
 * A surface is only visible while it sounds, drawn as its own live waveform.
 *
 * - Pitch: where along the surface you cross it (quantized to a scale)
 * - Loudness: how fast your finger is moving
 * - Timbre/envelope: a property of the surface itself
 *
 * Stack: p5.js 1.x + p5.sound (PolySynth, FFT) + ml5.js v1 (handPose)
 * Privacy: all video processing runs locally in the browser. No frames are stored or sent.
 *
 * Keys: [V] toggle camera image   [D] show surfaces (debug)
 */

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CANVAS_W = 640;
const CANVAS_H = 480;

const SCALE = [0, 3, 5, 7, 10];            // minor pentatonic (semitones above root)
const OCTAVES_PER_SURFACE = 2;             // pitch range spread along each surface
const FINGERTIPS = ['index_finger_tip'];   // add 'thumb_tip', 'middle_finger_tip', ... for more voices

const SMOOTHING = 0.5;      // lerp toward the raw keypoint each frame (1 = raw, lower = smoother/laggier)
const COOLDOWN_MS = 150;    // min gap between retriggers of one surface by one finger (stops jitter chatter)
const MAX_JUMP_PX = 150;    // bigger per-frame jumps are tracking glitches, not real crossings
const ENERGY_DECAY = 0.95;  // per-frame fade of a surface's visibility after it sounds
const WAVE_AMP_PX = 40;     // how far the drawn waveform bulges off the surface
const CAMERA_TIMEOUT_MS = 10000;

// Surfaces in normalized coordinates (0-1). `a` is the low-pitch end, `b` the high end.
// Each surface gets its own PolySynth, so timbre belongs to the surface, not the hand.
const SURFACE_DEFS = [
  { name: 'threshold', a: [0.50, 0.85], b: [0.50, 0.15], wave: 'sine',     adsr: [0.05, 0.3, 0.4, 1.2],   sustain: 0.4,  root: 57, color: [120, 200, 255] },
  { name: 'lintel',    a: [0.20, 0.18], b: [0.80, 0.18], wave: 'triangle', adsr: [0.005, 0.2, 0.0, 0.4],  sustain: 0.1,  root: 69, color: [255, 210, 120] },
  { name: 'edge',      a: [0.08, 0.92], b: [0.35, 0.50], wave: 'square',   adsr: [0.002, 0.08, 0.0, 0.15], sustain: 0.05, root: 45, color: [255, 120, 160] },
  { name: 'wall',      a: [0.88, 0.90], b: [0.88, 0.10], wave: 'sawtooth', adsr: [0.3, 0.5, 0.5, 2.0],    sustain: 0.8,  root: 50, color: [170, 255, 170] },
];

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let video;
let handPose;
let hands = [];            // latest ml5 results (updated asynchronously)
let surfaces = [];
const fingers = new Map(); // key -> { pos: p5.Vector, lastTrigger: { [surfaceIndex]: ms } }

const ui = {
  error: null,
  audioStarted: false,
  cameraReady: false,
  cameraTimedOut: false,
  showVideo: true,
  debug: false,
};

// ---------------------------------------------------------------------------
// p5 lifecycle
// ---------------------------------------------------------------------------

function preload() {
  // ml5 v1 hooks into p5's preload, so the model is ready before setup().
  try {
    if (typeof ml5 === 'undefined') throw new Error('ml5.js failed to load.');
    handPose = ml5.handPose({ maxHands: 2, flipped: true });
  } catch (err) {
    fail(err);
  }
}

function setup() {
  createCanvas(CANVAS_W, CANVAS_H);
  textFont('monospace');
  if (ui.error) return;

  try {
    if (typeof p5.PolySynth === 'undefined') throw new Error('p5.sound failed to load.');
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera API unavailable. Serve this page over https or localhost.');
    }
    surfaces = SURFACE_DEFS.map(createSurface);
    outputVolume(0.6);
    startCamera();
  } catch (err) {
    fail(err);
  }
}

function draw() {
  background(0);
  if (ui.error) return drawMessage(ui.error);

  if (ui.showVideo && ui.cameraReady) {
    tint(255, 50);
    image(video, 0, 0, width, height);
    noTint();
  }

  updateFingers();
  drawSurfaces();
  drawFingers();

  if (!ui.audioStarted) drawMessage('Click to start audio');
  else if (!ui.cameraReady) {
    drawMessage(ui.cameraTimedOut ? 'Camera not available. Check browser permissions.' : 'Waiting for camera…');
  }
}

// Browsers block audio until a user gesture.
function mousePressed() {
  if (ui.audioStarted || ui.error) return;
  userStartAudio()
    .then(() => { ui.audioStarted = true; })
    .catch(fail);
}

function keyPressed() {
  if (key === 'v' || key === 'V') ui.showVideo = !ui.showVideo;
  if (key === 'd' || key === 'D') ui.debug = !ui.debug;
}

// ---------------------------------------------------------------------------
// Setup helpers
// ---------------------------------------------------------------------------

function startCamera() {
  const timer = setTimeout(() => { ui.cameraTimedOut = true; }, CAMERA_TIMEOUT_MS);

  video = createCapture(VIDEO, { flipped: true }, () => {
    clearTimeout(timer);
    ui.cameraReady = true;
    ui.cameraTimedOut = false;
    // Runs continuously; results arrive at the model's pace, not the draw loop's.
    handPose.detectStart(video, (results) => { hands = results ?? []; });
  });
  video.size(CANVAS_W, CANVAS_H);
  video.hide();
}

/** Builds one surface: geometry, its own synth, and an FFT that listens only to that synth. */
function createSurface(def) {
  const synth = new p5.PolySynth(p5.MonoSynth, 4);
  synth.setADSR(...def.adsr);
  // `audiovoices` is a semi-internal p5.sound property; it's the only way to set a PolySynth's waveform.
  synth.audiovoices.forEach((voice) => voice.oscillator.setType(def.wave));

  // Per-surface FFT, so each surface draws its own sound instead of the whole mix.
  const fft = new p5.FFT(0.8, 256);
  fft.setInput(synth);

  return {
    ...def,
    a: createVector(def.a[0] * width, def.a[1] * height),
    b: createVector(def.b[0] * width, def.b[1] * height),
    synth,
    fft,
    energy: 0,
  };
}

// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------

/** Smooths each tracked fingertip and checks the step from last frame for surface crossings. */
function updateFingers() {
  const now = millis();
  const seen = new Set();

  for (const hand of hands) {
    for (const tipName of FINGERTIPS) {
      const kp = hand.keypoints?.find((k) => k.name === tipName);
      if (!kp) continue;

      const key = `${hand.handedness}:${tipName}`;
      seen.add(key);
      const raw = createVector(kp.x, kp.y);
      const finger = fingers.get(key);

      if (!finger) {
        fingers.set(key, { pos: raw, lastTrigger: {} });
        continue;
      }

      const next = p5.Vector.lerp(finger.pos, raw, SMOOTHING);
      const step = p5.Vector.dist(finger.pos, next);
      if (step < MAX_JUMP_PX) checkCrossings(finger, finger.pos, next, step, now);
      finger.pos = next;
    }
  }

  // Forget fingers that left the frame, so re-entry doesn't count as a giant crossing.
  for (const key of fingers.keys()) {
    if (!seen.has(key)) fingers.delete(key);
  }
}

function checkCrossings(finger, from, to, speed, now) {
  surfaces.forEach((surface, i) => {
    const u = segmentIntersection(from, to, surface.a, surface.b);
    if (u === null) return;
    if (now - (finger.lastTrigger[i] ?? 0) < COOLDOWN_MS) return;
    finger.lastTrigger[i] = now;
    playSurface(surface, u, speed);
  });
}

/** u = 0-1 position along the surface where it was crossed. */
function playSurface(surface, u, speed) {
  surface.energy = 1;
  if (!ui.audioStarted) return; // still flash visually before audio is unlocked

  const steps = SCALE.length * OCTAVES_PER_SURFACE;
  const idx = constrain(floor(u * steps), 0, steps - 1);
  const midi = surface.root + 12 * floor(idx / SCALE.length) + SCALE[idx % SCALE.length];
  const velocity = map(speed, 0, 40, 0.2, 0.8, true);

  try {
    surface.synth.play(midiToFreq(midi), velocity, 0, surface.sustain);
  } catch (err) {
    console.error(`Failed to play ${surface.name}:`, err); // don't kill the loop over one note
  }
}

/**
 * Where segment a→b (finger motion) crosses segment c→d (surface).
 * Returns the 0-1 position along c→d, or null if they don't cross. O(1).
 */
function segmentIntersection(a, b, c, d) {
  const r = p5.Vector.sub(b, a);
  const s = p5.Vector.sub(d, c);
  const denom = r.x * s.y - r.y * s.x;
  if (abs(denom) < 1e-9) return null; // parallel or no movement

  const qp = p5.Vector.sub(c, a);
  const t = (qp.x * s.y - qp.y * s.x) / denom; // along finger motion
  const u = (qp.x * r.y - qp.y * r.x) / denom; // along surface
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : null;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Each surface becomes visible only while sounding, shown as its own waveform. */
function drawSurfaces() {
  for (const s of surfaces) {
    if (ui.debug) {
      stroke(255, 60);
      strokeWeight(1);
      line(s.a.x, s.a.y, s.b.x, s.b.y);
    }
    if (s.energy < 0.01) continue;

    const wave = s.fft.waveform();
    const dir = p5.Vector.sub(s.b, s.a);
    const normal = createVector(-dir.y, dir.x).normalize();
    const amp = WAVE_AMP_PX * s.energy;

    noFill();
    stroke(...s.color, 255 * s.energy);
    strokeWeight(2);
    beginShape();
    for (let i = 0; i < wave.length; i++) {
      const t = i / (wave.length - 1);
      const p = p5.Vector.lerp(s.a, s.b, t);
      vertex(p.x + normal.x * wave[i] * amp, p.y + normal.y * wave[i] * amp);
    }
    endShape();

    s.energy *= ENERGY_DECAY;
  }
}

function drawFingers() {
  noStroke();
  fill(255);
  for (const { pos } of fingers.values()) circle(pos.x, pos.y, 10);
}

function drawMessage(msg) {
  noStroke();
  fill(255);
  textAlign(CENTER, CENTER);
  textSize(16);
  text(msg, width / 2, height - 30);
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function fail(err) {
  ui.error = err?.message ?? String(err);
  console.error(err);
}