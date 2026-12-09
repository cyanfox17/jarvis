# Mudra: hand-sign sorcery

A webcam spell-casting game. Your camera watches your hands, works out which sign you're making, and casts the matching spell at the shadow creatures coming through the rift.

Everything runs in your browser. Hand tracking uses Google's MediaPipe Hand Landmarker, and no video leaves your computer.

## Play it

You need [Node.js](https://nodejs.org) 18 or newer. Nothing else gets installed.

```bash
npm start
```

Then open **http://localhost:5173** in Chrome, Edge, Firefox or Safari, press **Open the camera**, and allow camera access.

Browsers only let a page use the camera on `https://` sites or on `localhost`, which is why opening `index.html` straight from disk doesn't work. Any static host with https also works, for example GitHub Pages pointed at this branch.

No webcam? Choose **Play with mouse and keys** on the first screen.

## The six basic spells

| Spell | Sign | What it does | Key |
| --- | --- | --- | --- |
| **Arcane Bolt** | Point one finger | Seeking bolts fly from your fingertip while you hold the sign | `1` (or hold the mouse button) |
| **Ember Burst** | Make a fist, then open it | Holding the fist charges a fireball; opening your hand throws it at the foe nearest your hand | `2`, then let go |
| **Rune Shield** | Open palm | A ward forms on your palm. Blocked hexes bounce back at whoever cast them | `3` |
| **Storm Chain** | Index and pinky up | Lightning jumps from your hand through up to four foes | `4` |
| **Rift Portal** | Two fingers up, then draw a circle in the air | A portal opens where you drew it and swallows every foe inside | Hold `5` and circle the mouse |
| **Chrono Stasis** | Thumbs up (hold it for half a second) | Slows every foe and hex for six seconds | `6` |

Each spell costs mana, which refills over time. The big spells also take a few seconds to recharge. The bar at the bottom of the screen lights up the spell your hand is making and shows each recharge.

## Modes

- **Begin the trial**: survive waves of void wisps, wraiths and hex-throwing hexers. Every fifth wave brings a Colossus. Kills in quick succession build a score combo.
- **Spellbook**: every sign with a drawing of the hand shape. **Practise** opens a training ground with targets, live feedback on what the camera sees, and unlimited mana. Cast a spell three times to master it.
- **Settings**: difficulty (Apprentice, Adept, Archmage), camera picture on or off, hand tracing lines, mirror view, volume and music.

Menus also work hands-free: point at a button and hold still for a second to press it.

## Tips for good tracking

- Sit about an arm's length from the camera with your hands at chest height.
- Light your hands from the front. A bright window behind you makes them hard to see.
- Make each sign clearly and hold it for a moment. The coloured lines drawn on your hand show what the camera currently reads.
- If tracking is slow, the game switches from GPU to CPU automatically when that's faster. Add `?cpu` to the address to force CPU tracking.

## How it works

| File | Role |
| --- | --- |
| `js/gestures.js` | Turns the 21 hand landmarks into a sign (open, fist, point, two fingers, horns, thumbs up), steadies it over a few frames, and detects circles traced in the air |
| `js/tracker.js` | Camera access, MediaPipe setup (GPU with CPU fallback), and tracking each hand across frames with jitter smoothing |
| `js/spells.js` | The spellbook and the caster that turns held signs into spells |
| `js/world.js` | Foes, waves, projectiles, collisions, score and the practice ground |
| `js/fx.js`, `js/audio.js` | Particles, procedural magic circles and lightning; all sound is synthesised with Web Audio, with no audio files |
| `js/ui.js`, `js/glyphs.js` | Menus, HUD, practice guide and the hand-sign drawings |

Sign recognition compares how far each fingertip reaches from the wrist with how far its knuckle sits, using MediaPipe's 3D "world" landmarks. That makes it work whichever way your hand is turned. The thresholds were tuned on real photos of hands.

Run the tests with:

```bash
npm test
```

They check the classifier against landmarks MediaPipe produced from real photos of a fist, open hands, pointing, a peace sign and a thumbs-up, as well as the pose smoothing and circle detection.
