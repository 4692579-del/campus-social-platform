function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const users = require('../../services/user');

const methods = [
  { key: 'preexisting_support_record', label: '既有客服记录与既有可信联系方式' },
  { key: 'verified_school_and_contact', label: '已通过的学校认证与独立身份核验' },
];

Page({
  data: { items: [], nextOffset: null, loading: true, error: '', choice: null, busy: false, methods, methodIndex: -1,
    evidenceRef: '', flows: [{ purpose: 'review', label: '管理员邮箱验证码' }] },
  onShow() { this._visible = true; this.load(); },
  onHide() { this._visible = false; this._request = null; },
  onUnload() { this.onHide(); },
  async load(append = false) {
    if (this._request || this.data.busy) return;
    const request = this._request = {};
    const version = users.getSessionVersion();
    const current = () => this._visible && this._request === request && version === users.getSessionVersion();
    const offset = append === true ? this.data.nextOffset : 0;
    this.setData({ loading: true, error: '' });
    try {
      const user = await users.restore({ force: false });
      if (user?.role !== 'admin') throw new Error('请先使用管理员账号登录');
      const result = await users.securityRequest('listSecurityRecoveries', { offset });
      if (current()) this.setData({ items: append === true ? [...this.data.items, ...result.items] : result.items, nextOffset: result.nextOffset });
    } catch (error) {
      if (this._visible && this._request === request) this.setData({ error: error.message, items: [], choice: null });
    } finally {
      if (this._visible && this._request === request) this.setData({ loading: false });
      if (this._request === request) this._request = null;
    }
  },
  loadMore() { if (this.data.nextOffset !== null) this.load(true); },
  choose(event) {
    if (this.data.busy) return;
    const { targetId, decision } = event.currentTarget.dataset;
    const item = this.data.items.find(row => row.targetId === targetId);
    if (!item || !['approve', 'reject'].includes(decision)) return;
    this.setData({ choice: { targetId, caseId: item.caseId, decision }, methodIndex: -1, evidenceRef: '', error: '' });
  },
  cancel() { if (!this.data.busy) this.setData({ choice: null, error: '' }); },
  pickMethod(event) { this.setData({ methodIndex: Number(event.detail.value), error: '' }); },
  editEvidence(event) { this.setData({ evidenceRef: event.detail.value, error: '' }); },
  async verify(event) {
    if (!this.data.choice || this.data.busy) return;
    const choice = this.data.choice;
    const method = methods[this.data.methodIndex]?.key;
    const evidenceRef = this.data.evidenceRef.trim();
    if (choice.decision === 'approve' && (!method || !/^[a-z0-9][a-z0-9_-]{5,39}$/i.test(evidenceRef))) {
      this.setData({ error: '请选择核验方式并填写有效的工单编号' });
      return;
    }
    this.setData({ busy: true, error: '' });
    try {
      await users.securityRequest('reviewSecurityRecovery', { ...choice, method, evidenceRef, verification: event.detail.verification });
      if (this._visible) {
        this.setData({ items: this.data.items.filter(item => item.targetId !== choice.targetId), choice: null, busy: false });
        showAppToast({ title: '审核已保存' });
        this.load();
      }
    } catch (error) {
      if (this._visible) this.setData({ error: error.message });
    } finally {
      if (this._visible) this.setData({ busy: false });
    }
  },
  back() { if (!this.data.busy) wx.navigateBack(); },
});
