let synth;
let delay;
let filter;
let fft;
let letters = ["a", "w", "s", "e", "d", "f", "t", "g", "y", "h", "u", "j", "k"];
let keysDown = [];
let ball;
let prevBarHeights = [];     // bar heights from the last frame, to measure how fast each bar moves
const GRAVITY = 0.35;        // px/frame², pulls the ball toward the bottom of the ring
const RESTITUTION = 0.75;    // 0-1: how much bounce survives a hit (1 = perfectly bouncy)
const AIR_DRAG = 0.998;      // velocity is multiplied by this every frame
const BALL_MAX_SPEED = 25;   // px/frame cap so a fast bar can't launch the ball across in one frame
let currentWave = "";
// oscillator type for each quarter of the ring: right, bottom, left, top
// each quarter is a 90° slice centered on 3, 6, 9 and 12 o'clock
const QUADRANT_WAVES = ["sine", "triangle", "sawtooth", "square"];
// ball speed → delay. Speed is in px/frame
const DELAY_FULL_SPEED = 15;              // speed at which the delay maxes out (bounces rarely reach BALL_MAX_SPEED)
const DELAY_WET_RANGE = [0.05, 0.6];      // echo mix: ball at rest → ball at full speed
const DELAY_FEEDBACK_RANGE = [0.2, 0.7];  // how long echoes last: at rest → full speed
const DELAY_RAMP_TIME = 0.05;             // seconds; smooths changes so they don't crackle
const HUE_RANGE = 300;            // rainbow runs 0 (red) → 300 (violet); shared by the bars, ball and filter
const FILTER_RANGE = [200, 8000]; // Hz: low-pass cutoff for a red ball → a violet ball
const FILTER_RAMP_TIME = 0.1;     // seconds; glides the cutoff instead of jumping on each hit
let bg = { x: 0, y: 0, level: 12 }; // smoothed background state: hue as a vector, plus brightness
const BG_SMOOTHING = 0.08;          // 0-1 per frame: lower = slower, calmer drift
const BG_BRIGHTNESS = [12, 35];     // HSB brightness, silent → loudest; kept dark so the ring stays readable
let currentQuadrant = -1; // which quarter the ball is in (index into QUADRANT_WAVES)

function setup() {
  createCanvas(windowWidth, windowHeight);

  delay = new Tone.FeedbackDelay();
  delay.set({
    delayTime: 0.3,
    feedback: 0.4,
    wet: 0.2,
  });

  // delay.set({
  //   delayTime: 0.3,   // seconds between echoes, or a note length like "8n"
  //   feedback: 0.4,    // 0-1: how many echoes (keep below 1)
  //   wet: 0.5,         // 0-1: echo vs. original sound
  // });
  // maxDelay (longest delayTime allowed, default 1) only works inside new Tone.FeedbackDelay({ maxDelay: 2 })

  filter = new Tone.Filter().toDestination();
  filter.set({
    type: "lowpass",
    frequency: 500,
    Q: 1,
  });

  // filter.set({
  //   type: "lowpass",   // "lowpass", "highpass", "bandpass", "notch", "lowshelf", "highshelf", "peaking", "allpass"
  //   frequency: 1000,   // cutoff in Hz
  //   Q: 1,              // resonance: higher = sharper peak at the cutoff
  //   rolloff: -12,      // how steep the cut is: -12, -24, -48 or -96 (dB per octave)
  //   gain: 0,           // dB, only for "lowshelf", "highshelf" and "peaking"
  // });

  delay.connect(filter);

  synth = new Tone.PolySynth()
  synth.volume.value = -10;
  synth.set({
    oscillator: { type: "triangle"},
    // oscillator: { type: "fatsquare", count:2, spread:5 },
    envelope: { attack: 0.01, decay: 0.1, sustain: 0.0, release: 0.05 },
  });

  // synth.set({
  //   detune: 0,             // cents (100 = one semitone)
  //   portamento: 0,         // seconds to glide between pitches
  //   oscillator: {
  //     type: "triangle",    // "sine", "triangle", "square", "sawtooth"
  //                          // or "fatsawtooth", "amsine", "fmsquare"...
  //     count: 3,            // fat types only: how many stacked oscillators
  //     spread: 20,          // fat types only: detune between them, in cents
  //   },
  //   envelope: {
  //     attack: 0.05,        // seconds to fade in
  //     decay: 0.2,          // seconds to drop to the sustain level
  //     sustain: 0.5,        // 0-1: volume while the note is held
  //     release: 1.5,        // seconds to fade out after release
  //     attackCurve: "linear",   // "linear", "exponential", "sine", "cosine", "bounce", "ripple", "step"
  //     releaseCurve: "exponential",
  //   },
  // });
  // synth.maxPolyphony = 32;  // most notes at once (set directly, not in set())

  synth.connect(delay)

  // synth.toDestination()

  // the FFT listens to the end of the chain (what we hear)
  // and splits the sound into 2048 frequency bands, low to high
  fft = new Tone.FFT(2048);
  filter.connect(fft);

  // the ball's position is measured from the circle's center, so resizing the window is safe
    ball = { pos: createVector(0, 0), vel: createVector(3, 2), r: 12, hue: null }; // hue: null = white until the first hit
  
}

