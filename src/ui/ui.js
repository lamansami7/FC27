import {
  CAMERA_MODES,
  DIFFICULTY,
  GAME_MODES,
  MATCH_LENGTHS,
  QUALITY_PRESETS,
  RULES,
} from '../game/constants.js';
import { clubById } from '../game/teams.js';
import { LabelLayer } from './labels.js';
import { standings } from '../core/season.js';

const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};

/**
 * All the chrome: broadcast scoreboard, telemetry, radar, touch controls,
 * menus, pause, result, settings, help and the league table.
 */
const MODE_ICONS = {
  league: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5a4 4 0 01-8 0z"/><path d="M8 5H5v2a3 3 0 003 3"/><path d="M16 5h3v2a3 3 0 01-3 3"/><path d="M12 13v4"/><path d="M9 20h6"/><path d="M10 17h4l.5 3h-5z"/></svg>',
  friendly: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.4l3.6 2.6-1.4 4.2H9.8L8.4 10z"/><path d="M12 3.5v3.9"/><path d="M20.2 9.4l-3.4 2.1"/><path d="M17.4 19.3l-1.6-3.9"/><path d="M6.6 19.3l1.6-3.9"/><path d="M3.8 9.4l3.4 2.1"/></svg>',
  practice: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/></svg>',
};

export class UI {
  constructor(root) {
    this.root = root;
    this.labels = new LabelLayer(root);
    this.toastWrap = el('div', 'toast-wrap');
    this.feedItems = [];
    this.build();
  }

