const { readGlassMaterial } = require('../../../../utils/dock-transparency');
const { PILL_RADIUS, createPill, aimPill, advancePill, pillLight, pillSideEdgeStrength } = require('./pill-motion');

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
    livePills: [],
    groupHasSelection: [],
    enterDelays: CAPSULE_ENTER_DELAYS,
    pillStyles: [],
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
      const glassStyle = readGlassMaterial(wx);
      if (glassStyle !== this.data.glassStyle) this.setData({ glassStyle });
    },

    prepare() {
      if (!this.available()) return;
      const request = this._preparation = {};
      wx.nextTick(() => {
        if (this._preparation !== request || !this.available()) return;
        this._surfaces = this.selectAllComponents('.interest-glass');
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
        this.setData({ pillStyles: this._styles, livePills: this._pills.map(pill => pill.expanded) });
        this._pills.forEach((_, index) => this.paint(index));
        if (this._pendingIndex != null) {
          const index = this._pendingIndex;
          this._pendingIndex = null;
          this.setOpen(index);
        }
      });
    },

    pillStyle(pill) {
      return `width:${pill.width.x.toFixed(2)}px;height:${pill.height.x.toFixed(2)}px;--dock-glass-rim-side-strength:${pillSideEdgeStrength(pill).toFixed(4)};`;
    },

    paint(index) {
      const pill = this._pills?.[index];
      if (!pill) return;
      this._surfaces?.[index]?.drawFrame({
        width: pill.width.x,
        height: pill.height.x,
        canvasWidth: pill.canvasWidth,
        canvasHeight: pill.canvasHeight,
        radius: PILL_RADIUS,
        resting: pill.height.x === pill.closed.height && pill.width.x === pill.closed.width,
        light: pillLight(pill),
        sideEdgeStrength: pillSideEdgeStrength(pill),
      });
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
      this.setData({ openIndex: index, resetToClosed: false, livePills: this._pills.map(pill => pill.expanded || pill.moving) });
      if (index >= 0) this.paint(index);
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
        const redraw = [];
        for (const [index, pill] of this._pills.entries()) {
          if (!pill.moving && !pill.lit) continue;
          const animating = advancePill(pill, dt);
          if (pill.expanded || pill.moving) {
            moving = animating || moving;
          } else {
            patch['livePills[' + index + ']'] = false;
            pill.lit = false;
          }
          redraw.push(index);
          const style = this.pillStyle(pill);
          if (style !== this._styles[index]) {
            this._styles[index] = style;
            patch[`pillStyles[${index}]`] = style;
          }
        }
        if (Object.keys(patch).length) this.setData(patch);
        for (const index of redraw) this.paint(index);
        if (moving) this.schedule();
        else this._last = null;
      };
      this._tick = tick;
      const index = this._pills.findIndex(pill => pill.expanded || pill.moving);
      const node = this._surfaces?.[index]?.animationCanvas();
      if (node) {
        const handle = node.requestAnimationFrame(tick);
        this._cancelFrame = () => node.cancelAnimationFrame(handle);
      } else {
        const handle = setTimeout(tick, 1000 / 60);
        this._cancelFrame = () => clearTimeout(handle);
      }
    },

    stopFrame() {
      this._cancelFrame?.();
      this._cancelFrame = this._tick = this._last = null;
    },

    reset() {
      this.stop();
      if (this.data.openIndex < 0 && !this.data.livePills.some(Boolean)) return;
      this._arrowsTop = null;
      this.setData({ openIndex: -1, resetToClosed: true, livePills: [], pillStyles: [] });
    },

    stop() {
      this.stopFrame();
      this._preparation = this._measurement = this._pills = this._surfaces = this._pendingIndex = null;
    },
  },
});
