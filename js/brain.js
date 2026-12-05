// Jarvis's brain: talks to Claude, runs tools, keeps the conversation.

import Anthropic from "../vendor/anthropic.js";
import { store } from "./store.js";
import { TOOLS, runTool, ToolError, platform, timeZone } from "./tools.js";

export const MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (smartest)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (faster, cheaper)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fastest, cheapest)" },
];

// Models that support server-side refusal fallbacks.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);

const MAX_STEPS = 12; // model calls per user request (tool loops)
const IDLE_RESET_MS = 3 * 60 * 60 * 1000; // start a new conversation after 3 hours idle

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
// Echoing responses back. After a mid-output refusal fallback, blocks before
// the last `fallback` marker must be trimmed to text, paired server-tool
// blocks and the marker itself.

function fallbackBoundary(content) {
  return content.map((b) => b.type).lastIndexOf("fallback");
}

function echoable(content) {
  const boundary = fallbackBoundary(content);
  if (boundary < 0) return content;
  const resultIds = new Set(content.filter((b) => b.type.endsWith("_tool_result")).map((b) => b.tool_use_id));
  return content.filter((b, i) => {
    if (i >= boundary) return true;
    if (b.type === "text" || b.type.endsWith("_tool_result")) return true;
    if (b.type === "server_tool_use") return resultIds.has(b.id);
    return false;
  });
}

function toolUses(content) {
  const boundary = fallbackBoundary(content);
  return content.filter((b, i) => i > boundary && b.type === "tool_use");
}

