Component({
  properties: { kind: String },
  data: { playing: false },
  lifetimes: {
    ready() {
      this._visibility = this.createIntersectionObserver({ thresholds: [0] });
      this._visibility.relativeToViewport().observe('.ldrs-' + this.data.kind, entry => {
        if (this._detached || this._hidden) return;
        this._visible = entry.intersectionRatio > 0;
        this.syncPlayback();
      });
    },
    detached() {
      this._detached = true;
      this._visibility?.disconnect();
    },
  },
  pageLifetimes: {
    hide() { this._hidden = true; this.syncPlayback(); },
    show() { this._hidden = false; this.syncPlayback(); },
  },
  methods: {
    syncPlayback() {
      const playing = Boolean(this._visible && !this._hidden);
      if (!this._detached && this.data.playing !== playing) this.setData({ playing });
    },
  },
});