function keyFreq(steps) {
  return (440) * pow(2, steps / 12);
}

function draw() {
  drawDynamicBackground();

  let keyWidth = width / letters.length;

  for (let i = 0; i < letters.length; i++) {

    rectMode(CORNER)
    fill(240);
    rect(i * keyWidth, 0, keyWidth, 120);

    fill(30);
    textAlign(CENTER, CENTER);
    text(letters[i], i * keyWidth + keyWidth / 2, 100);
  }

  // getValue() gives one number per band: how loud it is, in decibels
  // -100 = silent, 0 = as loud as it gets
  let values = fft.getValue();

  // only draw the lower quarter of the bands (0 to about 5500 Hz),
  // that's where the notes and their harmonics are
  let bands = values.length / 8;
    // the circle sits below the key strip, which ends at y = 120
    let cx = width / 2;
  let cy = 120 + (height - 120) / 2;
  let ringRadius = min(width, height - 120) * 0.4;
  let maxBar = ringRadius * 0.4;
  let angleStep = TWO_PI / bands;
  let arcWidth = ringRadius * angleStep;

  // NEW: rotate the ring so the middle key's pitch sits at the bottom (6 o'clock),
  // where gravity holds the ball. Otherwise the ball rests on bands with no notes in them
  let hzPerBand = Tone.context.sampleRate / 2 / values.length;
  let focusBand = keyFreq(floor(letters.length / 2)) / hzPerBand;
  let ringOffset = HALF_PI - focusBand * angleStep;

  let barHeights = []; // NEW

  push();
  translate(cx, cy);
  noStroke();
  colorMode(HSB, 360, 100, 100);
  rectMode(CORNER);
  for (let i = 0; i < bands; i++) {
    fill(bandHue(i, bands), 80, 100);
    let barHeight = map(values[i], -100, 0, 2, maxBar, true);
    barHeights[i] = barHeight; // NEW

    push();
    rotate(ringOffset + i * angleStep); // NEW: + ringOffset
    rect(ringRadius - barHeight, -arcWidth / 2, barHeight, arcWidth);
    pop();
  }

  updateBall(barHeights, ringRadius, angleStep, ringOffset); // NEW arguments
  prevBarHeights = barHeights; // NEW
  updateWaveFromBall();
  updateDelayFromBall();
  updateFilterFromBall();

  fill(ball.hue === null ? color(0, 0, 100) : color(ball.hue, 80, 100));
  circle(ball.pos.x, ball.pos.y, ball.r * 2);
  drawQuadrantIcons(ringRadius);
  pop();
}

function keyPressed(event) {
  Tone.start();
  let letter = event.key.toLowerCase();

  for (let i = 0; i < letters.length; i++) {
    if (letter === letters[i] && !keysDown[i]) {
      keysDown[i] = true;
      synth.triggerAttack(keyFreq(i));
    }
  }
}

function keyReleased(event) {
  let letter = event.key.toLowerCase();

  for (let i = 0; i < letters.length; i++) {
    if (letter === letters[i] && keysDown[i]) {
      keysDown[i] = false;
      synth.triggerRelease(keyFreq(i));
    }
  }
}

