const { campusMediaPath } = require('../../utils/campus');
const { hasDecodedSize, rememberSize } = require('../../utils/post-image-layout');
Component({
  properties: { news: Boolean, src: String, mode: { type: String, value: 'aspectFill' }, lazyLoad: { type: Boolean, value: true } },
  data: { nodes: [], ready: false, failed: false, known: false, active: false },
  observers: { src(value) { this.syncSource(value); } },
  lifetimes: {
    attached() { this.syncSource(this.data.src); },
    ready() { this._mounted = true; this.observeLoading(); },
    detached() { this._dead = true; this.stopObserving(); },
  },
  pageLifetimes: {
    hide() { this._hidden = true; this.syncActivity(); },
    show() { this._hidden = false; this.syncActivity(); },
  },
  methods: {
    stopObserving() {
      const observer = this._visibility;
      this._visibility = null;
      observer?.disconnect();
    },
    observeLoading() {
      if (!this._mounted || this._dead || this._visibility || this.data.ready || this.data.failed) return;
      if (typeof this.createIntersectionObserver !== 'function') { this._inViewport = true; this.syncActivity(); return; }
      try {
        const observer = this._visibility = this.createIntersectionObserver({ thresholds: [0] });
        observer.relativeToViewport({ top: 100, bottom: 100 }).observe('.media-frame', result => {
          if (this._dead || observer !== this._visibility) return;
          this._inViewport = result.intersectionRatio > 0; this.syncActivity();
        });
      } catch (error) {
        this.stopObserving();
        this._inViewport = true; this.syncActivity();
      }
    },
    syncSource(value) {
      const src = typeof value === 'string' ? value : '';
      if (this._dead || this._source === src) return;
      this._source = src; this._generation = (this._generation || 0) + 1;
      // 只在真正换图时换原生节点，加载/切页/点赞都不重建image或重写src。
      if (!src) this.stopObserving();
      if (!this._visibility) this._inViewport = false;
      this.setData({ active: Boolean(this._inViewport && !this._hidden), nodes: src ? [{ key: this._generation, src }] : [], ready: false, failed: !src, known: hasDecodedSize(src) });
      this.observeLoading();
    },
    syncActivity() {
      if (this._dead || this.data.ready || this.data.failed) return;
      const active = Boolean(this._inViewport && !this._hidden);
      if (active !== this.data.active) this.setData({ active });
    },
    current(event) { return !this._dead && Number(event.currentTarget.dataset.key) === this._generation; },
    loaded(event) {
      if (!this.current(event) || this.data.ready) return;
      const width = Number(event.detail.width), height = Number(event.detail.height);
      if (!(width > 0 && height > 0)) { this.loadFailed(event); return; }
      // 复用既有256项公开成品尺寸缓存，不缓存私有原件、临时URL或图片数据。
      if (this._source.startsWith('cloud://') && this._source.includes('/square-media/')) rememberSize(this._source, width, height);
      this.stopObserving();
      this.setData({ ready: true, failed: false, active: false, ...(this._hidden ? { known: true } : {}) });
      this.triggerEvent('load', { width, height });
    },
    loadFailed(event) {
      if (!this.current(event) || this.data.ready || this.data.failed) return;
      const fail = () => {
        if (!this.current(event) || this.data.ready || this.data.failed) return;
        this.stopObserving();
        this.setData({ failed: true, active: false });
        this.triggerEvent('error', { errMsg: '图片暂时无法加载' });
      };
      const source = this._source, key = campusMediaPath(source);
      if (!key || this._campusRenewal === key || this._hidden) { fail(); return; }
      this._campusRenewal = key;
      require('../../services/square').renewCampusMedia(source).then(url => {
        if (!this.current(event) || this._hidden) return;
        if (url === source) { fail(); return; }
        this.syncSource(url);
      }, fail);
    },
  },
});
