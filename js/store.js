// Local persistence: everything stays on this phone (localStorage).

const KEYS = {
  settings: "jarvis.settings",
  memories: "jarvis.memories",
  automations: "jarvis.automations",
  history: "jarvis.history",
  lastActive: "jarvis.lastActive",
};

export const DEFAULT_SETTINGS = {
  apiKey: "",
  model: "claude-opus-5-5",
  effort: "low",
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

// Starter automations the user can add from Settings. Each one needs a matching
// Shortcut (iPhone) or webhook (Android) set up on the phone; see the README.
export const EXAMPLE_AUTOMATIONS = [
  {
    name: "Do Not Disturb",
    description: "Turn Do Not Disturb on or off. Input: on or off.",
    type: "shortcut",
    target: "Jarvis DND",
  },
  {
    name: "Alarm",
    description: "Set an alarm. Input: the time, e.g. 7:30 AM.",
    type: "shortcut",
    target: "Jarvis Alarm",
  },
  {
    name: "Flashlight",
    description: "Turn the flashlight on or off. Input: on or off.",
    type: "shortcut",
    target: "Jarvis Flashlight",
  },
  {
    name: "Volume",
    description: "Set the volume. Input: a percentage, e.g. 50.",
    type: "shortcut",
    target: "Jarvis Volume",
  },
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