// gravity + drag, then a collision against the bar tips.
// the bars act as a moving wall: a bar growing inward hits the ball with its own speed
function updateBall(barHeights, ringRadius, angleStep, ringOffset) {
  let bands = barHeights.length;

  // gravity pulls down (+y on screen), drag slowly removes energy
  ball.vel.y += GRAVITY;
  ball.vel.mult(AIR_DRAG);
  ball.vel.limit(BALL_MAX_SPEED);
  ball.pos.add(ball.vel);

  let d = ball.pos.mag();
  if (d === 0) return; // at the exact center there's no direction to collide along

  // the ball is wider than one band, so check every band it covers
  let angle = atan2(ball.pos.y, ball.pos.x) - ringOffset;
  let centerBand = round(angle / angleStep);
  let spread = min(ceil(ball.r / d / angleStep), floor(bands / 2));

  // the tallest bar under the ball is the one it actually touches
  let hitBand = 0;
  let hitHeight = -Infinity;
  for (let k = -spread; k <= spread; k++) {
    let i = (((centerBand + k) % bands) + bands) % bands; // wrap around the ring
    if (barHeights[i] > hitHeight) {
      hitHeight = barHeights[i];
      hitBand = i;
    }
  }

  let wall = max(ringRadius - hitHeight - ball.r, 0);
  if (d <= wall) return; // not touching any bar

  // wall speed along the outward direction: a bar growing inward means the wall moves toward the center (negative)
  let prevHeight = prevBarHeights[hitBand] ?? hitHeight;
  let wallVel = -(hitHeight - prevHeight);

  let normal = ball.pos.copy().div(d); // unit vector from the center to the ball
  let vn = ball.vel.dot(normal);       // ball's speed along that direction
  let relVel = vn - wallVel;           // how fast the ball and wall are closing

  // bounce only if they're closing: reflect the relative speed, then add the wall's motion back
  if (relVel > 0) {
    let newVn = wallVel - RESTITUTION * relVel;
    ball.vel.add(normal.copy().mult(newVn - vn));
    ball.hue = bandHue(hitBand, bands); // take the color of the bar just hit
  }

  // fix the overlap by putting the ball back on the wall's surface
  ball.pos = normal.mult(wall);
}

// rainbow hue for a band: red (lowest) → violet (highest)
// shared by the bars and the ball so their colors always match
function bandHue(i, bands) {
  return map(i, 0, bands, 0, HUE_RANGE);
}

// switches the synth's oscillator to match which quarter of the ring the ball is in
function updateWaveFromBall() {
  let angle = atan2(ball.pos.y, ball.pos.x); // 0 = 3 o'clock, HALF_PI = 6 o'clock
  // shift by 45° so each quarter is centered on 3/6/9/12 o'clock, then wrap to 0–2π
  let quadrant = floor(((angle + QUARTER_PI + TWO_PI) % TWO_PI) / HALF_PI);
  currentQuadrant = quadrant;
  let wave = QUADRANT_WAVES[quadrant];

  if (wave === currentWave) return; // only touch the synth when the quarter changes

  try {
    synth.set({ oscillator: { type: wave } });
    currentWave = wave;
  } catch (err) {
    // an invalid type in QUADRANT_WAVES shouldn't stop the sketch
    console.warn(`Couldn't set oscillator type "${wave}":`, err);
    currentWave = wave; // don't retry every frame
  }
}

// maps the ball's speed to how wet and how long the echoes are
function updateDelayFromBall() {
  let speed = ball.vel.mag();

  let wet = map(speed, 0, DELAY_FULL_SPEED, DELAY_WET_RANGE[0], DELAY_WET_RANGE[1], true);
  let feedback = map(speed, 0, DELAY_FULL_SPEED, DELAY_FEEDBACK_RANGE[0], DELAY_FEEDBACK_RANGE[1], true);

  // safety: feedback at or above 1 makes the echoes grow forever
  feedback = min(feedback, 0.95);

  // ramp instead of jumping straight to the new value, which would cause zipper noise
  delay.wet.rampTo(wet, DELAY_RAMP_TIME);
  delay.feedback.rampTo(feedback, DELAY_RAMP_TIME);
}

