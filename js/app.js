// UI glue: voice loop, conversation log, settings.

import { store, ANDROID_STARTERS } from "./store.js";
import { Listener, Speaker, canListen, canSpeak, VoiceUnavailableError } from "./speech.js";
import { Brain, describeError, isAbort, isAuthError, checkKey, keyProblem, maskKey, modelOptions, NOTE_PREFIX } from "./brain.js";
import { toolHooks, fmtDuration, platform, tryOpen } from "./tools.js";
import { IPHONE_RECIPES, shortcutLink } from "./shortcuts.js";

const $ = (s) => document.querySelector(s);
const el = {
  body: document.body,
  reactor: $("#reactor"),
  hint: $("#hint"),
  live: $("#live"),
  status: $("#status"),
  log: $("#log"),
  timers: $("#timers"),
  composer: $("#composer"),
  input: $("#input"),
  handsFree: $("#btn-handsfree"),
  install: $("#btn-install"),
  mode: $("#btn-mode"),
  newChat: $("#btn-new"),
  settingsBtn: $("#btn-settings"),
  settings: $("#dlg-settings"),
  welcome: $("#dlg-welcome"),
  themeColor: document.querySelector('meta[name="theme-color"]'),
};

const listener = new Listener();
const speaker = new Speaker();
const brain = new Brain();

let settings = store.getSettings();
let state = "idle";
let busy = false; // a request is in progress
let bargeIn = false;
let voiceFallback = false; // voice input failed here: use the keyboard instead
let pendingOpen = null; // app hand-off to open once Jarvis finishes replying
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let wakeLock = null;
let audioCtx = null;

// ---------------------------------------------------------------------------
// State and mode

const HINTS = {
  idle: "Tap to speak",
  listening: "Listening. Tap when done",
  thinking: "Working. Tap to cancel",
  speaking: "Tap to interrupt",
};
const STATUS = { idle: "Online", listening: "Listening", thinking: "Processing", speaking: "Speaking" };

function setState(s) {
  state = s;
  el.body.dataset.state = s;
  el.hint.textContent = s === "idle" && (voiceFallback || !canListen) ? "Tap to type or dictate" : HINTS[s];
  el.status.textContent = STATUS[s];
  el.reactor.setAttribute("aria-label", HINTS[s]);
}

function applyMode(mode) {
  el.body.dataset.mode = mode;
  el.mode.setAttribute("aria-checked", String(mode === "serious"));
  el.themeColor?.setAttribute("content", mode === "serious" ? "#0b0303" : "#02070d");
  const box = $("#s-serious");
  if (box) box.checked = mode === "serious";
  configureSpeaker();
}

function setMode(mode, { announce = false } = {}) {
  settings = { ...store.getSettings(), mode };
  store.saveSettings(settings);
  applyMode(mode);
  if (announce) {
    speaker.unlock();
    const t = mode === "serious" ? "Serious mode." : "Standard mode. Lighter touch.";
    addNote(mode === "serious" ? "Serious mode engaged" : "Standard mode");
    if (state === "idle") speaker.say(t);
  }
}

function configureSpeaker() {
  const serious = settings.mode === "serious";
  speaker.configure({
    voiceURI: settings.voiceURI,
    rate: settings.rate * (serious ? 1.06 : 1),
    pitch: settings.pitch * (serious ? 0.9 : 1),
    enabled: settings.speak,
    lang: settings.lang,
  });
}

// ---------------------------------------------------------------------------
// Conversation log

function scrollLog() {
  requestAnimationFrame(() => (el.log.scrollTop = el.log.scrollHeight));
}

function addEntry(cls, text = "") {
  const div = document.createElement("div");
  div.className = "entry " + cls;
  div.textContent = text;
  el.log.append(div);
  while (el.log.children.length > 80) el.log.firstElementChild.remove();
  scrollLog();
  return div;
}

const addUser = (t) => addEntry("user", t);
const addNote = (t) => addEntry("note", t);

