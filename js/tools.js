// The tools Jarvis can use to act on the phone.
//
// A web app can't reach into other apps or system settings directly, so phone
// control works through three channels:
//   1. Deep links: calls, texts, email, navigation and opening apps.
//   2. Browser APIs: flashlight (Android), location, battery, vibration, timers.
//   3. The user's own automations: iOS Shortcuts, or webhooks for MacroDroid,
//      Tasker, Home Assistant and similar. These reach everything else
//      (Do Not Disturb, alarms, Wi-Fi, volume, smart home...).

import { store } from "./store.js";
import { shortcutLink } from "./shortcuts.js";

export const platform = (() => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "desktop";
})();

export const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

// Filled in by app.js so tools can show buttons, change mode, ring timers, etc.
export const toolHooks = {
  settings: () => store.getSettings(),
  addAction: () => {},
  addNote: () => {},
  queueOpen: () => {},
  setMode: () => {},
  onTimerDone: () => {},
  onTimersChanged: () => {},
};

export class ToolError extends Error {}

// ---------------------------------------------------------------------------
// Tool definitions sent to the model. Keep this array stable: a conversation's
// tool set must not change while it runs (see brain.js).

const str = (description) => ({ type: "string", description });

function tool(name, description, properties) {
  return {
    name,
    description,
    input_schema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
    eager_input_streaming: true,
  };
}

const PHONE_ACTIONS = ["call", "text", "email", "navigate", "open_url", "open_app", "copy", "share"];

export const TOOLS = [
  tool(
    "phone_action",
    "Act on the phone by handing off to another app: place a call, start a text message or email, start navigation, open a website or an app (optionally searching or playing something in it), copy text, or share text. Calls, texts and emails open ready to go and the user confirms them on the phone. You can't read the phone's contacts: if the user names a person, use a number from memory or ask for it.",
    {
      action: { type: "string", enum: PHONE_ACTIONS },
      target: str(
        "call/text: phone number. email: email address. navigate: destination address or place. open_url: full https URL. open_app: app name such as Spotify, YouTube, WhatsApp, Maps. copy/share: empty string."
      ),
      text: str(
        "text/email: the message body. open_app: optional search or thing to play, e.g. 'lofi beats'. copy/share: the text. Otherwise empty string."
      ),
    }
  ),
  tool(
    "run_automation",
    "Run one of the user's phone automations by name, as listed in the system prompt. This is how you control system settings and other apps beyond phone_action: Do Not Disturb, alarms, Wi-Fi, Bluetooth, volume, smart-home devices, and whatever else the user has set up.",
    {
      name: str("The automation's name exactly as listed."),
      input: str("Text passed to the automation, e.g. 'on', 'off' or '7:30 AM'. Empty string if none."),
    }
  ),
  tool("flashlight", "Turn the phone's flashlight on or off.", { on: { type: "boolean" } }),
  tool(
    "timer",
    "Set, list or cancel countdown timers kept by Jarvis itself. They ring only while Jarvis stays open and on screen, so if a timer or alarm automation is listed, prefer that.",
    {
      action: { type: "string", enum: ["set", "list", "cancel_all"] },
      seconds: { type: "integer", description: "Duration in seconds for set; 0 otherwise." },
      label: str("Short name for the timer, e.g. 'pasta'. Empty string if none."),
    }
  ),
  tool(
    "get_weather",
    "Current weather and a 3-day forecast. Uses the phone's location when place is empty.",
    { place: str("City or place name, or empty string for the user's current location.") }
  ),
  tool(
    "device_status",
    "Phone status: battery, network, local time, whether Jarvis is installed to the home screen, and optionally GPS coordinates.",
    { include_location: { type: "boolean" } }
  ),
  tool(
    "remember",
    "Save a fact to long-term memory so it's available in future conversations: names, phone numbers, preferences, routines.",
    { fact: str("One self-contained fact, e.g. 'Mom's number is +1 555 123 4567'.") }
  ),
  tool("forget", "Delete a saved memory by its number in the memory list.", { number: { type: "integer" } }),
  tool(
    "set_mode",
    "Switch Jarvis's mode. standard: normal personality with light humor. serious: strictly business, no jokes, as few words as possible.",
    { mode: { type: "string", enum: ["standard", "serious"] } }
  ),
  {
    type: "web_search_20260318",
    name: "web_search",
    max_uses: 3,
    user_location: { type: "approximate", timezone: timeZone },
  },
];

