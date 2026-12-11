function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const square = require('../../services/square');
const history = require('./browsing-history');
const postActions = require('../../utils/post-actions');
const gate = require('../../utils/login-gate');
const { postPreview } = require('../../utils/post-view');
const { rememberSize } = require('../../utils/post-image-layout');
const { emptyColumns, cardFor, columnsFor, pressMotionStyle, pressPeakDelay, RENDER_GRACE_MS } = require('../../utils/history-card');
const { labelIndicator, measureIndicator } = require('../../utils/label-indicator');
const { readGlassMaterial } = require('../../utils/dock-transparency');
const { describeUser } = require('../../utils/user-role');

const tabs = [
  { key: 'visited', label: '动态', icon: '/images/history-tabs/posts.svg', scoped: true },
  { key: 'people', label: '用户', icon: '/images/history-tabs/people.svg' },
  { key: 'bookmarks', label: '书签', icon: '/images/history-tabs/bookmark.svg', scoped: true },
  { key: 'likes', label: '喜欢', icon: '/images/history-tabs/likes.svg', scoped: true },
];
const tabIconSpace = 32 + 10;
const tabIndicator = (page, index, previous) => labelIndicator(page, index, previous, tabs.length,
  tabs[index].label.length * 32 + (tabs[index].scoped ? 30 : 0), 0, tabIconSpace);
const scopes = [{ key: 'square', label: '动态广场' }, { key: 'campus', label: '校园圈' }];
const initialScopes = () => ({ visited: 'square', bookmarks: 'square', likes: 'square' });
const listKeys = { visited: 'visitedColumns', people: 'people', bookmarks: 'bookmarks', likes: 'posts' };
const pageSize = 12;
const EXIT_MS = 260;
const REFLOW_MS = 300;
const SEARCH_DELAY_MS = 220;
const hiddenCodes = new Set(['POST_NOT_FOUND', 'PROFILE_NOT_FOUND', 'USER_BLOCKED']);
const emptyState = () => Object.fromEntries(tabs.map(({ key }) => [key, { ready: false, loading: false, more: false, error: '' }]));
const profileVisible = row => row && !row.blocked && !square.isBlocked(row.accountId);
const clearVisitSelection = () => ({ managingVisits: false, selectedVisits: {}, selectedVisitCount: 0, allVisitsSelected: false });
const clearPeopleSelection = () => ({ managingPeople: false, selectedPeople: {}, selectedPeopleCount: 0, allPeopleSelected: false });
const historyKeyword = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';

function matchesHistory(kind, row, keyword) {
  if (!keyword) return true;
  const fields = kind === 'people' ? [row.nickname, row.accountId, row.bio] :
    [row.title, row.fullContent || row.content, row.author?.nickname, row.author?.accountId, row.quote?.content];
  const accountId = kind === 'people' ? row.accountId : row.author?.accountId;
  return fields.some(value => historyKeyword(value).includes(keyword)) ||
    (keyword.length > 1 && keyword[0] === '@' && typeof accountId === 'string' && accountId.includes(keyword.slice(1)));
}