function addReply() {
  const div = addEntry("jarvis");
  let text = "";
  return {
    get text() {
      return text;
    },
    append(t) {
      text += t;
      div.textContent = text.trimStart();
      scrollLog();
    },
    fail(msg) {
      div.classList.add("error");
      div.textContent = (text.trim() ? text.trim() + "\n\n" : "") + msg;
    },
    interrupted() {
      if (text.trim()) div.classList.add("cut");
      else div.remove();
    },
    removeIfEmpty() {
      if (!text.trim()) div.remove();
    },
  };
}

function addAction({ label, href, onClick }) {
  const wrap = addEntry("action");
  const btn = document.createElement(href ? "a" : "button");
  btn.className = "action-btn";
  btn.textContent = label;
  if (href) {
    btn.href = href;
    if (/^https?:/i.test(href)) {
      btn.target = "_blank";
      btn.rel = "noopener";
    }
  } else {
    btn.type = "button";
    btn.addEventListener("click", async () => {
      try {
        await onClick();
        btn.textContent = "✓ " + label;
      } catch {}
    });
  }
  wrap.append(btn);
  scrollLog();
  return wrap;
}

function renderHistory() {
  const c = store.getConversation();
  if (c?.provider !== "gemini" || !c.messages?.length) return;
  const items = [];
  for (const m of c.messages) {
    const texts = (m.parts || []).filter((p) => typeof p.text === "string");
    if (m.role === "user") {
      const t = texts
        .filter((p) => !p.text.startsWith("<context>") && !p.text.startsWith(NOTE_PREFIX))
        .map((p) => p.text)
        .join(" ")
        .trim();
      if (t) items.push(["user", t]);
    } else if (m.role === "model") {
      const t = texts.map((p) => p.text).join("").trim();
      if (t) items.push(["jarvis", t]);
    }
  }
  items.slice(-20).forEach(([cls, t]) => addEntry(cls, t));
}

// Safari won't let a page talk until it has been tapped, so when a Shortcut
// opens Jarvis the first answer only shows on screen. One tap plays it.
let hearBtn = null;

function lastReply() {
  const all = el.log.querySelectorAll(".entry.jarvis");
  return all[all.length - 1]?.textContent || "";
}

function dropHearButton() {
  hearBtn?.remove();
  hearBtn = null;
}

speaker.onBlocked = () => {
  if (hearBtn?.isConnected) return;
  hearBtn = addAction({
    label: "Tap to hear Jarvis",
    onClick: () => {
      dropHearButton();
      unlockAudio();
      speaker.cancel();
      speaker.say(lastReply());
    },
  });
};

// ---------------------------------------------------------------------------
// Sound (timer alarm)

function unlockAudio() {
  speaker.unlock();
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  audioCtx?.resume?.();
}

function beep(times = 3) {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime + 0.05;
  for (let i = 0; i < times; i++) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = "sine";
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, t0 + i * 0.35);
    g.gain.exponentialRampToValueAtTime(0.4, t0 + i * 0.35 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.35 + 0.25);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + i * 0.35);
    o.stop(t0 + i * 0.35 + 0.3);
  }
}

// ---------------------------------------------------------------------------
// Tool hooks

Object.assign(toolHooks, {
  settings: () => store.getSettings(),
  addAction,
  addNote,
  queueOpen: (href) => (pendingOpen = href),
  setMode: (m) => setMode(m),
  onTimerDone(label) {
    beep(6);
    navigator.vibrate?.([400, 200, 400, 200, 400]);
    const serious = settings.mode === "serious";
    const title = settings.title || "sir";
    const t = serious
      ? `Timer done${label ? `: ${label}` : ""}.`
      : `${title[0].toUpperCase() + title.slice(1)}, your ${label ? label + " " : ""}timer is done.`;
    addEntry("jarvis alert", t);
    speaker.say(t);
  },
  onTimersChanged(list) {
    el.timers.replaceChildren(
      ...list.map((t) => {
        const s = document.createElement("span");
        s.className = "timer-chip";
        s.textContent = `${t.label || "Timer"} ${fmtDuration(t.remaining)}`;
        return s;
      })
    );
  },
});

// ---------------------------------------------------------------------------
// The voice loop

