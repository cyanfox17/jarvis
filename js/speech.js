// Voice in (SpeechRecognition) and voice out (speechSynthesis).

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const canListen = !!SR;
export const canSpeak = "speechSynthesis" in window;

// Thrown when voice input can't work here (blocked, unsupported, or silently
// broken, as in iPhone home-screen web apps on some iOS versions).
export class VoiceUnavailableError extends Error {}

export class Listener {
  constructor() {
    this.rec = null;
    this._stopping = false;
  }

  // Resolves with the final transcript ("" if nothing was heard).
  listen({ lang, onInterim } = {}) {
    if (!SR) return Promise.reject(new VoiceUnavailableError("This browser has no speech recognition."));
    this.stop();
    this._stopping = false;
    return new Promise((resolve, reject) => {
      const rec = new SR();
      this.rec = rec;
      rec.lang = lang || navigator.language || "en-US";
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      let finalText = "";
      let settled = false;
      let alive = false; // the microphone actually started
      const started = Date.now();

      const done = (fn, v) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        if (this.rec === rec) this.rec = null;
        fn(v);
      };
      // A failure is only real if the user didn't stop it and the app is on screen.
      const fail = (msg) => {
        if (this._stopping || document.hidden) done(resolve, finalText.trim());
        else done(reject, new VoiceUnavailableError(msg));
      };

      // Some iPhone setups accept start() and then never hear anything.
      const watchdog = setTimeout(() => {
        if (alive) return;
        fail("The microphone never started.");
        try {
          rec.abort();
        } catch {}
      }, 6000);

      rec.onaudiostart = rec.onsoundstart = rec.onspeechstart = () => (alive = true);
      rec.onresult = (e) => {
        alive = true;
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        onInterim?.((finalText + " " + interim).trim());
      };
      rec.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") return done(resolve, finalText.trim());
        if (e.error === "not-allowed") return fail("Microphone access is blocked.");
        if (e.error === "service-not-allowed") return fail("Speech recognition isn't allowed here.");
        if (e.error === "audio-capture") return fail("No microphone is available.");
        done(reject, new Error("Speech recognition error: " + e.error));
      };
      rec.onend = () => {
        if (!alive && Date.now() - started < 5000) fail("Voice input stopped before it started.");
        else done(resolve, finalText.trim());
      };
      try {
        rec.start();
      } catch (err) {
        fail(err?.message || "Voice input couldn't start.");
      }
    });
  }

  // Stop listening but keep what was heard so far.
  finish() {
    this._stopping = true;
    try {
      this.rec?.stop();
    } catch {}
  }

  // Stop listening and discard.
  stop() {
    if (this.rec) {
      this._stopping = true;
      try {
        this.rec.abort();
      } catch {}
      this.rec = null;
    }
  }

  get active() {
    return !!this.rec;
  }
}

// Turns streamed text into spoken sentences as soon as each one is complete.
export class Speaker {
  constructor() {
    this.buffer = "";
    this.queue = 0;
    this.enabled = true;
    this.voice = null;
    this.rate = 1;
    this.pitch = 1;
    this.lang = "";
    this.onStart = null;
    this.onIdle = null;
    this.onBoundary = null;
    this.onBlocked = null;
    this._idleWaiters = [];
    this._started = false; // speech has played on this page at least once
    this._blocked = false; // the browser won't speak until the page is tapped
  }

  static voices() {
    return canSpeak ? speechSynthesis.getVoices() : [];
  }

