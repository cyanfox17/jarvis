// What each control is called, per device. Lessons, prompts and the controls page all read this.
export const LABELS = {
  keys: { move: ['W', 'A', 'S', 'D'], jump: ['Space'], hook: ['Left click'], reel: ['Shift'], pay: ['Z'], act: ['F'], pitch: ['W', 'S'], roll: ['A', 'D'], rudder: ['Q', 'E'], throttle: ['Shift'], throttleDown: ['Z'], camera: ['C'], flaps: ['V'], gear: ['G'], brake: ['Space'], flare: ['X'], drop: ['Space'], look: ['Mouse'], pause: ['Esc'], restart: ['R'] },
  pad: { move: ['Left stick'], jump: ['A'], hook: ['RT'], reel: ['LT'], pay: ['LB'], act: ['X'], pitch: ['Left stick'], roll: ['Left stick'], rudder: ['LB', 'RB'], throttle: ['RT'], throttleDown: ['LT'], camera: ['Y'], flaps: ['D-pad up'], gear: ['D-pad down'], brake: ['A'], flare: ['B'], drop: ['A'], look: ['Right stick'], pause: ['Start'], restart: ['Back'] },
  touch: { move: ['Left thumb'], jump: ['Jump'], hook: ['Hook'], reel: ['Reel'], pay: ['Let out'], act: ['Hit'], pitch: ['Left thumb'], roll: ['Left thumb'], rudder: ['Left thumb'], throttle: ['Power slider'], throttleDown: ['Power slider'], camera: ['View'], flaps: ['Flaps'], gear: ['Wheels'], brake: ['Brake'], flare: ['Flare'], drop: ['Drop'], look: ['Drag anywhere'], pause: ['Pause'], restart: ['Pause'] },
};
export const label = (device, action) => LABELS[device]?.[action] || LABELS.keys[action] || [];

/** The controls page: groups of [words, actions, what the buttons say on a touch screen if that depends]. */
export const GUIDE = [
  ['On foot', [['Move', ['move']], ['Look', ['look']], ['Jump, and climb ledges', ['jump']], ['Hit, open hatches', ['act'], ['Hit', 'Open']]]],
  ['On the line', [['Fire the hook, or let go', ['hook'], ['Hook', 'Let go']], ['Reel in and climb', ['reel']], ['Let out line', ['pay']], ['Push the swing', ['move']], ['Leap off', ['jump'], ['Leap']]]],
  ['Falling', [['Wingsuit, or fold it', ['jump'], ['Wings', 'Fold']], ['Dive and flare', ['move']], ['Parachute', ['act'], ['Chute']]]],
  ['Flying', [['Nose and bank', ['move']], ['More power', ['throttle']], ['Less power', ['throttleDown']], ['Rudder', ['rudder']], ['Flaps', ['flaps']], ['Wheels', ['gear']], ['Brake, on the ground', ['brake']], ['Cockpit view', ['camera']], ['Flares', ['flare']], ['Drop cargo', ['drop']]]],
];