async function startListening({ auto = false } = {}) {
  if (state !== "idle") return;
  if (!canListen) {
    el.input.focus();
    return;
  }
  setState("listening");
  el.live.textContent = "";
  let text = "";
  try {
    text = await listener.listen({ lang: settings.lang, onInterim: (t) => (el.live.textContent = t) });
  } catch (e) {
    el.live.textContent = "";
    if (e instanceof VoiceUnavailableError) return voiceUnavailable(e);
    setState("idle");
    addNote(e.message);
    return;
  }
  if (state !== "listening") return;
  setState("idle");
  if (!text) {
    el.live.textContent = "";
    if (auto) el.hint.textContent = "Hands-free paused. Tap to speak";
    return;
  }
  await handle(text, { voice: true });
}

// Voice input doesn't work here (for example an iPhone home-screen app on
// some iOS versions): explain, then fall back to typing and keyboard dictation.
function voiceUnavailable(err) {
  voiceFallback = true;
  if (store.getSettings().handsFree) setHandsFree(false);
  setState("idle");
  const msg =
    platform === "ios" && standalone
      ? "Voice input isn't working in the home-screen app on this iPhone. Tap the reactor to type instead, and use the microphone key on the keyboard to dictate. Hands-free voice works when Jarvis is opened in Safari."
      : platform === "ios"
        ? "Voice input didn't start. Check that Dictation is on (Settings, General, Keyboard) and that Safari may use the microphone. Meanwhile, tap the reactor to type or dictate."
        : "Voice input didn't start. Check the microphone permission for this page. Meanwhile, tap the reactor to type.";
  addNote(err.message);
  addEntry("jarvis", msg);
  speaker.say("Voice input isn't working here. Tap the reactor to type or dictate instead.");
}

async function handle(text, { voice }) {
  text = text.trim();
  if (!text) return;
  settings = store.getSettings();
  if (!settings.apiKey) {
    openWelcome();
    return;
  }
  el.live.textContent = "";
  dropHearButton();
  addUser(text);
  busy = true;
  pendingOpen = null;
  setState("thinking");
  configureSpeaker();
  const reply = addReply();
  let aborted = false;

  brain.onText = (d) => {
    reply.append(d);
    speaker.feed(d);
  };
  brain.onStatus = (s) => {
    el.status.textContent = s;
  };

  try {
    const msg = await brain.ask(text, { voice });
    if (msg?.stop_reason === "refusal" && !reply.text.trim()) {
      const t = "I'm afraid I can't help with that one.";
      reply.append(t);
      speaker.feed(t);
    }
    reply.removeIfEmpty();
    speaker.flush();
  } catch (err) {
    if (isAbort(err)) {
      aborted = true;
      reply.interrupted();
    } else {
      speaker.cancel();
      const m = describeError(err);
      reply.fail(m);
      speaker.say(m);
      if (isAuthError(err)) addAction({ label: "Fix API key", onClick: () => openSettings({ checkKey: true }) });
    }
  }

  await speaker.whenIdle();
  busy = false;
  setState("idle");
  const open = pendingOpen;
  pendingOpen = null;
  if (bargeIn) {
    bargeIn = false; // interrupting also cancels any pending hand-off
    return startListening();
  }
  if (open && !aborted) {
    tryOpen(open); // leaves the app (Shortcuts, Phone, Maps...), so don't relisten
    return;
  }
  if (!aborted && settings.handsFree && canListen) {
    // Give the audio session a moment to switch from speaker to microphone.
    setTimeout(() => startListening({ auto: true }), 350);
  }
}

// Speech can also start outside a request (mode announcements, timers).
speaker.onStart = () => {
  if (state !== "listening") setState("speaking");
};
speaker.onIdle = () => {
  if (state === "speaking") setState(busy ? "thinking" : "idle");
};

el.reactor.addEventListener("click", () => {
  unlockAudio();
  if (state === "listening") return listener.finish();
  if (busy) {
    // Tap while working cancels; tap while it's talking interrupts and listens.
    bargeIn = state === "speaking";
    brain.abort();
    speaker.cancel();
    return;
  }
  speaker.cancel();
  setState("idle");
  if (voiceFallback || !canListen) {
    el.input.focus(); // opens the keyboard; its mic key dictates
    return;
  }
  startListening();
});