// ---------------------------------------------------------------------------
// Input checking. Tool inputs stream in eagerly, so the API doesn't validate
// them for us: check every field before acting on it.

function check(input, spec) {
  const out = {};
  for (const [key, type] of Object.entries(spec)) {
    let v = input?.[key];
    if (type === "string?") {
      if (v == null) v = "";
      if (typeof v !== "string") throw new ToolError(`"${key}" must be a string.`);
      v = v.trim();
    } else if (Array.isArray(type)) {
      if (!type.includes(v)) throw new ToolError(`"${key}" must be one of: ${type.join(", ")}.`);
    } else if (type === "integer") {
      if (!Number.isInteger(v)) throw new ToolError(`"${key}" must be a whole number.`);
    } else if (typeof v !== type) {
      throw new ToolError(`"${key}" is missing or not a ${type}.`);
    }
    out[key] = v;
  }
  return out;
}

export async function runTool(name, input) {
  const fn = EXECUTORS[name];
  if (!fn) throw new ToolError(`Unknown tool: ${name}`);
  const result = await fn(input ?? {});
  return typeof result === "string" ? result : JSON.stringify(result);
}

// ---------------------------------------------------------------------------
// Opening links. Every hand-off gets an on-screen button, because phones only
// reliably open another app from a tap. With "Open actions automatically" on,
// the app also opens it by itself once Jarvis has finished replying: leaving
// mid-reply would cut off the speech and the request still in flight.

export function tryOpen(href) {
  try {
    if (/^https?:/i.test(href)) window.open(href, "_blank", "noopener");
    else window.location.href = href;
    return true;
  } catch {
    return false;
  }
}

function handOff(href, label, what) {
  toolHooks.addAction({ label, href });
  const auto = toolHooks.settings().autoOpen;
  if (auto) toolHooks.queueOpen(href);
  return `${what} A button labelled "${label}" is on screen${
    auto ? " and the phone will open it as soon as you finish speaking" : "; the user taps it to go ahead"
  }.`;
}

