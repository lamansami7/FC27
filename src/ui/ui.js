import { CAMERA_MODES } from '../game/constants.js';

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};

export class UI {
  constructor(root) {
    this.root = root;
    this.toastWrap = el('div', 'toast-wrap');
    this.build();
    this.feedItems = [];
    this.announceTimer = 0;
  }

  build() {
    const r = this.root;

    // ---------- scoreboard ----------
    this.scoreboard = el('div');
    this.scoreboard.id = 'scoreboard';
    this.scoreboard.className = 'clickable hidden';
    this.scoreboard.innerHTML = `
      <div class="sb-team home"><span class="sb-dot"></span><span data-k="homeName">NGT</span></div>
      <div class="sb-mid">
        <div class="sb-score"><span data-k="homeScore">0</span><span class="dash">–</span><span data-k="awayScore">0</span></div>
        <div class="sb-clock"><b data-k="clock">0:00</b></div>
      </div>
      <div class="sb-team away"><span data-k="awayName">VIO</span><span class="sb-dot"></span></div>
    `;
    r.appendChild(this.scoreboard);

    // ---------- telemetry ----------
    this.telemetry = el('div');
    this.telemetry.id = 'telemetry';
    this.telemetry.className = 'hidden';
    this.telemetry.innerHTML = `
      <div class="tel-card">
        <div class="tel-title">Stamina</div>
        <div class="tel-row"><span>Sprint</span><b data-k="stamPct">100%</b></div>
        <div class="tel-bar fatigue"><i data-k="stamBar" style="width:100%"></i></div>
      </div>
      <div class="tel-card">
        <div class="tel-title">Match Data</div>
        <div class="tel-row"><span>Possession</span><b data-k="possPct">50%</b></div>
        <div class="tel-bar"><i data-k="possBar" style="width:50%"></i></div>
        <div class="tel-row" style="margin-top:10px"><span>Shots</span><b data-k="shots">0 – 0</b></div>
        <div class="tel-row" style="margin-top:6px"><span>On target</span><b data-k="onTarget">0 – 0</b></div>
      </div>
      <div class="tel-card">
        <div class="tel-title">Active</div>
        <div class="tel-mini">
          <span class="chip" data-k="chipSprint">Sprint</span>
          <span class="chip" data-k="chipBall">Ball</span>
          <span class="chip" data-k="chipPress">Press</span>
        </div>
      </div>
    `;
    r.appendChild(this.telemetry);

    // ---------- radar ----------
    this.radarWrap = el('div');
    this.radarWrap.id = 'radar-wrap';
    this.radarWrap.className = 'hidden';
    this.radar = el('canvas');
    this.radar.id = 'radar';
    this.radar.width = 296;
    this.radar.height = 200;
    this.radarWrap.appendChild(this.radar);
    r.appendChild(this.radarWrap);

    // ---------- util buttons ----------
    this.util = el('div');
    this.util.id = 'util';
    this.util.className = 'hidden';
    this.btnCam = el('button', 'icon-btn clickable', '⌖');
    this.btnCam.title = 'Camera (C)';
    this.btnAudio = el('button', 'icon-btn clickable', '◊');
    this.btnAudio.title = 'Sound (M)';
    this.btnPause = el('button', 'icon-btn clickable', '❚❚');
    this.btnPause.title = 'Pause (Esc)';
    this.btnFullscreen = el('button', 'icon-btn clickable', '⤢');
    this.btnFullscreen.title = 'Fullscreen (F)';
    this.util.append(this.btnCam, this.btnAudio, this.btnPause, this.btnFullscreen);
    r.appendChild(this.util);

    // ---------- power meter ----------
    this.power = el('div');
    this.power.id = 'power';
    this.power.innerHTML = `<div class="track"><div class="fill"></div></div><div class="cap">Power</div>`;
    r.appendChild(this.power);

    // ---------- feed ----------
    this.feed = el('div');
    this.feed.id = 'feed';
    this.feed.className = 'hidden';
    r.appendChild(this.feed);

    // ---------- announce ----------
    this.announceEl = el('div');
    this.announceEl.id = 'announce';
    r.appendChild(this.announceEl);

    this.flash = el('div');
    this.flash.id = 'flash';
    r.appendChild(this.flash);

    // ---------- hint ----------
    this.hint = el('div');
    this.hint.id = 'hintbar';
    this.hint.textContent = 'WASD move · SHIFT sprint · SPACE pass · J / CLICK shoot · K tackle · C camera';
    r.appendChild(this.hint);

    // ---------- touch ----------
    this.touch = el('div');
    this.touch.id = 'touch';
    if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) {
      this.touch.classList.add('on');
    }
    this.touch.innerHTML = `
      <div id="stick"><i></i></div>
      <button class="tbtn pass clickable">Pass</button>
      <button class="tbtn shoot clickable">Shoot</button>
      <button class="tbtn sprint clickable">Sprint</button>
    `;
    r.appendChild(this.touch);
    this.stickEl = this.touch.querySelector('#stick');
    this.stickKnob = this.touch.querySelector('#stick i');
    this.touchPass = this.touch.querySelector('.pass');
    this.touchShoot = this.touch.querySelector('.shoot');
    this.touchSprint = this.touch.querySelector('.sprint');