el.composer.addEventListener("submit", (e) => {
  e.preventDefault();
  unlockAudio();
  if (busy) return;
  const t = el.input.value;
  el.input.value = "";
  el.input.blur();
  listener.stop();
  speaker.cancel();
  setState("idle");
  handle(t, { voice: false });
});

// ---------------------------------------------------------------------------
// Header controls

el.mode.addEventListener("click", () => setMode(settings.mode === "serious" ? "standard" : "serious", { announce: true }));

el.newChat.addEventListener("click", () => {
  brain.abort();
  speaker.cancel();
  listener.stop();
  brain.newConversation();
  el.log.replaceChildren();
  addNote("New conversation");
  setState("idle");
});

async function setHandsFree(on) {
  settings = { ...store.getSettings(), handsFree: on };
  store.saveSettings(settings);
  el.handsFree.setAttribute("aria-pressed", String(on));
  if (on) {
    try {
      wakeLock = await navigator.wakeLock?.request("screen");
    } catch {}
  } else {
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
  }
}

el.handsFree.addEventListener("click", () => {
  unlockAudio();
  const on = !store.getSettings().handsFree;
  setHandsFree(on);
  addNote(on ? "Hands-free on: Jarvis listens again after each reply" : "Hands-free off");
  if (on && state === "idle") startListening();
});

document.addEventListener("visibilitychange", async () => {
  if (!document.hidden && store.getSettings().handsFree && !wakeLock) {
    try {
      wakeLock = await navigator.wakeLock?.request("screen");
    } catch {}
  }
  if (document.hidden) wakeLock = null;
});

// Android "Install app" prompt.
let installEvent = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e;
  el.install.hidden = false;
});
el.install.addEventListener("click", async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice.catch(() => {});
  installEvent = null;
  el.install.hidden = true;
});

// ---------------------------------------------------------------------------
// Launch links: the "Jarvis" shortcut opens jarvis/?k=…&q=what you said.
// k is derived from the API key, so only links made on this phone run by
// themselves. A link from anywhere else just fills in the text box.

async function launchToken(apiKey) {
  if (!apiKey || !crypto.subtle) return "";
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("jarvis-launch:" + apiKey));
  return [...new Uint8Array(hash).slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function launchLink() {
  const k = await launchToken(store.getSettings().apiKey);
  return location.origin + location.pathname + (k ? `?k=${k}&q=` : "?q=");
}

const params = new URLSearchParams(location.search);
let launch = params.has("q") ? { text: (params.get("q") || "").trim().slice(0, 2000), key: params.get("k") || "" } : null;
// Drop the query so a reload doesn't repeat the command.
if (location.search) history.replaceState(null, "", location.pathname + location.hash);

async function runLaunch() {
  const l = launch;
  launch = null;
  if (!l?.text) return;
  if (l.key && l.key === (await launchToken(store.getSettings().apiKey))) return handle(l.text, { voice: true });
  el.input.value = l.text;
  addNote("Opened from a link. Tap send to run it.");
}

// ---------------------------------------------------------------------------
// Welcome (API key)

function openWelcome() {
  if (!el.welcome.open) el.welcome.showModal();
}

$("#welcome-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = $("#w-key").value.trim();
  const btn = $("#welcome-form button");
  const status = $("#w-status");
  if (!key || btn.disabled) return;
  unlockAudio(); // during the tap, so Jarvis can speak afterwards
  btn.disabled = true;
  btn.textContent = "Checking the key…";
  status.textContent = "";
  const check = await checkKey(key, store.getSettings().model);
  btn.disabled = false;
  btn.textContent = "Start Jarvis";
  if (check.ok === false && !check.keyOk) {
    status.className = "help key-status bad";
    status.textContent = check.message;
    return;
  }
  el.welcome.close();
  settings = { ...store.getSettings(), apiKey: key };
  store.saveSettings(settings);
  if (check.ok === false) addNote(check.message); // the key works but the model doesn't
  if (launch?.text) return void runLaunch(); // opened by the Jarvis shortcut: answer it
  const greet =
    settings.mode === "serious"
      ? "Online."
      : "Systems online. Good to meet you. Tap the reactor whenever you need me.";
  addEntry("jarvis", greet);
  speaker.say(greet);
  if (platform === "ios") {
    addNote("Set up a few shortcuts so Jarvis can control your iPhone and open when you say its name");
    addAction({ label: "iPhone setup guide", onClick: openGuide });
  }
});