// ball color → low-pass cutoff: red (low bands) = muffled, violet (high bands) = open
function updateFilterFromBall() {
  if (ball.hue === null) return; // keep the cutoff from setup() until the first hit

  let t = ball.hue / HUE_RANGE; // 0-1 along the rainbow
  // exponential sweep: hearing is logarithmic, so equal color steps should be equal pitch steps
  let cutoff = FILTER_RANGE[0] * pow(FILTER_RANGE[1] / FILTER_RANGE[0], t);
  filter.frequency.rampTo(cutoff, FILTER_RAMP_TIME);
}

// background = the ring's colors averaged by how loud each band is, smoothed over time
function drawDynamicBackground() {
  let n = prevBarHeights.length; // number of visible bands (from last frame's ring; 0 on the first frame)
  let values = fft.getValue();
  let sumX = 0, sumY = 0, total = 0, peak = 0;

  for (let i = 0; i < n; i++) {
    let weight = map(values[i], -100, 0, 0, 1, true); // 0 = silent band

    // hues are angles, so average them as vectors
    // (a plain average of 10° and 350° gives 180°, cyan, instead of red)
    let a = radians(bandHue(i, n));
    sumX += cos(a) * weight;
    sumY += sin(a) * weight;
    total += weight;
    peak = max(peak, weight);
  }

  // average vector: its direction is the average hue,
  // its length (0-1) is how concentrated the color is, which sets the saturation
  let targetX = total > 0 ? sumX / total : 0;
  let targetY = total > 0 ? sumY / total : 0;
  let targetLevel = lerp(BG_BRIGHTNESS[0], BG_BRIGHTNESS[1], peak);

  // ease toward the target so the background drifts instead of flickering
  bg.x = lerp(bg.x, targetX, BG_SMOOTHING);
  bg.y = lerp(bg.y, targetY, BG_SMOOTHING);
  bg.level = lerp(bg.level, targetLevel, BG_SMOOTHING);

  let hue = (degrees(atan2(bg.y, bg.x)) + 360) % 360;
  let saturation = min(sqrt(bg.x * bg.x + bg.y * bg.y), 1) * 80;

  push();
  colorMode(HSB, 360, 100, 100);
  background(hue, saturation, bg.level);
  pop();
}

// draws each quarter's waveform just outside the ring;
// the quarter the ball is in is bright, the rest are dimmed.
// must be called inside the ring's translate() while colorMode is HSB
function drawQuadrantIcons(ringRadius) {
  // sized from the ring so they always fit in the space around it
  let iconW = ringRadius * 0.18;
  let iconH = iconW * 0.5;
  let iconDist = ringRadius + iconW * 0.7;

  push();
  noFill();
  strokeJoin(ROUND);
  for (let q = 0; q < QUADRANT_WAVES.length; q++) {
    let a = q * HALF_PI; // 0 = 3 o'clock, same order as updateWaveFromBall()
    let active = q === currentQuadrant;

    stroke(0, 0, active ? 100 : 45);
    strokeWeight(active ? 2.5 : 1.5);
    drawWaveIcon(QUADRANT_WAVES[q], cos(a) * iconDist, sin(a) * iconDist, iconW, iconH);
  }
  pop();
}

// draws two cycles of a waveform centered at (x, y)
function drawWaveIcon(type, x, y, w, h) {
  const SAMPLES = 64; // enough that square and saw edges look vertical
  const CYCLES = 2;

  beginShape();
  for (let s = 0; s <= SAMPLES; s++) {
    let t = s / SAMPLES;              // 0-1 across the icon
    let phase = (t * CYCLES) % 1;     // 0-1 within one cycle
    let v = waveSample(type, phase);  // -1 to 1
    vertex(x - w / 2 + t * w, y - (v * h) / 2);
  }
  endShape();
}

// the value of a basic waveform at a given point in its cycle (0-1), from -1 to 1
function waveSample(type, phase) {
  // "fatsawtooth", "amsine", "fmsquare" etc. use their base shape
  let base = type.replace(/^(fat|am|fm)/, "");

  switch (base) {
    case "sine":     return sin(TWO_PI * phase);
    case "triangle": return 1 - 4 * abs(phase - 0.5);
    case "sawtooth": return 2 * phase - 1;
    case "square":   return phase < 0.5 ? 1 : -1;
    default:         return 0; // unknown type: draw a flat line instead of crashing
  }
}
