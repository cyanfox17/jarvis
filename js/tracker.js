// Camera + MediaPipe hand tracking, and the HandSet that turns raw landmarks
// into steady, smoothed "hands" the game can read.

import { handFeatures, classify, PoseStabilizer, POSE } from './gestures.js';
import { OneEuro } from './util.js';

const MP_VERSION = '1.2.3';
export const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
export const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export const HAND_LINKS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

export class TrackerError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

export class Tracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.lastVideoTime = -1;
    this.lastStamp = 0;
    this.delegate = '';
    this.frames = 0;
    this.fps = 0;
    this.fpsT = 0;
    this.cost = { sum: 0, n: 0 };
    this.switching = false;
    this.checkedSpeed = false;
  }

  get ready() { return !!this.landmarker && this.video.readyState >= 2; }

  async startCamera() {
    if (!window.isSecureContext) throw new TrackerError('insecure');
    if (!navigator.mediaDevices?.getUserMedia) throw new TrackerError('unsupported');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (err) {
      const code = {
        NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'nocamera',
        OverconstrainedError: 'nocamera', NotReadableError: 'busy', AbortError: 'busy',
      }[err.name] || 'camera';
      throw new TrackerError(code, err.message);
    }
    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    await this.video.play().catch(() => {});
    if (this.video.readyState < 2) {
      await new Promise((resolve) => this.video.addEventListener('loadeddata', resolve, { once: true }));
    }
  }

  async loadModel(onProgress) {
    let vision;
    try {
      vision = await import(/* webpackIgnore: true */ `${MP_BASE}/vision_bundle.mjs`);
    } catch (err) {
      throw new TrackerError('offline', err.message);
    }
    onProgress?.('wasm');
    const fileset = await vision.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    onProgress?.('model');
    this.vision = vision;
    this.fileset = fileset;
    const options = (this.options = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }));
    const forceCpu = new URLSearchParams(location.search).has('cpu');
    try {
      if (forceCpu) throw new Error('CPU requested');
      this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, options('GPU'));
      this.delegate = 'GPU';
    } catch {
      try {
        this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, options('CPU'));
        this.delegate = 'CPU';
      } catch (err) {
        throw new TrackerError('model', err.message);
      }
    }
  }

  /** Runs the model on the newest camera frame; null if there is no new frame. */
  detect(nowMs) {
    const v = this.video;
    if (!this.ready || v.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = v.currentTime;
    const stamp = Math.max(nowMs, this.lastStamp + 1);
    this.lastStamp = stamp;
    let result;
    const t0 = performance.now();
    try {
      result = this.landmarker.detectForVideo(v, stamp);
    } catch {
      return null;
    }
    this.checkSpeed(performance.now() - t0);
    this.frames++;
    if (nowMs - this.fpsT > 1000) {
      this.fps = Math.round((this.frames * 1000) / (nowMs - this.fpsT));
      this.frames = 0;
      this.fpsT = nowMs;
    }
    return result;
  }

  /**
   * Some machines (no GPU, or a software-emulated one) run the GPU path far
   * slower than the CPU one. Time the first frames and switch once if so.
   */
  checkSpeed(ms) {
    if (this.checkedSpeed || this.delegate !== 'GPU') return;
    this.cost.sum += ms;
    this.cost.n++;
    if (this.cost.n < 30) return;
    this.checkedSpeed = true;
    if (this.cost.sum / this.cost.n < 45) return;
    this.vision.HandLandmarker.createFromOptions(this.fileset, this.options('CPU')).then((cpu) => {
      const old = this.landmarker;
      this.landmarker = cpu;
      this.delegate = 'CPU';
      this.lastVideoTime = -1;
      try { old.close(); } catch { /* already gone */ }
    }).catch(() => { /* keep the GPU path */ });
  }
}


/**
 * Keeps an identity for each hand across frames, steadies its sign and
 * smooths its points. Coordinates are CSS pixels on screen.
 */
export class HandSet {
  constructor() {
    this.tracks = [];
    this.nextId = 1;
    this.interval = 33; // typical gap between tracked frames, in ms
    this.lastIngest = 0;
  }

  clear() { this.tracks = []; }

  // On a slow machine frames arrive further apart; hold hands for longer.
  get holdMs() { return Math.max(160, this.interval * 2.5); }

  /** map(nx, ny) → {x, y} on screen; aspect = video width / height. */
  ingest(result, nowMs, map, aspect) {
    if (!result) return;
    if (this.lastIngest) this.interval += (Math.min(1000, nowMs - this.lastIngest) - this.interval) * 0.1;
    this.lastIngest = nowMs;
    const free = new Set(this.tracks);
    const t = nowMs / 1000;
    for (let i = 0; i < result.landmarks.length; i++) {
      const img = result.landmarks[i];
      const world = result.worldLandmarks[i];
      if (!img || !world) continue;
      const raw = img.map((p) => map(p.x, p.y));
      const cx = (raw[0].x + raw[9].x) / 2, cy = (raw[0].y + raw[9].y) / 2;
      let track = null;
      let best = Infinity;
      for (const tr of free) {
        const d = Math.hypot(tr.cx - cx, tr.cy - cy);
        if (d < best && d < 320) { best = d; track = tr; }
      }
      if (!track) {
        track = {
          id: this.nextId++, stab: new PoseStabilizer(), filters: raw.map(() => [new OneEuro(1.6, 0.02), new OneEuro(1.6, 0.02)]),
          pose: POSE.NONE, raw: { pose: POSE.NONE, confidence: 0 }, born: nowMs,
        };
        this.tracks.push(track);
      }
      free.delete(track);
      track.cx = cx; track.cy = cy;
      track.lastSeen = nowMs;
      track.raw = classify(handFeatures(world, img, aspect));
      track.stab.push(track.raw.pose, nowMs);
      track.pose = track.stab.pose;
      track.pts = raw.map((p, k) => ({ x: track.filters[k][0].filter(p.x, t), y: track.filters[k][1].filter(p.y, t) }));
      derive(track);
    }
    // Forget hands that have been gone for a moment.
    this.tracks = this.tracks.filter((tr) => nowMs - tr.lastSeen < this.holdMs + 240);
  }

  /** Hands seen in the last few frames. */
  visible(nowMs) {
    return this.tracks.filter((tr) => nowMs - tr.lastSeen < this.holdMs && tr.pts);
  }
}

function derive(h) {
  const p = h.pts;
  const ids = [0, 5, 9, 13, 17];
  h.palm = { x: ids.reduce((s, i) => s + p[i].x, 0) / 5, y: ids.reduce((s, i) => s + p[i].y, 0) / 5 };
  h.tip = p[8];
  h.tips = { thumb: p[4], index: p[8], middle: p[12], ring: p[16], pinky: p[20] };
  h.size = Math.max(Math.hypot(p[0].x - p[9].x, p[0].y - p[9].y), Math.hypot(p[5].x - p[17].x, p[5].y - p[17].y) * 1.3, 40);
  const ax = p[8].x - p[5].x, ay = p[8].y - p[5].y;
  const al = Math.hypot(ax, ay) || 1;
  h.aim = { x: ax / al, y: ay / al };
  h.aimOk = al > h.size * 0.45;
  if (h.pose === POSE.HORNS) {
    // Aim the horns along the hand, from wrist to between the raised fingers.
    const mx = (p[8].x + p[20].x) / 2 - p[0].x, my = (p[8].y + p[20].y) / 2 - p[0].y;
    const ml = Math.hypot(mx, my) || 1;
    h.aim = { x: mx / ml, y: my / ml };
    h.aimOk = true;
  }
}