// ---------------------------------------------------------------------------
// Settings sheet

function fillSelect(sel, options, value) {
  sel.replaceChildren(
    ...options.map(([v, label]) => {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = label;
      return o;
    })
  );
  sel.value = value;
}

function fillVoices() {
  const voices = Speaker.voices()
    .slice()
    .sort((a, b) => (/^en/i.test(b.lang) - /^en/i.test(a.lang)) || a.name.localeCompare(b.name));
  fillSelect(
    $("#s-voice"),
    [["", "Automatic (British voice if available)"], ...voices.map((v) => [v.voiceURI, `${v.name} (${v.lang})`])],
    settings.voiceURI
  );
}

function renderAutomations() {
  const list = store.getAutomations();
  const box = $("#automations");
  box.replaceChildren(
    ...list.map((a, i) => {
      const row = document.createElement("div");
      row.className = "auto-row";
      row.innerHTML = `
        <div class="auto-grid">
          <input data-k="name" placeholder="Name, e.g. Do Not Disturb" aria-label="Automation name">
          <select data-k="type" aria-label="Automation type">
            <option value="shortcut">iPhone Shortcut</option>
            <option value="webhook">Webhook (GET)</option>
            <option value="webhook_post">Webhook (POST)</option>
            <option value="link">Open link</option>
          </select>
          <input data-k="target" class="wide" aria-label="Shortcut name or URL">
          <input data-k="description" class="wide" placeholder="What it does and what input it takes" aria-label="Description">
        </div>
        <button type="button" class="icon-btn small" aria-label="Delete automation">✕</button>`;
      for (const input of row.querySelectorAll("[data-k]")) {
        input.value = a[input.dataset.k] ?? "";
        input.addEventListener("change", () => {
          const all = store.getAutomations();
          all[i] = { ...all[i], [input.dataset.k]: input.value.trim() };
          store.saveAutomations(all);
          updatePlaceholder(row);
        });
      }
      updatePlaceholder(row);
      row.querySelector("button").addEventListener("click", () => {
        const all = store.getAutomations();
        all.splice(i, 1);
        store.saveAutomations(all);
        renderAutomations();
      });
      return row;
    })
  );
}

function updatePlaceholder(row) {
  const type = row.querySelector('[data-k="type"]').value;
  row.querySelector('[data-k="target"]').placeholder =
    type === "shortcut"
      ? "Shortcut name exactly as in the Shortcuts app"
      : type === "link"
        ? "Link or app URL; {input} is replaced"
        : "Webhook URL; {input} is replaced";
}

function renderMemories() {
  const m = store.getMemories();
  const ul = $("#memories");
  if (!m.length) {
    ul.innerHTML = '<li class="empty">Nothing yet. Say "remember that…"</li>';
    return;
  }
  ul.replaceChildren(
    ...m.map((fact, i) => {
      const li = document.createElement("li");
      const span = document.createElement("span");
      span.textContent = fact;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn small";
      del.textContent = "✕";
      del.setAttribute("aria-label", "Forget this");
      del.addEventListener("click", () => {
        const all = store.getMemories();
        all.splice(i, 1);
        store.saveMemories(all);
        renderMemories();
      });
      li.append(span, del);
      return li;
    })
  );
}

// Shows which key is saved (masked) and anything obviously wrong with it.
function renderKeyStatus(text, cls) {
  const k = $("#s-key").value.trim();
  const box = $("#key-status");
  if (text == null) {
    const problem = k ? keyProblem(k) : "";
    text = k ? `Key: ${maskKey(k)}${problem ? ". " + problem : ""}` : "No key yet. Paste your API key.";
    cls = problem || !k ? "bad" : "";
  }
  box.className = "help key-status " + (cls || "");
  box.textContent = text;
}

