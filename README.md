# Mudra

A 3D spell-casting game you play with your fingers. Each finger is a key on your keyboard. Hold a finger up to make a sign, and the spell that matches that pattern fires at the shadow creatures coming through the rift. The mouse is your wand: it sets the aim, and holding its left button arms Ember Burst.

No webcam and no install. The arena is a real 3D scene, drawn with WebGL and Three.js. Three.js is vendored in `vendor/three/`, so nothing needs installing. The rest is plain HTML, CSS and JavaScript, and the sound is synthesised in the browser, so there are no audio files.

## Play it

You need [Node.js](https://nodejs.org) 18 or newer, only to run the small local server.

```bash
npm start
```

Then open **http://localhost:5173** in Chrome, Edge, Firefox or Safari. The game uses ES modules, which browsers won't load from `file://`, so open it through the server rather than double-clicking `index.html`. The 3D scene needs WebGL 2, which current versions of those browsers all have.

## Finger keys

Rest your left hand on the home row. The default keys are:

| Finger | Default key |
| --- | --- |
| Thumb | Space |
| Index | F |
| Middle | D |
| Ring | S |
| Pinky | A |

- **Hold mode** (the default): a finger is up while its key is held.
- **Toggle mode**: each press raises or lowers that finger, and it stays put.

Change the keys or the mode in **Settings**. Click a finger, then press the key you want for it. Two fingers can't share a key, so the keys swap. Your choices are saved in this browser.

The mouse moves the cursor, which is both your aim point and the position of your palm. Escape or P pauses the trial.

## The six signs

| Spell | Sign (default keys) | What it does | Mana |
| --- | --- | --- | --- |
| **Arcane Bolt** | Index up (F) | Seeking bolts fly at the foe under the cursor, or along the aim line if there is none | 4 a bolt |
| **Ember Burst** | Fist (all five fingers down), with the left mouse button held before you close your hand | Hold the fist, then open all five fingers quickly. The fireball lands on the foe under the cursor. The longer the fist, up to about a second and a quarter, the bigger the blast. A quick fist does nothing | 20 |
| **Rune Shield** | All five up (Space F D S A) | A ward forms at the cursor. Move it into the path of hexes and charging foes to bounce them back | 7 a second |
| **Storm Chain** | Index and pinky up (F + A) | Lightning leaps from the cursor to the foe under it, then on through up to three more | 24 |
| **Rift Portal** | Index and middle up (F + D), then trace a circle with the mouse | A portal opens inside the circle and swallows every foe that drifts in. Recharges for 7 seconds | 40 |
| **Chrono Stasis** | Thumb only (Space), held for half a second | Slows every foe and hex for six seconds. Recharges for 20 seconds | 50 |

Your mana refills over time. The finger panel at the bottom right shows which fingers are up and names the sign you are making. The spell bar above it lights up the spell your hand is making and shows each recharge.

## Modes

- **Begin the trial**: survive waves of void wisps, wraiths and hexers. Every fifth wave brings a Colossus. Kills in quick succession build a combo.
- **Spellbook**: every sign with its finger pattern. **Practise** opens a training ground with unlimited mana and live feedback on the sign you're making. Cast a spell three times to master it.
- **Settings**: difficulty (Apprentice, Adept, Archmage), finger keys, hold or toggle mode, volume and music.

## Tests

```bash
npm test
```

Runs the unit tests in `tests/`, which cover the sign recognition, circle detection, finger key bindings and hand geometry.

## How it works

Every foe, spell and the hand has a place on the screen and a depth. `js/scene.js` puts each one in front of a 60° camera at the spot where it lands on that same pixel, so the 3D view matches the game's aim and hit tests exactly. Foes are lit models that come toward you as they close in. Spells, the hand and the particles are glowing sprites, ribbons and points.

| File | Role |
| --- | --- |
| `js/controls.js` | Finger keys: the default bindings, hold and toggle modes, swapping keys, and the five-finger state |
| `js/gestures.js` | Maps a finger pattern to a sign (`poseFor`), and detects a circle traced in the air (`fitCircle`, `CircleDetector`) |
| `js/hand.js` | Works out your hand for each frame from the five-finger state: the palm at the cursor, each fingertip, and the aim line from the bottom centre through the palm |
| `js/spells.js` | The spellbook and the caster that turns held signs into spells, including Ember Burst charging and the rift trace |
| `js/world.js` | Foes, waves, projectiles, targeting, score and the practice ground |
| `js/ui.js`, `js/main.js` | Screens, HUD, settings, keyboard and mouse input, and the game loop |
| `js/webgl-check.js` | Checks for WebGL 2 before the game starts, and says so on the title screen when it is missing |
| `js/scene.js` | The 3D arena, drawn with Three.js: the foes, spells, hand, floor and starfield |
| `js/overlay.js` | The 2D layer on top: the title sigil, the stasis tint, health bars, warning rings, the damage vignette, floating numbers and screen flashes |
| `js/fx.js` | Glow sprites, magic circles, lightning paths, and the particle and text effects |
| `js/glyphs.js`, `js/audio.js`, `js/util.js` | Spell and sign drawings for the menus, Web Audio sound, and small helpers |
| `vendor/three/` | Three.js r160.1, unmodified, under the MIT licence (see `LICENSE` in that folder) |