function phoneNumber(target) {
  const n = target.replace(/[^\d+*#]/g, "");
  if (n.replace(/\D/g, "").length < 3) {
    throw new ToolError(
      `"${target}" isn't a phone number, and phone_action can't look up contacts. Use the Call or Text automation if one is listed (it finds contacts by name), check memory for their number, or ask the user for it and offer to remember it.`
    );
  }
  return n;
}

const enc = encodeURIComponent;

// App name -> link. `ios` is used on iPhone when given, `any` everywhere else.
const APPS = [
  { names: ["spotify"], any: (q) => (q ? `spotify:search:${enc(q)}` : "spotify:") },
  {
    names: ["youtube"],
    ios: (q) => (q ? `youtube://results?search_query=${enc(q)}` : "youtube://"),
    any: (q) => `https://www.youtube.com/${q ? "results?search_query=" + enc(q) : ""}`,
  },
  { names: ["youtube music"], any: (q) => `https://music.youtube.com/${q ? "search?q=" + enc(q) : ""}` },
  {
    names: ["apple music", "music"],
    ios: (q) => (q ? `music://music.apple.com/search?term=${enc(q)}` : "music://"),
    any: (q) => `https://music.apple.com/${q ? "search?term=" + enc(q) : ""}`,
  },
  { names: ["whatsapp"], any: (q) => (q ? `whatsapp://send?text=${enc(q)}` : "whatsapp://") },
  { names: ["telegram"], any: () => "tg://" },
  { names: ["instagram"], any: () => "instagram://app" },
  { names: ["facebook"], any: () => "fb://" },
  { names: ["messenger"], any: () => "fb-messenger://" },
  { names: ["snapchat"], any: () => "snapchat://" },
  { names: ["x", "twitter"], any: () => "twitter://" },
  { names: ["linkedin"], any: () => "linkedin://" },
  { names: ["tiktok"], any: () => "https://www.tiktok.com/" },
  { names: ["netflix"], ios: () => "nflx://", any: () => "https://www.netflix.com/" },
  { names: ["uber"], any: () => "uber://" },
  { names: ["waze"], any: (q) => `https://waze.com/ul${q ? "?q=" + enc(q) + "&navigate=yes" : ""}` },
  {
    names: ["maps", "apple maps"],
    ios: (q) => `maps://${q ? "?q=" + enc(q) : ""}`,
    any: (q) => `https://www.google.com/maps/${q ? "search/?api=1&query=" + enc(q) : ""}`,
  },
  {
    names: ["google maps"],
    ios: (q) => `comgooglemaps://${q ? "?q=" + enc(q) : ""}`,
    any: (q) => `https://www.google.com/maps/${q ? "search/?api=1&query=" + enc(q) : ""}`,
  },
  { names: ["gmail"], ios: () => "googlegmail://", any: () => "https://mail.google.com/" },
  { names: ["mail", "email"], any: () => "mailto:" },
  { names: ["messages", "sms"], any: () => "sms:" },
  { names: ["calendar"], ios: () => "calshow://", any: () => "https://calendar.google.com/" },
  { names: ["notes"], ios: () => "mobilenotes://" },
  { names: ["photos"], ios: () => "photos-redirect://", any: () => "https://photos.google.com/" },
  { names: ["shortcuts"], ios: () => "shortcuts://" },
  { names: ["google", "chrome", "browser"], any: (q) => `https://www.google.com/${q ? "search?q=" + enc(q) : ""}` },
  { names: ["amazon"], any: (q) => `https://www.amazon.com/${q ? "s?k=" + enc(q) : ""}` },
];

function appLink(name, query) {
  const key = name.toLowerCase().replace(/\b(app|the)\b/g, "").trim();
  const app = APPS.find((a) => a.names.includes(key)) || APPS.find((a) => a.names.some((n) => key.includes(n)));
  if (!app) {
    const known = APPS.map((a) => a.names[0]).join(", ");
    throw new ToolError(
      `Jarvis doesn't have a link for "${name}". Known apps: ${known}. Any app can be opened through an automation (iPhone Shortcuts "Open App", or MacroDroid "Launch application").`
    );
  }
  const build = (platform === "ios" && app.ios) || app.any;
  if (!build) throw new ToolError(`Opening ${name} isn't supported on this phone.`);
  return build(query);
}

// ---------------------------------------------------------------------------
// Flashlight (torch) through the camera. Works in Chrome on Android; iPhones
// don't expose it to web apps, so we fall back to an automation if one exists.

let torchStream = null;

function torchAutomation() {
  return store.getAutomations().find((a) => /flash|torch/i.test(a.name));
}

async function setTorch(on) {
  if (!on) {
    if (torchStream) {
      torchStream.getTracks().forEach((t) => t.stop());
      torchStream = null;
      return "Flashlight off.";
    }
    const auto = torchAutomation();
    if (auto) return runAutomation(auto, "off");
    return "The flashlight wasn't turned on by Jarvis, so there's nothing to turn off from here.";
  }
  if (torchStream) return "The flashlight is already on.";
  let reason = "";
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera access in this browser");
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities?.() ?? {};
    if (!caps.torch) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error("this browser doesn't let web apps control the flashlight");
    }
    await track.applyConstraints({ advanced: [{ torch: true }] });
    torchStream = stream;
    return "Flashlight on.";
  } catch (e) {
    reason = e?.name === "NotAllowedError" ? "camera permission was denied" : e.message;
  }
  const auto = torchAutomation();
  if (auto) return runAutomation(auto, "on");
  throw new ToolError(
    `Couldn't turn on the flashlight: ${reason}.` +
      (platform === "ios"
        ? " On iPhone, the user can add a Shortcut with the 'Set Flashlight' action and register it in Jarvis Settings > Phone control as an automation named 'Flashlight'."
        : "")
  );
}