async function runKeyCheck() {
  saveSettingsFromForm();
  const k = settings.apiKey;
  if (!k) return renderKeyStatus("No key yet. Paste your API key.", "bad");
  renderKeyStatus(`Checking ${maskKey(k)}…`);
  const r = await checkKey(k, settings.model);
  // The check can switch to another model, so bring the Settings menu up to date.
  const now = store.getSettings();
  if (now.model !== settings.model) {
    settings = now;
    fillSelect($("#s-model"), modelOptions(now.model), now.model);
  }
  renderKeyStatus(`${maskKey(k)}: ${r.message}`, r.ok ? "ok" : r.ok === false ? "bad" : "");
}

$("#s-key").addEventListener("input", () => renderKeyStatus());
$("#btn-check-key").addEventListener("click", runKeyCheck);
// Replaces whatever is in the box, so a key can't get pasted on top of another.
$("#btn-paste-key").addEventListener("click", async () => {
  let text = "";
  try {
    text = (await navigator.clipboard.readText()).trim();
  } catch {
    return renderKeyStatus("Couldn't read the clipboard. Tap the key box, select everything in it, delete it, then paste.", "bad");
  }
  if (!text) return renderKeyStatus("The clipboard is empty. Copy the key first.", "bad");
  $("#s-key").value = text;
  runKeyCheck();
});

function openSettings({ checkKey: check = false } = {}) {
  settings = store.getSettings();
  $("#s-key").value = settings.apiKey;
  renderKeyStatus();
  fillSelect($("#s-model"), modelOptions(settings.model), settings.model);
  $("#s-serious").checked = settings.mode === "serious";
  $("#s-name").value = settings.userName;
  $("#s-title").value = settings.title;
  $("#s-speak").checked = settings.speak;
  $("#s-rate").value = settings.rate;
  $("#s-lang").value = settings.lang;
  $("#s-autoopen").checked = settings.autoOpen;
  fillVoices();
  renderAutomations();
  renderMemories();
  el.settings.showModal();
  if (check) {
    $("#s-key").scrollIntoView({ block: "center" });
    runKeyCheck();
  }
}

function saveSettingsFromForm() {
  const next = {
    ...store.getSettings(),
    apiKey: $("#s-key").value.trim(),
    model: $("#s-model").value,
    userName: $("#s-name").value.trim(),
    title: $("#s-title").value.trim() || "sir",
    speak: $("#s-speak").checked,
    voiceURI: $("#s-voice").value,
    rate: parseFloat($("#s-rate").value) || 1,
    lang: $("#s-lang").value.trim(),
    autoOpen: $("#s-autoopen").checked,
  };
  store.saveSettings(next);
  settings = next;
  configureSpeaker();
}

el.settingsBtn.addEventListener("click", () => openSettings());
$("#settings-form").addEventListener("change", (e) => {
  if (e.target.closest(".auto-row")) return;
  if (e.target.id === "s-serious") return setMode(e.target.checked ? "serious" : "standard");
  saveSettingsFromForm();
});
el.settings.addEventListener("close", saveSettingsFromForm);

$("#s-test-voice").addEventListener("click", () => {
  saveSettingsFromForm();
  unlockAudio();
  speaker.cancel();
  speaker.say(settings.mode === "serious" ? "Voice check. Ready." : "At your service. How does this voice sound?");
});

$("#btn-add-automation").addEventListener("click", () => {
  const all = store.getAutomations();
  all.push({ name: "", description: "", type: "shortcut", target: "" });
  store.saveAutomations(all);
  renderAutomations();
  $("#automations").lastElementChild?.querySelector("input")?.focus();
});

$("#btn-example-automations").addEventListener("click", () => {
  const all = store.getAutomations();
  for (const ex of ANDROID_STARTERS) if (!all.some((a) => a.name === ex.name)) all.push({ ...ex });
  store.saveAutomations(all);
  renderAutomations();
});

