const users = require('../../services/user');
const square = require('../../services/square');
const history = require('../../services/browsing-history');
const postActions = require('../../utils/post-actions');
const gate = require('../../utils/login-gate');
const { postPreview } = require('../../utils/post-view');
const { cachedSize, rememberSize } = require('../../utils/post-image-layout');
const { labelIndicator, measureIndicator } = require('../../utils/label-indicator');
const { readGlassMaterial } = require('../../utils/dock-transparency');

const tabs = [
  { key: 'visited', label: '动态', icon: '/images/history-tabs/posts.svg' },
  { key: 'people', label: '用户', icon: '/images/history-tabs/people.svg' },
  { key: 'likes', label: '喜欢', icon: '/images/history-tabs/likes.svg' },
];
const tabIconSpace = 32 + 10;
const tabIndicator = (page, index, previous) => labelIndicator(page, index, previous, tabs.length, tabs[index].label.length * 32, 0, tabIconSpace);
const listKeys = { visited: 'visitedColumns', people: 'people', likes: 'posts' };
const pageSize = 12;
const PRESS_MS = 230;
const EXIT_MS = 260;
const REFLOW_MS = 300;
const RENDER_GRACE_MS = 24;
const SEARCH_DELAY_MS = 220;
const hiddenCodes = new Set(['POST_NOT_FOUND', 'PROFILE_NOT_FOUND', 'USER_BLOCKED']);
const emptyColumns = () => [{ key: 'left', cards: [] }, { key: 'right', cards: [] }];
const emptyState = () => Object.fromEntries(tabs.map(({ key }) => [key, { ready: false, loading: false, more: false, error: '' }]));
const profileVisible = row => row && !row.blocked && !square.isBlocked(row.accountId);
const clearVisitSelection = () => ({ managingVisits: false, selectedVisits: {}, selectedVisitCount: 0, allVisitsSelected: false });
const historyKeyword = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';

function matchesHistory(kind, row, keyword) {
  if (!keyword) return true;
  const fields = kind === 'people' ? [row.nickname, row.accountId, row.bio] :
    [row.title, row.fullContent || row.content, row.author?.nickname, row.author?.accountId, row.quote?.content];
  const accountId = kind === 'people' ? row.accountId : row.author?.accountId;
  return fields.some(value => historyKeyword(value).includes(keyword)) ||
    (keyword.length > 1 && keyword[0] === '@' && typeof accountId === 'string' && accountId.includes(keyword.slice(1)));
}

function cardFor(post) {
  const first = post.media?.[0];
  const video = first?.type === 'video';
  const cover = video ? first.poster || '' : first?.fileID || post.images?.[0] || '';
  const size = first?.width && first?.height ? first : cover && cachedSize(cover);
  const title = (post.title || post.content || post.quote?.content || '').trim().replace(/\s+/g, ' ');
  const aspect = size ? Math.max(.75, Math.min(1.6, size.height / size.width)) : video ? .85 : cover ? 1.12 : .72;
  return { _id: post._id, cover, video, title, height: Math.round(355 * aspect), author: post.author || {},
    liked: Boolean(post.liked), likeCount: post.likeCount || 0 };
}

function columnsFor(posts, existing) {
  const columns = emptyColumns(), heights = [0, 0], sides = new Map();
  existing.forEach((column, index) => column.cards.forEach(card => sides.set(card._id, index)));
  for (const post of posts) {
    const card = cardFor(post);
    const index = sides.get(card._id) ?? (heights[0] <= heights[1] ? 0 : 1);
    columns[index].cards.push(card);
    heights[index] += card.height + (card.cover || card.video ? 140 : 70);
  }
  return columns;
}