// ---------------------------------------------------------------------------
// Automations

async function runAutomation(a, input) {
  if (a.type === "shortcut") {
    const href = shortcutLink(a.target || a.name, input);
    return handOff(
      href,
      `Run "${a.name}"`,
      `Shortcut "${a.target || a.name}" is ready to run in the Shortcuts app (it doesn't report back whether it worked).`
    );
  }
  const url = (a.target || "").includes("{input}")
    ? a.target.replaceAll("{input}", enc(input))
    : input
      ? a.target + (a.target.includes("?") ? "&" : "?") + "input=" + enc(input)
      : a.target;
  if (!/^[a-z][\w+.-]*:/i.test(url || "")) throw new ToolError(`Automation "${a.name}" has no valid URL. The user can fix it in Settings.`);
  if (a.type === "link") return handOff(url, a.name, `Automation "${a.name}" opened.`);
  try {
    // no-cors: automation apps rarely send CORS headers. The request still
    // arrives; we just can't read the reply.
    await fetch(a.type === "webhook_post" ? a.target.replaceAll("{input}", enc(input)) : url, {
      method: a.type === "webhook_post" ? "POST" : "GET",
      mode: "no-cors",
      ...(a.type === "webhook_post"
        ? { body: JSON.stringify({ input }), headers: { "Content-Type": "text/plain" } }
        : {}),
    });
  } catch (e) {
    throw new ToolError(`Couldn't reach the "${a.name}" webhook (${e.message}). The phone may be offline.`);
  }
  return `Automation "${a.name}" triggered. The automation app runs it; no confirmation comes back.`;
}

// ---------------------------------------------------------------------------
// Timers

const timers = new Map();
let nextTimerId = 1;
let tickHandle = null;

export function listTimers() {
  return [...timers.values()].map((t) => ({ ...t, remaining: Math.max(0, t.due - Date.now()) }));
}

function tick() {
  const now = Date.now();
  for (const [id, t] of timers) {
    if (now >= t.due) {
      timers.delete(id);
      toolHooks.onTimerDone(t.label);
    }
  }
  toolHooks.onTimersChanged(listTimers());
  if (timers.size === 0 && tickHandle) {
    clearInterval(tickHandle);
    tickHandle = null;
  }
}
document.addEventListener("visibilitychange", () => !document.hidden && timers.size && tick());

export function fmtDuration(ms) {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Location and weather (Open-Meteo: free, no key).

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new ToolError("Location isn't available in this browser."));
    navigator.geolocation.getCurrentPosition(resolve, (e) => {
      reject(
        new ToolError(
          e.code === 1 ? "Location permission is off for Jarvis. The user can allow it in the browser or phone settings." : "Couldn't get a location fix."
        )
      );
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 120000 });
  });
}

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new ToolError(`Weather service error ${r.status}.`);
  return r.json();
}

const WMO = {
  0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "heavy freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers",
  82: "violent showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm",
  96: "thunderstorm with hail", 99: "severe thunderstorm with hail",
};

const imperial = /-(US|LR|MM)$/i.test(navigator.language || "");

