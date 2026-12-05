// Voice in (SpeechRecognition) and voice out (speechSynthesis).

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const canListen = !!SR;
export const canSpeak = "speechSynthesis" in window;

export class Listener {
  constructor() {
    this.rec = null;
  }

  // Resolves with the final transcript ("" if nothing was heard).
  listen({ lang, onInterim } = {}) {
    if (!SR) return Promise.reject(new Error("Speech recognition is not supported in this browser."));
    this.stop();
    return new Promise((resolve, reject) => {
      const rec = new SR();
      this.rec = rec;
      rec.lang = lang || navigator.language || "en-US";
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      let finalText = "";
      let settled = false;
      const done = (fn, v) => {
        if (settled) return;
        settled = true;
        if (this.rec === rec) this.rec = null;
        fn(v);
      };
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        onInterim?.((finalText + " " + interim).trim());
      };
      rec.onerror = (e) => {
        if (e.error === "no-speech" || e.error === "aborted") done(resolve, finalText.trim());
        else if (e.error === "not-allowed" || e.error === "service-not-allowed")
          done(reject, new Error("Microphone permission was denied."));
        else done(reject, new Error("Speech recognition error: " + e.error));
      };
      rec.onend = () => done(resolve, finalText.trim());
      try {
        rec.start();
      } catch (err) {
        done(reject, err);
      }
    });
  }

  // Stop listening but keep what was heard so far.
  finish() {
    try {
      this.rec?.stop();
    } catch {}
  }

  // Stop listening and discard.
  stop() {
    if (this.rec) {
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
    this._idleWaiters = [];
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
    if (!canSpeak || this._unlocked) return;
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    speechSynthesis.speak(u);
    this._unlocked = true;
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
    if (!text || !this.enabled || !canSpeak) return;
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
    u.onend = end;
    u.onerror = end;
    u.onboundary = () => this.onBoundary?.();
    speechSynthesis.speak(u);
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
      quietTicks = speechSynthesis.speaking || speechSynthesis.pending ? 0 : quietTicks + 1;
      if (quietTicks >= 3) {
        this.queue = 0;
        this._idle();
      }
    }, 500);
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
