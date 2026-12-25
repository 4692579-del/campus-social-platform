// Keep the page-level entry point separate from destructive confirmation dialogs.
Component({
  data: { bottom: 0 },
  lifetimes: {
    attached() { this.watchKeyboard(); },
    ready() {
      const page = getCurrentPages().slice(-1)[0];
      if (page?.selectComponent('#glass-toast') !== this) return;
      this._page = page;
      this.present();
    },
    detached() {
      this.stopKeyboard();
      if (this._page) delete this._page._pendingGlassAlerts;
      this._page = null;
    },
  },
  pageLifetimes: {
    show() { this.watchKeyboard(); this.updatePosition(); this.present(); },
    hide() { this.stopKeyboard(); },
    resize() { this.updatePosition(); },
  },
  methods: {
    stopKeyboard() {
      if (this._keyboardListener) wx.offKeyboardHeightChange(this._keyboardListener);
      this._keyboardListener = null;
    },
    watchKeyboard() {
      if (this._keyboardListener) return;
      this._keyboardHeight = 0;
      this._window = wx.getWindowInfo();
      this._keyboardListener = ({ height }) => {
        this._keyboardHeight = Math.max(0, height || 0);
        this.updatePosition();
      };
      wx.onKeyboardHeightChange(this._keyboardListener);
    },
    bottomInset() {
      const info = wx.getWindowInfo();
      // Android may have already resized the viewport by part or all of the keyboard.
      if (info.windowWidth !== this._window.windowWidth || (!this._keyboardHeight && info.windowHeight > this._window.windowHeight)) {
        this._window = info;
      }
      const resized = Math.max(0, this._window.windowHeight - info.windowHeight);
      return Math.max(0, this._keyboardHeight - resized);
    },
    updatePosition() {
      if (!this._keyboardListener) return;
      const bottom = this.bottomInset();
      if (this._presenting && this.data.bottom !== bottom) this.setData({ bottom });
    },
    present() {
      const page = this._page;
      const queue = page?._pendingGlassAlerts;
      if (!queue?.length || this._presenting || !this._keyboardListener) return;
      this._presenting = true;
      this.updatePosition();
      this.selectComponent('#notice').open({
        title: queue[0], confirmText: '好', confirmTone: 'primary',
        showCancel: false, dismissible: false,
      }).then(result => {
        if (this._page !== page || !result.confirm) return;
        queue.shift();
        this._presenting = false;
        this.present();
      });
    },
  },
});
