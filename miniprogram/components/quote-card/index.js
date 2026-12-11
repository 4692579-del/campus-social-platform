function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { postView } = require('../../utils/post-view');
const { imageLayout, rememberSize, patchImageLayout } = require('../../utils/post-image-layout');
const { postMedia } = require('../../utils/post-media');
const { businessCard, nextStatusChange } = require('../../utils/campus-business');
const ID = /^p_[a-f0-9]{40}$/;

function quoteImageLayout(row, width) {
  return imageLayout(row.images, false, width, { quote: true });
}

Component({
  properties: { quote: Object, removable: Boolean, disabled: Boolean },
  data: { frames: [] },
  observers: { quote(value) {
    if (this._dead) return;
    const frames = [], seen = new Set();
    for (let item = value; item && ID.test(item._id || '') && !seen.has(item._id) && frames.length < 4; item = item.quote) {
      seen.add(item._id);
      const mediaItems = postMedia(item), images = mediaItems.map(media => media.fileID);
      const { quote: nested, ...body } = item;
      const photoStrip = images.length > 1 && mediaItems.every(media => media.type === 'image');
      const row = { ...postView({ content: '', author: null, declaration: 'none', createdAt: '', ...body }),
        unavailable: Boolean(item.unavailable), collapsed: Boolean(item.collapsed), loading: Boolean(item.loading), failed: Boolean(item.failed), images, mediaItems,
        photoStrip, mediaOverflows: false, singleBadge: '', photoFrames: [] };
      frames.push({ ...row, ...quoteImageLayout(row, this._imageWidths?.get(item._id)) });
    }
    const patch = {};
    if (frames.length !== this.data.frames.length || frames.some((row, i) => row._id !== this.data.frames[i]._id)) patch.frames = frames;
    else frames.forEach((row, i) => { for (const [key, value] of Object.entries(row)) {
      if (key !== 'quote' && JSON.stringify(value) !== JSON.stringify(this.data.frames[i][key])) patch[`frames[${i}].${key}`] = value;
    } });
    if (Object.keys(patch).length) this.setData(patch);
    this.updateCampusStatuses();
    if (typeof wx.nextTick === 'function') wx.nextTick(() => this.measureImages());
  } },
  lifetimes: { ready() { this.measureImages(); }, detached() { this._dead = true; this.clearCampusStatusTimer(); } },
  pageLifetimes: { resize() { this.measureImages(); }, hide() { this._hidden = true; this.clearCampusStatusTimer(); }, show() {
    this._hidden = false; this._opening = false;
    const patch = {};
    this.data.frames.forEach((row, i) => {
      patchImageLayout(patch, row, quoteImageLayout(row, this._imageWidths?.get(row._id)), `frames[${i}].`);
    });
    if (Object.keys(patch).length) this.setData(patch);
    this.measureImages();
    this.updateCampusStatuses();
  } },
  methods: {
    clearCampusStatusTimer() { if (this._campusStatusTimer) clearTimeout(this._campusStatusTimer); this._campusStatusTimer = null; },
    updateCampusStatuses() {
      this.clearCampusStatusTimer();
      if (this._dead || this._hidden) return;
      const now = Date.now(), patch = {};
      let next = Infinity;
      this.data.frames.forEach((row, index) => {
        const business = row.campusBusiness;
        const campusCard = businessCard(business, now);
        if ((row.campusCard || campusCard) && JSON.stringify(row.campusCard) !== JSON.stringify(campusCard)) patch[`frames[${index}].campusCard`] = campusCard;
        next = Math.min(next, nextStatusChange(business, now));
      });
      if (Object.keys(patch).length) this.setData(patch);
      if (Number.isFinite(next)) this._campusStatusTimer = setTimeout(() => this.updateCampusStatuses(), Math.min(2147483647, Math.max(1, next - now)));
    },
    stopEvent() {},
    measureImages() {
      if (this._dead || this._hidden || typeof this.createSelectorQuery !== 'function') return;
      const sequence = this._measureSequence = (this._measureSequence || 0) + 1;
      const ids = this.data.frames.map(row => row._id);
      this.createSelectorQuery().selectAll('.quote-media-width').fields({ size: true, dataset: true }).exec(result => {
        if (this._dead || this._hidden || sequence !== this._measureSequence || ids.join() !== this.data.frames.map(row => row._id).join()) return;
        let width = 375;
        try { width = wx.getWindowInfo().windowWidth || width; } catch (error) { /* 保留标准rpx换算。 */ }
        this._imageWidths = this._imageWidths || new Map();
        const patch = {};
        for (const box of result && result[0] || []) {
          const i = Number(box.dataset.frame), row = this.data.frames[i];
          if (!row || !(box.width > 0)) continue;
          const available = Math.round(box.width * 750 / width * 100) / 100;
          this._imageWidths.set(row._id, available);
          patchImageLayout(patch, row, quoteImageLayout(row, available), `frames[${i}].`);
        }
        if (Object.keys(patch).length) this.setData(patch);
      });
    },
    remove() { if (!this.data.disabled && !this._dead) this.triggerEvent('remove'); },
    open(event) {
      if (this.data.removable || this._dead || this._hidden || this._opening) return;
      const id = event.currentTarget.dataset.id, row = this.data.frames.find(item => item._id === id);
      if (!row || row.loading) return;
      if (row.failed) { showAppToast({ title: '原动态暂时无法读取，请稍后重试', icon: 'none' }); return; }
      if (row.unavailable) { showAppToast({ title: '原动态已删除或不可见', icon: 'none' }); return; }
      this._opening = true;
      wx.navigateTo({ url: `/pages/square-detail/index?id=${id}${this.data.quote?.scope === 'campus' ? '&scope=campus' : ''}`, fail: () => {
        this._opening = false;
        if (!this._dead && !this._hidden) showAppToast({ title: '原动态打开失败，请重试', icon: 'none' });
      } });
    },
    photoLoaded(event) {
      const i = Number(event.currentTarget.dataset.frame), row = this.data.frames[i], file = event.currentTarget.dataset.file;
      if (this._dead || !row || !row.images.includes(file)) return;
      rememberSize(file, event.detail.width, event.detail.height);
      if (!this._hidden) {
        const patch = {};
        patchImageLayout(patch, row, quoteImageLayout(row, this._imageWidths?.get(row._id)), `frames[${i}].`);
        if (Object.keys(patch).length) this.setData(patch);
      }
    },
  },
});
