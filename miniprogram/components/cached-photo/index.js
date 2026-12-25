const images = require('../../services/image-cache');
Component({
  properties: { src: String, mode: { type: String, value: 'aspectFill' }, lazyLoad: Boolean, news: Boolean, managed: Boolean, active: Boolean },
  data: { layers: [] },
  observers: {
    src() { if (this._attached) this.prepare(); },
    active(value) { if (value && this.data.managed && this._attached) this.start(); },
  },
  lifetimes: {
    attached() { this._attached = true; this.prepare(); },
    ready() {
      if (this.data.managed) return;
      if (!this.data.lazyLoad || !this.createIntersectionObserver) { this._visible = true; return this.start(); }
      try {
        this._observer = this.createIntersectionObserver();
        this._observer.relativeToViewport({ top: 100, bottom: 100 }).observe('.frame', entry => {
          if (entry.intersectionRatio > 0) { this._visible = true; this.start(); this._observer?.disconnect(); }
        });
      } catch (_) { this._visible = true; this.start(); }
    },
    detached() { this._attached = false; this._observer?.disconnect(); this._ticket = null; },
  },
  methods: {
    prepare() {
      const src = this.data.src;
      if (this._ticket?.src === src) return;
      const ticket = this._ticket = { src };
      const folder = src?.match(/^(cloud:\/\/[^/]+\/avatars\/[^/]+)\//)?.[1];
      if (!folder || folder !== this._folder) {
        this._shown = null;
        if (this.data.layers.length) this.setData({ layers: [] });
      }
      this._folder = folder;
      if (!src) return;
      const visible = !this.data.lazyLoad || (this.data.managed ? this.data.active : this._visible);
      const campus = src.includes('/campus-media/') && require('../../utils/campus').campusMediaPath(src);
      if (campus || /^cloud:\/\/[^/]+\/square-uploads\//.test(src)) {
        ticket.privateMedia = true;
        if (visible) this.start();
        return;
      }
      if (visible || !this.data.managed && !images.eligible(src, this.data.news)) this.start();
    },
    start() {
      const ticket = this._ticket;
      if (!ticket?.src || ticket.started || !this._attached) return;
      ticket.started = true;
      if (ticket.privateMedia) {
        require('../../services/post-images').resolveFiles([ticket.src]).then(([url]) => this.stage(ticket, url), () => {
          if (this._attached && ticket === this._ticket) this.triggerEvent('error', { errMsg: '图片暂时无法加载' });
        });
        return;
      }
      if (!images.eligible(ticket.src, this.data.news)) return this.stage(ticket, ticket.src);
      images.resolve(ticket.src, this.data.news).then(path => this.stage(ticket, path), error => {
        if (error?.code !== 'SESSION_CHANGED') this.stage(ticket, ticket.src);
      });
    },
    stage(ticket, path) {
      if (ticket !== this._ticket || !this._attached) return;
      ticket.started = true;
      const layer = { id: this._sequence = (this._sequence || 0) + 1, path };
      ticket.layer = layer;
      this.setData({ layers: this._shown ? [this._shown, layer] : [layer] });
    },
    loaded(event) {
      const layer = this._ticket?.layer;
      if (layer?.id !== Number(event.currentTarget.dataset.id)) return;
      this._shown = layer;
      if (this.data.layers.length > 1) this.setData({ layers: [layer] });
      this.triggerEvent('load', event.detail);
    },
    failed(event) {
      const ticket = this._ticket;
      if (ticket?.layer?.id !== Number(event.currentTarget.dataset.id)) return;
      if (!ticket.privateMedia && ticket.layer.path !== ticket.src && !ticket.retried) {
        ticket.retried = true; images.forget(ticket.src); this.stage(ticket, ticket.src); return;
      }
      if (this._shown) this.setData({ layers: [this._shown] });
      else this.triggerEvent('error', event.detail);
    },
  },
});