// ---------------------------------------------------------------------------
// iPhone setup guide (Shortcuts recipes)

const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const boldify = (t) => escapeHtml(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

function recipeAdded(r) {
  return store.getAutomations().some((a) => a.type === "shortcut" && a.target === r.automation.target);
}

function renderGuide() {
  $("#recipes").replaceChildren(
    ...IPHONE_RECIPES.map((r) => {
      const d = document.createElement("details");
      d.className = "recipe";
      d.innerHTML = `<summary><span class="r-title"></span><span class="r-say"></span><span class="r-state"></span></summary><ol></ol><div class="btn-row"></div>`;
      const added = recipeAdded(r);
      d.classList.toggle("added", added);
      d.querySelector(".r-title").textContent = r.title;
      d.querySelector(".r-say").textContent = `“${r.say}”`;
      d.querySelector(".r-state").textContent = added ? "Added" : "";
      d.querySelector("ol").innerHTML = r.steps.map((step) => `<li>${boldify(step)}</li>`).join("");
      const row = d.querySelector(".btn-row");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = added ? "btn" : "btn primary-inline";
      btn.textContent = added ? "Remove from Jarvis" : "I made it: add to Jarvis";
      btn.addEventListener("click", () => {
        let all = store.getAutomations().filter((a) => !(a.type === "shortcut" && a.target === r.automation.target));
        if (!added) {
          all = all.filter((a) => a.name.toLowerCase() !== r.automation.name.toLowerCase());
          all.push({ ...r.automation });
        }
        store.saveAutomations(all);
        renderGuide();
        if (el.settings.open) renderAutomations();
      });
      row.append(btn);
      if (r.test) {
        const a = document.createElement("a");
        a.className = "btn";
        a.href = shortcutLink(r.automation.target, r.test);
        a.textContent = "Test it";
        row.append(a);
      }
      return d;
    })
  );
}

let wakeLink = "";

async function renderWakeLink() {
  wakeLink = await launchLink();
  $("#wake-link").textContent = wakeLink;
}

function openGuide({ section } = {}) {
  renderGuide();
  renderWakeLink();
  if (!el.guide.open) el.guide.showModal();
  if (section) $(section)?.scrollIntoView({ block: "start" });
}

el.guide = $("#dlg-iphone");
$("#btn-iphone-guide").addEventListener("click", () => openGuide());
$("#btn-wake-guide").addEventListener("click", () => openGuide({ section: "#wake" }));
$("#btn-close-guide").addEventListener("click", () => el.guide.close());

$("#btn-copy-link").addEventListener("click", (e) => {
  const btn = e.currentTarget;
  const copied = () => {
    btn.textContent = "Copied ✓";
    setTimeout(() => (btn.textContent = "Copy my Jarvis link"), 2500);
  };
  // Select it too, so it can be copied by hand if the clipboard is refused.
  getSelection()?.selectAllChildren($("#wake-link"));
  navigator.clipboard?.writeText(wakeLink).then(copied, () => {});
});

$("#btn-clear-memories").addEventListener("click", () => {
  if (!confirm("Forget everything Jarvis has saved to memory?")) return;
  store.saveMemories([]);
  renderMemories();
});

$("#btn-erase").addEventListener("click", () => {
  if (!confirm("Erase the API key, memories, automations and conversation from this phone?")) return;
  store.eraseEverything();
  location.reload();
});

if (canSpeak) speechSynthesis.addEventListener?.("voiceschanged", () => {
  configureSpeaker();
  if (el.settings.open) fillVoices();
});

// ---------------------------------------------------------------------------
// Boot

applyMode(settings.mode);
setState("idle");
$("#btn-example-automations").hidden = platform === "ios";
$("#btn-iphone-guide").hidden = platform === "android";
$("#btn-wake-guide").hidden = platform === "android";
el.handsFree.setAttribute("aria-pressed", String(settings.handsFree));
if (!canListen) el.handsFree.hidden = true;
renderHistory();
if (!settings.apiKey) openWelcome();
else runLaunch();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