function stripThinking(messages) {
  return messages.map((m) =>
    m.role === "assistant" && Array.isArray(m.content)
      ? { ...m, content: m.content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking") }
      : m
  );
}

// ---------------------------------------------------------------------------

export class Brain {
  constructor() {
    this.onText = null; // (delta) => void
    this.onStatus = null; // (label) => void
    this._client = null;
    this._key = null;
    this._stream = null;
    this._aborted = false;
  }

  client(apiKey) {
    if (!this._client || this._key !== apiKey) {
      this._client = newClient(apiKey);
      this._key = apiKey;
    }
    return this._client;
  }

  conversation() {
    const c = store.getConversation();
    const stale = !c || c.toolsSig !== TOOLS_SIG || Date.now() - store.lastActive() > IDLE_RESET_MS;
    return stale ? this.newConversation() : c;
  }

  newConversation() {
    const snap = snapshot(store.getSettings());
    const c = { system: buildSystem(snap), sent: snap, messages: [], startedAt: Date.now(), toolsSig: TOOLS_SIG };
    store.saveConversation(c);
    return c;
  }

  abort() {
    this._aborted = true;
    this._stream?.abort();
  }

  // Handles one user request, including any tool calls. Resolves with the
  // final API message. On failure the turn is rolled back so the stored
  // history stays valid.
  async ask(text, { voice = true } = {}) {
    const settings = store.getSettings();
    if (!settings.apiKey) throw new Error("No API key set.");
    this._aborted = false;

    let convo = this.conversation();
    for (let attempt = 0; ; attempt++) {
      const start = convo.messages.length;
      const sentBefore = convo.sent;
      convo.messages.push({
        role: "user",
        content: [
          { type: "text", text: contextLine(voice) },
          { type: "text", text },
        ],
      });
      const now = snapshot(settings);
      const notes = updateNotes(convo.sent, now);
      if (notes) convo.messages.push({ role: "system", content: notes });
      convo.sent = now;

      try {
        const final = await this._loop(convo, settings);
        store.saveConversation(convo);
        return final;
      } catch (err) {
        convo.messages.length = start;
        convo.sent = sentBefore;
        store.saveConversation(convo);
        if (attempt > 0 || this._aborted || !(err instanceof Anthropic.BadRequestError)) throw err;
        const msg = String(err.message);
        if (/signature|different conversation/i.test(msg)) {
          // Earlier reasoning no longer matches the history: drop it and retry.
          convo.messages = stripThinking(convo.messages);
        } else if (/messages|role|tool_use|tool_result|system/i.test(msg)) {
          // The stored history is unusable: start over with just this request.
          convo = this.newConversation();
        } else {
          throw err;
        }
      }
    }
  }

  _params(convo, settings) {
    const p = {
      model: settings.model,
      max_tokens: 16000,
      system: convo.system,
      tools: TOOLS,
      messages: convo.messages,
      thinking: { type: "adaptive" },
      output_config: { effort: settings.effort },
      cache_control: { type: "ephemeral" },
    };
    if (FALLBACK_MODELS.has(settings.model)) {
      // If the model declines, the API re-runs the request on a fallback model.
      p.betas = ["server-side-fallback-2026-07-01"];
      p.fallbacks = "default";
    }
    return p;
  }

  async _loop(convo, settings) {
    const client = this.client(settings.apiKey);
    let last = null;
    let lastChar = "";
    for (let step = 0; step < MAX_STEPS; step++) {
      if (this._aborted) throw new Anthropic.APIUserAbortError();
      const stream = client.beta.messages.stream(this._params(convo, settings));
      this._stream = stream;
      let first = true;
      stream.on("text", (delta) => {
        if (first && lastChar && !/\s/.test(lastChar)) this.onText?.(" ");
        first = false;
        lastChar = delta.slice(-1) || lastChar;
        this.onText?.(delta);
      });
      stream.on("streamEvent", (ev) => {
        if (ev.type !== "content_block_start") return;
        const b = ev.content_block;
        if (b.type === "server_tool_use" && b.name === "web_search") this.onStatus?.("Searching the web");
        else if (b.type === "tool_use") this.onStatus?.(TOOL_STATUS[b.name] || "Working");
      });
      const msg = await stream.finalMessage();
      this._stream = null;
      last = msg;
      convo.messages.push({ role: "assistant", content: echoable(msg.content) });

      if (msg.stop_reason === "tool_use") {
        const uses = toolUses(msg.content);
        const results = await Promise.all(uses.map((u) => this._exec(u)));
        convo.messages.push({ role: "user", content: results });
        // Tool results already told the model about these changes.
        if (uses.some((u) => u.name === "remember" || u.name === "forget")) {
          convo.sent = { ...convo.sent, memories: store.getMemories() };
        }
        if (uses.some((u) => u.name === "set_mode")) {
          convo.sent = { ...convo.sent, mode: store.getSettings().mode };
        }
        continue;
      }
      if (msg.stop_reason === "pause_turn") continue; // server tool still working
      return msg;
    }
    return last;
  }

  async _exec(use) {
    try {
      const content = await runTool(use.name, use.input);
      return { type: "tool_result", tool_use_id: use.id, content };
    } catch (e) {
      const content = e instanceof ToolError ? e.message : `Error: ${e?.message || e}`;
      return { type: "tool_result", tool_use_id: use.id, content, is_error: true };
    }
  }
}

export function isAbort(err) {
  return err instanceof Anthropic.APIUserAbortError || err?.name === "AbortError";
}

// Turns an error into something Jarvis can say.
// Anthropic's API keys go in the x-api-key header. The SDK would send them as
// "Authorization: Bearer" instead, which the API doesn't accept for these keys.
export function newClient(apiKey, extra = {}) {
  return new Anthropic({
    apiKey: null,
    defaultHeaders: { "x-api-key": apiKey },
    dangerouslyAllowBrowser: true,
    ...extra,
  });
}

export const isAuthError = (err) => err instanceof Anthropic.AuthenticationError;

// Common copy-and-paste mistakes, spotted without asking the server.
export function keyProblem(k) {
  if (!k) return "No key is saved.";
  if (/[^\x21-\x7e]/.test(k)) return "It has a character that isn't allowed in a key, such as a curly quote, an ellipsis or a non-breaking space. Copy the key again.";
  if (/\s/.test(k)) return "It has spaces or line breaks in it.";
  if ((k.match(/sk-ant-/g) || []).length > 1) return "It looks like it was pasted twice.";
  if (/…|\.\.\./.test(k)) return "It contains “…”, so it's the shortened version from the key list, not the whole key.";
  if (k.startsWith("sk-ant-admin")) return "This is an Admin key. Jarvis needs an ordinary API key.";
  if (k.startsWith("sk-ant-oat")) return "This is a Claude Code sign-in token, not an API key.";
  if (!k.startsWith("sk-ant-")) return "It doesn't start with sk-ant-, so it isn't an Anthropic API key.";
  if (k.length < 80) return `It's only ${k.length} characters long, so part of it is probably missing. A whole key is over 100.`;
  return "";
}

// Enough of the key to compare with the list at platform.claude.com.
export function maskKey(k) {
  return k.length > 24 ? `${k.slice(0, 14)}…${k.slice(-4)} (${k.length} characters)` : `${k.length} characters`;
}

// Asks Anthropic whether the key works and can use the model. It only looks
// the model up, so it costs nothing.
export async function checkKey(apiKey, model) {
  if (!apiKey) return { ok: false, message: "No key yet. Paste your API key." };
  // Catch local problems first: a key with odd characters can't even be sent.
  const problem = keyProblem(apiKey);
  if (problem) return { ok: false, message: "Not a valid key. " + problem };
  try {
    const client = newClient(apiKey, { maxRetries: 0, timeout: 15000 });
    await client.models.retrieve(model);
    return { ok: true, message: "Key works ✓" };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError)
      return {
        ok: false,
        message:
          "Anthropic rejected this key. " +
          (problem || "It's wrong, incomplete, or was deleted. Make a new key at platform.claude.com and tap Copy as soon as it appears."),
      };
    if (err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.NotFoundError)
      return { ok: false, keyOk: true, message: "The key works, but it can't use this model. Pick another model in Settings." };
    if (err instanceof Anthropic.APIConnectionError)
      return { ok: null, message: "Couldn't reach Anthropic to check the key. Check the internet connection." };
    return { ok: null, message: describeError(err) };
  }
}

export function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "Anthropic rejected my API key, so I can't answer yet. Tap Fix API key to sort it out.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use that model. Try another model in settings.";
  if (err instanceof Anthropic.RateLimitError) return "I'm being rate limited. Give it a moment and try again.";
  if (err instanceof Anthropic.APIConnectionError) return "I can't reach the server. Check your internet connection.";
  if (err instanceof Anthropic.BadRequestError) {
    const m = String(err.message);
    if (/credit balance/i.test(m)) return "The API account is out of credit. Top it up in the Claude Console.";
    return "The request was rejected: " + (err.error?.error?.message || m);
  }
  if (err instanceof Anthropic.APIError) {
    if (err.status === 529 || err.status === 503) return "The servers are busy right now. Try again shortly.";
    return `Something went wrong on the server (${err.status ?? "unknown error"}).`;
  }
  return "Something went wrong: " + (err?.message || String(err));
}
