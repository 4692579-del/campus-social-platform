const { readGlassMaterial } = require('../../utils/dock-transparency');

Component({
  properties: { target: Object, closing: Boolean, busy: Boolean },
  data: { glassStyle: '' },
  lifetimes: {
    attached() {
      this.setData({ glassStyle: readGlassMaterial(wx) });
    },
  },
  methods: {
    stopEvent() {},
    cancel() { if (!this.data.closing && !this.data.busy) this.triggerEvent('cancel'); },
    confirm() { if (!this.data.closing && !this.data.busy) this.triggerEvent('confirm'); },
  },
});
