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
3. **Add your API key.** Get an Anthropic API key at [platform.claude.com](https://platform.claude.com) under API keys and paste it when Jarvis asks. Jarvis checks it with Anthropic before saving it. Usage is billed to that API account. If the key is ever rejected, open **Settings → Check key**. It shows the start and end of the saved key and says whether it was cut off, pasted twice, or isn't an API key. **Paste key** replaces the saved key with the one on your clipboard.
4. **Allow the microphone** the first time you tap the reactor.

## Phone control: automations

A web app can't flip system settings by itself. Automations bridge that gap: you build each one once on the phone and register it in **Settings → Phone control**. Jarvis sees each automation's name and description and runs it when you ask.

### iPhone (Shortcuts)

Open **Settings → Phone control → iPhone setup guide** in Jarvis. It has step-by-step recipes; build each one once in the Shortcuts app, then tap **add to Jarvis**:

| Recipe | Say | Shortcut name |
| --- | --- | --- |
| Call by name | "Call Mom" | Jarvis Call |
| Text by name | "Text Sam I'm running late" | Jarvis Text |
| Do Not Disturb | "Turn on Do Not Disturb" | Jarvis DND |
| Flashlight | "Flashlight on" | Jarvis Flashlight |
| Alarm | "Wake me up at 6:45" | Jarvis Alarm |
| Timer (Clock app) | "Set a timer for 10 minutes" | Jarvis Timer |
| Reminder | "Remind me to buy milk" | Jarvis Reminder |
| Note | "Take a note: …" | Jarvis Note |
| Wi-Fi, Bluetooth, Low Power Mode, Dark Mode | "Turn off Wi-Fi" | Jarvis Wi-Fi, … |

Any other shortcut works too: add it as an **iPhone Shortcut** automation with its exact name and a description. Inside the shortcut, **Shortcut Input** holds what Jarvis passes, such as "on" or "7:30 AM". Jarvis opens the shortcut once it has finished talking; after it runs, tap **◀ Jarvis** at the top left to come back.

**Voice on iPhone.** Some iOS versions block voice input in apps opened from the home screen ([WebKit bug 225298](https://bugs.webkit.org/show_bug.cgi?id=225298)). Jarvis notices when that happens and switches to typing; the keyboard's microphone key still dictates. Voice works fully when Jarvis is opened in Safari.

### Say "Jarvis" to open it (iPhone, iOS 18+)

iOS 18's **Vocal Shortcuts** listens for a phrase you choose and runs a shortcut, with no "Hey Siri" needed. Jarvis uses it like this. The steps are also in the app, under **Settings → Voice → Say "Jarvis" to open it**, with a button that copies your personal link.

1. In Jarvis, copy your link. It looks like `https://you.github.io/jarvis/?k=…&q=`.
2. In Shortcuts, make a shortcut named **Jarvis** with four actions: **Dictate Text**, **URL Encode**, **Text** (paste the link, then insert **URL Encoded Text** after `q=`), and **Open URLs**.
3. In Settings, open **Accessibility → Vocal Shortcuts → Set Up Vocal Shortcuts**. Pick the **Jarvis** shortcut, type the phrase **Jarvis**, and say it three times.

Now say "Jarvis", wait for the listening screen, and say what you need. Jarvis opens in Safari with the request already sent.

- The link carries what you said in `q`. `k` is derived from your API key, so only links made on your phone run by themselves. Any other `?q=` link just fills in the text box, and nothing is sent until you tap send.
- Safari won't let a page talk until it has been tapped, so the first answer shows on screen with a **Tap to hear Jarvis** button. After that tap Jarvis speaks normally.
- It only works while the phone is unlocked. It opens Safari rather than the home-screen app, and Safari keeps a separate copy of Jarvis's settings, so enter your key there once. "Hey Siri, Jarvis" and Back Tap (Settings → Accessibility → Touch → Back Tap) can run the same shortcut.
- To just bring Jarvis on screen, make the shortcut with only **Open URLs** and the link.

### Android (MacroDroid, Tasker, Home Assistant)

1. In MacroDroid, create a macro with a **Webhook (Url)** trigger and whatever actions you want (Wi-Fi, volume, Do Not Disturb, launch app…). Copy its webhook URL.
2. In Jarvis, add an automation with type **Webhook (GET)** and paste the URL. Put `{input}` where Jarvis's input should go; without it, Jarvis appends `?input=…`.

Webhooks run in the background with no tap needed, which makes Android the most hands-free setup. **Add starter set** in Settings creates Do Not Disturb, Alarm, Volume and Wi-Fi entries for you to fill in.

### What can't be done

Phones only let apps open other apps in response to a tap, and Safari only lets a page speak after a tap. When the phone blocks an automatic hand-off, Jarvis shows a button to tap instead. Jarvis can't read your screen, notifications, messages or contacts. Timers only ring while Jarvis is open, so use an alarm automation for anything important.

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
| `js/shortcuts.js` | iPhone Shortcuts recipes shown in the setup guide |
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
