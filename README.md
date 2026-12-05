# Jarvis

A voice assistant for your phone. Tap the reactor, talk, and Jarvis answers out loud and acts on your phone. It runs on Claude.

It's a web app you install to your home screen (iPhone or Android). There's no App Store build and no server. Your API key, memories and conversation stay on the phone, and requests go straight from the phone to Anthropic.

## What it can do

- **Talk:** speech in, speech out, with replies spoken sentence by sentence as they stream. Hands-free mode keeps listening after each reply.
- **Control the phone:**
  - Calls, texts and email, opened ready to confirm.
  - Turn-by-turn navigation.
  - Open apps, or play or search in them: Spotify, YouTube, WhatsApp, Maps and more.
  - Open links, copy and share text.
  - Flashlight: built in on Android, through an automation on iPhone.
  - Timers, battery and network status, location.
  - Anything else through your own automations: Do Not Disturb, alarms, Wi-Fi, volume, smart home.
- **Know things:** web search for anything current, and weather for your location or any city.
- **Remember:** say "remember that Mom's number is …" and Jarvis keeps it across conversations. You can view and delete memories in Settings.
- **Serious mode:** no jokes, no small talk, minimum words, and the HUD turns red. Switch with the toggle at the top, in Settings, or by saying "serious mode" and "lighten up".

## Set up

1. **Host it over HTTPS.** Microphone access and installing need HTTPS. The simplest option is GitHub Pages: in the repo's Settings, open Pages, deploy from a branch, and pick this branch with `/ (root)`. Any static host works (Netlify, Cloudflare Pages, Vercel); there's no build step.
2. **Open the URL on your phone.**
   - **iPhone:** open it in Safari, tap Share, then Add to Home Screen.
   - **Android:** open it in Chrome, tap ⋮, then Install app.
3. **Add your API key.** Get an Anthropic API key at [platform.claude.com](https://platform.claude.com) under API keys and paste it when Jarvis asks. Usage is billed to that API account.
4. **Allow the microphone** the first time you tap the reactor.

## Phone control: automations

A web app can't flip system settings by itself. Automations bridge that gap: you build each one once on the phone and register it in **Settings → Phone control**. Jarvis sees each automation's name and description and runs it when you ask.

### iPhone (Shortcuts)

1. In the Shortcuts app, create a shortcut such as **Jarvis DND** with the *Set Focus* action. Use *Shortcut Input* to read what Jarvis passes, such as "on", "off" or "7:30 AM".
2. In Jarvis, add an automation with type **iPhone Shortcut**. Set the target to the shortcut's exact name and describe what it does and what input it takes.

Ideas: Set Focus (Do Not Disturb), Create Alarm, Set Flashlight, Set Volume, Wi-Fi, Bluetooth, Low Power Mode, Home app scenes, Play Playlist.

**Add starter set** in Settings creates Do Not Disturb, Alarm, Flashlight and Volume entries for you to wire up.

### Android (MacroDroid, Tasker, Home Assistant)

1. In MacroDroid, create a macro with a **Webhook (Url)** trigger and whatever actions you want (Wi-Fi, volume, Do Not Disturb, launch app…). Copy its webhook URL.
2. In Jarvis, add an automation with type **Webhook (GET)** and paste the URL. Put `{input}` where Jarvis's input should go; without it, Jarvis appends `?input=…`.

Webhooks run in the background with no tap needed, which makes Android the most hands-free setup.

### What can't be done

Phones only let apps open other apps in response to a tap. When the phone blocks an automatic hand-off, Jarvis shows a button to tap instead. Jarvis can't read your screen, notifications, messages or contacts. Timers only ring while Jarvis is open, so use an alarm automation for anything important.

## Privacy

- The API key, memories, automations and current conversation are stored in the phone's browser storage (`localStorage`). **Settings → Erase all Jarvis data** removes everything.
- Requests go from the phone to `api.anthropic.com`. Weather lookups go to Open-Meteo (no account or key). Webhooks go to the URLs you configure.
- Anyone who can unlock your phone and open the app can use your API key. Set a spending limit on the key in the Claude Console.

## How it works

| File | Purpose |
| --- | --- |
| `index.html`, `css/style.css` | The HUD: arc-reactor button, conversation log, settings sheet |
| `js/app.js` | Voice loop, UI, settings |
| `js/speech.js` | Speech recognition and sentence-by-sentence text-to-speech |
| `js/brain.js` | Claude conversation: streaming, the tool loop, modes, error recovery |
| `js/tools.js` | Phone-control tools and their definitions |
| `js/store.js` | Local storage |
| `sw.js`, `manifest.webmanifest` | Offline support and home-screen install |
| `vendor/anthropic.js` | The Anthropic TypeScript SDK, bundled for the browser |

The default model is Claude Opus 5.5 at low effort so voice replies come back quickly. Settings lets you pick Claude Sonnet 5.5 or Haiku 5.5, and a deeper response setting. Web search runs server-side. If the model declines a request, the API retries it on a fallback model automatically (Opus and Sonnet only).

Each conversation is append-only. Its system prompt is fixed when the conversation starts, and later changes are appended as system messages; this applies to mode switches, memories, automations and your name. That keeps the prompt cache warm and earlier reasoning valid. After 3 hours idle, or when you tap **+**, a new conversation starts.

### Rebuilding the SDK bundle

```sh
npm install
npm run build    # writes vendor/anthropic.js
npm run serve    # local preview at http://localhost:8080
```

On a phone, the microphone only works over HTTPS, so test on the hosted URL.
