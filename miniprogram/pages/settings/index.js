const { openTab } = require('../../shell/navigation');
const { groups, sections } = require('./content');
const { isDeveloperToolsEnabled } = require('../../utils/onboarding-profile');

const { title, icon } = sections.account;

function buildSearchIndex() {
  const index = [];
  for (const [sectionId, section] of Object.entries(sections)) {
    const sectionUrl = `/pages/settings/section?id=${sectionId}`;
    index.push({
      key: `section:${sectionId}`,
      title: section.title,
      subtitle: '',
      icon: section.icon,
      url: sectionUrl,
      searchText: section.title.toLowerCase(),
    });
    for (const group of (section.groups || [])) {
      for (const item of (group.items || [])) {
        if (!item || !item.title || item.title === section.title) continue;
        const subtitle = group.hideTitle || !group.title
          ? section.title
          : `${section.title} · ${group.title}`;
        index.push({
          key: `item:${sectionId}:${item.title}`,
          title: item.title,
          subtitle,
          icon: section.icon,
          url: item.url || sectionUrl,
          searchText: `${item.title} ${section.title} ${group.title || ''}`.toLowerCase(),
        });
      }
    }
  }
    if (isDeveloperToolsEnabled()) {
      index.push({
        key: 'section:developer-tools',
        title: '开发者工具',
        subtitle: '新用户入驻引导测试',
        icon: '14_developer_tools',
        url: '/pages/developer-tools/index',
        searchText: '开发者工具 新用户入驻引导 onboarding 测试',
      });
    }
    return index;
  }

const searchIndex = buildSearchIndex();

Page({
  data: {
    groups,
    account: { title, icon },
    showDeveloperTools: isDeveloperToolsEnabled(),
    searchQuery: '',
    searchKeyword: '',
    searchResults: [],
  },
  onLoad() {
    const pages = getCurrentPages();
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage;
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
    const fallback = this._returnPage && this._returnPage.route === 'pages/search/index' ? 'search' : 'home';
    const navigate = () => wx.navigateBack({
      fail: () => openTab({
        url: '/pages/' + fallback + '/index',
        fail: () => { this._returning = false; },
      }),
    });
    if (this.prepareReturn() && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
});