Page({
  ...gate, ...postActions,
  data: { tabs, tabIndex: 0, ...tabIndicator({}, 0, 0), labelIndicatorDirection: '', user: null, state: emptyState(), visitedColumns: emptyColumns(), people: [], posts: [],
    searchOpen: false, searchFocus: false, searchKeyword: '', searchingKind: '',
    ...clearVisitSelection(), visitMenuId: '', visitPressId: '', visitRemovalHeights: {},
    visitMotionStyle: `--visit-press-ms:${PRESS_MS}ms;--visit-exit-ms:${EXIT_MS}ms;--visit-reflow-ms:${REFLOW_MS}ms;`,
    commentPostId: '', composerOpen: false, postPopover: null, loginSheetOpen: false, loginLoading: false, loginError: '' },
  onLoad() {
    const pages = getCurrentPages();
    this._returnPage = pages[pages.length - 2];
    this.syncSearchGlass();
    this.applyUser();
  },
  onShow() {
    this._visible = true;
    this._openingPost = false;
    this._openingAuthor = false;
    this.syncSearchGlass();
    this.applyUser();
    this.startPostUpdates();
    this.measureTabs();
    const keyword = historyKeyword(this._searchDraft);
    if (keyword !== this.data.searchKeyword) return this.applyHistorySearch(keyword);
    return this.data.searchKeyword ? this.searchLoadedHistory(tabs[this.data.tabIndex].key, false, true) : this.loadActive();
  },
  syncSearchGlass() {
    const searchGlassStyle = readGlassMaterial(wx);
    if (searchGlassStyle !== this.data.searchGlassStyle) this.setData({ searchGlassStyle });
  },
  onResize() {
    this._indicatorLabels = [];
    this.measureTabs();
  },
  onHide() {
    this._visible = false;
    this._requests = {};
    this.cancelHistorySearch();
    this._visitMenu = null;
    this.clearVisitPress();
    this.finishVisitRemoval(this._visitRemoval);
    this.closeVisitManagement();
    if (this._openingPost || this._openingAuthor) this._retainedUnlikedIds?.clear();
    this.stopPostUpdates();
    if (!this.commentsUsingNativeMedia()) this.closeComments();
    const changes = {};
    if (this.data.searchFocus) changes.searchFocus = false;
    if (this.data.visitMenuId) changes.visitMenuId = '';
    for (const { key } of tabs) if (this.data.state[key].loading) changes[`state.${key}.loading`] = false;
    if (Object.keys(changes).length) this.setData(changes);
  },
  onUnload() {
    this.prepareReturn();
    this._unloaded = true;
    this._authVersion = (this._authVersion || 0) + 1;
    this._retainedUnlikedIds?.clear();
    this.onHide();
  },
  applyUser() {
    const session = users.searchSessionKey();
    const user = users.getCachedUser();
    if (this._session !== session) {
      this.clearVisitPress();
      this.finishVisitRemoval(this._visitRemoval);
      this._session = session;
      this._requests = {};
      this._pages = {};
      this._visitedRows = [];
      this._peopleRows = [];
      this._likedRows = [];
      this._retainedUnlikedIds = new Set();
      this._searchDraft = '';
      this.cancelHistorySearch();
      this._visitMenu = null;
      this._managedVisitIds = null;
      this.closeComments();
      this.closePostPopover(true);
      this.closeUnfollowPrompt(true);
      this.setData({ user, state: emptyState(), visitedColumns: emptyColumns(), people: [], posts: [], composerOpen: false,
        searchOpen: false, searchFocus: false, searchKeyword: '',
        ...clearVisitSelection(), visitMenuId: '', visitPressId: '', visitRemovalHeights: {} });
    } else if (this.data.user !== user) this.setData({ user });
    return user;
  },
  onLoggedIn() { this.applyUser(); this.loadActive(); },
  cancelLogin() { gate.cancelLogin.call(this); this.applyUser(); },
  refreshFollowPresentation() {},
  interactionBlocked() {
    return Boolean(this.data.loginSheetOpen || this.data.loginLoading || this.data.composerOpen || this.data.unfollowTarget);
  },
  selectTab(event) {
    const tabIndex = Number(event.currentTarget.dataset.index);
    if (!tabs[tabIndex] || tabIndex === this.data.tabIndex || this.interactionBlocked() || this.data.commentPostId || this._visitMenu) return;
    this.clearVisitPress();
    this.cancelHistorySearch();
    this.finishVisitRemoval(this._visitRemoval, false);
    this.closeVisitManagement();
    this.setData({ tabIndex, ...tabIndicator(this, tabIndex, this.data.tabIndex) });
    this.measureTabs();
    const keyword = historyKeyword(this._searchDraft);
    if (keyword !== this.data.searchKeyword) return this.applyHistorySearch(keyword);
    return this.loadActive();
  },
  measureTabs() {
    const index = this.data.tabIndex;
    measureIndicator(this, wx, '.history-tabs', ['#history-tab-text-' + index], () => this.data.tabIndex,
      () => tabIndicator(this, index, index));
  },
  loadActive() {
    const kind = tabs[this.data.tabIndex].key;
    return this.data.searchKeyword ? this.searchLoadedHistory(kind) : this.load(kind);
  },
  async retry() {
    const tab = tabs[this.data.tabIndex].key;
    await this.load(tab, this._pages[tab]?.failedAppend === true);
    if (this.data.searchKeyword && !this.data.state[tab].error) return this.searchLoadedHistory(tab);
  },
  loadMore(event) {
    const tab = event.currentTarget.dataset.kind;
    if (tabs[this.data.tabIndex].key !== tab || !this.data.state[tab].more || this.data.state[tab].error) return;
    return this.data.searchKeyword ? this.searchLoadedHistory(tab, true) : this.load(tab, true);
  },
  setStatus(kind, changes) {
    const patch = {};
    for (const [key, value] of Object.entries(changes)) if (this.data.state[kind][key] !== value) patch[`state.${kind}.${key}`] = value;
    if (Object.keys(patch).length) this.setData(patch);
  },
  rowsFor(kind) {
    if (kind === 'visited') return this._visitedRows;
    return kind === 'people' ? this._peopleRows : this._likedRows;
  },
  showRows(kind, rows) {
    if (kind === 'visited') this._visitedRows = square.visiblePosts(rows);
    else if (kind === 'people') this._peopleRows = rows;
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
      kind === 'likes' ? rows.map(row => postPreview(square.cachedPost(row._id) || row)) : rows;
    if (JSON.stringify(this.data[key]) !== JSON.stringify(items)) this.setData({ [key]: items });
    if (kind === 'visited' && this.data.searchKeyword && this.data.managingVisits) {
      this._managedVisitIds = rows.map(row => row._id);
      const available = new Set(this._managedVisitIds);
      this.showVisitSelection(Object.fromEntries(Object.entries(this.data.selectedVisits).filter(([id]) => available.has(id))));
    }
  },
  openHistorySearch() {
    if (this._unloaded || this._visible === false || this.interactionBlocked()) return;
    if (!this.data.user) { this.requestLogin(); return; }
    if (!this.data.searchOpen) this.setData({ searchOpen: true, searchFocus: true });
  },
  closeHistorySearch() {
    if (!this.data.searchOpen) return;
    this._searchDraft = '';
    this.setData({ searchOpen: false, searchFocus: false });
    if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    return this.applyHistorySearch('');
  },
  blurHistorySearch() {
    if (this.data.searchFocus && !this._unloaded) this.setData({ searchFocus: false });
  },
  inputHistorySearch(event) {
    if (!this.data.searchOpen || this._unloaded) return;
    this._searchDraft = event.detail.value;
    this.cancelHistorySearch();
    const keyword = historyKeyword(this._searchDraft);
    if (!keyword) return this.applyHistorySearch('');
    this._searchTimer = setTimeout(() => this.applyHistorySearch(keyword), SEARCH_DELAY_MS);
  },
  confirmHistorySearch(event) {
    if (!this.data.searchOpen || this._unloaded) return;
    this._searchDraft = event.detail.value;
    return this.applyHistorySearch(historyKeyword(this._searchDraft));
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
  },
  searchLoadedHistory(kind, append = false, refresh = false) {
    if (!this.data.user || !this.data.searchKeyword || kind !== tabs[this.data.tabIndex].key || this._unloaded || !this._visible) return;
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
  async lookup(kind, id) {
    try {
      if (kind === 'visited') return await square.detail(id);
      if (square.isBlocked(id)) return null;
      const profile = await users.getPublicProfile(id);
      return profileVisible(profile) ? profile : null;
    } catch (error) {
      if (hiddenCodes.has(error.code)) return null;
      throw error;
    }
  },
  async visitPage(kind, ownerId, previous, append, current) {
    const rowId = kind === 'visited' ? '_id' : 'accountId';
    if (!append && !this.data.state[kind].ready) {
      const localIds = history.read(ownerId, kind, wx);
      const previewEnd = Math.min(localIds.length, Math.max(pageSize, previous.offset || 0));
      const cached = localIds.slice(0, previewEnd).map(id => kind === 'visited' ? square.cachedPost(id) : users.getCachedPublicProfile(id));
      this.showRows(kind, cached.filter(kind === 'visited' ? Boolean : profileVisible));
    }
    let ids;
    const hasCloud = Boolean(wx && wx.cloud && typeof wx.cloud.callFunction === 'function');
    if (append) {
      ids = previous.ids;
    } else if (hasCloud && typeof history.sync === 'function') {
      try {
        ids = await history.sync(ownerId, kind, wx);
      } catch (error) {
        const localIds = history.read(ownerId, kind, wx);
        if (!localIds.length && !this.rowsFor(kind).length) throw error;
        ids = localIds;
      }
      if (!current()) return { rows: [], ids: [], offset: 0, more: false };
    } else {
      ids = history.read(ownerId, kind, wx);
    }
    const offset = append ? previous.offset : 0;
    const end = Math.min(ids.length, append ? offset + pageSize : Math.max(pageSize, previous.offset || 0));
    const rows = append ? [...this.rowsFor(kind)] : [];
    for (let start = offset; start < end && current(); start += 6) {
      const found = await Promise.all(ids.slice(start, Math.min(start + 6, end)).map(id => this.lookup(kind, id)));
      rows.push(...found.filter(Boolean));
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
      const result = await square.listLikedPosts({ cursor });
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
  load(kind, append = false) {
    const user = this.applyUser();
    if (!user || this._unloaded || this._visible === false || (kind === 'visited' && this._visitRemoval)) return;
    const requests = this._requests;
    if (requests[kind]) return requests[kind];
    const session = this._session, previous = this._pages[kind] || {};
    const current = () => !this._unloaded && this._visible && this._requests === requests && requests[kind] === task && users.searchSessionKey() === session;
    this.setStatus(kind, { loading: true, error: '' });
    const task = Promise.resolve().then(async () => {
      if (!current()) return;
      const result = await (kind === 'likes' ? this.likedPage(previous, append, current) : this.visitPage(kind, user._id, previous, append, current));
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
    return !this._unloaded && this._visible && this.data.tabIndex === 0 && this.data.user &&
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
      const elapsed = touch?.id === id ? Date.now() - touch.at : 0;
      // 原生 hover 与锁定态共用同一变换。留下一个渲染帧，让详情页覆盖前看到下压峰值。
      open.timer = setTimeout(() => {
        if (this._visitOpen !== open) return;
        this.clearVisitPress();
        if (this.canManageVisits()) this.openPost({ detail: { id } });
      }, Math.max(0, PRESS_MS - elapsed) + RENDER_GRACE_MS);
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
    const menu = this._visitMenu = { id };
    const current = () => this._visitMenu === menu && this.canManageVisits();
    this.setData({ visitMenuId: id }, () => {
      if (!current()) return;
      wx.showActionSheet({
        itemList: ['删除', '批量管理'],
        success: ({ tapIndex }) => {
          if (!current()) return;
          if (tapIndex === 0) this.removeVisits([menu.id]);
          if (tapIndex === 1) this.startVisitManagement();
        },
        complete: () => {
          if (this._visitMenu !== menu) return;
          this._visitMenu = null;
          if (!this._unloaded) this.setData({ visitMenuId: '' });
        },
      });
    });
  },
  startVisitManagement() {
    let ids;
    try {
      ids = this.data.searchKeyword
        ? this.matchingRows('visited').map(row => row._id)
        : (this._pages?.visited?.ids || history.read(this.data.user._id, 'visited', wx));
    } catch (_) { wx.showToast({ title: '浏览记录读取失败', icon: 'none' }); return; }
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
    const ownerId = this.data.user._id, session = this._session;
    const applyRemoved = remaining => {
      if (this._unloaded || !this._visible || session !== users.searchSessionKey()) return;
      if (!remaining) { wx.showToast({ title: '删除失败，请重试', icon: 'none' }); return; }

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
      applyRemoved(history.remove(ownerId, 'visited', ids, wx));
      return;
    }
    this._visitDeleting = true;
    return history.removeCloud(ownerId, 'visited', ids, wx)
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
  openPerson(event) {
    const author = this.data.people.find(row => row.accountId === event.currentTarget.dataset.id);
    if (profileVisible(author)) this.viewAuthorProfile({ detail: { author: { ...author, verified: author.isVerified } } });
  },
  async reactPost(event) {
    const session = this._session, { id } = event.detail;
    await postActions.reactPost.call(this, event);
    if (this._unloaded || !this._visible || session !== users.searchSessionKey() || this._likeClicks?.has(id)) return;
    const post = square.cachedPost(id);
    if (post && this._likedRows.some(row => row._id === id)) {
      if (post.liked) this._retainedUnlikedIds.delete(id);
      else this._retainedUnlikedIds.add(id);
      this._likedRows = this._likedRows.map(row => row._id === id ? { ...row, ...post, likedAt: row.likedAt } : row);
    }
    if (post && this._visitedRows.some(row => row._id === id)) this.showRows('visited', this._visitedRows.map(row => row._id === id ? post : row));
  },
  closeComposer(event) {
    this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerEdit: null, composerEditOwnerId: '' });
    if (event?.detail?.edited) {
      this._likedRows = this._likedRows.map(row => { const latest = square.cachedPost(row._id); return latest ? { ...latest, likedAt: row.likedAt } : row; });
      this._visitedRows = this._visitedRows.map(row => square.cachedPost(row._id) || row);
      this.renderHistoryRows('visited');
    }
  },
  prepareReturn() {
    if (this._returnPrepared) return true;
    if (typeof this._returnPage?.prepareMenuReturn !== 'function') return false;
    this._returnPage.prepareMenuReturn();
    this._returnPrepared = true;
    return true;
  },
  back() {
    if (this._returning || this._visitMenu) return;
    this.clearVisitPress();
    if (this._visitRemoval) { this.finishVisitRemoval(this._visitRemoval); return; }
    if (this.data.managingVisits) { this.closeVisitManagement(); return; }
    this._returning = true;
    const fallback = this._returnPage?.route === 'pages/search/index' ? '/pages/search/index' : '/pages/home/index';
    const navigate = () => wx.navigateBack({ fail: () => wx.switchTab({ url: fallback, fail: () => { this._returning = false; } }) });
    if (this.prepareReturn() && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
});
