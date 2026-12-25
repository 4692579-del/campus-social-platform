const { isDeveloperToolsEnabled } = require('../../utils/developer-tools');
const { showGlassModal } = require('../../utils/glass-dialog');
const { ONBOARDING_STEPS } = require('./onboarding-profile');
const { readPreview, resetPreview } = require('./preview');

const steps = [{ index: -1, title: '开场引导' }, ...ONBOARDING_STEPS];

Page({
  data: {
    enabled: false,
    entries: [
      { index: 'full', title: '完整体验入驻流程' },
      ...steps.map(({ index, title }) => ({ index, title: '单独预览' + title })),
    ],
    summary: '',
  },
  onShow() {
    if (!isDeveloperToolsEnabled()) return this.back();
    this._opening = false;
    const state = readPreview();
    const summary = state
      ? steps.find(item => item.index === state.step).title + ' · 兴趣 ' + state.interests.length + ' 项 · 关注 ' + state.followedIds.length + ' 人'
      : '暂无测试记录';
    this.setData({ enabled: true, summary });
  },
  preview(event) {
    if (!this.data.enabled || this._opening || !isDeveloperToolsEnabled()) return;
    const step = event.currentTarget.dataset.step;
    if (!this.data.entries.some(item => item.index === step)) return;
    this._opening = true;
    wx.navigateTo({
      url: '/pages/onboarding/index?mode=test&step=' + step,
      fail: () => {
        this._opening = false;
        getApp().showGlassToast({ title: '打开引导失败，请重试' });
      },
    });
  },
  async reset() {
    if (!this.data.enabled || this._opening) return;
    const result = await showGlassModal(this, {
      title: '重置入驻测试数据', content: '将清除本次预览中的资料和选择。', confirmText: '重置', confirmTone: 'danger',
    });
    if (!result.confirm || this._unloaded) return;
    resetPreview();
    this.setData({ summary: '暂无测试记录' });
  },
  onUnload() {
    this._unloaded = true;
  },
  back() {
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/settings/index' }) });
  },
});
