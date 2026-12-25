const { readGlassMaterial } = require('../../../../utils/dock-transparency');
const { readBlur } = require('../../../../utils/dock-blur');
const { regularGlass, backdrop } = require('../../../../utils/regular-glass/material');
const { PILL_RADIUS, createPill, aimPill, advancePill, pillLight } = require('./pill-motion');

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
    groupHasSelection: [],
    enterDelays: CAPSULE_ENTER_DELAYS,
    pillStyles: [],
    glassSizes: [],
  },

  observers: {
    'groups, selected'(groups, selected) {
      const groupHasSelection = groups.map(group => group.items.some(item => Boolean(selected[item.id])));
      if (groupHasSelection.length !== this.data.groupHasSelection.length ||
          groupHasSelection.some((value, index) => value !== this.data.groupHasSelection[index])) {
        this.setData({ groupHasSelection });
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
      this._blur = readBlur(wx);
      this._dpr = wx.getWindowInfo?.().pixelRatio || 2;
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
      query.exec(([stage, triggers, panels] = []) => {
        if (this._measurement !== request || !this.available()) return;
        if (stage?.height > 0 && this.data.openIndex < 0 && this._arrowsTop == null) {
          this._arrowsTop = Math.max(0, stage.height / 2 - ARROWS_HALF_HEIGHT);
          const arrowsStyle = `top:${this._arrowsTop.toFixed(2)}px;`;
          if (arrowsStyle !== this.data.arrowsStyle) this.setData({ arrowsStyle });
        }
        const count = this.data.groups.length;
        if (triggers?.length !== count || panels?.length !== count) return;
        if (!triggers.every(rect => rect.width && rect.height) || !panels.every(rect => rect.width && rect.height)) return;
        if (this._pills?.length === count && this._pills.every(({ closed, open }, index) =>
          Math.abs(closed.width - triggers[index].width) < 0.2 && Math.abs(closed.height - triggers[index].height) < 0.2 &&
          Math.abs(open.width - panels[index].width) < 0.2 && Math.abs(open.height - panels[index].height) < 0.2)) return;
        this.stopFrame();
        this._pills = triggers.map((rect, index) => createPill(rect, panels[index], index === this.data.openIndex));
        this._styles = this._pills.map(pill => this.pillStyle(pill));
        // Both surfaces are measured once at their own layout size. Never
        // remeasure a changing box or reuse a 56px pill as a full card.
        const glassSizes = this._pills.map(({ closed, open }) => ({
          closed: 'width:' + closed.width + 'px;height:' + closed.height + 'px;',
          open: 'width:' + open.width + 'px;height:' + open.height + 'px;',
        }));
        this.setData({ pillStyles: this._styles, glassSizes });
        if (this._pendingIndex != null) {
          const index = this._pendingIndex;
          this._pendingIndex = null;
          this.setOpen(index);
        }
      });
    },

    pillStyle(pill) {
      const width = pill.width.x, height = pill.height.x;
      // Cross-fading scaled endpoint textures draws two incompatible rims.
      // Use the shared elastic edge at the current size until the endpoint.
      let surface = pill.expanded ? '--card-visibility:visible;--capsule-visibility:hidden;' : '';
      if (pill.moving) {
        const g = regularGlass(width, height, this._dpr || 2, this._blur, PILL_RADIUS);
        const { filter, bleedFilter, weight } = backdrop(g);
        surface = '--capsule-visibility:hidden;--morph-visibility:visible;' +
          '--morph-shadow:' + g.shadow * Math.SQRT2 + 'px;--morph-alpha:' + g.opacity +
          ';--morph-rim:' + g.rim + 'px;--morph-rim-alpha:' + (-g.bias * (3 - 2 * .92)) +
          ';--morph-filter:' + filter + ';--morph-bleed:' + bleedFilter + ';--morph-weight:' + weight + ';';
      }
      const light = pill.lit && pillLight(pill);
      const glow = light ? .12 * (1 - Math.exp(-light.intensity)) : 0;
      return 'width:' + width.toFixed(2) + 'px;height:' + height.toFixed(2) + 'px;' + surface +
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
      this.setData({ openIndex: -1, resetToClosed: true, pillStyles: [], glassSizes: [] });
    },

    stop() {
      this.stopFrame();
      this._preparation = this._measurement = this._pills = this._pendingIndex = null;
    },
  },
});