  build() {
    const r = this.root;

    // ---------------------------------------------------------- scoreboard
    this.scoreboard = el('div');
    this.scoreboard.id = 'scoreboard';
    this.scoreboard.className = 'clickable hidden';
    this.scoreboard.innerHTML = `
      <div class="sb-team home">
        <span class="sb-crest" data-k="homeCrest"></span>
        <span class="sb-name" data-k="homeName">NGT</span>
        <span class="sb-cards" data-k="homeCards"></span>
      </div>
      <div class="sb-mid">
        <div class="sb-score">
          <span data-k="homeScore">0</span>
          <span class="dash">–</span>
          <span data-k="awayScore">0</span>
        </div>
        <div class="sb-clock">
          <b data-k="clock">0'</b>
          <i data-k="half">1st</i>
        </div>
      </div>
      <div class="sb-team away">
        <span class="sb-cards" data-k="awayCards"></span>
        <span class="sb-name" data-k="awayName">VIO</span>
        <span class="sb-crest" data-k="awayCrest"></span>
      </div>`;
    r.appendChild(this.scoreboard);

    // ----------------------------------------------------------- telemetry
    this.telemetry = el('div');
    this.telemetry.id = 'telemetry';
    this.telemetry.className = 'hidden';
    this.telemetry.innerHTML = `
      <div class="tel-card">
        <div class="tel-title">Stamina</div>
        <div class="tel-row"><span data-k="stamLabel">Fresh</span><b data-k="stamPct">100%</b></div>
        <div class="tel-bar fatigue"><i data-k="stamBar" style="width:100%"></i></div>
      </div>
      <div class="tel-card">
        <div class="tel-title">Match</div>
        <div class="tel-row"><span>Possession</span><b data-k="possPct">50%</b></div>
        <div class="tel-bar"><i data-k="possBar" style="width:50%"></i></div>
        <div class="tel-row" style="margin-top:9px"><span>Shots</span><b data-k="shots">0 – 0</b></div>
        <div class="tel-row" style="margin-top:5px"><span>On target</span><b data-k="onTarget">0 – 0</b></div>
        <div class="tel-row" style="margin-top:5px"><span>Fouls</span><b data-k="fouls">0 – 0</b></div>
        <div class="tel-row" style="margin-top:5px"><span>Offside</span><b data-k="offsides">0 – 0</b></div>
        <div class="tel-row" style="margin-top:5px"><span>Subs left</span><b data-k="subs">3 – 3</b></div>
      </div>`;
    r.appendChild(this.telemetry);

    // --------------------------------------------------------------- radar
    this.radarWrap = el('div');
    this.radarWrap.id = 'radar-wrap';
    this.radarWrap.className = 'hidden';
    this.radar = el('canvas');
    this.radar.id = 'radar';
    this.radar.width = 300;
    this.radar.height = 200;
    this.radarWrap.appendChild(this.radar);
    r.appendChild(this.radarWrap);

    // --------------------------------------------------------------- tools
    this.util = el('div');
    this.util.id = 'util';
    this.util.className = 'hidden';
    const mk = (label, title) => {
      const b = el('button', 'icon-btn clickable', label);
      b.title = title;
      b.setAttribute('aria-label', title);
      return b;
    };
    const ico = (paths, vb = '0 0 24 24') =>
      `<svg viewBox="${vb}" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

    this.btnCam = mk(ico('<rect x="2" y="6.5" width="13" height="11" rx="2.5"/><path d="M15 10.5l5-3v9l-5-3z"/>'), 'Camera (C)');
    this.btnAudio = mk(ico('<path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z"/><path d="M16 8.5a5 5 0 010 7"/><path d="M18.6 6a8.5 8.5 0 010 12"/>'), 'Sound (M)');
    this.btnHelp = mk('?', 'Controls (H)');
    this.btnPause = mk(ico('<rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/>'), 'Pause (Esc)');
    this.btnFullscreen = mk(ico('<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>'), 'Fullscreen (F)');
    this.util.append(this.btnCam, this.btnAudio, this.btnHelp, this.btnPause, this.btnFullscreen);
    r.appendChild(this.util);

    // --------------------------------------------------------- power meter
    this.power = el('div');
    this.power.id = 'power';
    this.power.innerHTML = `<div class="track"><div class="fill"></div></div><div class="cap">Shot Power</div>`;
    r.appendChild(this.power);

    // ---------------------------------------------------------------- feed
    this.feed = el('div');
    this.feed.id = 'feed';
    this.feed.className = 'hidden';
    r.appendChild(this.feed);

    // ------------------------------------------------------ announcements
    this.announceEl = el('div');
    this.announceEl.id = 'announce';
    r.appendChild(this.announceEl);

    this.flash = el('div');
    this.flash.id = 'flash';
    r.appendChild(this.flash);

    // --------------------------------------------------------- touch layer
    this.hint = el('div');
    this.hint.id = 'hintbar';
    this.hint.innerHTML =
      '<span class="kbd">WASD</span> move · <span class="kbd">SHIFT</span> sprint · ' +
      '<span class="kbd">SPACE</span> pass · <span class="kbd">J</span> shoot · ' +
      '<span class="kbd">K</span> tackle · <span class="kbd">Q</span> switch · <span class="kbd">C</span> camera · <span class="kbd">H</span> help';
    r.appendChild(this.hint);

    this.touch = el('div');
    this.touch.id = 'touch';
    this.touch.innerHTML = `
      <div id="stick"><i></i></div>
      <button class="tbtn switch clickable" aria-label="Switch player">⇄</button>
      <button class="tbtn pass clickable" aria-label="Pass">Pass</button>
      <button class="tbtn shoot clickable" aria-label="Shoot">Shoot</button>
      <button class="tbtn sprint clickable" aria-label="Sprint">Sprint</button>`;
    r.appendChild(this.touch);
    this.stickEl = this.touch.querySelector('#stick');
    this.stickKnob = this.touch.querySelector('#stick i');
    this.touchPass = this.touch.querySelector('.pass');
    this.touchShoot = this.touch.querySelector('.shoot');
    this.touchSprint = this.touch.querySelector('.sprint');
    this.touchSwitch = this.touch.querySelector('.switch');

    r.appendChild(this.toastWrap);

    // -------------------------------------------------------------- screens
    this.menu = el('div', 'screen');
    this.menu.id = 'menu';
    this.pause = el('div', 'screen hidden');
    this.pause.id = 'pause';
    this.result = el('div', 'screen hidden');
    this.result.id = 'result';
    this.modal = el('div', 'screen hidden');
    this.modal.id = 'modal';
    r.append(this.menu, this.pause, this.result, this.modal);

    this.q = (k) => this.scoreboard.querySelector(`[data-k="${k}"]`);
    this.t = (k) => this.telemetry.querySelector(`[data-k="${k}"]`);
  }

  setTouchVisible(on) {
    this.touch.classList.toggle('on', on);
  }

  // ------------------------------------------------------------- match hud
  showHud(on) {
    for (const e of [this.scoreboard, this.telemetry, this.radarWrap, this.util, this.feed]) {
      e.classList.toggle('hidden', !on);
    }
    this.hint.classList.toggle('hide', !on);
    if (!on) this.labels.setEnabled(false);
  }

  bindMatch(match) {
    const home = match.homeClub;
    const away = match.awayClub;
    this.q('homeName').textContent = home.short;
    this.q('awayName').textContent = away.short;
    this.q('homeName').style.color = readable(home.primary);
    this.q('awayName').style.color = readable(away.primary);
    this.q('homeCrest').style.background = `linear-gradient(140deg, ${home.primary} 0 55%, ${home.secondary} 55%)`;
    this.q('awayCrest').style.background = `linear-gradient(140deg, ${away.primary} 0 55%, ${away.secondary} 55%)`;
    this.feed.innerHTML = '';
    this.feedItems = [];
    this.labels.setEnabled(true);
    this.updateScore(match);
  }

  updateScore(match) {
    // Only touch the DOM when a value actually changed: writing the same text
    // 60 times a second is free on a desktop and a measurable tax on a Celeron.
    const set = (id, value) => {
      const el = this.q(id);
      if (el && el.textContent !== String(value)) el.textContent = value;
    };
    set('homeScore', match.score.home);
    set('awayScore', match.score.away);
    set('clock', match.minuteLabel ? match.minuteLabel() : "0'");
    set('half', match.half === 1 ? '1st' : '2nd');
    const late = match.minute > 84 || (match.half === 1 && match.minute > 43);
    this.scoreboard.querySelector('.sb-clock')?.classList.toggle('urgent', late);

    // bookings: one pill per card, so a team on three yellows is obvious
    const pills = (team) => {
      const s = match.stats[team];
      let html = '';
      // `card` is the big panel component, so bookings use their own class
      for (let i = 0; i < s.yellows; i++) html += '<i class="booking y"></i>';
      for (let i = 0; i < s.reds; i++) html += '<i class="booking r"></i>';
      return html;
    };
    const hc = this.q('homeCards');
    const ac = this.q('awayCards');
    if (hc && hc.innerHTML !== pills('home')) hc.innerHTML = pills('home');
    if (ac && ac.innerHTML !== pills('away')) ac.innerHTML = pills('away');
  }

  updateTelemetry(match) {
    const p = match.controlled;
    if (p) {
      const pct = Math.round(p.stamina * 100);
      this.t('stamPct').textContent = `${pct}%`;
      this.t('stamBar').style.width = `${pct}%`;
      const label = pct > 80 ? 'Fresh' : pct > 55 ? 'Good' : pct > 30 ? 'Tiring' : 'Gassed';
      this.t('stamLabel').textContent = label;
      this.t('stamBar').style.background =
        pct > 55
          ? 'linear-gradient(90deg, #38e8b0, #7c6cff)'
          : pct > 30
            ? 'linear-gradient(90deg, #ffd166, #ff8a5c)'
            : 'linear-gradient(90deg, #ff8a5c, #ff5a7a)';
    }
    const total = match.possessionFrames.home + match.possessionFrames.away || 1;
    const poss = Math.round((match.possessionFrames[match.userTeam] / total) * 100);
    this.t('possPct').textContent = `${poss}%`;
    this.t('possBar').style.width = `${poss}%`;
    const u = match.stats[match.userTeam];
    const o = match.stats[match.userTeam === 'home' ? 'away' : 'home'];
    this.t('shots').textContent = `${u.shots} – ${o.shots}`;
    this.t('onTarget').textContent = `${u.onTarget} – ${o.onTarget}`;
    this.t('fouls').textContent = `${u.fouls} – ${o.fouls}`;
    this.t('offsides').textContent = `${u.offsides} – ${o.offsides}`;
    const subs = match.subsUsed || { home: 0, away: 0 };
    const maxSubs = RULES.maxSubs;
    this.t('subs').textContent =
      `${maxSubs - (subs[match.userTeam] || 0)} – ${maxSubs - (subs[match.userTeam === 'home' ? 'away' : 'home'] || 0)}`;
  }

  updateLabels(entries) {
    this.labels.update(entries);
  }

  updatePower(v) {
    this.power.classList.toggle('active', v > 0.01);
    this.power.querySelector('.fill').style.width = `${Math.round(v * 100)}%`;
  }

  setCameraMode(mode) {
    const label = CAMERA_MODES.find((c) => c.id === mode)?.label || mode;
    this.toast(`Camera · ${label}`);
  }

  setAudio(on) {
    this.btnAudio.innerHTML = on
      ? `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z"/>
           <path d="M16 8.5a5 5 0 010 7"/><path d="M18.6 6a8.5 8.5 0 010 12"/></svg>`
      : `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13L7.5 14.5H4z"/>
           <path d="M16.5 9l5 6"/><path d="M21.5 9l-5 6"/></svg>`;
    this.btnAudio.classList.toggle('off', !on);
  }

  toast(msg, ms = 1600) {
    const t = el('div', 'toast', msg);
    this.toastWrap.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .3s';
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 320);
    }, ms);
  }

  feedItem(html, kind = '') {
    const item = el('div', `feed-item ${kind}`, html);
    this.feed.appendChild(item);
    this.feedItems.push(item);
    while (this.feedItems.length > 4) this.feedItems.shift().remove();
    return item;
  }

  announce(big, sub = '', kind = '', ms = 2000) {
    this.announceEl.innerHTML = '';
    const card = el('div', 'announce-card');
    card.appendChild(el('div', `announce-big ${kind}`, big));
    if (sub) card.appendChild(el('div', 'announce-sub', sub));
    card.appendChild(el('div', 'announce-rule'));
    this.announceEl.appendChild(card);
    clearTimeout(this._annTimer);
    this._annTimer = setTimeout(() => {
      card.classList.add('fade');
      setTimeout(() => card.remove(), 520);
    }, ms);
  }

  /** Small persistent context banner under the scoreboard (e.g. "Matchday 3"). */
  banner(text) {
    if (!this._banner) {
      this._banner = el('div', 'context-banner');
      this.root.appendChild(this._banner);
    }
    if (!text) {
      this._banner.style.display = 'none';
      return;
    }
    this._banner.textContent = text;
    this._banner.style.display = '';
  }

  clearAnnounce() {
    this.announceEl.innerHTML = '';
  }

  goalFlash(team) {
    this.flash.className = `on ${team}`;
    setTimeout(() => {
      this.flash.className = '';
    }, 140);
  }

  // ---------------------------------------------------------------- radar
  drawRadar(match, ctx) {
    const w = this.radar.width;
    const h = this.radar.height;
    ctx.clearRect(0, 0, w, h);
    const pad = 8;
    const px = (x) => pad + ((x + 52.5) / 105) * (w - pad * 2);
    const pz = (z) => pad + ((z + 34) / 68) * (h - pad * 2);

    ctx.fillStyle = 'rgba(14, 58, 40, 0.85)';
    ctx.fillRect(pad, pad, w - pad * 2, h - pad * 2);
    ctx.strokeStyle = 'rgba(150, 220, 195, 0.3)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

    // halfway + centre circle
    ctx.beginPath();
    ctx.moveTo(w / 2, pad);
    ctx.lineTo(w / 2, h - pad);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, (9.15 / 105) * (w - pad * 2), 0, Math.PI * 2);
    ctx.stroke();

    // boxes
    const boxD = (16.5 / 105) * (w - pad * 2);
    const boxW = (40.32 / 68) * (h - pad * 2);
    ctx.strokeRect(pad, h / 2 - boxW / 2, boxD, boxW);
    ctx.strokeRect(w - pad - boxD, h / 2 - boxW / 2, boxD, boxW);

    // players
    for (const p of match.players) {
      const club = p.team === 'home' ? match.homeClub : match.awayClub;
      const isCtrl = p === match.controlled;
      ctx.beginPath();
      ctx.arc(px(p.x), pz(p.z), isCtrl ? 4.8 : p.isKeeper ? 3.2 : 2.9, 0, Math.PI * 2);
      ctx.fillStyle = isCtrl ? '#ffffff' : club.primary;
      ctx.fill();
      if (isCtrl) {
        ctx.strokeStyle = '#38e8b0';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // ball with a glow
    const b = match.ball;
    ctx.beginPath();
    ctx.arc(px(b.x), pz(b.z), 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 9;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // -------------------------------------------------------------- screens
  /**
   * Main menu: mode select, club, difficulty, length, season summary.
   */
  showMenu(config, handlers) {
    this.menu.classList.remove('hidden');
    this.menu.innerHTML = '';
    const wrap = el('div', 'menu');

    // header
    const brand = el('div', 'brand');
    brand.innerHTML = `
      <div class="brand-mark"><svg viewBox="0 0 24 24" width="26" height="26" fill="none"
        stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="9"/><path d="M12 6.6l3.9 2.8-1.5 4.6H9.6L8.1 9.4z"/>
        <path d="M12 3v3.6"/><path d="M20.6 9.2l-4.7 2.6"/><path d="M17.7 20.3l-2-4.9"/>
        <path d="M6.3 20.3l2-4.9"/><path d="M3.4 9.2l4.7 2.6"/></svg></div>
      <div>
        <h1>FC<span>27</span> Night League</h1>
        <p>7-a-side · neon arena · instant football</p>
      </div>`;
    wrap.appendChild(brand);

    const grid = el('div', 'menu-grid');
    const left = el('div', 'card');
    const right = el('div', 'col');

    const state = {
      mode: config.mode || 'friendly',
      club: config.club,
      difficulty: config.difficulty,
      length: config.length,
    };

    // ---- mode select ----
    left.appendChild(el('h3', null, 'Game Mode'));
    const modeWrap = el('div', 'options three');
    Object.values(GAME_MODES).forEach((m) => {
      const b = el(
        'button',
        `opt clickable${m.id === state.mode ? ' selected' : ''}`,
        `<span class="opt-ico">${MODE_ICONS[m.id] || ''}</span><span>${m.label}<small>${m.blurb}</small></span>`,
      );
      b.onclick = () => {
        state.mode = m.id;
        modeWrap.querySelectorAll('.opt').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
        renderSeasonPanel();
      };
      modeWrap.appendChild(b);
    });
    left.appendChild(modeWrap);

    // ---- club select ----
    left.appendChild(el('div', 'field-label', 'Your Club'));
    const clubRow = el('div', 'club-row');
    const preview = el('div', 'kit-preview');

    const updatePreview = () => {
      const c = clubById(state.club);
      preview.innerHTML = `
        <div class="shirt" style="background:linear-gradient(150deg, ${c.primary} 0 58%, ${c.secondary} 58% 100%)"></div>
        <div class="kit-info">
          <b>${c.name}</b>
          <span>${c.motto}</span>
        </div>
        <div class="num">27</div>`;
    };

    config.clubs.forEach((c) => {
      const b = el('button', `club clickable${c.id === state.club ? ' selected' : ''}`);
      b.innerHTML = `<div class="kit" style="background:linear-gradient(150deg, ${c.primary} 0 60%, ${c.secondary} 60% 100%)"></div><span>${c.short}</span>`;
      b.title = `${c.name} — ${c.motto}`;
      b.onclick = () => {
        state.club = c.id;
        clubRow.querySelectorAll('.club').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
        updatePreview();
      };
      clubRow.appendChild(b);
    });
    left.appendChild(clubRow);
    left.appendChild(preview);
    updatePreview();

    // ---- difficulty ----
    left.appendChild(el('div', 'field-label', 'Difficulty'));
    const diffWrap = el('div', 'options three');
    Object.values(DIFFICULTY).forEach((d) => {
      const b = el(
        'button',
        `opt clickable${d.id === state.difficulty ? ' selected' : ''}`,
        `${d.label}<small>${d.blurb}</small>`,
      );
      b.onclick = () => {
        state.difficulty = d.id;
        diffWrap.querySelectorAll('.opt').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
      };
      diffWrap.appendChild(b);
    });
    left.appendChild(diffWrap);

    // ---- length ----
    left.appendChild(el('div', 'field-label', 'Match Length'));
    const lenWrap = el('div', 'options two');
    Object.values(MATCH_LENGTHS).forEach((d) => {
      const b = el(
        'button',
        `opt clickable${d.id === state.length ? ' selected' : ''}`,
        `${d.label}<small>${d.blurb}</small>`,
      );
      b.onclick = () => {
        state.length = d.id;
        lenWrap.querySelectorAll('.opt').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
      };
      lenWrap.appendChild(b);
    });
    left.appendChild(lenWrap);

    // ---- start ----
    const startRow = el('div', 'start-row');
    const startBtn = el('button', 'btn primary clickable', 'Kick Off ▸');
    startBtn.onclick = () => handlers.start({ ...state });
    const settingsBtn = el('button', 'btn clickable small', '⚙ Settings');
    settingsBtn.onclick = () => handlers.settings();
    startRow.append(startBtn, settingsBtn);
    left.appendChild(startRow);

    // ------------------------------------------------------ right column
    // controls card
    const tips = el('div', 'card');
    tips.innerHTML = `
      <h3>Controls</h3><p class="sub">Keyboard, mouse, gamepad or touch.</p>
      <div class="tips">
        <div><span class="kbd">W A S D</span><span>Move — controls are camera-relative.</span></div>
        <div><span class="kbd">SHIFT</span><span>Sprint (costs stamina).</span></div>
        <div><span class="kbd">SPACE</span><span>Pass — aim with the stick. <span class="kbd">V</span> through ball.</span></div>
        <div><span class="kbd">J / CLICK</span><span>Shoot — hold for power. <span class="kbd">B</span> finesse.</span></div>
        <div><span class="kbd">K</span><span>Tackle. Mistimed challenges are fouls.</span></div>
        <div><span class="kbd">T</span><span>Sub. <span class="kbd">Q</span> switch. <span class="kbd">C</span> camera. <span class="kbd">H</span> help.</span></div>
      </div>`;
    right.appendChild(tips);

    // season panel (league mode) / leaderboard (otherwise)
    const panel = el('div', 'panel season-panel');
    right.appendChild(panel);

    const renderSeasonPanel = () => {
      panel.innerHTML = '';
      panel.appendChild(el('h3', null, state.mode === 'league' ? 'Your Season' : 'Leaderboard'));
      if (state.mode === 'league') {
        const season = handlers.season;
        if (!season) {
          panel.appendChild(
            el('p', 'board-empty', 'No season in progress. Kick off to start a 10-match league campaign.'),
          );
          return;
        }
        const pos = standings(season).findIndex((t) => t.club === season.clubId) + 1;
        const fx = handlers.nextFixture;
        panel.appendChild(
          el(
            'div',
            'season-brief',
            `<b>Matchday ${season.round + 1}</b> · you are <b>${pos}${ordinal(pos)}</b> in the league`,
          ),
        );
        if (fx) {
          const h = clubById(fx.home);
          const a = clubById(fx.away);
          panel.appendChild(
            el(
              'div',
              'fixture',
              `<span style="color:${h.primary}">${h.short}</span> v <span style="color:${a.primary}">${a.short}</span>`,
            ),
          );
        }
        const table = el('div', 'board mini');
        standings(season).forEach((row, i) => {
          const c = clubById(row.club);
          const me = row.club === season.clubId;
          const r = el('div', `board-row${me ? ' me' : ''}`);
          r.innerHTML = `<span class="pos">${i + 1}</span>
            <span class="nm"><i class="dot" style="background:${c.primary}"></i>${c.short}</span>
            <span class="pts">${row.pts}</span>`;
          table.appendChild(r);
        });
        panel.appendChild(table);
        const reset = el('button', 'btn ghost small clickable', 'Abandon season');
        reset.style.marginTop = '10px';
        reset.onclick = () => handlers.abandonSeason();
        panel.appendChild(reset);
      } else {
        const board = el('div', 'board');
        handlers.leaderboard.forEach((row, i) => {
          const r = el('div', `board-row${row.me ? ' me' : ''}`);
          r.innerHTML = `<span class="pos">${i + 1}</span><span class="nm">${row.name}</span><span class="pts">${row.pts}</span>`;
          board.appendChild(r);
        });
        if (!handlers.leaderboard.length) {
          board.appendChild(
            el('div', 'board-empty', 'No results yet. Win a match to put your name up in lights.'),
          );
        }
        panel.appendChild(board);
      }
    };
    renderSeasonPanel();

    grid.append(left, right);
    wrap.appendChild(grid);
    this.menu.appendChild(wrap);
  }

  showPause(match, handlers, opts = {}) {
    this.pause.classList.remove('hidden');
    this.pause.innerHTML = '';
    const card = el('div', 'panel overlay-card');
    card.innerHTML = `
      <div class="kicker">Match Paused</div>
      <div class="big" style="margin-top:12px">${match.score.home} – ${match.score.away}</div>
      <p>${match.homeClub.name} vs ${match.awayClub.name} · ${opts.context || ''}</p>`;
    const u = match.stats[match.userTeam];
    const o = match.stats[match.userTeam === 'home' ? 'away' : 'home'];
    const stats = el('div', 'stats-grid compact');
    const poss = match.result().possession;
    [
      [u.shots, 'Shots'],
      [`${poss}%`, 'Possession'],
      [u.fouls, 'Fouls'],
      [u.offsides, 'Offside'],
      [u.yellows, 'Yellows'],
      [u.saves, 'Saves'],
    ].forEach(([v, l]) => stats.appendChild(el('div', 'stat', `<b>${v}</b><span>${l}</span>`)));
    card.appendChild(stats);
    void o;

    const actions = el('div', 'overlay-actions');
    const resume = el('button', 'btn primary clickable', 'Resume ▸');
    resume.onclick = handlers.resume;
    const settings = el('button', 'btn clickable', '⚙ Settings');
    settings.onclick = handlers.settings;
    const restart = el('button', 'btn clickable', 'Restart');
    restart.onclick = handlers.restart;
    const quit = el('button', 'btn ghost clickable', 'Quit');
    quit.onclick = handlers.quit;
    actions.append(resume, settings, restart, quit);
    card.appendChild(actions);
    this.pause.appendChild(card);
  }

  hidePause() {
    this.pause.classList.add('hidden');
  }

  showResult(res, handlers) {
    this.result.classList.remove('hidden');
    this.result.innerHTML = '';
    const card = el('div', 'panel overlay-card');
    const label = res.outcome === 'win' ? 'Victory' : res.outcome === 'loss' ? 'Defeat' : 'Draw';
    card.innerHTML = `
      <div class="kicker">${res.userClub.name}</div>
      <div class="big ${res.outcome}">${label}</div>
      <div class="score-line">
        <span>${res.home}</span><i>–</i><span>${res.away}</span>
      </div>
      <p>${res.userClub.name} vs ${res.oppClub.name} · ${res.possession}% possession</p>`;

    const stats = el('div', 'stats-grid');
    const items = [
      [res.stats.user.shots, 'Shots'],
      [res.stats.user.onTarget, 'On Target'],
      [res.stats.user.passesDone, 'Passes'],
      [res.stats.user.tackles, 'Tackles'],
      [`${res.possession}%`, 'Possession'],
      [res.points, 'Points'],
    ];
    items.forEach(([v, l]) => stats.appendChild(el('div', 'stat', `<b>${v}</b><span>${l}</span>`)));
    card.appendChild(stats);

    const disc = el(
      'div',
      'league-line',
      `${res.stats.user.fouls} fouls · ${res.stats.user.offsides} offside · ` +
        `${res.stats.user.yellows} yellow${res.stats.user.reds ? ` · ${res.stats.user.reds} red` : ''}`,
    );
    card.appendChild(disc);

    if (res.leagueLine) {
      card.appendChild(el('div', 'league-line', res.leagueLine));
    }

    const actions = el('div', 'overlay-actions');
    const again = el('button', 'btn primary clickable', res.nextLabel || 'Rematch ▸');
    again.onclick = handlers.rematch;
    const menu = el('button', 'btn clickable', 'Main Menu');
    menu.onclick = handlers.menu;
    actions.append(again, menu);
    card.appendChild(actions);
    this.result.appendChild(card);
  }

  hideResult() {
    this.result.classList.add('hidden');
  }

  hideMenu() {
    this.menu.classList.add('hidden');
  }

  // -------------------------------------------------------------- settings
  showSettings(settings, handlers) {
    this.modal.classList.remove('hidden');
    this.modal.innerHTML = '';
    const card = el('div', 'panel overlay-card wide');
    card.innerHTML = `<div class="kicker">Settings</div>
      <div class="big" style="font-size:26px;margin:10px 0 18px">Preferences</div>`;

    const rows = el('div', 'settings-rows');

    // name
    const nameRow = el('div', 'setting-row');
    nameRow.innerHTML = '<label>Player name</label>';
    const nameInput = el('input', 'setting-input');
    nameInput.type = 'text';
    nameInput.maxLength = 18;
    nameInput.value = settings.name || 'You';
    nameInput.oninput = () => handlers.setName(nameInput.value);
    nameRow.appendChild(nameInput);
    rows.appendChild(nameRow);

    // quality
    rows.appendChild(
      this._choiceRow('Graphics', QUALITY_PRESETS, settings.quality, (v) => handlers.setQuality(v)),
    );

    // camera
    rows.appendChild(
      this._choiceRow(
        'Default camera',
        CAMERA_MODES.reduce((a, c) => ({ ...a, [c.id]: c }), {}),
        settings.camera,
        (v) => handlers.setCamera(v),
      ),
    );

    // audio
    const audioRow = el('div', 'setting-row');
    audioRow.innerHTML = '<label>Sound</label>';
    const audioBtn = el('button', `btn small clickable${settings.audio ? ' primary' : ''}`, settings.audio ? 'On' : 'Off');
    audioBtn.onclick = () => {
      const on = handlers.toggleAudio();
      audioBtn.textContent = on ? 'On' : 'Off';
      audioBtn.classList.toggle('primary', on);
    };
    audioRow.appendChild(audioBtn);
    rows.appendChild(audioRow);

    // nameplates
    const labelRow = el('div', 'setting-row');
    labelRow.innerHTML = '<label>Player nameplates</label>';
    const labelBtn = el('button', `btn small clickable${settings.labels !== false ? ' primary' : ''}`, settings.labels !== false ? 'On' : 'Off');
    labelBtn.onclick = () => {
      const on = handlers.toggleLabels();
      labelBtn.textContent = on ? 'On' : 'Off';
      labelBtn.classList.toggle('primary', on);
    };
    labelRow.appendChild(labelBtn);
    rows.appendChild(labelRow);

    card.appendChild(rows);

    const actions = el('div', 'overlay-actions');
    const close = el('button', 'btn primary clickable', 'Done');
    close.onclick = () => handlers.close();
    actions.appendChild(close);
    card.appendChild(actions);
    this.modal.appendChild(card);
  }

  _choiceRow(label, options, current, onChange) {
    const row = el('div', 'setting-row');
    row.innerHTML = `<label>${label}</label>`;
    const wrap = el('div', 'choice-chips');
    Object.values(options).forEach((o) => {
      const b = el('button', `chip-btn clickable${o.id === current ? ' on' : ''}`, o.label);
      b.title = o.blurb || '';
      b.onclick = () => {
        wrap.querySelectorAll('.chip-btn').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        onChange(o.id);
      };
      wrap.appendChild(b);
    });
    row.appendChild(wrap);
    return row;
  }

  showHelp(handlers) {
    this.modal.classList.remove('hidden');
    this.modal.innerHTML = '';
    const card = el('div', 'panel overlay-card wide');
    card.innerHTML = `<div class="kicker">How to play</div>
      <div class="big" style="font-size:26px;margin:10px 0 16px">Controls</div>
      <div class="help-grid">
        <div><span class="kbd">W A S D</span><p>Move. Controls follow the camera, so W is always "up the screen".</p></div>
        <div><span class="kbd">SHIFT</span><p>Sprint. Drains stamina — watch the bar.</p></div>
        <div><span class="kbd">SPACE</span><p>Pass. Point the stick at the teammate you want.</p></div>
        <div><span class="kbd">V</span><p>Through ball. Played into the grass in front of the striker, not at his feet.</p></div>
        <div><span class="kbd">J</span><p>Shoot. Hold to charge, push left/right to pick a corner.</p></div>
        <div><span class="kbd">B</span><p>Finesse. A slower, curled shot into the far corner.</p></div>
        <div><span class="kbd">K</span><p>Tackle. You lunge toward the ball — mistime it and it is a foul.</p></div>
        <div><span class="kbd">T</span><p>Substitution. Three per match; the manager also uses the bench at half-time.</p></div>
        <div><span class="kbd">Q</span><p>Switch to the player nearest the ball.</p></div>
        <div><span class="kbd">C</span><p>Cycle camera: broadcast, tactical, dynamic, behind player.</p></div>
        <div><span class="kbd">ESC</span><p>Pause. <span class="kbd">F</span> fullscreen, <span class="kbd">M</span> mute.</p></div>
      </div>
      <p class="sub" style="margin-top:6px">Fouls, cards, free kicks, penalties and offside are all called. Two yellows make a red.</p>
      <p class="sub" style="margin-top:6px">On touch devices a joystick and buttons appear automatically.</p>`;
    const actions = el('div', 'overlay-actions');
    const close = el('button', 'btn primary clickable', 'Got it');
    close.onclick = () => handlers.close();
    actions.appendChild(close);
    card.appendChild(actions);
    this.modal.appendChild(card);
  }

  hideModal() {
    this.modal.classList.add('hidden');
  }

  get modalOpen() {
    return !this.modal.classList.contains('hidden');
  }
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

/**
 * Lift a club colour until it is legible on the dark scoreboard. Some primaries
 * (black, navy, deep purple) vanish against the HUD; the badge keeps the true
 * colour and only the text is brightened.
 */
function readable(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum >= 0.45) return hex;
  const t = Math.min(0.72, (0.45 - lum) * 1.7);
  const lift = (c) => Math.round(c + (255 - c) * t);
  return `rgb(${lift(r)}, ${lift(g)}, ${lift(b)})`;
}
