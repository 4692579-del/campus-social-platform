const { readGlassMaterial } = require('../../../../utils/dock-transparency');
const { createPill, aimPill, advancePill, pillLight } = require('./pill-motion');
const { listCardClip } = require('../profile-card');

const ARROWS_HALF_HEIGHT = 46;
const CAPSULE_ENTER_DELAYS = [171, 343, 529, 729, 943];
const clock = () => typeof performance === 'object' ? performance.now() : Date.now();

Component({
  properties: {
    active: Boolean,
    leaving: Boolean,
    enterReady: Boolean,
    enterPhase: { type: String, value: 'a' },
    groups: Array,
    selected: Object,
  },

  data: {
    openIndex: -1,
    resetToClosed: false,
    glassStyle: '',
    arrowsStyle: '',
    groupCounts: [],
    countOwners: [],
    routes: {},
    enterDelays: CAPSULE_ENTER_DELAYS,
    pillStyles: [],
    listCardClip,
  },

  observers: {
    'groups, selected'(groups, selected) {
      const picked = groups.map(group => group.items.filter(item => selected[item.id]));
      const groupCounts = picked.map(items => items.length);
      const countOwners = picked.map(items => items[0]?.id || '');
      if (groupCounts.length !== this.data.groupCounts.length ||
          groupCounts.some((count, i) => count !== this.data.groupCounts[i] || countOwners[i] !== this.data.countOwners[i])) {
        this.setData({ groupCounts, countOwners });
      }
    },
    'active, leaving'(active, leaving) {
      if (!this._visible) return;
      if (active) this.prepare();
      else if (leaving) this.stop();
      else this.reset();
    },
  },

  lifetimes: {
    attached() {
      this.syncGlassStyle();
    },
    ready() {
      this._visible = true;
      this.prepare();
    },
    detached() {
      this._visible = false;
      this.stop();
    },
  },

  pageLifetimes: {
    show() {
      this._visible = true;
      this.syncGlassStyle();
      this.prepare();
    },
    hide() {
      this._visible = false;
      this.reset();
    },
    resize() {
      this._arrowsTop = null;
      this.measure();
    },
  },

  methods: {
    available() { return this._visible && this.data.active; },

    syncGlassStyle() {
      const glassStyle = readGlassMaterial(wx);
      if (glassStyle !== this.data.glassStyle) this.setData({ glassStyle });
    },

    prepare() {
      if (!this.available()) return;
      const request = this._preparation = {};
      wx.nextTick(() => {
        if (this._preparation !== request || !this.available()) return;
        this.measure();
      });
    },

    measure() {
      if (!this.available()) return;
      const request = this._measurement = {};
      const query = this.createSelectorQuery();
      query.select('.interest-accordion').boundingClientRect();
      query.selectAll('.interest-heading').boundingClientRect();
      query.selectAll('.interest-panel').boundingClientRect();
      query.selectAll('.chip-slot').boundingClientRect();
      query.exec(([stage, triggers, panels, slots] = []) => {
        if (this._measurement !== request || !this.available()) return;
        if (stage?.height > 0 && this.data.openIndex < 0 && this._arrowsTop == null) {
          this._arrowsTop = Math.max(0, stage.height / 2 - ARROWS_HALF_HEIGHT);
          const arrowsStyle = `top:${this._arrowsTop.toFixed(2)}px;`;
          if (arrowsStyle !== this.data.arrowsStyle) this.setData({ arrowsStyle });
        }
        const count = this.data.groups.length;
        if (triggers?.length !== count || panels?.length !== count) return;
        if (!triggers.every(rect => rect.width && rect.height) || !panels.every(rect => rect.width && rect.height)) return;
        // Slots never transform. Measure once in panel coordinates, independent of scroll and pill motion.
        if (slots?.length) {
          const routes = {};
          for (const slot of slots) {
            const i = Number(slot.dataset.groupIndex);
            const panel = panels[i];
            if (!panel || !slot.width || !slot.height) continue;
            // The external 20px badge starts 2px past the right edge and 6px above the pill.
            const dx = triggers[i].width + 12 - (slot.left - panel.left + slot.width / 2);
            const dy = 4 - (slot.top - panel.top + slot.height / 2);
            const dot = 20 / slot.height;
            routes[slot.dataset.id] = '--dx:' + dx.toFixed(2) + 'px;--dy:' + dy.toFixed(2) +
              'px;--dot:' + dot.toFixed(4) + ';--squeeze:' + (20 / slot.width).toFixed(4) + ';';
          }
          if (Object.keys(routes).some(id => routes[id] !== this.data.routes[id])) this.setData({ routes });
        }
        if (this._pills?.length === count && this._pills.every(({ closed, open }, index) =>
          Math.abs(closed.width - triggers[index].width) < 0.2 && Math.abs(closed.height - triggers[index].height) < 0.2 &&
          Math.abs(open.width - panels[index].width) < 0.2 && Math.abs(open.height - panels[index].height) < 0.2)) return;
        this.stopFrame();
        this._pills = triggers.map((rect, index) => createPill(rect, panels[index], index === this.data.openIndex));
        this._styles = this._pills.map(pill => this.pillStyle(pill));
        this.setData({ pillStyles: this._styles });
        if (this._pendingIndex != null) {
          const index = this._pendingIndex;
          this._pendingIndex = null;
          this.setOpen(index);
        }
      });
    },

    pillStyle(pill) {
      const width = pill.width.x, height = pill.height.x;
      // Derive the reversible flight from the card's actual size, without a second timer.
      const span = pill.open.height - pill.closed.height;
      const folded = span ? Math.max(0, Math.min(1, (pill.open.height - height) / span)) : Number(!pill.expanded);
      const smooth = x => x * x * (3 - 2 * x);
      const shrink = smooth(Math.min(1, folded / .34));
      const merge = smooth(Math.max(0, (folded - .90) / .10));
      const light = pill.lit && pillLight(pill);
      const glow = light ? .12 * (1 - Math.exp(-light.intensity)) : 0;
      return 'width:' + width.toFixed(2) + 'px;height:' + height.toFixed(2) + 'px;' +
        '--flight-ready:visible;--fly-x:' + folded.toFixed(5) + ';--fly-y:' + (folded * (1.45 - .45 * folded)).toFixed(5) +
        ';--shrink:' + shrink.toFixed(5) + ';--merge:' + merge.toFixed(5) + ';' +
        '--reach:' + (light?.radius || 1).toFixed(2) + 'px;--glow:' + glow.toFixed(4) + ';';
    },

    openGroup(event) {
      this.setOpen(Number(event.currentTarget.dataset.index));
    },

    moveGroup(event) {
      this.setOpen(this.data.openIndex + Number(event.currentTarget.dataset.offset));
    },

    closeGroup() { this.setOpen(-1); },

    setOpen(index) {
      if (!this.available() || this.data.openIndex === index || !Number.isInteger(index)) return;
      if (index < -1 || index >= this.data.groups.length) return;
      if (!this._pills) {
        this._pendingIndex = index;
        this.measure();
        return;
      }
      this._pills.forEach((pill, i) => aimPill(pill, i === index));
      this.setData({ openIndex: index, resetToClosed: false });
      if (!this._cancelFrame) this.schedule();
    },

    pickInterest(event) {
      if (!this.available() || Number(event.currentTarget.dataset.groupIndex) !== this.data.openIndex) return;
      this.triggerEvent('pick', { id: event.currentTarget.dataset.id });
    },

    schedule() {
      const tick = () => {
        if (this._tick !== tick || !this.available()) return;
        this._cancelFrame = null;
        const now = clock();
        const dt = this._last == null ? 1 / 60 : Math.min(1 / 30, Math.max(0, (now - this._last) / 1000));
        this._last = now;
        const patch = {};
        let moving = false;
        for (const [index, pill] of this._pills.entries()) {
          if (!pill.moving && !pill.lit) continue;
          const animating = advancePill(pill, dt);
          if (pill.expanded || pill.moving) {
            moving = animating || moving;
          } else {
            pill.lit = false;
          }
          const style = this.pillStyle(pill);
          if (style !== this._styles[index]) {
            this._styles[index] = style;
            patch[`pillStyles[${index}]`] = style;
          }
        }
        if (Object.keys(patch).length) this.setData(patch);
        if (moving) this.schedule();
        else this._last = null;
      };
      this._tick = tick;
      const handle = setTimeout(tick, 1000 / 60);
      this._cancelFrame = () => clearTimeout(handle);
    },

    stopFrame() {
      this._cancelFrame?.();
      this._cancelFrame = this._tick = this._last = null;
    },

    reset() {
      this.stop();
      if (this.data.openIndex < 0 && !this.data.pillStyles.length) return;
      this._arrowsTop = null;
      this.setData({ openIndex: -1, resetToClosed: true, pillStyles: [] });
    },

    stop() {
      this.stopFrame();
      this._preparation = this._measurement = this._pills = this._pendingIndex = null;
    },
  },
});
