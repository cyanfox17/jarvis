// Local persistence: everything stays on this phone (localStorage).

const KEYS = {
  settings: "jarvis.settings",
  memories: "jarvis.memories",
  automations: "jarvis.automations",
  models: "jarvis.models", // Gemini models this key can use
  history: "jarvis.history",
  lastActive: "jarvis.lastActive",
};

export const DEFAULT_SETTINGS = {
  apiKey: "",
  model: "gemini-2.5-flash",
  mode: "standard", // "standard" | "serious"
  userName: "",
  title: "sir",
  voiceURI: "",
  rate: 1.05,
  pitch: 0.95,
  lang: "",
  handsFree: false,
  autoOpen: true,
  speak: true,
};

// Android starter automations: webhooks the user wires up in MacroDroid (or
// Tasker, Home Assistant...). iPhone recipes live in shortcuts.js.
export const ANDROID_STARTERS = [
  { name: "Do Not Disturb", type: "webhook", target: "", description: "Turn Do Not Disturb on or off. Input: on or off." },
  { name: "Alarm", type: "webhook", target: "", description: "Set an alarm. Input: the time, e.g. 6:45 AM." },
  { name: "Volume", type: "webhook", target: "", description: "Set the media volume. Input: a percentage, e.g. 50." },
  { name: "Wi-Fi", type: "webhook", target: "", description: "Turn Wi-Fi on or off. Input: on or off." },
];

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export const store = {
  getSettings() {
    return { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) };
  },
  saveSettings(s) {
    write(KEYS.settings, s);
  },

  getMemories() {
    return read(KEYS.memories, []);
  },
  saveMemories(m) {
    write(KEYS.memories, m);
  },

  getModels() {
    return read(KEYS.models, []);
  },
  saveModels(m) {
    write(KEYS.models, m);
  },

  getAutomations() {
    return read(KEYS.automations, []);
  },
  saveAutomations(a) {
    write(KEYS.automations, a);
  },

  // A conversation is { system, messages, sent, startedAt }. Its system prompt is
  // frozen when it starts and its messages are append-only: the API checks that
  // earlier turns are never edited. To start fresh we drop the whole thing.
  getConversation() {
    return read(KEYS.history, null);
  },
  saveConversation(c) {
    try {
      write(KEYS.history, c);
    } catch {
      // Storage full: start over rather than trimming the middle of a conversation.
      localStorage.removeItem(KEYS.history);
    }
    write(KEYS.lastActive, Date.now());
  },
  clearConversation() {
    localStorage.removeItem(KEYS.history);
  },
  lastActive() {
    return read(KEYS.lastActive, 0);
  },

  eraseEverything() {
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
  },
};
