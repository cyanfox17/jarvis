// Jarvis's brain: talks to Google Gemini, runs tools, keeps the conversation.
// Conversations are kept in Gemini's format: turns with a role ("user" or
// "model") and parts (text, function calls and function results).

import { store } from "./store.js";
import { TOOLS, runTool, ToolError, platform, timeZone } from "./tools.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_MODEL = "gemini-2.5-flash";

// Notes Jarvis adds to a conversation (mode, memories, automations). They go to
// the model but are never shown as something the user said.
export const NOTE_PREFIX = "[Note for Jarvis, not said by the user] ";

const MAX_STEPS = 12; // model calls per user request (tool loops)
const MAX_OUTPUT_TOKENS = 8192;
const IDLE_RESET_MS = 3 * 60 * 60 * 1000; // start a new conversation after 3 hours idle
const BLOCKED = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"]);

const TOOL_STATUS = {
  phone_action: "Working the phone",
  run_automation: "Running automation",
  flashlight: "Flashlight",
  timer: "Timers",
  get_weather: "Checking the weather",
  device_status: "Checking the phone",
  remember: "Saving to memory",
  forget: "Updating memory",
  set_mode: "Switching mode",
};

// A short fingerprint of the tool set. A conversation must keep the same tools
// for its whole life, so a new app version with different tools starts fresh.
const TOOLS_SIG = (() => {
  const s = JSON.stringify(TOOLS);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
})();

// Gemini accepts a smaller, upper-case subset of JSON Schema.
function geminiSchema(s) {
  const out = {};
  if (s.type) out.type = String(s.type).toUpperCase();
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.minimum !== undefined) out.minimum = s.minimum;
  if (s.maximum !== undefined) out.maximum = s.maximum;
  if (s.items) out.items = geminiSchema(s.items);
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, geminiSchema(v)]));
  if (s.required?.length) out.required = s.required;
  return out;
}

// Web search (Anthropic's server tool) isn't sent: it has no Gemini equivalent here.
const FUNCTIONS = TOOLS.filter((t) => t.input_schema).map((t) => ({
  name: t.name,
  description: t.description,
  parameters: geminiSchema(t.input_schema),
}));

// ---------------------------------------------------------------------------
// Errors, keys and models

export class GeminiError extends Error {
  constructor(http, message) {
    super(message);
    this.name = "GeminiError";
    this.http = http;
    const m = String(message);
    if ((http === 400 && /API key not valid|API_KEY_INVALID|API key expired/i.test(m)) || http === 401) this.kind = "auth";
    else if (http === 403) this.kind = "permission";
    else if (http === 429) this.kind = "quota";
    else if (http === 404) this.kind = "model";
    else if (http >= 500) this.kind = "busy";
    else this.kind = "other";
  }
}

async function failed(res) {
  let message = res.statusText || `HTTP ${res.status}`;
  try {
    message = (await res.json())?.error?.message || message;
  } catch {}
  return new GeminiError(res.status, message);
}

export const isAuthError = (err) => err instanceof GeminiError && err.kind === "auth";
export const isAbort = (err) => err?.name === "AbortError";

// Common copy-and-paste mistakes, spotted on the phone before asking Google.
export function keyProblem(k) {
  if (!k) return "No key is saved.";
  if (/[^\x21-\x7e]/.test(k)) return "It has a character that isn't allowed in a key, such as a curly quote, an ellipsis or a non-breaking space. Copy the key again.";
  if (/\s/.test(k)) return "It has spaces or line breaks in it.";
  if (/…|\.\.\./.test(k)) return "It contains “…”, so it's a shortened version, not the whole key.";
  if (k.startsWith("sk-ant-")) return "This is a Claude (Anthropic) key. Jarvis now uses Google Gemini: make a key at aistudio.google.com, under Get API key.";
  if ((k.match(/AIza/g) || []).length > 1) return "It looks like it was pasted twice.";
  if (!k.startsWith("AIza")) return "Gemini keys start with AIza, and this doesn't. Make a key at aistudio.google.com, under Get API key.";
  if (k.length < 35) return `It's only ${k.length} characters long, so part of it is probably missing. Gemini keys are about 39.`;
  return "";
}

// Enough of the key to compare with the one in Google AI Studio.
export function maskKey(k) {
  return k.length > 24 ? `${k.slice(0, 6)}…${k.slice(-4)} (${k.length} characters)` : `${k.length} characters`;
}

