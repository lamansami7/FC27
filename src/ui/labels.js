/**
 * HTML nameplate layer.
 *
 * Projecting to DOM instead of using canvas sprites keeps text razor sharp at
 * any resolution, lets us style with CSS, and costs almost nothing — we only
 * touch transform/opacity on pooled elements.
 */
export class LabelLayer {
  constructor(root) {
    this.root = root;
    this.el = document.createElement('div');
    this.el.id = 'labels';
    root.appendChild(this.el);
    this.pool = [];
    this.used = 0;
    this.enabled = true;
  }

  setEnabled(on) {
    this.enabled = on;
    this.el.style.display = on ? '' : 'none';
  }

  _acquire() {
    if (this.used < this.pool.length) return this.pool[this.used++];
    const node = document.createElement('div');
    node.className = 'nametag';
    node.innerHTML = '<span class="nt-dot"></span><span class="nt-name"></span>';
    this.el.appendChild(node);
    this.pool.push(node);
    this.used++;
    return node;
  }

  /**
   * @param {Array} entries output of World.projectLabels()
   */
  update(entries) {
    if (!this.enabled) return;
    this.used = 0;
    for (const e of entries) {
      // don't clutter: only the user's team, the selected player, and anyone close
      const show =
        e.selected ||
        (e.userTeam && e.dist < 42) ||
        e.dist < 26;
      if (!show) continue;

      const node = this._acquire();
      const name = node.lastChild;
      if (name.textContent !== e.player.name) name.textContent = e.player.name;
      // className/zIndex only change when selection or team does — cache them
      // instead of rewriting every frame for every visible tag.
      const cls = `nametag${e.selected ? ' selected' : ''}${e.userTeam ? ' us' : ' them'}`;
      if (node._fc27cls !== cls) {
        node._fc27cls = cls;
        node.className = cls;
      }
      const scale = Math.max(0.62, Math.min(1, 34 / Math.max(e.dist, 1)));
      node.style.transform = `translate3d(${e.x}px, ${e.y}px, 0) translate(-50%, -100%) scale(${scale})`;
      node.style.opacity = String(Math.min(1, Math.max(0.25, 1 - (e.dist - 30) / 60)));
      const z = 1000 - Math.round(e.dist);
      if (node._fc27z !== z) {
        node._fc27z = z;
        node.style.zIndex = String(z);
      }
    }
    // park the rest
    for (let i = this.used; i < this.pool.length; i++) {
      this.pool[i].style.opacity = '0';
    }
  }
}
