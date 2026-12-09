// DOM side of the game: screens, spellbook cards, settings, HUD, practice
// guide, banners and the hand cursor that presses buttons by dwelling.

import { SPELLS, SPELL, POSE_INFO } from './spells.js';
import { spellGlyph, poseGlyph } from './glyphs.js';
import { POSE } from './gestures.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SCREENS = ['boot', 'title', 'book', 'settings', 'pause', 'over'];
const DWELL_TIME = 1.0;

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.cache = {};
    this.dwellEl = null;
    this.dwellP = 0;
    this.dwellLock = 0;

    document.addEventListener('click', (ev) => {
      const go = ev.target.closest('[data-go]');
      if (go) handlers.go(go.dataset.go);
      const pr = ev.target.closest('[data-practice]');
      if (pr) handlers.practice(pr.dataset.practice);
    });
    $('#btn-wake').addEventListener('click', handlers.wake);
    $('#btn-mouse').addEventListener('click', handlers.mouse);
    $('#btn-pause').addEventListener('click', handlers.pause);
    $('#btn-resume').addEventListener('click', handlers.resume);
    $('#btn-quit').addEventListener('click', () => handlers.go('title'));
    $('#btn-retry').addEventListener('click', () => handlers.go('play'));
    $('#p-back').addEventListener('click', () => handlers.go('book'));
    $('#p-next').addEventListener('click', handlers.nextPractice);
    document.addEventListener('pointerover', (ev) => {
      if (ev.target.closest?.('.btn')) handlers.hover?.();
    });
    this.buildSpellbar();
  }

  show(name) {
    for (const s of SCREENS) {
      const el = $(`#scr-${s}`);
      if (s === name) el.setAttribute('data-active', '');
      else el.removeAttribute('data-active');
    }
    const active = $(`#scr-${name}`);
    if (active?.classList.contains('scroll')) active.scrollTop = 0;
  }

  showHud(mode) {
    $('#hud').hidden = !mode;
    $('#hud').dataset.mode = mode || '';
    $('#hud .hud-top').style.visibility = mode === 'game' ? 'visible' : 'hidden';
    $('#practice').hidden = mode !== 'practice';
  }

  // -------------------------------------------------------------- boot ---

  bootStatus(text, kind = 'busy') {
    const el = $('#boot-status');
    el.className = `boot-status ${kind === 'error' ? 'error' : ''}`;
    el.innerHTML = kind === 'busy' && text ? `<span class="spin" aria-hidden="true"></span>${esc(text)}` : esc(text || '');
  }
  setWakeLabel(text, disabled = false) {
    const b = $('#btn-wake');
    b.textContent = text;
    b.disabled = disabled;
  }

  titleInfo({ input, best, mastered }) {
    const first = mastered === 0 ? ' New here? Learn the six signs in the spellbook first.' : '';
    $('#title-hint').textContent = (input === 'camera'
      ? 'Point at a button and hold still to press it, or just click.'
      : 'Mouse mode: hold keys 1 to 6 to cast, and spells go where the mouse is.') + first;
    $('#title-best').textContent = best > 0 ? `Best score ${best.toLocaleString()}` : '';
  }

  camStatus(html) {
    if (this.cache.cam === html) return;
    this.cache.cam = html;
    $('#cam-status').innerHTML = html;
  }

  // --------------------------------------------------------- spellbook ---

  buildBook(mastery) {
    const done = SPELLS.filter((s) => mastery[s.id]).length;
    $('#mastery-count').textContent = `${done} of ${SPELLS.length} mastered`;
    $('#cards').innerHTML = SPELLS.map((s) => `
      <article class="card" style="--c:${s.color}">
        <div class="glyph">${spellGlyph(s)}</div>
        <h3>${esc(s.name)}</h3>
        <p class="sign">${esc(s.sign)}</p>
        <p class="how">${esc(s.how)}</p>
        <div class="meta"><span>${esc(s.costLabel)}</span>${s.cooldown >= 1 ? `<span>${s.cooldown}s recharge</span>` : ''}<span>Key <kbd>${s.key}</kbd></span></div>
        <div class="row">
          <span class="badge ${mastery[s.id] ? '' : 'todo'}">${mastery[s.id] ? 'Mastered' : 'Not yet mastered'}</span>
          <button class="btn" type="button" data-practice="${s.id}" data-dwell>Practise</button>
        </div>
      </article>`).join('');
  }

  // ---------------------------------------------------------- settings ---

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

  // --------------------------------------------------------------- HUD ---

  buildSpellbar() {
    $('#spellbar').innerHTML = SPELLS.map((s) => `
      <div class="slot" data-id="${s.id}" style="--c:${s.color}" title="${esc(s.name)}: ${esc(s.sign)}">
        ${poseGlyph(s.pose, s.color)}
        <span class="k">${s.key}</span>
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

  setText(id, text) {
    if (this.cache[id] === text) return;
    this.cache[id] = text;
    $(`#${id}`).textContent = text;
  }

  updateHud(world, caster, hands, now, { input, noHandsFor }) {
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
    const poses = new Set(hands.map((h) => h.pose));
    for (const s of SPELLS) {
      const el = this.slots[s.id];
      const cd = caster.cooldownLeft(s.id, now);
      el.style.setProperty('--cd', cd.toFixed(3));
      el.classList.toggle('live', poses.has(s.pose));
      el.classList.toggle('dim', world.mode === 'game' && world.mana < s.cost);
    }
    // What the camera sees, per hand.
    let html;
    if (input === 'camera' && !hands.length) {
      html = noHandsFor > 1.2 ? '<div class="chip warn">Raise a hand into view</div>' : '';
    } else {
      html = hands.filter((h) => !(h.virtual && h.pose === POSE.NONE)).map((h) => {
        const info = POSE_INFO[h.pose] || POSE_INFO[POSE.NONE];
        const spell = SPELLS.find((s) => s.pose === h.pose);
        return `<div class="chip" style="--c:${info.color}">${poseGlyph(h.pose === POSE.NONE ? 'open' : h.pose, info.color)}<span>${info.label}${spell ? `: <b>${spell.name}</b>` : ''}</span></div>`;
      }).join('');
    }
    if (this.cache.chips !== html) {
      this.cache.chips = html;
      $('#hands-seen').innerHTML = html;
    }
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

  // ---------------------------------------------------------- practice ---

  practice(spell, count, goal, mastered) {
    const p = $('#practice');
    p.style.setProperty('--c', spell.color);
    $('#p-glyph').innerHTML = spellGlyph(spell);
    $('#p-name').textContent = spell.name;
    $('#p-sign').textContent = spell.sign;
    $('#p-how').textContent = spell.how;
    this.practiceProgress(spell, count, goal, mastered);
  }

  practiceProgress(spell, count, goal, mastered) {
    const verb = spell.id === 'shield' ? 'Block hexes' : 'Cast it';
    $('#p-goal-text').textContent = mastered ? 'Mastered' : `${verb}: ${Math.min(count, goal)} of ${goal}`;
    $('#p-pips').innerHTML = Array.from({ length: goal }, (_, i) => `<i class="${i < count || mastered ? 'on' : ''}"></i>`).join('');
  }

  practiceLive(spell, hands, input) {
    let html;
    if (input === 'mouse') {
      html = `<span>Hold <kbd>${spell.key}</kbd> to make this sign.</span>`;
    } else if (!hands.length) {
      html = '<span>Raise your hand into view.</span>';
    } else {
      html = hands.filter((h) => !(h.virtual && h.pose === POSE.NONE)).map((h) => {
        const info = POSE_INFO[h.pose] || POSE_INFO[POSE.NONE];
        const match = h.pose === spell.pose;
        return `<span class="${match ? 'ok' : ''}">I see: ${info.label}${match ? '. That\'s the sign!' : ''}</span>`;
      }).join('');
    }
    if (this.cache.live !== html) {
      this.cache.live = html;
      $('#p-live').innerHTML = html;
    }
  }

  // ---------------------------------------------------------- game over ---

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

  // ------------------------------------------------------- hand cursor ---

  /**
   * Point-and-hold to press buttons. point = {x, y} or null; dt in seconds.
   * With onlyOverButtons the ring shows only while the finger is on a button
   * (used during practice, where pointing also casts).
   */
  dwell(point, dt, onlyOverButtons = false) {
    const cur = $('#cursor');
    this.dwellLock = Math.max(0, this.dwellLock - dt);
    const hit = point && document.elementFromPoint(point.x, point.y)?.closest('[data-dwell]');
    const usable = hit && !hit.disabled && hit.offsetParent !== null;
    if (!point || (onlyOverButtons && !usable)) {
      cur.hidden = true;
      this.setDwell(null);
      return;
    }
    cur.hidden = false;
    cur.style.transform = `translate(${point.x}px, ${point.y}px)`;
    if (!usable || this.dwellLock > 0) {
      this.setDwell(null);
      cur.style.setProperty('--p', 0);
      return;
    }
    if (hit !== this.dwellEl) {
      this.setDwell(hit);
      this.h.hover?.();
    }
    this.dwellP += dt / DWELL_TIME;
    hit.style.setProperty('--dwell', Math.min(1, this.dwellP));
    cur.style.setProperty('--p', Math.min(1, this.dwellP));
    if (this.dwellP >= 1) {
      this.dwellLock = 0.9;
      this.setDwell(null);
      hit.click();
    }
  }

  setDwell(el) {
    if (this.dwellEl && this.dwellEl !== el) {
      this.dwellEl.style.removeProperty('--dwell');
      this.dwellEl.classList.remove('hot');
    }
    this.dwellEl = el;
    this.dwellP = 0;
    if (el) el.classList.add('hot');
  }
}
