const { defaultClock } = require('../../../../utils/liquid-glass-lens');
const { readBlur } = require('../../../../utils/dock-blur');
const { glassMaterialStyle } = require('../../../../utils/dock-transparency');
const { settingsForBlur } = require('../../../../custom-tab-bar/glass-settings');
const { PopupMotion } = require('./popup-motion');
const { createPopupRenderer } = require('./popup-renderer');

const PANEL_GAP = 12;
const PANEL_RADIUS = 24;
// The website demo reveals four rows, including its disabled final row.
const REFERENCE_OPTION_COUNT = 4;
const CANVAS_PAD = 28;
const CANVAS_BOTTOM = 56;

Component({
  properties: {
    label: String,
    placeholder: String,
    options: Array,
    value: String,
    disabled: Boolean,
  },

  data: {
    selectedLabel: '', glassStyle: '', expanded: false, mounted: false, interactive: false,
    webgl: false, canvasVisible: false, canvasStyle: '', panelGapStyle: `--glass-select-panel-gap:${PANEL_GAP}px;`, swayStyle: '', optionStyles: [],
    restingStyle: '', rimReady: false,
  },

  observers: {
    'value, options'(value, options) {
      this.setData({ selectedLabel: options?.find(option => option.key === value)?.label || '' });
    },
    disabled(value) {
      if (value && this._motion) this.reset();
      else if (this._motion) wx.nextTick(() => this.prepare());
    },
  },

  lifetimes: {
    attached() {
      this._motion = new PopupMotion(REFERENCE_OPTION_COUNT);
      // Keep the painted fallback visible until every piece of the shader rim is decoded.
      this._rimParts = new Set();
      this._pageVisible = true;
      this.syncMaterial();
    },
    ready() { this.prepare(); },
    detached() {
      this._pageVisible = false;
      this._detached = true;
      this.stop();
      this.disposeRenderer();
    },
  },

  pageLifetimes: {
    show() {
      this._pageVisible = true;
      this.syncMaterial();
      this._renderer?.invalidate();
      if (this._motion) wx.nextTick(() => this.prepare());
    },
    hide() {
      this._pageVisible = false;
      this.reset();
    },
    resize() {
      this.reset();
      this.prepare();
    },
  },

  methods: {
    available() { return !this._detached && this._pageVisible && !this.data.disabled; },

    syncMaterial() {
      const blur = readBlur(wx);
      this._material = settingsForBlur(blur);
      const glassStyle = glassMaterialStyle(blur);
      const restingStyle = `background-color:rgba(255,255,255,${this._material.backdropOpacity / 100});`;
      if (glassStyle !== this.data.glassStyle || restingStyle !== this.data.restingStyle) this.setData({ glassStyle, restingStyle });
    },

    onRimLoad(event) {
      if (this._detached) return;
      this._rimParts.add(event.currentTarget.dataset.part);
      if (this._rimParts.size === 3 && !this.data.rimReady) this.setData({ rimReady: true });
    },

    onRimError(event) {
      if (this._detached) return;
      this._rimParts.delete(event.currentTarget.dataset.part);
      if (this.data.rimReady) this.setData({ rimReady: false });
    },

    prepare() {
      if (!this.available()) return;
      const epoch = this._epoch = (this._epoch || 0) + 1;
      const query = this.createSelectorQuery();
      query.select('#glass-popup-canvas').fields({ node: true });
      query.select('.glass-select-trigger').boundingClientRect();
      query.select('.glass-select-panel').boundingClientRect();
      query.exec(rows => {
        if (!this.available() || epoch !== this._epoch) return;
        const [canvas, trigger, panel] = rows || [];
        if (!trigger?.width || !trigger.height || !panel?.height) {
          if (this._placing) this.fallback();
          return;
        }
        this._triggerRect = trigger;
        const { pixelRatio } = wx.getWindowInfo();
        const panelHeight = panel.height;
        const panelTop = trigger.height + PANEL_GAP;
        const canvasWidth = trigger.width + 2 * CANVAS_PAD;
        const canvasHeight = panelTop + panelHeight + CANVAS_PAD + CANVAS_BOTTOM;
        const dpr = pixelRatio || 1;
        this._layout = {
          width: trigger.width, triggerHeight: trigger.height, triggerY: CANVAS_PAD,
          direction: 1, panelY: panelTop + CANVAS_PAD, panelHeight, panelRadius: PANEL_RADIUS, pad: CANVAS_PAD,
          canvasWidth, canvasHeight, bufferWidth: Math.round(canvasWidth * dpr), bufferHeight: Math.round(canvasHeight * dpr),
        };
        this.attachRenderer(canvas?.node);
        this.setData({
          canvasStyle: `left:${-CANVAS_PAD}px;top:${-CANVAS_PAD}px;width:${canvasWidth}px;height:${canvasHeight}px;`,
        }, () => {
          if (!this.available() || epoch !== this._epoch) return;
          this._placing = false;
          this._placementReady = true;
          if (!this._renderer?.canAnimate || !this.draw(this.data.mounted)) {
            if (this._goal || this.data.webgl) this.fallback();
            return;
          }
          const activate = () => {
            if (this.available() && epoch === this._epoch && (this._goal || this._pressed)) this.start();
          };
          if (this.data.webgl) activate();
          else this.setData({ webgl: true }, activate);
        });
      });
    },

    attachRenderer(node) {
      if (this._canvas === node && this._renderer?.isReady && !this._rendererNeedsRebuild) return;
      this.stop();
      this.disposeRenderer();
      if (!node) return;
      this._canvas = node;
      this._renderer = createPopupRenderer(node);
      this._rendererNeedsRebuild = false;
      this._lost = event => {
        event?.preventDefault?.();
        if (this._detached || this._canvas !== node) return;
        this._epoch = (this._epoch || 0) + 1;
        this.fallback();
      };
      this._restored = () => {
        if (this._detached || this._canvas !== node) return;
        this.stop();
        this.disposeRenderer();
        this._placementReady = false;
        if (this.available() && !this.data.mounted) this.prepare();
      };
      try {
        node.addEventListener?.('webglcontextlost', this._lost);
        node.addEventListener?.('webglcontextrestored', this._restored);
      } catch (_) { /* Some mini program Canvas nodes omit context events. */ }
    },

    disposeRenderer() {
      try {
        this._canvas?.removeEventListener?.('webglcontextlost', this._lost);
        this._canvas?.removeEventListener?.('webglcontextrestored', this._restored);
      } catch (_) { /* Some mini program Canvas nodes omit context events. */ }
      this._renderer?.dispose();
      this._canvas = this._renderer = null;
    },

    press(event) {
      if (!this.available()) return;
      this._pressed = true;
      const touch = event.touches?.[0];
      const trigger = this._placementReady ? this._triggerRect : null;
      const x = trigger && touch ? touch.clientX - trigger.left - trigger.width / 2 : 0;
      const y = trigger && touch ? touch.clientY - trigger.top - trigger.height / 2 : 0;
      const width = trigger?.width || 0;
      const height = trigger?.height || 0;
      this._motion.lightAt(Math.max(-width / 2, Math.min(width / 2, x)),
        Math.max(-height / 2, Math.min(height / 2, y)), !this._goal);
      if (!this._placementReady && !this._placing && !this.data.mounted) {
        this._placing = true;
        this.prepare();
      }
      if (this.data.webgl) this.start();
    },

    release() {
      this._pressed = false;
      if (this.data.webgl) this.start();
    },

    toggle() {
      if (!this.available()) return;
      if (this._goal) {
        this.close();
        return;
      }
      this._goal = true;
      this._pressed = false;
      this.setData({ expanded: true, interactive: false });
      if (this.data.mounted || this._placementReady) this.start();
      else if (!this._placing) {
        this._placing = true;
        this.prepare();
      }
    },

    pressOption(event) {
      if (!this.available() || !this.data.interactive || !this.data.webgl || !this._triggerRect) return;
      const touch = event.touches?.[0];
      if (!touch) return;
      const { left, top, width, height } = this._triggerRect;
      this._motion.lightAt(touch.clientX - left - width / 2, touch.clientY - top - height / 2, false, true);
      this.start();
    },

    choose(event) {
      if (!this.available() || !this._goal || !this.data.interactive) return;
      const key = event.currentTarget.dataset.key;
      if (!this.data.options.some(option => option.key === key)) return;
      this.close();
      this.triggerEvent('change', { value: key });
    },

    anchorScrolled(scrollTop) {
      if (!Number.isFinite(scrollTop)) return;
      const dy = scrollTop - (this._scrollTop || 0);
      this._scrollTop = scrollTop;
      if (dy && this._triggerRect) this._triggerRect.top -= dy;
    },

    close() {
      if (!this._goal) return;
      this._goal = false;
      this._pressed = false;
      this.setData({ expanded: false, interactive: false });
      if (this.data.mounted) this.start();
    },

    draw(panelPresent, canvasVisible = this.data.canvasVisible) {
      if (!this._layout || !this._renderer?.isReady) return false;
      const layout = this._layout;
      const shape = this._motion.shape(layout, panelPresent);
      const result = this._renderer.draw(layout.bufferWidth, layout.bufferHeight, { layout, shape, material: this._material });
      if (!result.ok) {
        this._rendererNeedsRebuild = true;
        return false;
      }
      const { y, sx, sy } = shape.sway;
      const patch = {};
      if (canvasVisible !== this.data.canvasVisible) patch.canvasVisible = canvasVisible;
      const swayStyle = `transform:translateY(${y.toFixed(2)}px) scale(${sx.toFixed(4)},${sy.toFixed(4)});`;
      if (swayStyle !== this.data.swayStyle) patch.swayStyle = swayStyle;
      if (panelPresent) {
        const options = this.data.options;
        const optionStyles = options.map((_, index) => {
          const option = this._motion.option(index, options.length);
          return `opacity:${option.opacity.toFixed(3)};transform:translateY(${option.y.toFixed(2)}px);`;
        });
        if (optionStyles.some((style, index) => style !== this.data.optionStyles[index])) patch.optionStyles = optionStyles;
        const interactive = Boolean(this._goal && this._motion.reveal > 0);
        if (interactive !== this.data.interactive) patch.interactive = interactive;
      }
      if (Object.keys(patch).length) this.setData(patch);
      return true;
    },

    start() {
      if (!this.available() || this._placing) return;
      if (!this.data.webgl || !this._renderer?.isReady) {
        this.fallback();
        return;
      }
      if (this._goal && !this.data.mounted) {
        this.setData({ mounted: true, optionStyles: this.data.options.map(() => 'opacity:0;') });
      }
      if (this._frame != null) return;
      this._renderer.invalidate();
      const tick = timestamp => {
        if (this._tick !== tick || !this.available()) return;
        this._frame = null;
        const now = Number.isFinite(timestamp) ? timestamp : defaultClock();
        const dt = this._last == null ? 1 / 60 : Math.max(0, Math.min(1 / 30, (now - this._last) / 1000));
        this._last = now;
        const goal = Boolean(this._goal && this.data.mounted);
        const moving = this._motion.step(dt, goal, this._pressed, this.data.options.length, this._layout.width, this.data.mounted);
        const panelPresent = Boolean(goal || this._motion.open.x >= 0.004);
        if (!this.draw(panelPresent, panelPresent || moving)) {
          this.fallback();
          return;
        }
        if (!panelPresent && this.data.mounted) this.setData({ mounted: false, interactive: false });
        if (moving) this._frame = this._renderer.requestFrame(tick);
        else this.stop();
      };
      this._tick = tick;
      this._frame = this._renderer.requestFrame(tick);
    },

    stop() {
      if (this._frame != null) this._renderer?.cancelFrame(this._frame);
      this._frame = this._tick = this._last = null;
    },

    fallback() {
      this.stop();
      this._placementReady = this._placing = false;
      this._motion.reset();
      const open = Boolean(this._goal);
      this.setData({ webgl: false, canvasVisible: false, expanded: open, interactive: open, mounted: open, swayStyle: '', optionStyles: [] });
    },

    reset() {
      this._epoch = (this._epoch || 0) + 1;
      this._goal = this._pressed = false;
      this._placementReady = this._placing = false;
      this.stop();
      this._motion.reset();
      this.setData({ canvasVisible: false, expanded: false, interactive: false, mounted: false, swayStyle: '', optionStyles: [] });
    },
  },
});
