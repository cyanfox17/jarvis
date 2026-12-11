// DOM side of the game: screens, spellbook cards, settings (including finger
// key rebinding), the HUD with its live finger panel, practice guide and banners.

import { SPELLS, SPELL, POSE_INFO } from './spells.js';
import { spellGlyph, poseGlyph } from './glyphs.js';
import { POSE, FINGER_ORDER } from './gestures.js';
import { fingerLabels } from './controls.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FINGER_NAMES = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky' };
const MENUS = ['title', 'book', 'settings', 'pause', 'over'];

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.cache = {};
    this.labels = {};
    this.slots = {};
    this.fingerEls = {};

    document.addEventListener('click', (ev) => {
      const go = ev.target.closest('[data-go]');
      if (go) handlers.go(go.dataset.go);
      const pr = ev.target.closest('[data-practice]');
      if (pr) handlers.practice(pr.dataset.practice);
      const bind = ev.target.closest('[data-bind]');
      if (bind) handlers.bindKey(Number(bind.dataset.bind));
    });
    $('#btn-pause').addEventListener('click', handlers.pause);
    $('#btn-resume').addEventListener('click', handlers.resume);
    $('#btn-quit').addEventListener('click', () => handlers.go('title'));
    $('#btn-retry').addEventListener('click', () => handlers.go('play'));
    $('#p-back').addEventListener('click', () => handlers.go('book'));
    $('#p-next').addEventListener('click', handlers.nextPractice);
    $('#btn-keys-reset').addEventListener('click', handlers.resetKeys);
    this.buildFingers();
    this.buildSpellbar();
  }

  show(name) {
    for (const s of MENUS) $(`#scr-${s}`).toggleAttribute('data-active', s === name);
    const active = $(`#scr-${name}`);
    if (active?.classList.contains('scroll')) active.scrollTop = 0;
  }

  showHud(mode) {
    $('#hud').hidden = mode !== 'game' && mode !== 'practice';
    $('#hud').dataset.mode = mode || '';
    $('#practice').hidden = mode !== 'practice';
  }

  setText(id, text) {
    if (this.cache[id] === text) return;
    this.cache[id] = text;
    $(`#${id}`).textContent = text;
  }

  // ---------------------------------------------------------------- title ---

  titleInfo({ keys, best, mastered }) {
    const L = fingerLabels(keys);
    const first = mastered === 0 ? ' New here? Learn the six signs in the spellbook first.' : '';
    const touch = matchMedia('(pointer: coarse)').matches;
    $('#title-hint').textContent = touch
      ? `Your fingers are the buttons along the bottom: touch one to raise it, and drag to aim.${first}`
      : `Your fingers are the keys ${L.thumb} · ${L.index} · ${L.middle} · ${L.ring} · ${L.pinky}. Aim with the mouse.${first}`;
    $('#title-best').textContent = best > 0 ? `Best score ${best.toLocaleString()}` : '';
  }

  // ----------------------------------------------------------- spellbook ---

  buildBook(mastery, keys) {
    const L = fingerLabels(keys);
    const done = SPELLS.filter((s) => mastery[s.id]).length;
    $('#mastery-count').textContent = `${done} of ${SPELLS.length} mastered`;
    $('#cards').innerHTML = SPELLS.map((s) => `
      <article class="card" style="--c:${s.color}">
        <div class="glyph">${spellGlyph(s)}</div>
        <h3>${esc(s.name)}</h3>
        <p class="sign">${esc(s.sign(L))}</p>
        <p class="how">${esc(s.how)}</p>
        <div class="meta"><span>${esc(s.costLabel)}</span>${s.cooldown >= 1 ? `<span>${s.cooldown}s recharge</span>` : ''}</div>
        <div class="row">
          <span class="badge ${mastery[s.id] ? '' : 'todo'}">${mastery[s.id] ? 'Mastered' : 'Not yet mastered'}</span>
          <button class="btn" type="button" data-practice="${s.id}">Practise</button>
        </div>
      </article>`).join('');
  }

  // ------------------------------------------------------------- settings ---

  bindSettings(settings, onChange) {
    const form = $('#settings-form');
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') el.checked = !!settings[el.name];
      else if (el.type === 'radio') el.checked = settings[el.name] === el.value;
      else el.value = settings[el.name];
    }
    form.addEventListener('input', (ev) => {
      const el = ev.target;
      if (!el.name) return;
      const value = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
      onChange(el.name, value);
    });
    form.addEventListener('submit', (ev) => ev.preventDefault());
  }

  /** Shows the five finger keys in the settings; `capturing` is the finger waiting for a key, or null. */
  renderKeys(keys, capturing = null) {
    this.labels = fingerLabels(keys);
    FINGER_ORDER.forEach((f, i) => {
      const btn = document.querySelector(`[data-bind="${i}"]`);
      if (!btn) return;
      const waiting = capturing === i;
      btn.classList.toggle('capturing', waiting);
      btn.innerHTML = `<span>${FINGER_NAMES[f]}</span><kbd>${waiting ? 'Press a key…' : esc(this.labels[f])}</kbd>`;
      this.fingerEls[f]?.querySelector('.fk').replaceChildren(this.labels[f]);
    });
    for (const s of SPELLS) {
      const el = this.slots[s.id];
      if (el) el.querySelector('.k').textContent = s.short(this.labels);
    }
  }

  // ------------------------------------------------------------------ HUD ---

  buildFingers() {
    $('#fingers').innerHTML = FINGER_ORDER.map((f) => `
      <div class="finger" data-f="${f}"><kbd class="fk">?</kbd><span>${FINGER_NAMES[f]}</span></div>`).join('');
    for (const f of FINGER_ORDER) this.fingerEls[f] = document.querySelector(`.finger[data-f="${f}"]`);
  }

  buildSpellbar() {
    $('#spellbar').innerHTML = SPELLS.map((s) => `
      <div class="slot" data-id="${s.id}" style="--c:${s.color}" title="${esc(s.name)}">
        ${poseGlyph(s.pose, s.color)}
        <span class="k">?</span>
        <span class="n">${esc(s.name.split(' ').pop())}</span>
      </div>`).join('');
    this.slots = Object.fromEntries([...document.querySelectorAll('.slot')].map((el) => [el.dataset.id, el]));
  }

  flashSlot(id) {
    const el = this.slots[id];
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  updateHud(world, caster, hand, now) {
    if (world.mode === 'game' || world.mode === 'over') {
      const hp = Math.max(0, world.hp) / world.maxHp;
      $('#hp-fill').style.transform = `scaleX(${hp})`;
      $('#mana-fill').style.transform = `scaleX(${world.mana / world.maxMana})`;
      this.setText('hp-num', String(Math.ceil(world.hp)));
      this.setText('mana-num', String(Math.floor(world.mana)));
      $('.meter.hp').classList.toggle('low', hp < 0.3);
      this.setText('score', world.score.toLocaleString());
      this.setText('combo', world.combo > 1 ? `Combo ×${world.multiplier.toFixed(1)}` : '');
      this.setText('wave-label', `Wave ${world.wave}`);
      const boss = world.boss;
      $('#boss').hidden = !boss;
      if (boss) $('#boss-fill').style.transform = `scaleX(${Math.max(0, boss.hp / boss.max)})`;
    }
    for (const s of SPELLS) {
      const el = this.slots[s.id];
      el.style.setProperty('--cd', caster.cooldownLeft(s.id, now).toFixed(3));
      el.classList.toggle('live', hand.pose === s.pose);
      el.classList.toggle('dim', world.mode === 'game' && world.mana < s.cost);
    }
    for (const f of FINGER_ORDER) this.fingerEls[f].classList.toggle('on', !!hand.up[f]);
    const spell = SPELLS.find((s) => s.pose === hand.pose);
    const info = POSE_INFO[hand.pose] || POSE_INFO[POSE.NONE];
    const sign = $('#sign-name');
    const label = spell ? spell.name : hand.pose === POSE.FIST && hand.grip ? 'Charging' : info.label;
    this.setText('sign-name', label);
    sign.style.setProperty('--c', spell ? spell.color : '#c9d2ff');
    sign.classList.toggle('none', !spell);
  }

  castName(id) {
    const s = SPELL[id];
    const el = $('#castname');
    el.textContent = s.name;
    el.style.setProperty('--c', s.color);
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    this.flashSlot(id);
  }

  banner(title, sub = '') {
    $('#banner-title').textContent = title;
    $('#banner-sub').textContent = sub;
    const el = $('#banner');
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  // ------------------------------------------------------------- practice ---

  practice(spell, count, goal, mastered) {
    const p = $('#practice');
    p.style.setProperty('--c', spell.color);
    $('#p-glyph').innerHTML = spellGlyph(spell);
    $('#p-name').textContent = spell.name;
    $('#p-sign').textContent = spell.sign(this.labels);
    $('#p-how').textContent = spell.how;
    this.practiceProgress(spell, count, goal, mastered);
  }

  practiceProgress(spell, count, goal, mastered) {
    const verb = spell.id === 'shield' ? 'Block hexes' : 'Cast it';
    $('#p-goal-text').textContent = mastered ? 'Mastered' : `${verb}: ${Math.min(count, goal)} of ${goal}`;
    $('#p-pips').innerHTML = Array.from({ length: goal }, (_, i) => `<i class="${i < count || mastered ? 'on' : ''}"></i>`).join('');
  }

  practiceLive(spell, hand) {
    const up = FINGER_ORDER.filter((f) => hand.up[f]).map((f) => FINGER_NAMES[f].toLowerCase());
    let html;
    if (!up.length) {
      html = '<span>All fingers down. Raise your fingers to make the sign.</span>';
    } else {
      const match = hand.pose === spell.pose;
      html = `<span class="${match ? 'ok' : ''}">Up: ${up.join(', ')}${match ? ' · that is the sign!' : ''}</span>`;
    }
    if (this.cache.live !== html) {
      this.cache.live = html;
      $('#p-live').innerHTML = html;
    }
  }

  // ------------------------------------------------------------- game over ---

  gameOver(stats, best, isNew, casts) {
    $('#over-title').textContent = isNew ? 'A new record' : 'The seal is broken';
    $('#over-sub').textContent = isNew ? 'The shadows overwhelmed you, but no sorcerer has held out longer here.' : 'The shadows overwhelmed you this time.';
    $('#st-score').textContent = stats.score.toLocaleString();
    $('#st-wave').textContent = String(stats.wave);
    $('#st-kills').textContent = String(stats.kills);
    $('#st-best').textContent = best.toLocaleString();
    $('#st-best').parentElement.classList.toggle('new', isNew);
    const list = SPELLS.filter((s) => casts[s.id]).map((s) => `${s.name} ×${casts[s.id]}`);
    $('#st-casts').textContent = list.length ? `Spells cast: ${list.join(' · ')}` : '';
  }
}
