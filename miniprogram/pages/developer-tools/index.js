function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const mock = require('../../services/onboarding-mock');
const users = require('../../services/user');
const { isDeveloperToolsEnabled } = require('../../utils/onboarding-profile');
const { showGlassModal } = require('../../utils/glass-dialog');

Page({
  data: {
    enabled: true,
    summary: mock.summarizeTestState(),
    statusExpanded: false,
  },

  onLoad() {
    if (!isDeveloperToolsEnabled()) {
      this.setData({ enabled: false });
      showAppToast({ title: '正式发布环境不开放开发者工具', icon: 'none' });
      wx.navigateBack({ fail: () => {} });
      return;
    }
    this.syncState();
  },

  onShow() {
    if (!this.data.enabled) return;
    this.syncState();
  },

  syncState() {
    this.setData({
      summary: mock.summarizeTestState(mock.readTestState()),
    });
  },

  back() {
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/settings/index' }) });
  },

  startFullOnboarding() {
    if (!this.data.enabled) return;
    mock.startFullTestFlow(users.getCachedUser());
    wx.navigateTo({ url: '/pages/onboarding/index?mode=test&step=-1&fresh=1' });
  },

  previewStep(event) {
    if (!this.data.enabled) return;
    const rawStep = event?.currentTarget?.dataset?.step;
    const step = rawStep === undefined ? -1 : Number(rawStep);
    mock.preparePreviewState(step, users.getCachedUser());
    wx.navigateTo({ url: `/pages/onboarding/index?mode=test&step=${step}` });
  },

  async resetOnboardingData() {
    if (!this.data.enabled) return;
    const result = await showGlassModal({
      title: '重置入驻测试数据',
      content: '仅清除本地入驻测试进度与模拟选择，不会影响当前登录账号的任何真实数据。',
      confirmText: '重置',
      confirmColor: '#d23030',
      cancelText: '取消',
    });
    if (!result?.confirm) return;
    mock.resetTestState();
    this.syncState();
    showAppToast({ title: '已重置入驻测试数据', icon: 'none' });
  },

  inspectStatus() {
    if (!this.data.enabled) return;
    this.syncState();
    this.setData({ statusExpanded: !this.data.statusExpanded });
  },
});
