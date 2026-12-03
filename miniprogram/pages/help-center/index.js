const { openTab } = require('../../shell/navigation');
const groups = [
  { title: '使用帮助', items: [
    { id: 'faq', title: '常见问题' },
    { id: 'guides', title: '功能使用指南' },
  ] },
  { title: '社区安全', items: [
    { id: 'safety', title: '安全中心' },
    { id: 'reports', title: '我的举报' },
    { id: 'violations', title: '违规记录' },
    { id: 'appeals', title: '申诉中心' },
  ] },
  { title: '联系我们', items: [
    { id: 'feedback', title: '意见反馈' },
    { id: 'issues', title: '问题报告' },
    { id: 'support', title: '联系客服' },
  ] },
];

const searchIndex = groups.flatMap(group =>
  group.items.map(item => ({
    id: item.id,
    title: item.title,
    groupTitle: group.title,
    searchText: `${item.title} ${group.title}`.toLowerCase(),
  }))
);

Page({
  data: {
    groups,
    entryTitle: '',
    searchQuery: '',
    searchKeyword: '',
    searchResults: [],
  },
  onLoad(options) {
    const pages = getCurrentPages();
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage;
    const entry = groups.flatMap(group => group.items).find(item => item.id === (options && options.id));
    if (entry) this.setData({ entryTitle: entry.title });
  },
  onUnload() {
    this.prepareReturn();
  },
  applySearch(raw) {
    const searchQuery = typeof raw === 'string' ? raw : '';
    const searchKeyword = searchQuery.normalize('NFKC').trim();
    const lowered = searchKeyword.toLowerCase();
    const searchResults = lowered
      ? searchIndex.filter(entry => entry.searchText.includes(lowered))
      : [];
    this.setData({ searchQuery, searchKeyword, searchResults });
  },
  onSearchInput(event) {
    this.applySearch(event.detail.value);
  },
  onSearchConfirm(event) {
    this.applySearch(event.detail.value);
  },
  clearSearch() {
    this.applySearch('');
  },
  prepareReturn() {
    if (this._returnPrepared) return true;
    if (!this._returnPage || typeof this._returnPage.prepareMenuReturn !== 'function') return false;
    this._returnPage.prepareMenuReturn();
    this._returnPrepared = true;
    return true;
  },
  back() {
    if (this._returning) return;
    this._returning = true;
    const fail = () => { this._returning = false; };
    const fallback = this._returnPage && this._returnPage.route === 'pages/search/index' ? 'search' : 'home';
    const navigate = () => wx.navigateBack({
      fail: () => {
        if (this.data.entryTitle) wx.redirectTo({ url: '/pages/help-center/index', fail });
        else openTab({ url: '/pages/' + fallback + '/index', fail });
      },
    });
    if (this.prepareReturn() && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
});
