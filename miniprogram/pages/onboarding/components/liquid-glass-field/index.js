const { readBlur } = require('../../../../utils/dock-blur');
const { glassMaterialStyle } = require('../../../../utils/dock-transparency');
const { settingsForBlur } = require('../../../../custom-tab-bar/glass-settings');
const { createPopupRenderer } = require('../liquid-glass-select/popup-renderer');
const { PILL_RADIUS, EXPANDED_SIDE_EDGE_STRENGTH } = require('./card-material');

Component({
  properties: {
    active: Boolean,
    frameDriven: Boolean,
    expandedCard: Boolean,
    cardRadius: { type: Number, value: PILL_RADIUS },
  },

  data: {
    glassStyle: '', webgl: false, canvasStyle: '', resting: true,
    expandedSideEdgeStrength: EXPANDED_SIDE_EDGE_STRENGTH,
  },

  observers: {
    active(value) {
      if (value && this._visible) wx.nextTick(() => this.refresh());
      else {
        this._request = null;
        this._canvasWidth = this._canvasHeight = null;
        this.dispose();
        if (this.data.webgl) this.setData({ webgl: false });
      }
    },
  },

  lifetimes: {
    attached() {
      this._visible = true;
      this.syncMaterial();
    },
    ready() { this.refresh(); },
    detached() {
      this._visible = false;
      this._request = null;
      this.dispose();
    },
  },

  pageLifetimes: {
    show() {
      this._visible = true;
      this.syncMaterial();
      wx.nextTick(() => this.refresh());
    },
    hide() {
      this._visible = false;
      this._request = null;
    },
    resize() { this.draw(); },
  },

  methods: {
    animationCanvas() {
      return this.data.active && this._renderer?.canAnimate ? this._node : null;
    },

    refresh() {
      if (!this._visible || !this.data.active) return;
      if (!this.data.frameDriven) {
        this.draw();
        return;
      }
      const request = this._request = {};
      this.createSelectorQuery().select('#glass-field-canvas').fields({ node: true }).exec(rows => {
        if (request !== this._request || !this._visible || !this.data.active) return;
        this.attachRenderer(rows?.[0]?.node);
        if (this._frameGeometry) this.drawFrame(this._frameGeometry);
      });
    },

    syncMaterial() {
      const blur = readBlur(wx);
      this._material = settingsForBlur(blur);
      const glassStyle = `${glassMaterialStyle(blur)} --glass-field-opacity:${this._material.backdropOpacity / 100};`;
      if (glassStyle !== this.data.glassStyle) this.setData({ glassStyle });
    },

    draw() {
      if (!this._visible || !this.data.active || this.data.frameDriven) return;
      const request = this._request = {};
      this.createSelectorQuery().select('#glass-field-canvas').fields({ node: true, size: true }).exec(rows => {
        if (request !== this._request || !this._visible || !this.data.active) return;
        const { node, width, height } = rows?.[0] || {};
        if (!width || !height) return;
        this.attachRenderer(node);
        const { expandedCard, cardRadius } = this.data;
        this.paint({
          width, height, canvasWidth: width, canvasHeight: height,
          radius: expandedCard ? cardRadius : Math.min(width, height) / 2,
          sideEdgeStrength: expandedCard ? EXPANDED_SIDE_EDGE_STRENGTH : 1,
        });
      });
    },

    drawFrame(frame) {
      this._frameGeometry = frame;
      const patch = {};
      if (frame.resting !== this.data.resting) patch.resting = frame.resting;
      const active = this._visible && this.data.active;
      if (active && (frame.canvasWidth !== this._canvasWidth || frame.canvasHeight !== this._canvasHeight)) {
        this._canvasWidth = frame.canvasWidth;
        this._canvasHeight = frame.canvasHeight;
        patch.canvasStyle = `width:${frame.canvasWidth}px;height:${frame.canvasHeight}px;`;
      }
      if (Object.keys(patch).length) this.setData(patch);
      if (active && !frame.resting) this.paint(frame);
    },

    paint({ width, height, canvasWidth, canvasHeight, radius, light = null, sideEdgeStrength }) {
      if (!this._renderer?.isReady) return;
      const dpr = wx.getWindowInfo().pixelRatio || 1;
      const layout = { canvasWidth, canvasHeight };
      const body = { x: width / 2, y: height / 2, hx: width / 2, hy: height / 2, radius: Math.min(radius, width / 2, height / 2) };
      const shape = { body, blob: null, outside: 0, light, sideEdgeStrength, separateFill: this.data.expandedCard };
      const webgl = this._renderer.draw(Math.round(canvasWidth * dpr), Math.round(canvasHeight * dpr), {
        layout, shape, material: this._material,
      }).ok;
      if (webgl !== this.data.webgl) this.setData({ webgl });
    },

    attachRenderer(node) {
      if (node === this._node && this._renderer?.isReady) return;
      this.dispose();
      if (!node) return;
      this._node = node;
      this._renderer = createPopupRenderer(node);
      this._lost = event => {
        event?.preventDefault?.();
        this._request = null;
        if (this.data.webgl) this.setData({ webgl: false });
      };
      this._restored = () => {
        this.dispose();
        this.refresh();
      };
      try {
        node.addEventListener?.('webglcontextlost', this._lost);
        node.addEventListener?.('webglcontextrestored', this._restored);
      } catch (_) { /* Some Canvas nodes omit context events. */ }
    },

    dispose() {
      try {
        this._node?.removeEventListener?.('webglcontextlost', this._lost);
        this._node?.removeEventListener?.('webglcontextrestored', this._restored);
      } catch (_) { /* Some Canvas nodes omit context events. */ }
      this._renderer?.dispose();
      this._node = this._renderer = null;
    },
  },
});