Page({
  ...gate, ...postActions,
  data: { tabs, tabIndex: 0, ...tabIndicator({}, 0, 0), labelIndicatorDirection: '', user: null, state: emptyState(), visitedColumns: emptyColumns(), people: [], bookmarks: [], posts: [],
    historyScopes: initialScopes(), campusSchoolId: '',
    bookmarkFolders: [], folderLoading: false, folderError: '', folderDialog: null,
    folderEnterId: '', folderRemovingId: '', folderRemovingHeight: 0, folderPromotingId: '', folderMotionStyles: {},
    searchQuery: '', searchKeyword: '', searchingKind: '',
    ...clearVisitSelection(), ...clearPeopleSelection(), personSwipeCloseSeq: 0, personRemovalHeights: {},
    visitMenuId: '', visitActionDialog: null, visitPressId: '', visitRemovalHeights: {},
    visitMotionStyle: `${pressMotionStyle}--visit-exit-ms:${EXIT_MS}ms;--visit-reflow-ms:${REFLOW_MS}ms;`,
    commentPostId: '', composerOpen: false, postPopover: null, quoteOptions: null },
  onLoad() {
    const pages = getCurrentPages();
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage;
    this.syncSearchGlass();
    this.applyUser();
  },
  onShow() {
    this._visible = true;
    this._openingPost = false;
    this._openingAuthor = false;
    this._openingFolder = false;
    this.syncSearchGlass();
    if (!this.applyUser()) return;
    this.startPostUpdates();
    this.measureTabs();
    const keyword = historyKeyword(this._searchDraft);
    if (keyword !== this.data.searchKeyword) return this.applyHistorySearch(keyword);
    return this.loadActive(true);
  },
  syncSearchGlass() {
    const searchGlassStyle = readGlassMaterial(wx);
    if (searchGlassStyle !== this.data.searchGlassStyle) this.setData({ searchGlassStyle });
  },
  onResize() {
    this._scopeMenuMeasure = null;
    if (this.data.postPopover?.kind === 'history-scope') this.closePostPopover(true);
    this._indicatorLabels = [];
    this.measureTabs();
  },
  onHide() {
    this._visible = false;
    this._scopeMenuMeasure = null;
    this._folderLoadVersion = (this._folderLoadVersion || 0) + 1;
    this._requests = {};
    this.cancelHistorySearch();
    this._visitMenu = null;
    clearTimeout(this._visitDialogTimer);
    this._visitDialogTimer = null;
    this.clearVisitPress();
    this.finishVisitRemoval(this._visitRemoval);
    this.closeVisitManagement();
    this.closePeopleManagement();
    this.closePersonSwipe();
    this.clearFolderAnimations();
    if (this._openingPost || this._openingAuthor) this._retainedUnlikedIds?.clear();
    this.stopPostUpdates();
    if (!this.commentsUsingNativeMedia()) this.closeComments();
    const changes = {};
    if (this.data.visitMenuId) changes.visitMenuId = '';
    if (this.data.visitActionDialog) changes.visitActionDialog = null;
    if (this.data.folderDialog) changes.folderDialog = null;
    for (const { key } of tabs) if (this.data.state[key].loading) changes[`state.${key}.loading`] = false;
    if (Object.keys(changes).length) this.setData(changes);
  },
  onUnload() {
    this.prepareReturn();
    this._unloaded = true;
    this._retainedUnlikedIds?.clear();
    this.onHide();
  },
  applyUser() {
    const session = users.searchSessionKey();
    const user = users.getCachedUser();
    const campusSchoolId = describeUser(user).isStudent ? user.schoolId : '';
    if (this._session !== session) {
      this._scopeMenuMeasure = null;
      this.clearQuoteOptions();
      this.clearVisitPress();
      this.finishVisitRemoval(this._visitRemoval);
      this._session = session;
      this._requests = {};
      this._pages = {};
      this._visitedRows = [];
      this._peopleRows = [];
      this._bookmarkedRows = [];
      this._likedRows = [];
      this._retainedUnlikedIds = new Set();
      this._searchDraft = '';
      this.cancelHistorySearch();
      this._visitMenu = null;
      this._managedVisitIds = null;
      this._managedPeopleIds = null;
      this._swipedPersonId = '';
      clearTimeout(this._personManageTimer);
      clearTimeout(this._personRemoveTimer);
      this.closeComments();
      this.closePostPopover(true);
      this.closeUnfollowPrompt(true);
      this.clearFolderAnimations();
      this.setData({ user, campusSchoolId, historyScopes: initialScopes(), state: emptyState(), visitedColumns: emptyColumns(), people: [], bookmarks: [], posts: [], composerOpen: false, composerMedia: null,
        bookmarkFolders: [], folderLoading: false, folderError: '', folderDialog: null,
    folderEnterId: '', folderRemovingId: '', folderRemovingHeight: 0, folderPromotingId: '', folderMotionStyles: {},
        searchQuery: '', searchKeyword: '',
        ...clearVisitSelection(), ...clearPeopleSelection(), personRemovalHeights: {}, visitMenuId: '', visitPressId: '', visitRemovalHeights: {} });
    } else {
      if (this.data.campusSchoolId !== campusSchoolId && this.data.historyScopes.bookmarks === 'campus') {
        this.resetFolderScope();
      }
      if (this.data.user !== user || this.data.campusSchoolId !== campusSchoolId) this.setData({ user, campusSchoolId });
    }
    if (!user && this._visible && !this._unloaded) this.leaveHistory();
    return user;
  },
  onLoggedIn() { this.applyUser(); this.loadActive(); },
  refreshFollowPresentation() {},
  interactionBlocked() {
    return Boolean(this.data.composerOpen || this.data.unfollowTarget || this.data.folderDialog || this.data.visitActionDialog || this.data.quoteOptions);
  },
  selectTab(event) {
    const tabIndex = Number(event.currentTarget.dataset.index);
    if (!tabs[tabIndex] || this.interactionBlocked() || this.data.commentPostId || this._visitMenu) return;
    if (tabIndex === this.data.tabIndex) return this.openHistoryScopeMenu(tabIndex);
    this._scopeMenuMeasure = null;
    if (this.data.postPopover?.kind === 'history-scope') this.closePostPopover(true);
    this.clearVisitPress();
    this.cancelHistorySearch();
    this.finishVisitRemoval(this._visitRemoval, false);
    this.closeVisitManagement();
    this.closePeopleManagement();
    this.closePersonSwipe();
    this.setData({ tabIndex, ...tabIndicator(this, tabIndex, this.data.tabIndex) });
    this.measureTabs();
    const keyword = historyKeyword(this._searchDraft);
    if (keyword !== this.data.searchKeyword) return this.applyHistorySearch(keyword);
    return this.loadActive();
  },
  async openHistoryScopeMenu(index) {
    const tab = tabs[index];
    if (!tab.scoped || !this.data.user || !this._visible || typeof this.createSelectorQuery !== 'function' ||
        this._scopeMenuMeasure || this._folderMenuBusy) return;
    if (this.data.postPopover) {
      if (this.data.postPopover.kind === 'history-scope') this.closePostPopover();
      return;
    }
    const session = this._session;
    const current = () => !this._unloaded && this._visible && users.searchSessionKey() === session &&
      this.data.tabIndex === index && !this.interactionBlocked() && !this.data.commentPostId && !this._visitMenu;
    const ticket = this._scopeMenuMeasure = {};
    const [anchor, bar] = await new Promise(resolve => {
      const query = this.createSelectorQuery();
      query.select('#history-tab-text-' + index).boundingClientRect();
      query.select('.history-tabs').boundingClientRect();
      query.exec(result => resolve(result || []));
    });
    if (this._scopeMenuMeasure !== ticket) return;
    this._scopeMenuMeasure = null;
    if (!current() || this.data.postPopover || !anchor?.width || !Number.isFinite(bar?.bottom)) return;
    const scope = await this.openPostPopover(anchor, scopes, tab.label + '来源', {
      kind: 'history-scope', centered: true, selectedKey: this.data.historyScopes[tab.key],
      placement: { center: anchor.left + anchor.width / 2, bottom: bar.bottom, widthScale: 2 / 3 },
    });
    if (!scope || !current() || this.data.historyScopes[tab.key] === scope) return;
    this.cancelHistorySearch();
    this.clearVisitPress();
    this.finishVisitRemoval(this._visitRemoval, false);
    this.closeVisitManagement();
    if (tab.key === 'bookmarks') this.resetFolderScope();
    if (['visited', 'likes', 'bookmarks'].includes(tab.key)) {
      delete this._requests[tab.key];
      delete this._pages[tab.key];
      if (tab.key === 'likes') this._retainedUnlikedIds.clear();
      this.showRows(tab.key, []);
      this.setStatus(tab.key, emptyState()[tab.key]);
    }
    this.setData({ ['historyScopes.' + tab.key]: scope });
    return this.loadActive();
  },
  measureTabs() {
    const index = this.data.tabIndex;
    const parts = ['#history-tab-caption-' + index];
    if (tabs[index].scoped) parts.push('#history-tab-arrow-' + index);
    measureIndicator(this, wx, '.history-tabs', parts, () => this.data.tabIndex,
      () => tabIndicator(this, index, index));
  },
  loadActive(refresh = false) {
    const kind = tabs[this.data.tabIndex].key;
    if (this.data.historyScopes[kind] === 'campus' && !this.data.campusSchoolId) return;
    if (kind === 'bookmarks' && !this.data.searchKeyword) {
      return this.loadBookmarkFolders(refresh);
    }
    return this.data.searchKeyword ? this.searchLoadedHistory(kind, false, refresh) : this.load(kind);
  },
  async retry() {
    const tab = tabs[this.data.tabIndex].key;
    await this.load(tab, this._pages[tab]?.failedAppend === true);
    if (this.data.searchKeyword && !this.data.state[tab].error) return this.searchLoadedHistory(tab);
  },
  loadMore(event) {
    const tab = event.currentTarget.dataset.kind;
    if (tabs[this.data.tabIndex].key !== tab || this.data.historyScopes[tab] === 'campus' && !this.data.campusSchoolId ||
        this.data.postPopover || !this.data.state[tab].more || this.data.state[tab].error) return;
    if (tab === 'bookmarks' && !this.data.searchKeyword) return;
    return this.data.searchKeyword ? this.searchLoadedHistory(tab, true) : this.load(tab, true);
  },
  setStatus(kind, changes) {
    const patch = {};
    for (const [key, value] of Object.entries(changes)) if (this.data.state[kind][key] !== value) patch[`state.${kind}.${key}`] = value;
    if (Object.keys(patch).length) this.setData(patch);
  },
  rowsFor(kind) {
    if (kind === 'visited') return this._visitedRows;
    if (kind === 'bookmarks') return this._bookmarkedRows;
    return kind === 'people' ? this._peopleRows : this._likedRows;
  },
  showRows(kind, rows) {
    if (kind === 'visited') this._visitedRows = square.visiblePosts(rows);
    else if (kind === 'people') this._peopleRows = rows;
    else if (kind === 'bookmarks') this._bookmarkedRows = square.visiblePosts(rows);
    else this._likedRows = square.visiblePosts(rows);
    this.renderHistoryRows(kind);
  },
  matchingRows(kind, rows = this.rowsFor(kind)) {
    const visible = kind === 'people' ? rows.filter(profileVisible) : square.visiblePosts(rows);
    return visible.filter(row => matchesHistory(kind, row, this.data.searchKeyword));
  },
  renderHistoryRows(kind, resetColumns = false) {
    const rows = this.matchingRows(kind);
    const key = listKeys[kind];
    // 搜索结果由匹配列表重新排布，清空关键词时也按完整列表重新起列。
    const items = kind === 'visited' ? columnsFor(rows, resetColumns || this.data.searchKeyword ? [] : this.data.visitedColumns) :
      kind === 'likes' || kind === 'bookmarks' ? rows.map(row => postPreview(square.cachedPost(row._id) || row)) : rows;
    if (JSON.stringify(this.data[key]) !== JSON.stringify(items)) this.setData({ [key]: items });
    if (kind === 'visited' && this.data.searchKeyword && this.data.managingVisits) {
      this._managedVisitIds = rows.map(row => row._id);
      const available = new Set(this._managedVisitIds);
      this.showVisitSelection(Object.fromEntries(Object.entries(this.data.selectedVisits).filter(([id]) => available.has(id))));
    }
  },
  clearHistorySearch() {
    if (this._unloaded) return;
    this._searchDraft = '';
    if (this.data.searchQuery) this.setData({ searchQuery: '' });
    return this.applyHistorySearch('');
  },
  inputHistorySearch(event) {
    if (this._unloaded || !this.data.user) return;
    const value = typeof event?.detail?.value === 'string' ? event.detail.value : '';
    this._searchDraft = value;
    if (value !== this.data.searchQuery) this.setData({ searchQuery: value });
    this.cancelHistorySearch();
    const keyword = historyKeyword(value);
    if (!keyword) return this.applyHistorySearch('');
    this._searchTimer = setTimeout(() => this.applyHistorySearch(keyword), SEARCH_DELAY_MS);
  },
  confirmHistorySearch(event) {
    if (this._unloaded || !this.data.user) return;
    const value = typeof event?.detail?.value === 'string' ? event.detail.value : '';
    this._searchDraft = value;
    if (value !== this.data.searchQuery) this.setData({ searchQuery: value });
    return this.applyHistorySearch(historyKeyword(value));
  },
  cancelHistorySearch() {
    clearTimeout(this._searchTimer);
    this._searchRun = null;
    if (this.data.searchingKind && !this._unloaded) this.setData({ searchingKind: '' });
  },
  applyHistorySearch(keyword) {
    this.cancelHistorySearch();
    if (this._unloaded || this._visible === false) return;
    if (keyword !== this.data.searchKeyword) {
      this.clearVisitPress();
      this.finishVisitRemoval(this._visitRemoval, false);
      this.closeVisitManagement();
      this.setData({ searchKeyword: keyword });
      for (const { key } of tabs) this.renderHistoryRows(key, true);
    }
    if (keyword) return this.searchLoadedHistory(tabs[this.data.tabIndex].key);
    if (tabs[this.data.tabIndex].key === 'bookmarks' && !this.data.bookmarkFolders.length && typeof this.loadBookmarkFolders === 'function') {
      return this.loadBookmarkFolders(false);
    }
  },
  searchLoadedHistory(kind, append = false, refresh = false) {
    if (!this.data.user || !this.data.searchKeyword || kind !== tabs[this.data.tabIndex].key ||
        this.data.historyScopes[kind] === 'campus' && !this.data.campusSchoolId || this._unloaded || !this._visible) return;
    if (this._searchRun) return this._searchRun.promise;
    const run = this._searchRun = { session: this._session };
    const current = () => this._searchRun === run && this._visible && users.searchSessionKey() === run.session;
    const minimum = append ? this.matchingRows(kind).length + 1 : 1;
    this.setData({ searchingKind: kind });
    run.promise = (async () => {
      if (this._requests[kind]) await this._requests[kind];
      else if (refresh || !this.data.state[kind].ready) await this.load(kind);
      // 继续分页直至有匹配结果或读完，查找不会停在当前显示的那一页。
      while (current() && this.data.state[kind].more && !this.data.state[kind].error &&
          !this._visitRemoval && this.matchingRows(kind).length < minimum) await this.load(kind, true);
    })().finally(() => {
      if (current()) this.cancelHistorySearch();
    });
    return run.promise;
  },
  async lookup(kind, id, schoolId) {
    try {
      if (kind === 'visited') return await (schoolId ? square.detail(id, false, true) : square.detail(id));
      if (square.isBlocked(id)) return null;
      const profile = await users.getPublicProfile(id);
      return profileVisible(profile) ? profile : null;
    } catch (error) {
      if (hiddenCodes.has(error.code)) return null;
      throw error;
    }
  },
  async visitPage(kind, ownerId, previous, append, current) {
    const schoolId = kind === 'visited' && this.data.historyScopes.visited === 'campus' ? this.data.campusSchoolId : '';
    const rowId = kind === 'visited' ? '_id' : 'accountId';
    if (!append && !this.data.state[kind].ready) {
      const localIds = history.read(ownerId, kind, wx, schoolId);
      const previewEnd = Math.min(localIds.length, Math.max(pageSize, previous.offset || 0));
      const cached = localIds.slice(0, previewEnd).map(id => kind === 'visited' ? square.cachedPost(id) : users.getCachedPublicProfile(id));
      this.showRows(kind, cached.filter(kind === 'visited' ? row => row && (row.scope === 'campus') === Boolean(schoolId) : profileVisible));
    }
    let ids;
    const hasCloud = Boolean(wx && wx.cloud && typeof wx.cloud.callFunction === 'function');
    if (append) {
      ids = previous.ids;
    } else if (hasCloud && typeof history.sync === 'function') {
      try {
        ids = await history.sync(ownerId, kind, wx, schoolId);
      } catch (error) {
        if (schoolId && ['CAMPUS_SCHOOL_REQUIRED', 'CAMPUS_SCHOOL_CHANGED'].includes(error.code)) {
          if (current()) this.showRows(kind, []);
          throw error;
        }
        const localIds = history.read(ownerId, kind, wx, schoolId);
        if (!localIds.length && !this.rowsFor(kind).length) throw error;
        ids = localIds;
      }
      if (!current()) return { rows: [], ids: [], offset: 0, more: false };
    } else {
      ids = history.read(ownerId, kind, wx, schoolId);
    }
    const offset = append ? previous.offset : 0;
    const end = Math.min(ids.length, append ? offset + pageSize : Math.max(pageSize, previous.offset || 0));
    const rows = append ? [...this.rowsFor(kind)] : [];
    for (let start = offset; start < end && current(); start += 6) {
      const found = await Promise.all(ids.slice(start, Math.min(start + 6, end)).map(id => this.lookup(kind, id, schoolId)));
      rows.push(...found.filter(row => row && (kind !== 'visited' || (row.scope === 'campus') === Boolean(schoolId))));
    }
    return { rows: [...new Map(rows.map(row => [row[rowId], row])).values()], ids, offset: end, more: end < ids.length };
  },
  async likedPage(previous, append, current) {
    const rows = append ? [...this._likedRows] : [];
    let cursor = append ? previous.cursor : '';
    let pageCount = append ? previous.pageCount : 0;
    const limit = append ? pageCount + 1 : Math.max(1, previous.pageCount || 0);
    let more;
    do {
      const schoolId = this.data.historyScopes.likes === 'campus' ? this.data.campusSchoolId : '';
      const result = await square.listLikedPosts({ cursor, ...(schoolId ? { schoolId } : {}) });
      rows.push(...result.items);
      cursor = result.nextCursor;
      more = result.hasMore;
      pageCount++;
    } while (current() && more && pageCount < limit);
    const byId = new Map();
    for (const row of rows) if (!byId.has(row._id)) byId.set(row._id, row);
    // 保留本页正在保存的点赞操作，以及本页取消点赞后暂留的卡片（离开历史页后再移除）。
    const retained = this._retainedUnlikedIds;
    for (const row of this._likedRows) {
      if ((this._likeClicks?.has(row._id) || retained?.has(row._id)) && !byId.has(row._id)) {
        const latest = square.cachedPost(row._id);
        byId.set(row._id, latest ? { ...row, ...latest, likedAt: row.likedAt } : row);
      }
    }
    for (const row of this.data.posts) if (this._likeClicks?.has(row._id) && !byId.has(row._id)) byId.set(row._id, row);
    const ordered = [...byId.values()].sort((a, b) => (Number(b.likedAt) || 0) - (Number(a.likedAt) || 0));
    const visible = square.visiblePosts(ordered);
    return { rows: visible.filter(row => this._likeClicks?.has(row._id) || retained?.has(row._id) || (square.cachedPost(row._id)?.liked ?? row.liked)),
      cursor, pageCount, more };
  },
  async bookmarkedPage(previous, append, current) {
    const rows = new Map(append ? this._bookmarkedRows.map(row => [row._id, row]) : []);
    let cursor = append ? previous.cursor : '';
    let pageCount = append ? previous.pageCount : 0;
    const limit = append ? pageCount + 1 : Math.max(1, previous.pageCount || 0);
    let more;
    do {
      const schoolId = this.data.historyScopes.bookmarks === 'campus' ? this.data.campusSchoolId : '';
      const result = await square.listBookmarkedPosts({ cursor, ...(schoolId ? { schoolId } : {}) });
      for (const row of result.items) if (!rows.has(row._id)) rows.set(row._id, row);
      cursor = result.nextCursor;
      more = result.hasMore;
      pageCount++;
    } while (current() && more && pageCount < limit);
    for (const row of this._bookmarkedRows) if (this._bookmarkClicks?.has(row._id) && !rows.has(row._id)) rows.set(row._id, row);
    const visible = square.visiblePosts([...rows.values()]).filter(row =>
      this._bookmarkClicks?.has(row._id) || (square.cachedPost(row._id)?.bookmarked ?? row.bookmarked));
    return { rows: visible, cursor, pageCount, more };
  },
  load(kind, append = false) {
    const user = this.applyUser();
    const campus = this.data.historyScopes[kind] === 'campus';
    if (!user || this._unloaded || this._visible === false || (campus && !this.data.campusSchoolId) ||
        (kind === 'visited' && this._visitRemoval)) return;
    const requests = this._requests;
    if (requests[kind]) return requests[kind];
    const session = this._session, previous = this._pages[kind] || {};
    if (!campus && (kind === 'likes' || kind === 'bookmarks') && !this.rowsFor(kind).length && !append) {
      const saved = square.cachedHistoryPosts?.(kind === 'likes' ? 'liked' : 'bookmarks');
      if (saved?.length) this.showRows(kind, saved);
    }
    if (!campus && kind === 'bookmarks' && !this.data.state.bookmarks.ready && !this._bookmarkedRows.length) {
      const cached = square.cachedBookmarkedPosts?.();
      if (cached?.length) this.showRows(kind, cached);
    }
    const current = () => !this._unloaded && this._visible && this._requests === requests && requests[kind] === task && users.searchSessionKey() === session;
    this.setStatus(kind, { loading: true, error: '' });
    const task = Promise.resolve().then(async () => {
      if (!current()) return;
      const result = await (kind === 'bookmarks' ? this.bookmarkedPage(previous, append, current) :
        kind === 'likes' ? this.likedPage(previous, append, current) : this.visitPage(kind, user._id, previous, append, current));
      if (!current()) return;
      const { rows, ...page } = result;
      this._pages[kind] = page;
      this.showRows(kind, rows);
      this.setStatus(kind, { ready: true, more: page.more });
    }).catch(error => {
      if (current()) {
        this._pages[kind] = { ...previous, failedAppend: append };
        this.setStatus(kind, { error: error.message || '历史记录加载失败' });
      } else if (this._visible && this._requests === requests && !this._unloaded && users.searchSessionKey() !== session) this.applyUser();
    }).finally(() => {
      if (current()) this.setStatus(kind, { loading: false });
      if (requests[kind] === task) delete requests[kind];
    });
    requests[kind] = task;
    return task;
  },
  canManageVisits() {
    return !this._unloaded && this._visible && this.data.tabIndex === 0 && (this.data.historyScopes.visited === 'square' || this.data.campusSchoolId) &&
      this.data.user && !this.data.postPopover &&
      this._session === users.searchSessionKey() && !this.interactionBlocked();
  },
  startVisitPress(event) {
    if (event.touches?.length === 1 && this.canManageVisits() && !this.data.managingVisits && !this._visitMenu && !this._visitRemoval && !this._visitOpen)
      this._visitTouch = { id: event.currentTarget.dataset.id, at: Date.now() };
  },
  cancelVisitTouch() { this._visitTouch = null; },
  clearVisitPress() {
    this.cancelVisitTouch();
    clearTimeout(this._visitOpen?.timer);
    this._visitOpen = null;
    if (this.data.visitPressId && !this._unloaded) this.setData({ visitPressId: '' });
  },
  openVisitAtPeak(id) {
    if (this._openingPost || this._visitOpen || !this._visitedRows.some(row => row._id === id)) return;
    const touch = this._visitTouch;
    this.cancelVisitTouch();
    const open = this._visitOpen = {};
    this.setData({ visitPressId: id }, () => {
      if (this._visitOpen !== open) return;
      // 原生 hover 与锁定态共用同一变换。留下一个渲染帧，让详情页覆盖前看到下压峰值。
      open.timer = setTimeout(() => {
        if (this._visitOpen !== open) return;
        this.clearVisitPress();
        if (this.canManageVisits()) this.openPost({ detail: { id } });
      }, pressPeakDelay(touch, id, Date.now()));
    });
  },
  openVisited(event) {
    if (!this.canManageVisits() || this._visitMenu || this._visitRemoval) return;
    const { id } = event.currentTarget.dataset;
    if (!this.data.managingVisits) { this.openVisitAtPeak(id); return; }
    if (!this._managedVisitIds.includes(id)) return;
    const selected = { ...this.data.selectedVisits };
    if (selected[id]) delete selected[id]; else selected[id] = true;
    this.showVisitSelection(selected);
  },
  openVisitMenu(event) {
    const { id } = event.currentTarget.dataset;
    if (!this.canManageVisits() || this.data.managingVisits || this._visitMenu || this._visitRemoval || this._visitOpen || !this._visitedRows.some(row => row._id === id)) return;
    this.cancelVisitTouch();
    clearTimeout(this._visitDialogTimer);
    this._visitMenu = { id };
    this.setData({ visitMenuId: id, visitActionDialog: { id, closing: false } });
  },
  closeVisitActionDialog(action = '') {
    const dialog = this.data.visitActionDialog;
    const menu = this._visitMenu;
    if (!dialog || dialog.closing) return;
    const chosen = typeof action === 'string' ? action : '';
    clearTimeout(this._visitDialogTimer);
    this.setData({ 'visitActionDialog.closing': true });
    this._visitDialogTimer = setTimeout(() => {
      this._visitDialogTimer = null;
      const active = this._visitMenu === menu && !this._unloaded;
      if (this._visitMenu === menu) this._visitMenu = null;
      if (!this._unloaded) this.setData({ visitActionDialog: null, visitMenuId: '' });
      if (!active || !chosen || !this.canManageVisits()) return;
      if (chosen === 'delete') this.removeVisits([menu.id]);
      else if (chosen === 'manage') this.startVisitManagement();
    }, 210);
  },
  chooseVisitManage() {
    this.closeVisitActionDialog('manage');
  },
  chooseVisitDelete() {
    this.closeVisitActionDialog('delete');
  },
  startVisitManagement() {
    let ids;
    try {
      ids = this.data.searchKeyword
        ? this.matchingRows('visited').map(row => row._id)
        : (this._pages?.visited?.ids || history.read(this.data.user._id, 'visited', wx, this.data.historyScopes.visited === 'campus' ? this.data.campusSchoolId : ''));
    } catch (_) { showAppToast({ title: '浏览记录读取失败', icon: 'none' }); return; }
    if (!ids.length) return;
    this._managedVisitIds = ids;
    this.setData({ ...clearVisitSelection(), managingVisits: true });
  },
  closeVisitManagement() {
    this._managedVisitIds = null;
    if (this.data.managingVisits) this.setData(clearVisitSelection());
  },
  showVisitSelection(selectedVisits) {
    const selectedVisitCount = Object.keys(selectedVisits).length;
    this.setData({ selectedVisits, selectedVisitCount, allVisitsSelected: selectedVisitCount > 0 && selectedVisitCount === this._managedVisitIds.length });
  },
  selectAllVisits() {
    if (!this.canManageVisits() || !this.data.managingVisits || this._visitRemoval) return;
    const selected = this.data.allVisitsSelected ? {} : Object.fromEntries(this._managedVisitIds.map(id => [id, true]));
    this.showVisitSelection(selected);
  },
  deleteSelectedVisits() {
    if (this.data.managingVisits && this.data.selectedVisitCount) this.removeVisits(Object.keys(this.data.selectedVisits));
  },
  removeVisits(ids) {
    if (!this.canManageVisits() || this._visitRemoval || this._visitDeleting) return;
    const ownerId = this.data.user._id, session = this._session, scope = this.data.historyScopes.visited;
    const schoolId = scope === 'campus' ? this.data.campusSchoolId : '';
    const applyRemoved = remaining => {
      if (this._unloaded || !this._visible || session !== users.searchSessionKey() || scope !== this.data.historyScopes.visited) return;
      if (!remaining) { showAppToast({ title: '删除失败，请重试', icon: 'none' }); return; }

      // 失效未完成的分页，按删除后的记录重新对齐已读取的前缀。
      delete this._requests.visited;
      const previous = this._pages.visited;
      const consumed = new Set(previous?.ids?.slice(0, previous.offset));
      let offset = 0;
      while (offset < remaining.length && consumed.has(remaining[offset])) offset++;
      const more = offset < remaining.length;
      this._pages.visited = { ids: remaining, offset, more };
      this.setStatus('visited', { ready: true, loading: false, more, error: '' });
      const motion = this._visitRemoval = { remaining: new Set(remaining), session: this._session, more };
      this.animateVisitRemoval(motion);
    };
    const hasCloud = Boolean(wx && wx.cloud && typeof wx.cloud.callFunction === 'function');
    if (!hasCloud || typeof history.removeCloud !== 'function') {
      applyRemoved(history.remove(ownerId, 'visited', ids, wx, schoolId));
      return;
    }
    this._visitDeleting = true;
    return history.removeCloud(ownerId, 'visited', ids, wx, schoolId)
      .finally(() => { this._visitDeleting = false; })
      .then(applyRemoved);
  },
  animateVisitRemoval(motion) {
    const finish = () => this.finishVisitRemoval(motion);
    if (typeof this.createSelectorQuery !== 'function') { finish(); return; }
    // 测量未变换的外层，卡片飞出后再把原来的高度和卡片间距一起收起。
    motion.timer = setTimeout(finish, 1100);
    this.createSelectorQuery().selectAll('.history-card-slot').fields({ size: true, dataset: true }).exec(([slots] = []) => {
      if (this._visitRemoval !== motion) return;
      if (motion.session !== users.searchSessionKey()) { finish(); return; }
      const heights = Object.fromEntries((slots || []).filter(slot => slot?.dataset?.slot && slot.height > 0 &&
        !motion.remaining.has(slot.dataset.slot)).map(slot => [slot.dataset.slot, slot.height]));
      const [first] = Object.keys(heights);
      if (!first) { finish(); return; }
      motion.first = first;
      this.setData({ visitRemovalHeights: heights }, () => {
        if (this._visitRemoval !== motion) return;
        clearTimeout(motion.timer);
        motion.timer = setTimeout(finish, EXIT_MS + REFLOW_MS + RENDER_GRACE_MS);
      });
    });
  },
  visitRemovalEnded(event) {
    const motion = this._visitRemoval;
    if (motion?.first && event.target.dataset?.slot === motion.first && event.currentTarget.dataset.slot === motion.first)
      this.finishVisitRemoval(motion);
  },
  finishVisitRemoval(motion, refill = true) {
    if (!motion || this._visitRemoval !== motion) return;
    this._visitRemoval = null;
    clearTimeout(motion.timer);
    if (this._unloaded || motion.session !== users.searchSessionKey()) return;
    this.showRows('visited', this._visitedRows.filter(row => motion.remaining.has(row._id)));
    this.setData({ visitRemovalHeights: {} });
    this.closeVisitManagement();
    if (refill && this.data.searchKeyword && this.data.tabIndex === 0) this.searchLoadedHistory('visited');
    else if (refill && motion.more && !this._visitedRows.length) this.load('visited', true);
  },
  sizeCover(event) {
    const { id, src } = event.currentTarget.dataset, { width, height } = event.detail;
    if (!src || !width || !height) return;
    const row = this._visitedRows.find(post => post._id === id);
    if (!row || cardFor(row).cover !== src) return;
    rememberSize(src, width, height);
    if (this._visitRemoval) return;
    const column = this.data.visitedColumns.findIndex(group => group.cards.some(card => card._id === id));
    if (column < 0) return;
    const index = this.data.visitedColumns[column].cards.findIndex(card => card._id === id);
    const next = cardFor(row).height;
    if (next !== this.data.visitedColumns[column].cards[index].height) this.setData({ [`visitedColumns[${column}].cards[${index}].height`]: next });
  },
  canManagePeople() {
    return !this._unloaded && this._visible && this.data.tabIndex === 1 && this.data.user &&
      this._session === users.searchSessionKey() && !this.interactionBlocked();
  },
  onPersonSwipeState(detail) {
    this._swipedPersonId = detail && detail.id ? detail.id : '';
  },
  closePersonSwipe() {
    if (!this._swipedPersonId) return;
    this._swipedPersonId = '';
    if (!this._unloaded) this.setData({ personSwipeCloseSeq: (this.data.personSwipeCloseSeq || 0) + 1 });
  },
  tapPersonBatchManage() {
    if (!this.canManagePeople() || this.data.managingPeople) return;
    this.closePersonSwipe();
    clearTimeout(this._personManageTimer);
    const session = this._session;
    this._personManageTimer = setTimeout(() => {
      this._personManageTimer = null;
      if (this._unloaded || !this._visible || users.searchSessionKey() !== session || !this.canManagePeople()) return;
      this.startPeopleManagement();
    }, 240);
  },
  tapPersonSwipeDelete(event) {
    const id = event.currentTarget.dataset.id;
    if (!id || !this.canManagePeople()) return;
    this.closePersonSwipe();
    this.removePeople([id]);
  },
  startPeopleManagement() {
    let ids;
    try {
      ids = this.data.searchKeyword
        ? this.matchingRows('people').map(row => row.accountId)
        : (this._pages?.people?.ids || history.read(this.data.user._id, 'people', wx));
    } catch (_) { showAppToast({ title: '访问记录读取失败', icon: 'none' }); return; }
    if (!ids.length) return;
    this._managedPeopleIds = ids;
    this.setData({ ...clearPeopleSelection(), managingPeople: true });
  },
  closePeopleManagement() {
    clearTimeout(this._personManageTimer);
    this._personManageTimer = null;
    this._managedPeopleIds = null;
    if (this.data.managingPeople) this.setData(clearPeopleSelection());
  },
  showPeopleSelection(selectedPeople) {
    const selectedPeopleCount = Object.keys(selectedPeople).length;
    this.setData({
      selectedPeople,
      selectedPeopleCount,
      allPeopleSelected: selectedPeopleCount > 0 && selectedPeopleCount === (this._managedPeopleIds || []).length,
    });
  },
  selectAllPeople() {
    if (!this.canManagePeople() || !this.data.managingPeople || this._personRemoving) return;
    const selected = this.data.allPeopleSelected ? {} : Object.fromEntries((this._managedPeopleIds || []).map(id => [id, true]));
    this.showPeopleSelection(selected);
  },
  deleteSelectedPeople() {
    if (this.data.managingPeople && this.data.selectedPeopleCount) {
      this.removePeople(Object.keys(this.data.selectedPeople));
    }
  },
  removePeople(ids) {
    if (!this.canManagePeople() || this._personRemoving || !Array.isArray(ids) || !ids.length) return;
    const ownerId = this.data.user._id, session = this._session;
    const removeSet = new Set(ids);
    const prevRows = (this._peopleRows || []).slice();
    const prevPage = this._pages.people ? { ...this._pages.people, ids: (this._pages.people.ids || []).slice() } : null;
    const prevState = { ...this.data.state.people };

    // 先测高并丝滑折叠移除，同时在后台同步云端，失败时恢复。
    this._personRemoving = true;
    delete this._requests.people;
    const existingIds = prevPage?.ids || history.read(ownerId, 'people', wx);
    const optimisticIds = existingIds.filter(id => !removeSet.has(id));
    const consumed = new Set((prevPage?.ids || []).slice(0, prevPage?.offset || 0));
    let offset = 0;
    while (offset < optimisticIds.length && consumed.has(optimisticIds[offset])) offset++;
    const more = offset < optimisticIds.length;
    this._pages.people = { ids: optimisticIds, offset, more };
    this.setStatus('people', { ready: true, loading: false, more, error: '' });

    const commitLocal = () => {
      if (this._unloaded || session !== users.searchSessionKey()) return;
      this._personRemoving = false;
      this.showRows('people', (this._peopleRows || []).filter(row => !removeSet.has(row.accountId)));
      this.setData({ personRemovalHeights: {} });
      this.closePeopleManagement();
      if (this.data.searchKeyword && this.data.tabIndex === 1) this.searchLoadedHistory('people');
      else if (more && !this._peopleRows.length) this.load('people', true);
    };

    if (typeof this.createSelectorQuery === 'function') {
      this.createSelectorQuery().selectAll('.history-person-slot').fields({ size: true, dataset: true }).exec(([slots] = []) => {
        if (this._unloaded || session !== users.searchSessionKey()) { this._personRemoving = false; return; }
        const heights = Object.fromEntries((slots || []).filter(slot => slot?.dataset?.slot && slot.height > 0 && removeSet.has(slot.dataset.slot))
          .map(slot => [slot.dataset.slot, Math.round(slot.height)]));
        if (!Object.keys(heights).length) { commitLocal(); return; }
        this.setData({ personRemovalHeights: heights });
        clearTimeout(this._personRemoveTimer);
        this._personRemoveTimer = setTimeout(() => {
          this._personRemoveTimer = null;
          commitLocal();
        }, 280);
      });
    } else {
      commitLocal();
    }

    const hasCloud = Boolean(wx && wx.cloud && typeof wx.cloud.callFunction === 'function');
    const persist = (!hasCloud || typeof history.removeCloud !== 'function')
      ? Promise.resolve(history.remove(ownerId, 'people', ids, wx))
      : history.removeCloud(ownerId, 'people', ids, wx);

    persist.then(remaining => {
      if (this._unloaded || session !== users.searchSessionKey()) return;
      if (!remaining) throw new Error('删除失败，已恢复');
    }).catch(error => {
      if (this._unloaded || session !== users.searchSessionKey()) return;
      clearTimeout(this._personRemoveTimer);
      this._personRemoving = false;
      if (prevPage) this._pages.people = prevPage;
      this.setStatus('people', prevState);
      this.setData({ personRemovalHeights: {} });
      this.showRows('people', prevRows);
      showAppToast({ title: error?.message || '删除失败，已恢复', icon: 'none' });
    });
  },
  openPerson(event) {
    const id = event.currentTarget.dataset.id;
    if (this._swipedPersonId) {
      this.closePersonSwipe();
      return;
    }
    if (this.data.managingPeople) {
      if (!this.canManagePeople() || this._personRemoving || !(this._managedPeopleIds || []).includes(id)) return;
      const selected = { ...this.data.selectedPeople };
      if (selected[id]) delete selected[id]; else selected[id] = true;
      this.showPeopleSelection(selected);
      return;
    }
    const author = this.data.people.find(row => row.accountId === id);
    if (profileVisible(author)) this.viewAuthorProfile({ detail: { author: { ...author, verified: author.isVerified } } });
  },
  async reactPost(event) {
    const session = this._session, { id, kind } = event.detail;
    await postActions.reactPost.call(this, event);
    if (this._unloaded || !this._visible || session !== users.searchSessionKey()) return;
    const post = square.cachedPost(id);
    if (kind === 'bookmark') {
      if (!post || this._bookmarkClicks?.has(id) || (post.scope === 'campus') !== (this.data.historyScopes.bookmarks === 'campus')) return;
      const rows = this._bookmarkedRows.filter(row => row._id !== id);
      if (post.bookmarked) rows.unshift(post);
      this.showRows('bookmarks', rows);
      this.loadBookmarkFolders(true);
      return;
    }
    if (this._likeClicks?.has(id)) return;
    if (post && this._likedRows.some(row => row._id === id)) {
      if (post.liked) this._retainedUnlikedIds.delete(id);
      else this._retainedUnlikedIds.add(id);
      this._likedRows = this._likedRows.map(row => row._id === id ? { ...row, ...post, likedAt: row.likedAt } : row);
    }
    if (post && this._visitedRows.some(row => row._id === id)) this.showRows('visited', this._visitedRows.map(row => row._id === id ? post : row));
  },
  closeComposer(event) {
    this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '' });
    if (event?.detail?.edited) {
      this._likedRows = this._likedRows.map(row => { const latest = square.cachedPost(row._id); return latest ? { ...latest, likedAt: row.likedAt } : row; });
      this._visitedRows = this._visitedRows.map(row => square.cachedPost(row._id) || row);
      this.renderHistoryRows('visited');
      this.renderHistoryRows('bookmarks');
    }
  },
  prepareReturn() {
    if (this._returnPrepared) return true;
    if (typeof this._returnPage?.prepareMenuReturn !== 'function') return false;
    this._returnPage.prepareMenuReturn();
    this._returnPrepared = true;
    return true;
  },
  applyFolderList(result) {
    const folders = Array.isArray(result?.folders) ? result.folders : [];
    this.setData({ bookmarkFolders: folders, folderLoading: false, folderError: '' });
  },
  resetFolderScope() {
    this._folderLoadVersion = (this._folderLoadVersion || 0) + 1;
    this._folderMutationVersion = (this._folderMutationVersion || 0) + 1;
    this.clearFolderAnimations();
    this.setData({ bookmarkFolders: [], folderLoading: false, folderError: '', folderDialog: null });
  },
  folderContext() {
    const campus = this.data.historyScopes.bookmarks === 'campus';
    const schoolId = campus ? this.data.campusSchoolId : '';
    const session = this._session;
    const current = () => {
      if (this._unloaded || !this._visible || users.searchSessionKey() !== session ||
          campus !== (this.data.historyScopes.bookmarks === 'campus')) return false;
      if (!campus) return true;
      const user = users.getCachedUser();
      return Boolean(schoolId && describeUser(user).isStudent && user.schoolId === schoolId);
    };
    return { campus, schoolId, current };
  },
  async loadBookmarkFolders(force = false) {
    const user = this.applyUser();
    if (!user || this._unloaded || this._visible === false) return;
    const { schoolId, current } = this.folderContext();
    if (!current()) return;
    if (!this.data.bookmarkFolders.length) {
      const cached = square.cachedBookmarkFolders?.(schoolId);
      if (cached?.folders?.length) this.applyFolderList(cached);
    }
    const version = (this._folderLoadVersion = (this._folderLoadVersion || 0) + 1);
    const mutation = this._folderMutationVersion;
    const latest = () => current() && this._folderLoadVersion === version && this._folderMutationVersion === mutation;
    if (!this.data.bookmarkFolders.length) this.setData({ folderLoading: true, folderError: '' });
    try {
      const result = await square.listBookmarkFolders({ force, ...(schoolId ? { schoolId } : {}) });
      if (!latest()) return;
      this.applyFolderList(result);
    } catch (error) {
      if (!latest()) return;
      this.setData({
        folderLoading: false,
        folderError: this.data.bookmarkFolders.length ? '' : (error.message || '收藏夹加载失败'),
      });
    }
  },
  retryFolders() {
    this.loadBookmarkFolders(true);
  },
  openBookmarkFolder(event) {
    if (this._unloaded || !this._visible || !this.data.user || this._session !== users.searchSessionKey() ||
        this.interactionBlocked() || this.data.postPopover || this._openingFolder) return;
    const id = event.currentTarget.dataset.id;
    const folder = this.data.bookmarkFolders.find(item => item.id === id);
    const { schoolId, current } = this.folderContext();
    if (!folder || folder._optimistic || !current()) return;
    this._openingFolder = true;
    const query = `id=${encodeURIComponent(folder.id)}` + (schoolId
      ? `&schoolId=${encodeURIComponent(schoolId)}` : `&name=${encodeURIComponent(folder.name || '')}`);
    wx.navigateTo({
      url: `/pages/bookmark-folder/index?${query}`,
      fail: () => { this._openingFolder = false; },
    });
  },
  clearFolderAnimations() {
    clearTimeout(this._folderDialogTimer);
    clearTimeout(this._folderEnterTimer);
    clearTimeout(this._folderRemoveTimer);
    clearTimeout(this._folderReorderStartTimer);
    clearTimeout(this._folderReorderTimer);
    this._folderDialogTimer = null;
    this._folderEnterTimer = null;
    this._folderRemoveTimer = null;
    this._folderReorderStartTimer = null;
    this._folderReorderTimer = null;
    if (!this._unloaded && (this.data.folderEnterId || this.data.folderRemovingId || this.data.folderPromotingId || Object.keys(this.data.folderMotionStyles || {}).length)) {
      this.setData({ folderEnterId: '', folderRemovingId: '', folderRemovingHeight: 0, folderPromotingId: '', folderMotionStyles: {} });
    }
  },
  openCreateFolder() {
    if (this.interactionBlocked() || this.data.postPopover || this.folderMutationPending() || !this.folderContext().current()) return;
    if (this.data.bookmarkFolders.length >= 5) {
      showAppToast({ title: '最多只能创建 5 个收藏夹', icon: 'none' });
      return;
    }
    clearTimeout(this._folderDialogTimer);
    this.setData({
      folderDialog: { mode: 'create', folderId: '', name: '', count: 0, canSubmit: false, focus: true, busy: false, closing: false },
    });
  },
  openRenameFolder(folder) {
    if (!folder || this._unloaded || !this._visible) return;
    clearTimeout(this._folderDialogTimer);
    const name = folder.name || '';
    const count = Array.from(name.trim()).length;
    this.setData({
      folderDialog: { mode: 'rename', folderId: folder.id, name, count, canSubmit: count > 0, focus: true, busy: false, closing: false },
    });
  },
  openDeleteFolder(folder) {
    if (!folder || this._unloaded || !this._visible) return;
    clearTimeout(this._folderDialogTimer);
    this.setData({
      folderDialog: { mode: 'delete', folderId: folder.id, name: folder.name || '', count: 0, canSubmit: true, focus: false, busy: false, closing: false },
    });
  },
  inputFolderDialog(event) {
    const dialog = this.data.folderDialog;
    if (!dialog || dialog.busy || dialog.closing) return;
    const raw = event.detail.value || '';
    const chars = Array.from(raw);
    const name = chars.length > 16 ? chars.slice(0, 16).join('') : raw;
    const trimmedLen = Array.from(name.trim()).length;
    this.setData({
      'folderDialog.name': name,
      'folderDialog.count': Array.from(name).length,
      'folderDialog.canSubmit': trimmedLen > 0,
    });
  },
  closeFolderDialog(immediate = false) {
    const skipMotion = immediate === true;
    const dialog = this.data.folderDialog;
    if (!dialog) return Promise.resolve();
    if (!skipMotion && (dialog.busy || dialog.closing)) return Promise.resolve();
    if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    clearTimeout(this._folderDialogTimer);
    if (skipMotion) {
      this.setData({ folderDialog: null });
      return Promise.resolve();
    }
    this.setData({ 'folderDialog.closing': true, 'folderDialog.focus': false });
    return new Promise(resolve => {
      this._folderDialogTimer = setTimeout(() => {
        this._folderDialogTimer = null;
        if (!this._unloaded && this.data.folderDialog?.closing) this.setData({ folderDialog: null });
        resolve();
      }, 210);
    });
  },
  playFolderEnter(folderId, result) {
    const folders = Array.isArray(result?.folders) ? result.folders : [];
    clearTimeout(this._folderEnterTimer);
    this.setData({
      bookmarkFolders: folders,
      folderLoading: false,
      folderError: '',
      folderEnterId: folderId || '',
    });
    if (!folderId) return;
    this._folderEnterTimer = setTimeout(() => {
      this._folderEnterTimer = null;
      if (!this._unloaded && this.data.folderEnterId === folderId) {
        this.setData({ folderEnterId: '' });
      }
    }, 390);
  },
  playFolderRemove(folderId, result) {
    const folders = Array.isArray(result?.folders) ? result.folders : [];
    const { current } = this.folderContext();
    const version = this._folderMutationVersion;
    const sameOp = () => current() && version === this._folderMutationVersion;
    wx.createSelectorQuery().in(this).select(`#folder-slot-${folderId}`).boundingClientRect(rect => {
      if (!sameOp()) return;
      if (!rect || !rect.height) {
        this.applyFolderList(result);
        return;
      }
      clearTimeout(this._folderRemoveTimer);
      this.setData({
        folderRemovingId: folderId,
        folderRemovingHeight: Math.round(rect.height),
      });
      this._folderRemoveTimer = setTimeout(() => {
        this._folderRemoveTimer = null;
        if (!sameOp()) return;
        this.setData({
          bookmarkFolders: folders,
          folderLoading: false,
          folderError: '',
          folderRemovingId: '',
          folderRemovingHeight: 0,
        });
      }, 310);
    }).exec();
  },
  animateFolderReorder(promotedId, result) {
    const nextFolders = Array.isArray(result?.folders) ? result.folders : [];
    const prevFolders = this.data.bookmarkFolders || [];
    if (nextFolders.length <= 1 || prevFolders.length !== nextFolders.length) {
      this.applyFolderList(result);
      return;
    }
    const { current } = this.folderContext();
    const version = this._folderMutationVersion;
    const sameOp = () => current() && version === this._folderMutationVersion;
    wx.createSelectorQuery().in(this).selectAll('.bookmark-folder-slot').fields({ dataset: true, rect: true }, rects => {
      if (!sameOp()) return;
      if (!Array.isArray(rects) || rects.length !== nextFolders.length) {
        this.applyFolderList(result);
        return;
      }
      const beforeTopById = {};
      const slotTops = rects.map(r => r.top).sort((a, b) => a - b);
      for (const r of rects) {
        const id = r.dataset && r.dataset.id;
        if (id) beforeTopById[id] = r.top;
      }
      const initialStyles = {};
      const targetStyles = {};
      let hasMovement = false;
      nextFolders.forEach((item, newIndex) => {
        const prevTop = beforeTopById[item.id];
        const nextTop = slotTops[newIndex];
        if (typeof prevTop === 'number' && typeof nextTop === 'number') {
          const deltaY = Math.round(prevTop - nextTop);
          if (deltaY !== 0) {
            hasMovement = true;
            initialStyles[item.id] = `transform:translateY(${deltaY}px);transition:none;`;
            targetStyles[item.id] = 'transform:translateY(0px);transition:transform 680ms cubic-bezier(.32, .08, .24, 1);';
          }
        }
      });
      if (!hasMovement) {
        this.applyFolderList(result);
        return;
      }
      clearTimeout(this._folderReorderStartTimer);
      clearTimeout(this._folderReorderTimer);
      this.setData({
        bookmarkFolders: nextFolders,
        folderLoading: false,
        folderError: '',
        folderPromotingId: promotedId,
        folderMotionStyles: initialStyles,
      }, () => {
        const triggerPlay = () => {
          this._folderReorderStartTimer = setTimeout(() => {
            this._folderReorderStartTimer = null;
            if (!sameOp()) return;
            this.setData({ folderMotionStyles: targetStyles });
            this._folderReorderTimer = setTimeout(() => {
              this._folderReorderTimer = null;
              if (!sameOp()) return;
              this.setData({ folderMotionStyles: {}, folderPromotingId: '' });
            }, 720);
          }, 26);
        };
        if (typeof wx.nextTick === 'function') wx.nextTick(triggerPlay);
        else triggerPlay();
      });
    }).exec();
  },
  async submitFolderDialog() {
    const dialog = this.data.folderDialog;
    const { schoolId, current } = this.folderContext();
    if (!dialog || dialog.closing || !current() || this.folderMutationPending()) return;
    const prevFolders = (this.data.bookmarkFolders || []).map(item => ({ ...item }));
    const mutationVersion = (this._folderMutationVersion = (this._folderMutationVersion || 0) + 1);
    const sameOp = () => current() && this._folderMutationVersion === mutationVersion;

    if (dialog.mode === 'delete') {
      const targetId = dialog.folderId;
      const target = prevFolders.find(item => item.id === targetId);
      const remaining = prevFolders.filter(item => item.id !== targetId);
      if (!target || !remaining.length) {
        this.closeFolderDialog();
        return;
      }
      const nextDefaultId = target.isDefault ? remaining[0].id : (remaining.find(item => item.isDefault)?.id || remaining[0].id);
      const optimistic = remaining.map(item => ({
        ...item,
        isDefault: item.id === nextDefaultId,
        count: item.id === nextDefaultId ? (item.count || 0) + (target.count || 0) : item.count,
      }));
      await this.closeFolderDialog();
      if (!sameOp()) return;
      this.playFolderRemove(targetId, { folders: optimistic });
      this.trackFolderWrite(square.deleteBookmarkFolder(targetId, schoolId)).then(result => {
        if (!sameOp()) return;
        const apply = () => { if (sameOp()) this.applyFolderList(result); };
        if (this.data.folderRemovingId) setTimeout(apply, 330);
        else apply();
      }).catch(error => {
        if (!sameOp()) return;
        this.clearFolderAnimations();
        this.setData({ bookmarkFolders: prevFolders });
        showAppToast({ title: error.message || '删除失败，已恢复', icon: 'none' });
      });
      return;
    }

    const name = (dialog.name || '').trim();
    if (!name || Array.from(name).length > 16) {
      showAppToast({ title: '请输入 1—16 个字的收藏夹名称', icon: 'none' });
      return;
    }

    if (dialog.mode === 'rename') {
      const targetId = dialog.folderId;
      const optimistic = prevFolders.map(item => item.id === targetId ? { ...item, name } : item);
      await this.closeFolderDialog();
      if (!sameOp()) return;
      this.applyFolderList({ folders: optimistic });
      this.trackFolderWrite(square.renameBookmarkFolder(targetId, name, schoolId)).then(result => {
        if (sameOp()) this.applyFolderList(result);
      }).catch(error => {
        if (!sameOp()) return;
        this.setData({ bookmarkFolders: prevFolders });
        showAppToast({ title: error.message || '重命名失败，已恢复', icon: 'none' });
      });
      return;
    }

    const tempId = `temp-${Date.now()}`;
    const optimistic = [...prevFolders, { id: tempId, name, isDefault: false, count: 0, covers: [], previewText: '', _optimistic: true }];
    await this.closeFolderDialog();
    if (!sameOp()) return;
    this.playFolderEnter(tempId, { folders: optimistic });
    this.trackFolderWrite(square.createBookmarkFolder(name, schoolId)).then(result => {
      if (!sameOp()) return;
      const apply = () => { if (sameOp()) this.applyFolderList(result); };
      if (this.data.folderEnterId) setTimeout(apply, 400);
      else apply();
    }).catch(error => {
      if (!sameOp()) return;
      this.clearFolderAnimations();
      this.setData({ bookmarkFolders: prevFolders });
      showAppToast({ title: error.message || '创建失败，已恢复', icon: 'none' });
    });
  },
  trackFolderWrite(request) {
    this._folderWrite = request;
    return request.finally(() => { if (this._folderWrite === request) this._folderWrite = null; });
  },
  folderMutationPending() {
    return Boolean(this._folderWrite || this.data.folderEnterId || this.data.folderRemovingId || this.data.folderPromotingId);
  },
  openFolderMenu(event) {
    const { schoolId, current } = this.folderContext();
    if (!current() || this.interactionBlocked() || this._folderMenuBusy || this._postPopover || this.folderMutationPending()) return;
    const id = event.currentTarget.dataset.id;
    const folder = this.data.bookmarkFolders.find(item => item.id === id);
    if (!folder || folder._optimistic) return;
    const selector = `#folder-more-${folder.id}`;
    this._folderMenuBusy = true;
    wx.createSelectorQuery().in(this).select(selector).boundingClientRect(async anchor => {
      if (!current() || tabs[this.data.tabIndex].key !== 'bookmarks' || !anchor) {
        this._folderMenuBusy = false;
        return;
      }
      const options = [
        { key: 'default', label: folder.isDefault ? '当前默认收藏夹' : '设为默认收藏夹', icon: 'pin' },
        { key: 'rename', label: '重命名收藏夹', icon: 'pen-square' },
        { key: 'delete', label: '删除收藏夹', icon: 'trash-red', danger: true },
      ];
      try {
        const choice = await this.openPostPopover(anchor, options, '收藏夹操作', {
          kind: 'folder',
          selectedKey: folder.isDefault ? 'default' : '',
        });
        if (!current() || tabs[this.data.tabIndex].key !== 'bookmarks' || !choice) return;
        if (choice === 'default') {
          if (folder.isDefault) {
            showAppToast({ title: '该收藏夹已是默认收藏夹', icon: 'none' });
            return;
          }
          const prevFolders = (this.data.bookmarkFolders || []).map(item => ({ ...item }));
          const mutationVersion = (this._folderMutationVersion = (this._folderMutationVersion || 0) + 1);
          const sameOp = () => current() && this._folderMutationVersion === mutationVersion;
          const promoted = { ...folder, isDefault: true };
          const optimistic = [promoted, ...prevFolders.filter(item => item.id !== folder.id).map(item => ({ ...item, isDefault: false }))];
          this.animateFolderReorder(folder.id, { folders: optimistic });
          this.trackFolderWrite(square.setDefaultBookmarkFolder(folder.id, schoolId)).then(result => {
            if (!sameOp()) return;
            const apply = () => { if (sameOp()) this.applyFolderList(result); };
            if (this.data.folderPromotingId) setTimeout(apply, 740);
            else apply();
          }).catch(error => {
            if (!sameOp()) return;
            this.clearFolderAnimations();
            this.setData({ bookmarkFolders: prevFolders });
            showAppToast({ title: error.message || '设置默认失败，已恢复', icon: 'none' });
          });
        } else if (choice === 'rename') {
          this.openRenameFolder(folder);
        } else if (choice === 'delete') {
          if (this.data.bookmarkFolders.length <= 1) {
            showAppToast({ title: '至少保留一个收藏夹', icon: 'none' });
            return;
          }
          this.openDeleteFolder(folder);
        }
      } catch (error) {
        if (current()) {
          showAppToast({ title: error.message || '操作失败，请重试', icon: 'none' });
        }
      } finally {
        this._folderMenuBusy = false;
      }
    }).exec();
  },
  back() {
    if (this._returning) return;
    if (this.data.visitActionDialog) { this.closeVisitActionDialog(); return; }
    if (this._visitMenu) return;
    if (this.data.folderDialog) { this.closeFolderDialog(); return; }
    if (this.data.postPopover?.kind === 'history-scope') { this.closePostPopover(); return; }
    this.clearVisitPress();
    if (this._visitRemoval) { this.finishVisitRemoval(this._visitRemoval); return; }
    if (this.data.managingVisits) { this.closeVisitManagement(); return; }
    if (this.data.managingPeople) { this.closePeopleManagement(); return; }
    if (this._swipedPersonId) { this.closePersonSwipe(); return; }
    this.leaveHistory();
  },
  leaveHistory() {
    if (this._returning) return;
    this._returning = true;
    const fallback = this._returnPage?.route === 'pages/search/index' ? '/pages/search/index' : '/pages/home/index';
    const navigate = () => wx.navigateBack({ fail: () => openTab({ url: fallback, fail: () => { this._returning = false; } }) });
    if (this.prepareReturn() && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
});