  // Prefer a British male voice, the classic butler sound.
  static pickDefaultVoice() {
    const vs = Speaker.voices();
    const prefs = [
      /Daniel/i,
      /Google UK English Male/i,
      /Arthur/i,
      /Oliver/i,
      /en[-_]GB.*male/i,
      /Microsoft Ryan/i,
      /Microsoft George/i,
    ];
    for (const p of prefs) {
      const v = vs.find((v) => p.test(v.name) || p.test(v.voiceURI));
      if (v) return v;
    }
    return vs.find((v) => /^en[-_]GB/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang)) || vs[0] || null;
  }

  configure({ voiceURI, rate, pitch, enabled, lang }) {
    const vs = Speaker.voices();
    this.voice = (voiceURI && vs.find((v) => v.voiceURI === voiceURI)) || Speaker.pickDefaultVoice();
    this.rate = rate ?? 1;
    this.pitch = pitch ?? 1;
    this.lang = lang || "";
    this.enabled = enabled ?? true;
  }

  // iOS only allows speech after a user gesture: call this from a tap handler.
  unlock() {
    if (!canSpeak || (this._unlocked && !this._blocked)) return;
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    u.onstart = () => (this._started = true);
    speechSynthesis.speak(u);
    this._unlocked = true;
    this._blocked = false;
  }

  feed(text) {
    this.buffer += text;
    // Speak every complete sentence; keep the remainder buffered.
    const re = /^[\s\S]*?[.!?…:;](?=\s)|^[\s\S]*?\n/;
    let m;
    while ((m = this.buffer.match(re))) {
      const sentence = m[0];
      this.buffer = this.buffer.slice(sentence.length);
      this._say(sentence);
    }
  }

  flush() {
    const rest = this.buffer;
    this.buffer = "";
    this._say(rest);
    if (this.queue === 0) this._idle();
  }

  say(text) {
    this._say(text);
    if (this.queue === 0) this._idle();
  }

  cancel() {
    this.buffer = "";
    this._cancelledAt = Date.now();
    if (canSpeak) speechSynthesis.cancel();
    this.queue = 0;
    this._idle();
  }

  get speaking() {
    return this.queue > 0;
  }

  // Resolves when everything queued has been spoken.
  whenIdle() {
    if (this.queue === 0) return Promise.resolve();
    return new Promise((r) => this._idleWaiters.push(r));
  }

  _idle() {
    this.onIdle?.();
    const w = this._idleWaiters;
    this._idleWaiters = [];
    w.forEach((r) => r());
  }

  _say(raw) {
    const text = cleanForSpeech(raw);
    if (!text || !this.enabled || !canSpeak || this._blocked) return;
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) {
      u.voice = this.voice;
      u.lang = this.voice.lang;
    } else if (this.lang) u.lang = this.lang;
    u.rate = this.rate;
    u.pitch = this.pitch;
    this.queue++;
    if (this.queue === 1) this.onStart?.();
    const end = () => {
      this.queue = Math.max(0, this.queue - 1);
      if (this.queue === 0) this._idle();
    };
    u.onstart = () => (this._started = true);
    u.onend = end;
    u.onerror = (e) => {
      end();
      if (e?.error === "not-allowed") this._block(); // Chrome: no tap yet
    };
    u.onboundary = () => this.onBoundary?.();
    // Safari can silently drop an utterance queued right after cancel().
    const wait = 160 - (Date.now() - (this._cancelledAt || 0));
    if (wait > 0) setTimeout(() => speechSynthesis.speak(u), wait);
    else speechSynthesis.speak(u);
    this._watch();
  }

  // Some speech engines never fire "end". If the engine has gone quiet but we
  // still think it's talking, reset so the app doesn't get stuck.
  _watch() {
    if (this._watchdog) return;
    let quietTicks = 0;
    this._watchdog = setInterval(() => {
      if (this.queue === 0) {
        clearInterval(this._watchdog);
        this._watchdog = null;
        return;
      }
      if (speechSynthesis.speaking) this._started = true;
      quietTicks = speechSynthesis.speaking || speechSynthesis.pending ? 0 : quietTicks + 1;
      if (quietTicks >= 3) {
        this.queue = 0;
        this._idle();
        // Nothing has played and the page hasn't been tapped yet: Safari drops
        // speech silently until it is.
        if (!this._started && !this._unlocked) this._block();
      }
    }, 500);
  }

  _block() {
    if (this._blocked) return;
    this._blocked = true;
    this.onBlocked?.();
  }
}

export function cleanForSpeech(s) {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // markdown links -> label
    .replace(/https?:\/\/\S+/g, "the link")
    .replace(/[*_#>`~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