async function weather(place) {
  let lat, lon, name;
  if (place) {
    const tries = [place, place.split(",")[0].trim()];
    let g = null;
    for (const q of tries) {
      const r = await fetchJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${enc(q)}&count=1&language=en&format=json`);
      g = r.results?.[0];
      if (g) break;
    }
    if (!g) throw new ToolError(`Couldn't find a place called "${place}".`);
    ({ latitude: lat, longitude: lon } = g);
    name = [g.name, g.admin1, g.country].filter(Boolean).join(", ");
  } else {
    const pos = await getPosition();
    lat = pos.coords.latitude;
    lon = pos.coords.longitude;
    name = "the user's current location";
  }
  const u = imperial ? "&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch" : "";
  const w = await fetchJSON(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      "&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset" +
      `&timezone=auto&forecast_days=3${u}`
  );
  const c = w.current;
  return {
    place: name,
    units: { temperature: imperial ? "°F" : "°C", wind: imperial ? "mph" : "km/h" },
    now: {
      conditions: WMO[c.weather_code] ?? "unknown",
      temperature: c.temperature_2m,
      feels_like: c.apparent_temperature,
      humidity_percent: c.relative_humidity_2m,
      wind: c.wind_speed_10m,
      precipitation: c.precipitation,
    },
    days: w.daily.time.map((day, i) => ({
      date: day,
      conditions: WMO[w.daily.weather_code[i]] ?? "unknown",
      high: w.daily.temperature_2m_max[i],
      low: w.daily.temperature_2m_min[i],
      chance_of_rain_percent: w.daily.precipitation_probability_max[i],
      sunrise: w.daily.sunrise[i]?.slice(11),
      sunset: w.daily.sunset[i]?.slice(11),
    })),
  };
}

// ---------------------------------------------------------------------------
// Executors

const EXECUTORS = {
  async phone_action(input) {
    const { action, target, text } = check(input, { action: PHONE_ACTIONS, target: "string?", text: "string?" });
    switch (action) {
      case "call": {
        const n = phoneNumber(target);
        return handOff(`tel:${n}`, `Call ${target}`, `Call to ${target} prepared.`);
      }
      case "text": {
        const n = phoneNumber(target);
        const body = text ? `${platform === "ios" ? "&" : "?"}body=${enc(text)}` : "";
        return handOff(`sms:${n}${body}`, `Message ${target}`, `Text message to ${target} prepared${text ? " with the body filled in" : ""}.`);
      }
      case "email": {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) throw new ToolError(`"${target}" isn't an email address.`);
        return handOff(`mailto:${target}${text ? "?body=" + enc(text) : ""}`, `Email ${target}`, `Email to ${target} prepared.`);
      }
      case "navigate": {
        if (!target) throw new ToolError("No destination given.");
        const href =
          platform === "ios"
            ? `maps://?daddr=${enc(target)}`
            : `https://www.google.com/maps/dir/?api=1&destination=${enc(target)}&dir_action=navigate`;
        return handOff(href, `Navigate to ${target}`, `Directions to ${target} ready.`);
      }
      case "open_url": {
        let url;
        try {
          url = new URL(target);
        } catch {
          throw new ToolError(`"${target}" isn't a valid URL.`);
        }
        if (!/^https?:$/.test(url.protocol)) throw new ToolError("Only http and https links can be opened.");
        return handOff(url.href, `Open ${url.hostname}`, `${url.hostname} ready.`);
      }
      case "open_app": {
        if (!target) throw new ToolError("No app name given.");
        const href = appLink(target, text);
        const label = `Open ${target}${text ? `: ${text}` : ""}`;
        return handOff(href, label, `${target} launch requested.`);
      }
      case "copy": {
        if (!text) throw new ToolError("Nothing to copy.");
        toolHooks.addAction({ label: "Copy text", onClick: () => navigator.clipboard?.writeText(text) });
        try {
          await navigator.clipboard.writeText(text);
          return "Copied to the clipboard.";
        } catch {
          return 'A "Copy text" button is on screen; the user taps it to copy.';
        }
      }
      case "share": {
        if (!text) throw new ToolError("Nothing to share.");
        if (!navigator.share) {
          toolHooks.addAction({ label: "Copy text", onClick: () => navigator.clipboard?.writeText(text) });
          return 'This browser can\'t open the share sheet, so a "Copy text" button is on screen instead.';
        }
        toolHooks.addAction({ label: "Share", onClick: () => navigator.share({ text }).catch(() => {}) });
        return 'A "Share" button is on screen; the user taps it to pick where to send it.';
      }
    }
  },

  async run_automation(input) {
    const { name, input: arg } = check(input, { name: "string", input: "string?" });
    const list = store.getAutomations();
    const key = name.trim().toLowerCase();
    const a =
      list.find((x) => x.name.trim().toLowerCase() === key) ||
      list.find((x) => x.name.toLowerCase().includes(key) || key.includes(x.name.toLowerCase()));
    if (!a) {
      throw new ToolError(
        `No automation named "${name}". Available: ${list.map((x) => x.name).join(", ") || "none yet"}.`
      );
    }
    return runAutomation(a, arg);
  },

  async flashlight(input) {
    const { on } = check(input, { on: "boolean" });
    return setTorch(on);
  },

  async timer(input) {
    const { action, seconds, label } = check(input, {
      action: ["set", "list", "cancel_all"],
      seconds: "integer",
      label: "string?",
    });
    if (action === "set") {
      if (seconds < 1 || seconds > 86400) throw new ToolError("Timers can run from 1 second to 24 hours.");
      const id = nextTimerId++;
      timers.set(id, { id, label, due: Date.now() + seconds * 1000 });
      if (!tickHandle) tickHandle = setInterval(tick, 1000);
      toolHooks.onTimersChanged(listTimers());
      return `Timer set for ${fmtDuration(seconds * 1000)}${label ? ` (${label})` : ""}. It rings while Jarvis stays open.`;
    }
    if (action === "cancel_all") {
      const n = timers.size;
      timers.clear();
      toolHooks.onTimersChanged([]);
      return n ? `Cancelled ${n} timer${n > 1 ? "s" : ""}.` : "There were no timers running.";
    }
    const list = listTimers();
    if (!list.length) return "No timers running.";
    return list.map((t) => `${t.label || "timer"}: ${fmtDuration(t.remaining)} left`).join("; ");
  },

  async get_weather(input) {
    const { place } = check(input, { place: "string?" });
    return weather(place);
  },

  async device_status(input) {
    const { include_location } = check(input, { include_location: "boolean" });
    const info = {
      local_time: new Date().toLocaleString(),
      time_zone: timeZone,
      platform,
      installed_to_home_screen: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true,
      online: navigator.onLine,
    };
    if (navigator.connection?.effectiveType) info.network = navigator.connection.effectiveType;
    if (navigator.getBattery) {
      try {
        const b = await navigator.getBattery();
        info.battery_percent = Math.round(b.level * 100);
        info.charging = b.charging;
      } catch {}
    } else {
      info.battery = "this browser doesn't share battery level";
    }
    if (include_location) {
      try {
        const p = await getPosition();
        info.location = {
          latitude: +p.coords.latitude.toFixed(5),
          longitude: +p.coords.longitude.toFixed(5),
          accuracy_meters: Math.round(p.coords.accuracy),
        };
      } catch (e) {
        info.location_error = e.message;
      }
    }
    return info;
  },

  async remember(input) {
    const { fact } = check(input, { fact: "string?" });
    if (!fact) throw new ToolError("Nothing to remember.");
    const m = store.getMemories();
    if (m.some((x) => x.toLowerCase() === fact.toLowerCase())) return "Already in memory.";
    m.push(fact);
    store.saveMemories(m);
    return `Saved as memory #${m.length}.`;
  },

  async forget(input) {
    const { number } = check(input, { number: "integer" });
    const m = store.getMemories();
    if (number < 1 || number > m.length) throw new ToolError(`There is no memory #${number}.`);
    const [gone] = m.splice(number - 1, 1);
    store.saveMemories(m);
    const rest = m.length ? m.map((x, i) => `${i + 1}. ${x}`).join("\n") : "(empty)";
    return `Forgot: "${gone}". Memory list is now:\n${rest}`;
  },

  async set_mode(input) {
    const { mode } = check(input, { mode: ["standard", "serious"] });
    toolHooks.setMode(mode);
    return mode === "serious"
      ? "Serious mode is on. From now on: no humor, no small talk, minimal words."
      : "Standard mode is on. Normal personality resumes.";
  },
};