    r.appendChild(this.toastWrap);

    // ---------- screens ----------
    this.menu = el('div', 'screen');
    this.menu.id = 'menu';
    this.pause = el('div', 'screen hidden');
    this.pause.id = 'pause';
    this.result = el('div', 'screen hidden');
    this.result.id = 'result';
    r.append(this.menu, this.pause, this.result);

    // elements for updates
    this.q = (k) => this.scoreboard.querySelector(`[data-k="${k}"]`);
    this.t = (k) => this.telemetry.querySelector(`[data-k="${k}"]`);
  }

  // ------------------------------------------------------------ match hud
  showHud(on) {
    for (const e of [this.scoreboard, this.telemetry, this.radarWrap, this.util, this.feed]) {
      e.classList.toggle('hidden', !on);
    }
    this.hint.classList.toggle('hide', !on);
  }

  bindMatch(match, preview = false) {
    const home = match.homeClub;
    const away = match.awayClub;
    this.q('homeName').textContent = home.short;
    this.q('awayName').textContent = away.short;
    this.q('homeName').style.color = home.primary;
    this.q('awayName').style.color = away.primary;
    const dots = this.scoreboard.querySelectorAll('.sb-dot');
    dots[0].style.background = home.primary;
    dots[0].style.color = home.primary;
    dots[1].style.background = away.primary;
    dots[1].style.color = away.primary;
    this.feed.innerHTML = '';
    this.feedItems = [];
    this.updateScore(match);
  }

  updateScore(match) {
    this.q('homeScore').textContent = match.score.home;
    this.q('awayScore').textContent = match.score.away;
    const remaining = Math.max(0, match.duration - match.clock);
    const m = Math.floor(remaining / 60);
    const s = Math.floor(remaining % 60);
    this.q('clock').innerHTML = `${m}:${String(s).padStart(2, '0')}`;
    this.scoreboard.querySelector('.sb-clock').classList.toggle('urgent', remaining < 30);
  }

  updateTelemetry(match) {
    const p = match.controlled;
    if (p) {
      const pct = Math.round(p.stamina * 100);
      this.t('stamPct').textContent = `${pct}%`;
      this.t('stamBar').style.width = `${pct}%`;
      this.t('chipSprint').classList.toggle('on', p.sprinting);
    }
    const total = match.possessionFrames.home + match.possessionFrames.away || 1;
    const poss = Math.round((match.possessionFrames[match.userTeam] / total) * 100);
    this.t('possPct').textContent = `${poss}%`;
    this.t('possBar').style.width = `${poss}%`;
    this.t('chipBall').classList.toggle('on', match.possessor?.team === match.userTeam);
    this.t('chipPress').classList.toggle('on', match.presser?.team === match.userTeam);
    const u = match.stats[match.userTeam];
    const o = match.stats[match.userTeam === 'home' ? 'away' : 'home'];
    this.t('shots').textContent = `${u.shots} – ${o.shots}`;
    this.t('onTarget').textContent = `${u.onTarget} – ${o.onTarget}`;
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
    this.btnAudio.textContent = on ? '◊' : '◌';
    this.btnAudio.style.opacity = on ? '1' : '0.5';
  }

  toast(msg) {
    const t = el('div', 'toast', msg);
    this.toastWrap.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .3s';
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 320);
    }, 1500);
  }

  feedItem(html, kind = '') {
    const item = el('div', `feed-item ${kind}`, html);
    this.feed.appendChild(item);
    this.feedItems.push(item);
    if (this.feedItems.length > 4) {
      const old = this.feedItems.shift();
      old.remove();
    }
    return item;
  }

  announce(big, sub = '', kind = '') {
    this.announceEl.innerHTML = '';
    const card = el('div', 'announce-card');
    const b = el('div', `announce-big ${kind}`, big);
    card.appendChild(b);
    if (sub) card.appendChild(el('div', 'announce-sub', sub));
    card.appendChild(el('div', 'announce-rule'));
    this.announceEl.appendChild(card);
    clearTimeout(this._annTimer);
    this._annTimer = setTimeout(() => {
      card.classList.add('fade');
      setTimeout(() => {
        if (card.parentNode) card.remove();
      }, 520);
    }, 1900);
  }

  goalFlash(team, isUser, clubs) {
    this.flash.className = `on ${team}`;
    setTimeout(() => {
      this.flash.className = '';
    }, 120);
  }

  // ------------------------------------------------------------ radar
  drawRadar(match, ctx) {
    const w = this.radar.width;
    const h = this.radar.height;
    ctx.clearRect(0, 0, w, h);
    const pad = 8;
    const px = (x) => pad + ((x + 52.5) / 105) * (w - pad * 2);
    const pz = (z) => pad + ((z + 34) / 68) * (h - pad * 2);

    // pitch
    ctx.fillStyle = 'rgba(18, 70, 46, 0.75)';
    ctx.fillRect(pad, pad, w - pad * 2, h - pad * 2);
    ctx.strokeStyle = 'rgba(160, 220, 200, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
    ctx.beginPath();
    ctx.moveTo(w / 2, pad);
    ctx.lineTo(w / 2, h - pad);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, ((9.15 / 105) * (w - pad * 2)), 0, Math.PI * 2);
    ctx.stroke();

    // goals
    ctx.fillStyle = 'rgba(200, 255, 255, 0.5)';
    ctx.fillRect(pad - 2, pz(-3.66), 3, pz(3.66) - pz(-3.66));
    ctx.fillRect(w - pad - 1, pz(-3.66), 3, pz(3.66) - pz(-3.66));

    // players
    for (const p of match.players) {
      const isUser = p.team === match.userTeam;
      const club = p.team === 'home' ? match.homeClub : match.awayClub;
      ctx.beginPath();
      ctx.arc(px(p.x), pz(p.z), p === match.controlled ? 4.6 : p.isKeeper ? 3.4 : 3.0, 0, Math.PI * 2);
      ctx.fillStyle = p === match.controlled ? '#ffffff' : club.primary;
      ctx.fill();
      if (p === match.controlled) {
        ctx.strokeStyle = '#38e8b0';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (isUser) {
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }
    // ball
    const b = match.ball;
    ctx.beginPath();
    ctx.arc(px(b.x), pz(b.z), 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // ------------------------------------------------------------ screens
  showMenu(config, handlers) {
    this.menu.classList.remove('hidden');
    this.menu.innerHTML = '';
    const wrap = el('div', 'menu');

    // header
    const brand = el('div', 'brand');
    brand.innerHTML = `
      <div class="brand-mark">⚽</div>
      <div>
        <h1>FC<span>27</span> Night League</h1>
        <p>7-a-side · neon arena · instant football</p>
      </div>
    `;
    wrap.appendChild(brand);

    const grid = el('div', 'menu-grid');

    // left: setup
    const left = el('div', 'card');
    left.innerHTML = `<h3>Match Setup</h3><p class="sub">Pick your club, the challenge, and the length.</p>`;

    left.appendChild(el('div', 'field-label', 'Your Club'));
    const clubRow = el('div', 'club-row');
    const clubs = config.clubs;
    const selected = { club: config.club, difficulty: config.difficulty, length: config.length, camera: config.camera };
    clubs.forEach((c) => {
      const b = el('button', 'club clickable');
      b.innerHTML = `<div class="kit" style="background:linear-gradient(150deg, ${c.primary} 0 60%, ${c.secondary} 60% 100%)"></div><span>${c.short}</span>`;
      b.title = `${c.name} — ${c.motto}`;
      b.onclick = () => {
        selected.club = c.id;
        clubRow.querySelectorAll('.club').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
        updatePreview();
      };
      if (c.id === selected.club) b.classList.add('selected');
      clubRow.appendChild(b);
    });
    left.appendChild(clubRow);

    const preview = el('div', 'kit-preview');
    left.appendChild(preview);
    const updatePreview = () => {
      const c = clubs.find((x) => x.id === selected.club);
      preview.innerHTML = `<div class="shirt" style="background:linear-gradient(150deg, ${c.primary} 0 58%, ${c.secondary} 58% 100%)"></div><div class="num">27</div>`;
    };
    updatePreview();

    left.appendChild(el('div', 'field-label', 'Difficulty'));
    const diffWrap = el('div', 'options three');
    config.difficulties.forEach((d) => {
      const b = el('button', 'opt clickable', `${d.label}<small>${d.blurb}</small>`);
      b.onclick = () => {
        selected.difficulty = d.id;
        diffWrap.querySelectorAll('.opt').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
      };
      if (d.id === selected.difficulty) b.classList.add('selected');
      diffWrap.appendChild(b);
    });
    left.appendChild(diffWrap);

    left.appendChild(el('div', 'field-label', 'Match Length'));
    const lenWrap = el('div', 'options two');
    config.lengths.forEach((d) => {
      const b = el('button', 'opt clickable', `${d.label}<small>${d.blurb}</small>`);
      b.onclick = () => {
        selected.length = d.id;
        lenWrap.querySelectorAll('.opt').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
      };
      if (d.id === selected.length) b.classList.add('selected');
      lenWrap.appendChild(b);
    });
    left.appendChild(lenWrap);

    const startRow = el('div', 'start-row');
    startRow.style.marginTop = '18px';
    const startBtn = el('button', 'btn primary clickable', 'Kick Off ▸');
    startBtn.onclick = () => handlers.start({ ...selected });
    startRow.appendChild(startBtn);
    left.appendChild(startRow);

    grid.appendChild(left);

    // right: controls + leaderboard
    const right = el('div');
    right.style.display = 'grid';
    right.style.gap = '18px';

    const tips = el('div', 'card');
    tips.innerHTML = `
      <h3>Controls</h3><p class="sub">Keyboard, mouse or touch — it all works.</p>
      <div class="tips">
        <div><span class="kbd">W A S D</span><span>Move — your player auto-selects the closest to the ball.</span></div>
        <div><span class="kbd">SHIFT</span><span>Sprint. Watch the stamina bar.</span></div>
        <div><span class="kbd">SPACE</span><span>Pass to the teammate in your run direction.</span></div>
        <div><span class="kbd">J / CLICK</span><span>Shoot — hold for power, aim with the stick.</span></div>
        <div><span class="kbd">K</span><span>Tackle / press when you don't have the ball.</span></div>
        <div><span class="kbd">C</span><span>Change camera. <span class="kbd">M</span> mutes.</span></div>
      </div>
    `;
    right.appendChild(tips);

    const lb = el('div', 'panel');
    lb.style.padding = '18px';
    lb.innerHTML = `<h3 style="margin:0 0 4px;font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:var(--dim)">Leaderboard</h3><p class="sub" style="font-size:11px;color:var(--faint);margin:0 0 12px">${handlers.leaderboardTag || 'Local records'}</p>`;
    const board = el('div', 'board');
    handlers.leaderboard.forEach((row, i) => {
      const r = el('div', `board-row ${row.me ? 'me' : ''}`);
      r.innerHTML = `<span class="pos">${i + 1}</span><span class="nm">${row.name}</span><span class="pts">${row.pts}</span>`;
      board.appendChild(r);
    });
    if (!handlers.leaderboard.length) {
      board.appendChild(
        el('div', 'board-empty', 'No results yet. Win a match to put your name up in lights.'),
      );
    }
    lb.appendChild(board);
    right.appendChild(lb);

    grid.appendChild(right);
    wrap.appendChild(grid);
    this.menu.appendChild(wrap);
    return { updatePreview };
  }

  showPause(match, handlers) {
    this.pause.classList.remove('hidden');
    this.pause.innerHTML = '';
    const card = el('div', 'panel overlay-card');
    card.innerHTML = `
      <div class="kicker">Match Paused</div>
      <div class="big" style="margin-top:10px">${match.score.home} – ${match.score.away}</div>
      <p>${match.homeClub.name} vs ${match.awayClub.name}</p>
    `;
    const actions = el('div', 'overlay-actions');
    const resume = el('button', 'btn primary clickable', 'Resume ▸');
    resume.onclick = handlers.resume;
    const restart = el('button', 'btn clickable', 'Restart');
    restart.onclick = handlers.restart;
    const quit = el('button', 'btn ghost clickable', 'Quit to Menu');
    quit.onclick = handlers.quit;
    actions.append(resume, restart, quit);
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
      <div style="font-family:var(--mono);font-size:30px;letter-spacing:.1em;margin:6px 0 2px">
        ${res.home} <span style="color:var(--faint)">–</span> ${res.away}
      </div>
      <p>${res.userClub.name} vs ${res.oppClub.name} · ${res.possession}% possession</p>
    `;
    const stats = el('div', 'stats-grid');
    const items = [
      [res.stats.user.shots, 'Shots'],
      [res.stats.user.onTarget, 'On Target'],
      [res.stats.user.passesDone, 'Passes'],
      [res.stats.user.tackles, 'Tackles'],
      [res.possession + '%', 'Possession'],
      [res.points, 'Points'],
    ];
    items.forEach(([v, l]) => {
      const s = el('div', 'stat', `<b>${v}</b><span>${l}</span>`);
      stats.appendChild(s);
    });
    card.appendChild(stats);

    const actions = el('div', 'overlay-actions');
    const again = el('button', 'btn primary clickable', 'Rematch ▸');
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

  showMenuAgain() {
    this.menu.classList.remove('hidden');
  }
}