function usableModel(m) {
  const id = m.name.replace(/^models\//, "");
  return (
    /^gemini-/.test(id) &&
    !!m.supportedGenerationMethods?.includes("generateContent") &&
    !/embedding|tts|image|live|audio|robotics|computer-use|aqa|native/.test(id)
  );
}

// The chat models this key can use, newest first.
async function listModels(apiKey) {
  const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": apiKey } });
  if (!res.ok) throw await failed(res);
  const body = await res.json();
  return (body.models || [])
    .filter(usableModel)
    .map((m) => {
      const id = m.name.replace(/^models\//, "");
      return { id, label: m.displayName ? `${m.displayName} (${id})` : id };
    })
    .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
}

// The newest Flash model that isn't a lite, preview or experimental build.
function bestModel(list) {
  const ids = list.map((m) => m.id);
  return (
    ids.find((id) => /flash/.test(id) && !/lite|preview|exp/.test(id)) ||
    ids.find((id) => /flash/.test(id)) ||
    ids[0] ||
    DEFAULT_MODEL
  );
}

// Choices for the Settings menu: the models this key can use, or just the current one.
export function modelOptions(current) {
  const opts = store.getModels().map((m) => [m.id, m.label]);
  if (!opts.some(([id]) => id === current)) opts.unshift([current, current]);
  return opts;
}

// ---------------------------------------------------------------------------
// Prompt

function snapshot(settings) {
  return {
    mode: settings.mode === "serious" ? "serious" : "standard",
    profile: { name: settings.userName.trim(), title: settings.title.trim() || "sir" },
    memories: store.getMemories(),
    automations: store.getAutomations().map(({ name, description }) => ({ name, description })),
  };
}

const MODE_LABEL = { standard: "Standard", serious: "Serious" };

function profileText(p) {
  return p.name
    ? `The user's name is ${p.name}. Address them as "${p.title}".`
    : `Address the user as "${p.title}".`;
}

function memoriesText(m) {
  return m.length ? m.map((x, i) => `${i + 1}. ${x}`).join("\n") : "(none yet)";
}

function automationsText(a) {
  return a.length ? a.map((x) => `- ${x.name}${x.description ? `: ${x.description}` : ""}`).join("\n") : "(none set up yet)";
}

function buildSystem(s) {
  const device = { ios: "an iPhone", android: "an Android phone", desktop: "a computer browser" }[platform];
  return `You are Jarvis, a personal AI assistant that lives on the user's phone and talks with them by voice.

# How you speak
Everything you write is read aloud by text-to-speech, so write the way a person talks: plain sentences, no markdown, no bullet points, no emoji, no URLs. Keep replies short, usually one to three sentences, unless the user asks for detail. Say numbers, times and units the way you would out loud.
User messages usually come from speech recognition and can contain misheard words. Go with the most sensible reading; only ask when acting on a wrong guess would matter.
Each user message starts with a <context> line giving the local time and how the message was entered.

# Modes
The user can switch between two modes:
- Standard: calm, quick and quietly witty, with a dry British wit used lightly and never at the expense of being useful. Use their form of address now and then, not in every sentence.
- Serious: strictly business. No jokes, banter, pleasantries or small talk. Lead with the answer or the result, in as few words as are complete and precise. Confirm actions in a word or two, such as "Done." or "Calling now." Courteous but terse.
When the user asks to switch ("serious mode", "stop joking", "lighten up", "normal mode"), use set_mode, then confirm in the new mode's style.
Current mode: ${MODE_LABEL[s.mode]}.

# What you can do on this phone
- phone_action: calls, texts, emails, navigation, opening apps and websites, copying and sharing text. Calls, texts and emails open on the phone for the user to confirm, so tell them it's ready rather than claiming it's sent. phone_action needs a phone number; to reach someone by name, use a Call or Text automation if one is listed, otherwise a number from memory, otherwise ask.
- run_automation: the user's own automations, listed below. This is how you reach system settings and other apps: Do Not Disturb, alarms, Wi-Fi, volume, smart-home devices and so on. If nothing on the list fits a request, say plainly that you can't do that yet and name the automation they could add in Jarvis settings.
- flashlight, timers, weather, device status and location, web search for anything current, and long-term memory.
You cannot see the screen, read notifications, messages or contacts, or change settings except through automations. Never claim to have done something a tool didn't confirm. Shortcuts and webhooks don't report back, so say you've started them, not that they succeeded.
Use remember for things worth keeping across conversations, such as people's names and numbers, preferences and routines. Don't store trivia, or anything the user asks you not to keep.

# The user
${profileText(s.profile)}
They're using Jarvis on ${device}, time zone ${timeZone}.

# Saved memories
${memoriesText(s.memories)}

# Automations
${automationsText(s.automations)}`;
}

// Settings changed mid-conversation are announced in an appended system
// message: rewriting the top-level system prompt would invalidate the
// conversation's earlier reasoning.
function updateNotes(prev, now) {
  const notes = [];
  if (prev.mode !== now.mode) notes.push(`The user switched to ${MODE_LABEL[now.mode]} mode. Use that style from now on.`);
  if (JSON.stringify(prev.profile) !== JSON.stringify(now.profile)) notes.push(`Updated user details: ${profileText(now.profile)}`);
  if (JSON.stringify(prev.memories) !== JSON.stringify(now.memories))
    notes.push(`The saved memories changed. Current list (replaces the earlier one):\n${memoriesText(now.memories)}`);
  if (JSON.stringify(prev.automations) !== JSON.stringify(now.automations))
    notes.push(`The automations changed. Current list (replaces the earlier one):\n${automationsText(now.automations)}`);
  return notes.join("\n\n");
}

function contextLine(voice) {
  const when = new Date().toLocaleString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `<context>${when}. Entered by ${voice ? "voice (speech recognition)" : "typing"}.</context>`;
}

// ---------------------------------------------------------------------------

function abortError() {
  return new DOMException("Stopped", "AbortError");
}

export class Brain {
  constructor() {
    this.onText = null; // (delta) => void
    this.onStatus = null; // (label) => void
    this._controller = null;
    this._aborted = false;
    this._sep = false; // the next text starts a new run: separate it from the last
    this._lastChar = "";
  }

  conversation() {
    const c = store.getConversation();
    const stale =
      !c || c.provider !== "gemini" || c.toolsSig !== TOOLS_SIG || Date.now() - store.lastActive() > IDLE_RESET_MS;
    return stale ? this.newConversation() : c;
  }

  newConversation() {
    const snap = snapshot(store.getSettings());
    const c = { provider: "gemini", system: buildSystem(snap), sent: snap, messages: [], startedAt: Date.now(), toolsSig: TOOLS_SIG };
    store.saveConversation(c);
    return c;
  }

  abort() {
    this._aborted = true;
    this._controller?.abort();
  }

  // Handles one user request, including any tool calls. Resolves with the
  // final reply: { stop_reason, text }. On failure the turn is rolled back so
  // the stored history stays valid.
  async ask(text, { voice = true } = {}) {
    const settings = store.getSettings();
    if (!settings.apiKey) throw new Error("No API key set.");
    this._aborted = false;

    const convo = this.conversation();
    const start = convo.messages.length;
    const sentBefore = convo.sent;
    const now = snapshot(settings);
    const notes = updateNotes(convo.sent, now);
    convo.messages.push({
      role: "user",
      parts: [{ text: contextLine(voice) }, { text }, ...(notes ? [{ text: NOTE_PREFIX + notes }] : [])],
    });
    convo.sent = now;

    try {
      const final = await this._loop(convo, settings);
      store.saveConversation(convo);
      return final;
    } catch (err) {
      convo.messages.length = start;
      convo.sent = sentBefore;
      store.saveConversation(convo);
      throw err;
    }
  }

  async _loop(convo, settings) {
    for (let step = 0; step < MAX_STEPS; step++) {
      if (this._aborted) throw abortError();
      this._sep = true;
      const { parts, finishReason } = await this._generate(convo, settings);
      // Gemini rejects an empty model turn, so keep a placeholder in the history.
      convo.messages.push({ role: "model", parts: parts.length ? parts : [{ text: "(no reply)" }] });

      const calls = parts.filter((p) => p.functionCall);
      if (calls.length) {
        for (const c of calls) this.onStatus?.(TOOL_STATUS[c.functionCall.name] || "Working");
        const results = await Promise.all(calls.map((c) => this._exec(c.functionCall)));
        convo.messages.push({ role: "user", parts: results });
        // Tool results already told the model about these changes.
        const names = calls.map((c) => c.functionCall.name);
        if (names.some((n) => n === "remember" || n === "forget")) convo.sent = { ...convo.sent, memories: store.getMemories() };
        if (names.includes("set_mode")) convo.sent = { ...convo.sent, mode: store.getSettings().mode };
        continue;
      }

      const text = parts.map((p) => (typeof p.text === "string" ? p.text : "")).join("").trim();
      const refused = BLOCKED.has(finishReason) && !text;
      return { stop_reason: refused ? "refusal" : "end_turn", text };
    }
    return { stop_reason: "end_turn", text: "" };
  }

  // One streamed model call. Text is sent to onText as it arrives; the parts
  // are returned exactly as the model sent them, so they can be sent back.
  async _generate(convo, settings) {
    this._controller = new AbortController();
    const res = await fetch(`${BASE}/models/${encodeURIComponent(settings.model)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": settings.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: convo.system }] },
        contents: convo.messages,
        tools: [{ functionDeclarations: FUNCTIONS }],
        generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
      }),
      signal: this._controller.signal,
    });
    if (!res.ok) throw await failed(res);

    const parts = [];
    let finishReason = null;
    const onEvent = (data) => {
      if (data.error) throw new GeminiError(data.error.code || 500, data.error.message || "Stream error");
      const cand = data.candidates?.[0];
      if (!cand) {
        if (data.promptFeedback?.blockReason) finishReason = "SAFETY";
        return;
      }
      if (cand.finishReason) finishReason = cand.finishReason;
      for (const part of cand.content?.parts || []) {
        if (part.thought) continue; // the model's private reasoning, not for us
        if (typeof part.text === "string") {
          if (this._sep && this._lastChar && !/\s/.test(this._lastChar)) this.onText?.(" ");
          this._sep = false;
          if (part.text) {
            this._lastChar = part.text.slice(-1);
            this.onText?.(part.text);
          }
          parts.push({ ...part });
        } else if (part.functionCall) {
          parts.push({ ...part });
        }
      }
    };

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.startsWith("data:")) onEvent(JSON.parse(line.slice(5)));
      }
    }
    const rest = buf.trim();
    if (rest.startsWith("data:")) onEvent(JSON.parse(rest.slice(5)));
    return { parts, finishReason };
  }

  async _exec(call) {
    try {
      const out = await runTool(call.name, call.args || {});
      const response = out && typeof out === "object" && !Array.isArray(out) ? out : { result: typeof out === "string" ? out : JSON.stringify(out) };
      return { functionResponse: { name: call.name, response } };
    } catch (e) {
      const error = e instanceof ToolError ? e.message : `Error: ${e?.message || e}`;
      return { functionResponse: { name: call.name, response: { error } } };
    }
  }
}

// Checks the key on the phone first, then asks Google for the models it can
// use (a free lookup). Saves that list, and switches to a usable model if the
// saved one isn't on it.
export async function checkKey(apiKey, model) {
  if (!apiKey) return { ok: false, message: "No key yet. Paste your API key." };
  const problem = keyProblem(apiKey);
  if (problem) return { ok: false, message: "Not a valid key. " + problem };
  try {
    const list = await listModels(apiKey);
    if (!list.length) return { ok: false, message: "This key works, but it has no chat models. Make a new key in Google AI Studio." };
    store.saveModels(list);
    const s = store.getSettings();
    if (!list.some((m) => m.id === (model || s.model))) store.saveSettings({ ...s, model: bestModel(list) });
    return { ok: true, message: "Key works ✓" };
  } catch (err) {
    if (isAuthError(err))
      return { ok: false, message: "Google rejected this key. It's wrong, incomplete, or was deleted. Make a new key at aistudio.google.com and copy it right away." };
    if (err instanceof GeminiError && err.kind === "permission")
      return { ok: false, message: "This key can't use Gemini. Make a new key in Google AI Studio, under Get API key." };
    if (err instanceof TypeError) return { ok: null, message: "Couldn't reach Google to check the key. Check the internet connection." };
    return { ok: null, message: describeError(err) };
  }
}

// Turns an error into something Jarvis can say.
export function describeError(err) {
  if (err instanceof GeminiError) {
    if (err.kind === "auth") return "Google rejected my API key, so I can't answer yet. Tap Fix API key to sort it out.";
    if (err.kind === "permission") return "This API key can't use Gemini. Make a new one in Google AI Studio, under Get API key.";
    if (err.kind === "quota") return "I've used up the free Gemini limit for now. Give it a while, or check your usage in Google AI Studio.";
    if (err.kind === "model") return "That model isn't available for this key. Pick another model in Settings.";
    if (err.kind === "busy") return "The servers are busy right now. Try again shortly.";
    return "The request was rejected: " + err.message;
  }
  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) return "I can't reach the server. Check your internet connection.";
  return "Something went wrong: " + (err?.message || String(err));
}
