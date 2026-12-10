// Mudra draws the arena with WebGL 2. Without it the game cannot start, so mark the page and let
// the title screen say why, instead of showing buttons that do nothing. Runs before main.js.

const probe = document.createElement('canvas');
if (!probe.getContext('webgl2')) document.documentElement.dataset.webgl = 'off';
