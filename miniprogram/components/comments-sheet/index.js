const users = require('../../services/user');
const square = require('../../services/square');
const media = require('../../services/post-images');
const { token } = require('../../utils/post-view');
const { commentGroups } = require('../../utils/comment-threads');
const { reactComment: optimisticReaction } = require('../../utils/comment-state');
const commentPress = require('../../utils/comment-press');
const { emojiChoices, selectionOf, captureSelection, insertEmoji } = require('../../utils/emoji-input');
const { findDialog, showGlassModal } = require('../../utils/glass-dialog');
const { readGlassMaterial } = require('../../utils/dock-transparency');
// 原生首行保留98rpx给84rpx胶囊和14rpx间隔，后续行自然回到左边界。
// 占位仅用于布局和捕获退格，解码后才计数/发送；不能作为真实空格提交。
const COMMENT_MAX = 300;
const COMMENT_WARNING = 10;
const SWIPE_DISMISS_DISTANCE = 72;
const SHEET_CLOSE_MS = 280;
const COMMENT_SHEET_CLOSE_MS = 220;
const KEYBOARD_MOTION_MS = 250;
const KEYBOARD_FOCUS_GRACE_MS = 1000;
const KEYBOARD_RESIZE_GRACE_MS = 400;
const AI_MENTION_CHARS = 4; // @小萃及正文前的空格
const AI_MARKER = '\u200B';
const AI_PREFIX = AI_MARKER + '\u3000\u3000\u3000\u2002';
function decodeInput(value, selected, previousText) {
  if (selected && value.startsWith(AI_PREFIX)) return { askAI: true, raw: value.slice(AI_PREFIX.length).replace(/\u200B/g, '') };
  // 原正文未变而首行占位被局部删除时，原子删除胶囊，保留正文真实的前导空格。
  if (selected && value.endsWith(previousText)) {
    const fragment = value.slice(0, value.length - previousText.length);
    if (fragment.length <= AI_PREFIX.length && /^[\u200B\u3000\u2002]*$/.test(fragment)) return { askAI: false, raw: previousText };
  }
  if (selected && value.startsWith(AI_MARKER)) value = value.slice(1).replace(/^[\u3000\u2002]{0,4}/, '');
  return { askAI: false, raw: value.replace(/\u200B/g, '') };
}
const replyText = (text, askAI) => askAI ? '@小萃' + (text ? ' ' + text : '') : text;
const reportReasons = [{ key: 'spam', label: '垃圾广告' }, { key: 'illegal', label: '违法违规' },
  { key: 'sexual', label: '色情低俗' }, { key: 'abuse', label: '辱骂骚扰' }, { key: 'other', label: '其他问题' }];

Component({
  options: { multipleSlots: true },
  properties: { postId: String, viewer: Object, embedded: Boolean, replySortExpanded: Boolean, replySortClosing: Boolean, swipeDismiss: Boolean, topOffset: Number, focusReplyId: String, focusReplyInput: Boolean, commentsDisabled: Boolean, newsComments: Boolean, largeTopCorners: Boolean },
  observers: { topOffset() { if (this._sheetStops && this.data.embedded) this.measureSheet(); },
    focusReplyId() { if (this._roots) this.locateReply(); },
    'commentsDisabled, commentsClosed, newsComments': function () { if (this.commentsAreClosed()) this.closeEmoji(); },
    'postId, viewer._id': function (id, account) {
      const owner = `${id || ''}:${account || ''}`;
      if (owner === this._commentMotionOwner) return;
      this._commentMotionOwner = owner;
      this._replySortMeasure = null;
      this._canModerateComments = false;
      this.cancelCommentPress();
      this.dismissCommentMenu();
      this.clearCommentMotions();
      this.closeEmoji(); this._commentSelection = null;
    } },
  data: { items: [], loading: false, loadingMore: false, error: '', sendError: '', hasMore: false, nextOffset: 0, commentsClosed: false,
    replySort: 'latest', pendingReplySort: '',
    selectedImages: [], choosingImages: false, pressedCommentId: '', commentSheet: null,
    text: '', inputValue: '', nativeInputValue: '', inputCursor: -1, askAI: false, count: 0, commentLimit: COMMENT_MAX, remainingCount: COMMENT_MAX, countWarning: false, countProgress: 0, limitHintVisible: false, canSend: false, sending: false, keyboardHeight: 0, keyboardTop: 0,
    viewportHeight: 812, sheetTop: 260, keyboardMotionMs: KEYBOARD_MOTION_MS, expanded: false, dragging: false, dismissOffset: 0, closing: false,
    replyTarget: null, inputFocused: false, inputFocusRequested: false, nativeTextareaMetrics: false, scrollIntoView: '', emojiOpen: false, emojiChoices },
  lifetimes: {
    ready() { if (!this._dead && !this.data.embedded && !this.data.closing) this.setData({ sheetReady: true }); },
    attached() {
      try {
        const device = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : wx.getSystemInfoSync();
        this.setData({ nativeTextareaMetrics: ['ios', 'android', 'ohos', 'harmony'].includes(String(device.platform).toLowerCase()) });
      } catch (error) { /* 不支持设备API时保留WebView标准行盒。 */ }
      try { this._inputDebug = wx.getAccountInfoSync().miniProgram.envVersion === 'develop'; } catch (error) { this._inputDebug = false; }
      this._epoch = 0;
      this._commentMotions = new Map();
      this._roots = []; this._threads = new Map(); this._commentClicks = new Map();
      this._removedComments = new Set();
      this._aiPending = new Set(); this._aiTimers = new Map();
      const version = users.getSessionVersion();
      this._mediaVersion = version; this._knownUploads = new Set();
      if (typeof square.subscribeComment === 'function') this._stopComments = square.subscribeComment(row => {
        if (this.valid(0, version)) this.applyCommentRow(row);
      });
      if (typeof square.subscribeAI === 'function') this._stopAI = square.subscribeAI(result => {
        if (!this.valid(0, version) || result.postId !== this.data.postId || !this.findComment(result.reply.rootId)) return;
        const thread = this.thread(result.reply.rootId);
        thread.items = [...thread.items.filter(row => row._id !== result.reply._id), result.reply];
        if (result.created) thread.fresh.add(result.reply._id);
        this.renderComments(result.reply.rootId);
        this.triggerEvent('changed', { id: this.data.postId });
      });
      this.measureSheet();
      const cached = square.cachedReplies(this.data.postId);
      if (cached) this.showReplies(cached);
      return this.load().then(() => this.locateReply());
    },
    detached() { this.clearCommentMotions('', false); this.discardCommentUploads(); clearTimeout(this._limitHintTimer); clearTimeout(this._sheetCloseTimer); this._dead = true; this.cancelCommentPress(); this.dismissCommentMenu(); this._drag = null; this.clearAITimers(); this._epoch = (this._epoch || 0) + 1; if (this._stopComments) this._stopComments(); if (this._stopAI) this._stopAI(); },
  },
  pageLifetimes: { resize() { this._replySortMeasure = null; this.measureSheet(); }, hide() {
    this._replySortMeasure = null;
    this.dragCancel(); this.hideLimitHint(); this._pageHidden = true; this.cancelCommentPress(); this.closeEmoji(); this.clearCommentMotions(); this.clearAITimers();
    this.dismissCommentMenu();
    if (this.data.keyboardHeight || this.data.inputFocused || this.data.inputFocusRequested) this.resetKeyboard();
  }, show() {
    this._pageHidden = false;
    if (this._mediaVersion !== users.getSessionVersion()) {
      this.clearCommentMotions('', false);
      this.discardCommentUploads(); this._epoch++; this._pendingReply = null;
      this.setData({ selectedImages: [], choosingImages: false, replyTarget: null }); this.setReplyInput('', false); this.triggerEvent('close'); return;
    }
    this.resumeAIReplies(this._roots); for (const thread of this._threads.values()) this.resumeAIReplies(thread.items);
    if (this.data.focusReplyId) this.locateReply();
  } },
  methods: {
    ...commentPress,
    stopEvent() {},
    commentsAreClosed() { return this.data.newsComments || this.data.commentsDisabled || this.data.commentsClosed; },
    clearCommentMotions(id = '', render = true) {
      if (!this._commentMotions) return;
      const ids = id ? [id] : [...this._commentMotions.keys()];
      let changed = false;
      for (const key of ids) {
        const motion = this._commentMotions.get(key);
        if (!motion) continue;
        clearTimeout(motion.timer); this._commentMotions.delete(key); changed = true;
      }
      if (changed && render && !this._dead && this._roots) this.renderComments();
    },
    startCommentMotion(id, kind, active) {
      if (this._dead || this._pageHidden) return;
      const previous = this._commentMotions.get(id);
      this.clearCommentMotions(id, false);
      const variant = previous && previous.variant === 'a' ? 'b' : 'a', epoch = this._epoch, version = users.getSessionVersion();
      const motion = { variant, likeClass: kind === 'like' ? `comment-${active ? 'like' : 'unlike'}-${variant}` : '',
        foldClass: kind === 'fold' ? `comment-${active ? 'break' : 'restore'}-${variant}` : '' };
      this._commentMotions.set(id, motion);
      motion.timer = setTimeout(() => {
        if (!this.valid(epoch, version) || this._pageHidden || this._commentMotions.get(id) !== motion) return;
        this._commentMotions.delete(id); this.renderComments(this.findComment(id)?.rootId || id);
      }, kind === 'fold' && active ? 1320 : 440);
    },
    commentMotionView(row, lookup) {
      const motion = this._commentMotions && this._commentMotions.get(row._id);
      // 只投影到当前组件视图，不把动画状态或额外保留的节点写入共享评论缓存。
      const ancestors = (row.ancestorIds || []).filter(id => id !== row.rootId);
      const foldedAncestor = ancestors.find(id => { const parent = lookup ? lookup.get(id) : this.findComment(id); return parent && parent.folded; });
      const restoringAncestor = !foldedAncestor && ancestors.find(id => {
        const state = this._commentMotions && this._commentMotions.get(id);
        return state && state.foldClass.startsWith('comment-restore-');
      });
      const parentMotion = this._commentMotions && this._commentMotions.get(foldedAncestor || restoringAncestor);
      return { ...row, motionManaged: true, motionLikeClass: motion ? motion.likeClass : '', motionFoldClass: motion ? motion.foldClass : '',
        motionAncestorFolded: Boolean(foldedAncestor), motionAncestorClass: parentMotion ? parentMotion.foldClass : '' };
    },
    isNativeMediaActive() { return Boolean(this._nativeMediaActive); },
    discardCommentUploads(files = [...(this._knownUploads || [])]) {
      if (typeof media.discardUploads === 'function') Promise.resolve().then(() => media.discardUploads(files)).catch(() => {});
    },
    syncImageComposer() {
      this.setData({ canSend: !this.data.choosingImages && Boolean(replyText(this.data.text, this.data.askAI).trim() || this.data.selectedImages.length) && this.data.count <= COMMENT_MAX,
        keyboardTop: this.keyboardTop(this.data.sheetTop, this.data.keyboardHeight) });
    },
    async uploadCommentImages(images, epoch, version) {
      return media.uploadImages(images, (index, fileID) => {
        images[index].fileID = fileID;
        if (!this.valid(epoch, version)) { this.discardCommentUploads([fileID]); return; }
        this._knownUploads.add(fileID);
        const at = this.data.selectedImages.findIndex(image => image.key === images[index].key);
        if (at >= 0) this.setData({ [`selectedImages[${at}].fileID`]: fileID });
      });
    },
    async chooseCommentImages() {
      if (this._dead || this.data.sending || this.data.choosingImages) return;
      if (!users.getCachedUser()) { this.login(); return; }
      if (this.data.selectedImages.length >= 3) { getApp().showGlassToast({ title: '一次最多发送3张图片' }); return; }
      const epoch = this._epoch, version = users.getSessionVersion();
      this.closeEmoji();
      this._nativeMediaActive = true;
      this.setData({ choosingImages: true, sendError: '' });
      this.dismissKeyboard();
      try {
        const selected = await media.chooseImages(3 - this.data.selectedImages.length);
        if (!this.valid(epoch, version) || !selected.length) return;
        this.setData({ selectedImages: [...this.data.selectedImages, ...selected].slice(0, 3) });
        this._requestId = token(); this.syncImageComposer();
        await this.uploadCommentImages(this.data.selectedImages.map(image => ({ ...image })), epoch, version);
      } catch (error) {
        if (this.valid(epoch, version) && !/cancel/.test(error.errMsg || '')) this.setData({ sendError: error.message || '图片上传失败，请重试' });
      } finally {
        this._nativeMediaActive = false;
        if (this.valid(epoch, version)) { this.setData({ choosingImages: false }); this.syncImageComposer(); }
      }
    },
    removeCommentImage(event) {
      if (this._dead || this.data.sending || this.data.choosingImages) return;
      const index = Number(event.currentTarget.dataset.index), image = this.data.selectedImages[index];
      if (!image) return;
      this.setData({ selectedImages: this.data.selectedImages.filter((_, at) => at !== index), sendError: '' });
      this._requestId = token(); this.syncImageComposer();
      if (image.fileID) { this._knownUploads.delete(image.fileID); this.discardCommentUploads([image.fileID]); }
    },
    async previewCommentImages(event) {
      if (this._dead || this.data.choosingImages) return;
      const data = event.currentTarget.dataset;
      const row = this._pendingReply && this._pendingReply._id === data.id ? this._pendingReply : this.findComment(data.id);
      const files = data.selected ? this.data.selectedImages.map(image => image.path || image.fileID) : row && row.images;
      const current = files && files[Number(event.currentTarget.dataset.index)];
      if (!current) return;
      this._nativeMediaActive = true;
      try { await media.previewImages(files, current); }
      catch (error) { if (!this._dead && error.code !== 'SESSION_CHANGED') getApp().showGlassToast({ title: error.message || '图片暂时无法查看' }); }
      finally { this._nativeMediaActive = false; }
    },
    traceInput(kind, extra = {}) {
      if (!this._inputDebug) return;
      // 仅开发版本地诊断：无正文、拼音、用户标识、令牌或云端发送。
      const event = { kind, time: Date.now(), focused: this.data.inputFocused, requested: this.data.inputFocusRequested,
        keyboard: this.data.keyboardHeight, viewport: this.data.viewportHeight, ...extra };
      this._inputTrace = [...(this._inputTrace || []), event].slice(-16);
      if (kind === 'blur' && this.data.keyboardHeight > 0 && !this.data.sending) console.warn('[comments-input blur]', JSON.stringify(this._inputTrace));
    },
    traceInputLines(event) {
      if (this._dead || this._pageHidden) return;
      const lines = Math.max(1, Number(event.detail.lineCount) || 1);
      this.traceInput('linechange', { lines, height: Math.max(0, Number(event.detail.height) || 0) });
      // 输入和退格缩行均只观测，不setData、不动画、不回写原生尺寸/滚动/焦点。
    },
    clearAITimers() { if (this._aiTimers) { for (const timer of this._aiTimers.values()) clearTimeout(timer); this._aiTimers.clear(); } },
    resumeAIReplies(rows) { for (const row of (rows || []).filter(row => row.aiCanManage && ['queued', 'processing'].includes(row.aiStatus)).slice(0, 2)) this.startAIReply(row); },
    async startAIReply(row, poll = 0) {
      if (!row || !row.aiCanManage || this._dead || this._pageHidden || !square.processAIReply || this._aiPending.has(row._id)) return;
      if (!['queued', 'processing'].includes(row.aiStatus) && !(row.aiStatus === 'failed' && row.aiCanRetry)) return;
      const epoch = this._epoch, version = users.getSessionVersion();
      this._aiPending.add(row._id);
      try {
        const result = await square.processAIReply(this.data.postId, row._id);
        if (this.valid(epoch, version) && !this._pageHidden && result.status === 'processing' && poll < 40 && typeof setTimeout === 'function') {
          const timer = setTimeout(() => { this._aiTimers.delete(row._id); this.startAIReply(row, poll + 1); }, 3000);
          this._aiTimers.set(row._id, timer);
        }
      } catch (error) { /* 正文已发送成功，AI 失败由该评论下的重试状态展示，不恢复输入或弹成功提示。 */ }
      finally { this._aiPending.delete(row._id); }
    },
    retryAI(event) {
      const row = this.findComment(event.currentTarget.dataset.id);
      if (row && row.aiCanRetry) return this.startAIReply(row);
    },
    measureSheet() {
      if (this.data.closing || this._pageHidden) return;
      let width = 375;
      let height = 812, capsuleBottom = 84;
      try {
        const info = wx.getWindowInfo();
        height = info.windowHeight || height;
        width = info.windowWidth || width;
        capsuleBottom = (info.statusBarHeight || 0) + 48;
        const capsule = wx.getMenuButtonBoundingClientRect();
        if (capsule && capsule.height > 0 && capsule.top >= (info.statusBarHeight || 0)) capsuleBottom = capsule.top + capsule.height;
      } catch (error) { /* 不支持布局 API 的客户端使用默认安全位置。 */ }
      // 安卓可能在原生键盘高度事件前缩小窗口。面板只使用一次键盘偏移。
      const keyboardResize = this.data.inputFocused || this.data.inputFocusRequested || this.data.keyboardHeight || Date.now() < (this._keyboardResizeUntil || 0);
      if (this._layoutWidth === width && keyboardResize) height = Math.max(height, this.data.viewportHeight);
      this._layoutWidth = width;
      this._windowHeight = height;
      const compact = this.data.embedded ? this.data.topOffset : Math.round(height * .32);
      this._sheetStops = { compact, expanded: this.data.embedded ? compact : Math.min(compact, capsuleBottom + 12) };
      this._drag = null;
      const sheetTop = this.data.expanded ? this._sheetStops.expanded : compact;
      const layout = { viewportHeight: height, expandedStop: this._sheetStops.expanded, sheetTop, dragging: false, dismissOffset: 0, keyboardTop: this.keyboardTop(sheetTop, this.data.keyboardHeight) };
      const changed = Object.fromEntries(Object.entries(layout).filter(([key, value]) => this.data[key] !== value));
      if (Object.keys(changed).length) this.setData(changed);
    },
    keyboardTop(top, height) {
      if (this.data.embedded) return this.data.topOffset;
      return Math.min(top, Math.max(this._sheetStops.expanded, this._windowHeight - height - (this.data.selectedImages.length ? 320 : 220)));
    },
    touchY(event) {
      const touch = event.touches && event.touches[0] || event.changedTouches && event.changedTouches[0];
      return touch && (typeof touch.clientY === 'number' ? touch.clientY : touch.pageY);
    },
    dragStart(event) {
      const y = this.touchY(event);
      if (this.data.embedded || this.data.closing || this._dead || this._pageHidden || typeof y !== 'number' || !this._sheetStops) return;
      this.closeEmoji();
      this._drag = { y, top: this.data.sheetTop, expanded: this.data.expanded };
      this.setData({ dragging: true });
      if (this.data.keyboardHeight || this.data.inputFocused || this.data.inputFocusRequested) this.dismissKeyboard();
    },
    dragPosition(event) {
      const y = this.touchY(event);
      if (!this._drag || typeof y !== 'number') return;
      const { compact, expanded } = this._sheetStops;
      const top = this._drag.top + y - this._drag.y;
      const dismissOffset = this.data.swipeDismiss && !this.data.sending && !this.data.choosingImages
        ? Math.max(0, Math.min(top, this.data.viewportHeight) - compact) : 0;
      return { sheetTop: Math.max(expanded, Math.min(compact, top)), dismissOffset };
    },
    dragMove(event) {
      const position = this.dragPosition(event);
      if (position) this.setData(position);
    },
    dragEnd(event) {
      if (!this._drag) return;
      const { sheetTop, dismissOffset } = this.dragPosition(event) || this.data;
      if (dismissOffset >= SWIPE_DISMISS_DISTANCE && !this.data.sending && !this.data.choosingImages) {
        this.beginSheetClose({ sheetTop, dismissOffset });
        return;
      }
      const { compact, expanded } = this._sheetStops;
      const midpoint = (compact + expanded) / 2;
      // 松手后只停靠在两个固定位置；恰好一半时保留开始拖动前的档位。
      const expand = sheetTop === midpoint ? this._drag.expanded : sheetTop < midpoint;
      this._drag = null;
      this.setData({ expanded: expand, sheetTop: expand ? expanded : compact, dragging: false, dismissOffset: 0 });
    },
    dragCancel() {
      if (!this._drag) return;
      const expanded = this._drag.expanded;
      this._drag = null;
      this.setData({ expanded, sheetTop: this._sheetStops[expanded ? 'expanded' : 'compact'], dragging: false, dismissOffset: 0 });
    },
    toggleExpanded() {
      if (this.data.embedded || this.data.closing || this._dead || !this._sheetStops) return;
      this._drag = null;
      const expanded = !this.data.expanded;
      const sheetTop = this._sheetStops[expanded ? 'expanded' : 'compact'];
      this.setData({ expanded, sheetTop, dragging: false, keyboardTop: this.keyboardTop(sheetTop, this.data.keyboardHeight) });
    },
    close() { this.beginSheetClose(); },
    beginSheetClose(position = {}) {
      if (this._dead || this.data.closing || this.data.sending || this.data.choosingImages) return;
      this.cancelCommentPress();
      this.dismissCommentMenu();
      if (this.data.swipeDismiss && !this.data.embedded) {
        this._drag = null;
        this.setData({ ...position, closing: true, dragging: false, inputFocusRequested: false }, () => {
          if (!this._dead && !this._sheetCloseFinished) this._sheetCloseTimer = setTimeout(() => this.finishSheetClose(), SHEET_CLOSE_MS + 60);
        });
      }
      try { wx.hideKeyboard?.({ fail() {} }); } catch (_) { /* 收键盘失败时继续关闭。 */ }
      if (!this.data.closing) this.triggerEvent('close');
    },
    finishSheetClose(event) {
      if (!this.data.closing || this._dead || this._sheetCloseFinished ||
          (event && (event.target?.id !== 'comment-motion' || event.detail?.propertyName !== 'transform'))) return;
      this._sheetCloseFinished = true;
      clearTimeout(this._sheetCloseTimer);
      this.triggerEvent('close');
    },
    login() { this.triggerEvent('login'); },
    focusComposer() {
      if (this.commentsAreClosed()) return;
      if (!users.getCachedUser()) { this.login(); return; }
      this.closeEmoji();
      this.cancelReply();
      this.prepareKeyboardFocus();
      this.setData({ inputFocusRequested: true });
    },
    valid(epoch, version) { return !this._dead && this._epoch === epoch && users.getSessionVersion() === version; },
    renderComments(rootId) {
      let roots = this._roots, threads = this._threads;
      // 排序或待发送行有可能改变列表位置。其余局部交互只重新投影所在的评论组。
      const minute = Math.floor(Date.now() / 60000);
      const index = rootId && !this._pendingReply && this.data.replySort !== 'hot' && minute === this._commentMinute
        ? this.data.items.findIndex(row => row._id === rootId) : -1;
      if (index >= 0) {
        const root = roots.find(row => row._id === rootId);
        if (!root) return;
        roots = [root];
        threads = threads.has(rootId) ? new Map([[rootId, threads.get(rootId)]]) : new Map();
      } else this._commentMinute = minute;
      const pending = this._pendingReply;
      if (pending) {
        if (!pending.rootId) roots = [...roots, pending];
        else {
          roots = roots.map(row => row._id === pending.rootId ? { ...row, replyCount: (row.replyCount || 0) + 1 } : row);
          threads = new Map(threads);
          const thread = threads.get(pending.rootId) || { items: [], fresh: new Set(), open: false };
          threads.set(pending.rootId, { ...thread, items: [...thread.items, pending], fresh: new Set([...thread.fresh, pending._id]) });
        }
      }
      const lookup = new Map([...roots, ...[...threads.values()].flatMap(thread => thread.items)].map(row => [row._id, row]));
      const sort = this.data.replySort;
      const items = commentGroups(roots, threads, { sort }), values = {};
      const folded = roots.some(root => root.folded) || [...threads.values()].some(thread => thread.items.some(row => row.folded));
      const layout = folded ? new Map(commentGroups(roots, threads, { retainFolded: true, sort }).map(row => [row._id, row])) : null;
      for (const root of items) {
        root.highlighted = root._id === this._highlightReply;
        const thread = threads.get(root._id);
        root.threadEarlier = Boolean(thread && thread.focusStart > 0);
        const retained = layout ? layout.get(root._id) : root;
        Object.assign(root, this.commentMotionView(root, lookup));
        root.motionVisibleChildren = retained.visibleChildren.map(row => this.commentMotionView({ ...row, highlighted: row._id === this._highlightReply }, lookup));
        root.motionFreshChildren = retained.freshChildren.map(row => this.commentMotionView({ ...row, highlighted: row._id === this._highlightReply }, lookup));
        root.motionShowExpand = retained.showExpand; root.motionShowCollapse = retained.showCollapse;
        for (const row of [...root.visibleChildren, ...root.freshChildren]) row.highlighted = row._id === this._highlightReply;
      }
      if (index >= 0) {
        if (JSON.stringify(items[0]) !== JSON.stringify(this.data.items[index])) values[`items[${index}]`] = items[0];
      } else if (items.length !== this.data.items.length || items.some((row, index) => row._id !== this.data.items[index]._id)) values.items = items;
      else for (let index = 0; index < items.length; index++) if (JSON.stringify(items[index]) !== JSON.stringify(this.data.items[index])) values[`items[${index}]`] = items[index];
      if (Object.keys(values).length) this.setData(values);
    },
    applyCommentRow(row) {
      if (row.status === 'deleted') { this.removeCommentRow(row); return; }
      if (this._removedComments.has(row._id) || this._removedComments.has(row.rootId)) return;
      let found = false;
      if (this._focusRoot && this._focusRoot._id === row._id) this._focusRoot = row;
      const replace = item => { if (item._id !== row._id) return item; found = true; return row; };
      const thread = row.rootId && this._threads.get(row.rootId);
      if (thread) thread.items = thread.items.map(replace);
      else this._roots = this._roots.map(replace);
      if (found) this.renderComments(row.rootId || row._id);
    },
    removeCommentRow(row) {
      if (row.postId !== this.data.postId) return;
      this._removedComments.add(row._id);
      this._commentClicks.delete(row._id);
      const gone = item => this._removedComments.has(item._id) || this._removedComments.has(item.rootId);
      this._roots = this._roots.filter(item => !gone(item));
      const affectedIds = !row.rootId && this._threads.has(row._id) ? this._threads.get(row._id).items.map(item => item._id) : [];
      for (const id of [row._id, ...affectedIds]) {
        this.clearCommentMotions(id, false);
        this._commentClicks.delete(id);
        if (this._aiTimers.has(id)) { clearTimeout(this._aiTimers.get(id)); this._aiTimers.delete(id); }
      }
      if (!row.rootId) this._threads.delete(row._id);
      for (const [rootId, thread] of this._threads) {
        thread.items = thread.items.filter(item => !gone(item)); thread.fresh.delete(row._id);
        const cached = square.cachedChildren(this.data.postId, rootId);
        if (cached) thread.nextOffset = cached.nextOffset;
      }
      const cached = square.cachedReplies(this.data.postId, this.data.replySort);
      if (cached) this.setData({ nextOffset: cached.nextOffset, hasMore: cached.hasMore });
      const target = this.data.replyTarget;
      if (target && (target.id === row._id || target.rootId === row._id)) this.cancelReply();
      this.renderComments();
      this.triggerEvent('changed', { id: this.data.postId });
    },
    viewCommentAuthor(event) {
      if (this._dead || this._pageHidden || this.data.sending) return;
      const row = this.findComment(event.currentTarget.dataset.id);
      if (row && !row.pending && row.author && (!row.author.isAI || row.author.accountId)) {
        this.triggerEvent('author', { author: row.author });
      }
    },
    commentForMenu(id) {
      if (this._commentMenuBusy || this.data.commentSheet || this.data.sending || this.data.closing || this._dead || this._pageHidden || this._mediaVersion !== users.getSessionVersion()) return null;
      const row = this.findComment(id);
      return row && !row.pending && !row.hiddenByAncestor ? row : null;
    },
    dismissCommentMenu() {
      this.clearCommentSheet();
      if (!this._commentMenuBusy) return;
      this._commentMenuBusy.cancelled = true;
      this._commentMenuBusy.dialog?.finish(false);
    },
    openCommentSheet(sheet) {
      this.clearCommentSheet();
      return new Promise(resolve => {
        const pending = this._commentSheetPending = { resolve, closing: false, timer: null };
        const menu = { ...sheet, glassStyle: readGlassMaterial(wx), closing: false };
        this.setData({ commentSheet: menu }, () => {
          if (!this._dead && this._commentSheetPending === pending && !pending.closing) this.setData({ 'commentSheet.entered': true });
        });
      });
    },
    clearCommentSheet(choice = '') {
      const pending = this._commentSheetPending;
      if (pending) {
        clearTimeout(pending.timer);
        this._commentSheetPending = null;
        pending.resolve(choice);
      }
      if (!this._dead && this.data.commentSheet) this.setData({ commentSheet: null });
    },
    closeCommentSheet() {
      const pending = this._commentSheetPending;
      if (!pending || pending.closing || !this.data.commentSheet) return;
      pending.closing = true;
      this.setData({ 'commentSheet.closing': true });
      pending.timer = setTimeout(() => {
        if (this._commentSheetPending === pending) this.clearCommentSheet('');
      }, COMMENT_SHEET_CLOSE_MS);
    },
    selectCommentSheetOption(event) {
      const pending = this._commentSheetPending;
      const sheet = this.data.commentSheet;
      if (!pending || pending.closing || !sheet || this._dead || this._pageHidden) return;
      const key = event?.currentTarget?.dataset?.key || '';
      if (!key) return;
      if (sheet.mode === 'actions' && key !== 'copy' && key !== 'share' &&
          !(key === 'report' && !sheet.own) && !(key === 'delete' && sheet.canDelete)) return;
      if (sheet.mode === 'report' && !reportReasons.some(reason => reason.key === key)) return;
      if (sheet.mode === 'actions' && (key === 'copy' || key === 'share')) {
        // 复制与分享不衔接后续弹窗，保留与转发面板一致的收起动画，同时立刻返回选中动作。
        pending.closing = true;
        const resolve = pending.resolve;
        pending.resolve = () => {};
        this.setData({ 'commentSheet.closing': true });
        pending.timer = setTimeout(() => {
          if (this._commentSheetPending === pending) this.clearCommentSheet('');
        }, COMMENT_SHEET_CLOSE_MS);
        resolve(key);
        return;
      }
      this.clearCommentSheet(key);
    },
    async confirmCommentAction(menu, options) {
      const dialog = menu.dialog = findDialog(this);
      try {
        return await (dialog ? dialog.open(options) : showGlassModal(this, options));
      } finally { menu.dialog = null; }
    },
    async manageComment(event) {
      const id = event.currentTarget.dataset.id, row = this.commentForMenu(id);
      if (!row) return;
      const user = users.getCachedUser();
      if (!user) { this.login(); return; }
      const postId = this.data.postId, epoch = this._epoch, version = users.getSessionVersion();
      const own = !row.author.isAI && (row.isOwn === true || Boolean(user.accountId && row.author.accountId === user.accountId));
      const canDelete = own || this._canModerateComments === true;
      const menu = this._commentMenuBusy = { cancelled: false };
      const valid = () => !menu.cancelled && this.valid(epoch, version) && !this._pageHidden && this.data.postId === postId && Boolean(this.findComment(id));
      try {
        try { wx.hideKeyboard?.({ fail() {} }); } catch (_) { /* 收键盘失败时继续打开菜单。 */ }
        const action = await this.openCommentSheet({ mode: 'actions', title: '评论操作', own, canDelete });
        if (!valid() || !action || action === 'share') return;
        if (action === 'copy') {
          // 读取当前仍有效的正式记录，仅复制正文，不拼入图片、时间或界面提示。
          const latest = this.findComment(id);
          if (!latest || latest.hiddenByAncestor || !latest.content) return;
          const text = own ? latest.content : `@${latest.author.nickname} ${latest.content}`;
          await new Promise((resolve, reject) => wx.setClipboardData({ data: text, success: resolve,
            fail: () => reject(new Error('复制失败，请重试')) }));
          return;
        }
        if (action === 'delete' && canDelete) {
          const confirm = await this.confirmCommentAction(menu, { title: '删除评论', content: row.rootId ? '确定删除这条回复吗？' : '确定删除这条评论吗？该评论及其下的回复将不再展示。', confirmText: '删除', confirmColor: '#d84a4a' });
          if (!confirm.confirm || !valid() || !(own || this._canModerateComments)) return;
          const result = await square.deleteReply(postId, id);
          if (valid()) {
            if (result?.root) this.applyCommentRow(result.root);
            this.removeCommentRow({ _id: id, postId, rootId: row.rootId || '' });
          }
        } else if (action === 'report' && !own) {
          const reasonKey = await this.openCommentSheet({ mode: 'report', title: '举报原因', reasons: reportReasons });
          const reason = reportReasons.find(item => item.key === reasonKey);
          if (!reason || !valid()) return;
          const confirm = await this.confirmCommentAction(menu, { title: '举报评论', content: `举报原因：${reason.label}。提交后将交由管理员处理。`, confirmText: '提交举报', confirmColor: '#0088FF' });
          if (!confirm.confirm || !valid()) return;
          const result = await square.reportReply(this.data.postId, id, reason.key);
          if (valid()) getApp().showGlassToast({ title: result?.alreadyReported ? '你已举报过这条评论' : '举报已提交' });
        }
      } catch (error) {
        if (valid() && !/cancel/.test(error.errMsg || '')) getApp().showGlassToast({ title: error.message || '操作失败，请重试' });
      } finally { if (this._commentMenuBusy === menu) this._commentMenuBusy = null; }
    },
    showReplies(result, sort = this.data.replySort) {
      this._canModerateComments = !this.data.newsComments && result.canModerateComments === true;
      this._roots = result.items.filter(row => !this._removedComments.has(row._id));
      if (this._focusRoot && !this._removedComments.has(this._focusRoot._id) && !this._roots.some(row => row._id === this._focusRoot._id)) this._roots.push(this._focusRoot);
      this.setData({ replySort: sort, hasMore: result.hasMore, nextOffset: result.nextOffset, commentsClosed: result.commentsDisabled === true });
      this.renderComments();
      if (typeof square.warmReplyChildren === 'function') square.warmReplyChildren(this.data.postId, result.items);
      this.resumeAIReplies(result.items);
    },
    async locateReply() {
      const id = this.data.focusReplyId;
      if (!/^[rc]_[a-f0-9]{40}$/.test(id || '') || this._locatedReply === id || this._locatingReply === id || typeof square.replyContext !== 'function') return;
      const epoch = this._epoch, version = users.getSessionVersion(), draftRequest = this._requestId;
      this._locatingReply = id;
      try {
        const result = await square.replyContext(this.data.postId, id);
        if (!this.valid(epoch, version) || this._pageHidden || this.data.focusReplyId !== id || this._removedComments.has(id)) return;
        this._focusRoot = result.root;
        this._roots = [...this._roots.filter(row => row._id !== result.root._id), result.root];
        if (result.items.length) {
          const thread = this.thread(result.root._id);
          thread.items = result.items; thread.open = true; thread.focusStart = result.startOffset;
          thread.hasMore = result.hasMore; thread.nextOffset = result.nextOffset;
        }
        const focusInput = this.data.focusReplyInput && this._focusInputHandled !== id;
        this._focusInputHandled = id;
        this._locatedReply = id; this._highlightReply = result.targetId;
        this.renderComments();
        const reveal = () => {
          if (!this.valid(epoch, version) || this._pageHidden) return;
          this.setData({ scrollIntoView: `comment-${result.targetId}` });
          if (focusInput && !result.blocked && draftRequest === this._requestId && !this.data.text && !this.data.selectedImages.length && !this.data.sending)
            this.selectReply({ currentTarget: { dataset: { id } } });
        };
        if (typeof wx.nextTick === 'function') wx.nextTick(reveal); else reveal();
      } catch (error) {
        if (this.valid(epoch, version) && !this._pageHidden) this.setData({ locateError: error.message || '暂时无法定位这条回复' });
      } finally { if (this._locatingReply === id) this._locatingReply = ''; }
    },
    retryLocate() { this.setData({ locateError: '' }); return this.locateReply(); },
    async earlierChildren(event) {
      const id = event.currentTarget.dataset.id, thread = this.thread(id);
      if (thread.loading || !thread.focusStart || this._dead) return;
      const epoch = this._epoch, version = users.getSessionVersion(), offset = Math.max(0, thread.focusStart - 20);
      thread.loading = true; thread.error = ''; this.renderComments(id);
      try {
        const read = square.replyWindow || square.listChildren;
        const result = await read(this.data.postId, id, { offset, force: true });
        if (!this.valid(epoch, version) || this._removedComments.has(id)) return;
        thread.items = [...new Map([...result.items, ...thread.items].filter(row => !this._removedComments.has(row._id)).map(row => [row._id, row])).values()];
        thread.focusStart = offset;
      } catch (error) { if (this.valid(epoch, version)) thread.error = error.message || '回复读取失败，请重试'; }
      finally { thread.loading = false; if (this.valid(epoch, version)) this.renderComments(id); }
    },
    thread(id) {
      if (!this._threads.has(id)) {
        const cached = square.cachedChildren(this.data.postId, id);
        this._threads.set(id, { items: cached ? cached.items : [], hasMore: cached ? cached.hasMore : true,
          nextOffset: cached ? cached.nextOffset : 0, fresh: new Set(), open: false, loading: false, error: '' });
      }
      return this._threads.get(id);
    },
    findComment(id) {
      const root = this._roots.find(row => row._id === id);
      if (root) return root;
      for (const thread of this._threads.values()) {
        const child = thread.items.find(row => row._id === id);
        if (child) return child;
      }
    },
    selectReply(event) {
      if (this.commentsAreClosed() || this.data.sending) return;
      if (!users.getCachedUser()) { this.login(); return; }
      const row = this.findComment(event.currentTarget.dataset.id);
      if (!row || row.folded || row.rootId && this.findComment(row.rootId)?.folded) return;
      const thread = row.rootId && this._threads.get(row.rootId);
      if (thread && thread.items.some(item => item.folded && (row.ancestorIds || []).includes(item._id))) return;
      this.closeEmoji();
      this._requestId = token();
      this.prepareKeyboardFocus();
      this.setData({ replyTarget: { id: row._id, rootId: row.rootId || row._id, nickname: row.author.nickname }, inputFocusRequested: true, sendError: '' });
    },
    cancelReply() {
      if (this.data.sending) return;
      this._requestId = token();
      this.setData({ replyTarget: null });
    },
    prepareKeyboardFocus() {
      this._keyboardResizeUntil = Date.now() + KEYBOARD_FOCUS_GRACE_MS;
      this._keyboardDismissUntil = 0;
    },
    // 原生focus只更新观测值，不把这个事件反写成另一次focus请求。
    focusInput(event) {
      if (this._dead || this._pageHidden || this.data.closing) return;
      this._keyboardResizeUntil = Date.now() + KEYBOARD_FOCUS_GRACE_MS;
      this.traceInput('focus'); this.closeEmoji();
      this._commentSelection = selectionOf(this.data.inputValue, event?.detail) || this._commentSelection;
      if (!this.data.inputFocused) this.setData({ inputFocused: true });
    },
    blurInput(event) {
      this.traceInput('blur');
      if (event?.detail?.value === this.data.inputValue) this._commentSelection = selectionOf(this.data.inputValue, event.detail) || this._commentSelection;
      // 键盘还在时，原生缩行的临时blur不能被放大成一条focus=false指令。
      // 不反向请求focus；真正收键盘后由keyboard事件解除聚焦请求。
      const values = {};
      if (this.data.inputFocused) values.inputFocused = false;
      if (!this.data.keyboardHeight && this.data.inputFocusRequested) values.inputFocusRequested = false;
      if (Object.keys(values).length) this.setData(values);
    },
    toggleThread(event) {
      const id = event.currentTarget.dataset.id, root = this.findComment(id);
      if (!root || root.folded) return;
      const thread = this.thread(id);
      thread.open = true;
      this.renderComments(id);
      if (thread.focusStart !== undefined) return;
      return this.loadChildren(id);
    },
    collapseThread(event) {
      const thread = this.thread(event.currentTarget.dataset.id);
      thread.open = false; thread.fresh.clear();
      this.renderComments(event.currentTarget.dataset.id);
    },
    moreChildren(event) { return this.loadChildren(event.currentTarget.dataset.id, true); },
    retryChildren(event) { return this.loadChildren(event.currentTarget.dataset.id, false, true); },
    async loadChildren(id, append = false, force = false) {
      const thread = this.thread(id);
      if (thread.loading || this._dead) return;
      const epoch = this._epoch, version = users.getSessionVersion();
      thread.loading = append || !thread.items.length; thread.error = ''; this.renderComments(id);
      try {
        const read = thread.focusStart !== undefined && square.replyWindow ? square.replyWindow : square.listChildren;
        const result = await read(this.data.postId, id, { offset: append ? thread.nextOffset : 0, force });
        if (!this.valid(epoch, version) || this._removedComments.has(id)) return;
        // 读取过程中刚发出的回复继续保留在独立显示区。
        thread.items = [...new Map([...result.items, ...thread.items.filter(row => thread.fresh.has(row._id) || thread.focusStart !== undefined)].filter(row => !this._removedComments.has(row._id)).map(row => [row._id, row])).values()];
        thread.hasMore = result.hasMore; thread.nextOffset = result.nextOffset;
        this.resumeAIReplies(result.items);
      } catch (error) {
        if (this.valid(epoch, version)) thread.error = error.message || '回复读取失败，请重试';
        else if (!this._dead && this._epoch === epoch) this.triggerEvent('close');
      } finally {
        thread.loading = false;
        if (this.valid(epoch, version)) this.renderComments(id);
      }
    },
    async reactComment(event) {
      if (this._dead || this._pageHidden) return;
      if (!users.getCachedUser()) { this.login(); return; }
      const { id, kind } = event.currentTarget.dataset;
      const row = this.findComment(id);
      if (!row || row.pending || row.hiddenByAncestor || !['like', 'fold'].includes(kind)) return;
      if ([row.rootId, ...(row.ancestorIds || [])].filter(Boolean).some(key => { const parent = this.findComment(key); return parent && parent.folded; })) return;
      const epoch = this._epoch, version = users.getSessionVersion();
      let operation = this._commentClicks.get(id);
      if (!operation) { operation = { confirmed: row, sequence: 0 }; this._commentClicks.set(id, operation); }
      const sequence = ++operation.sequence;
      const latestClick = () => this._commentClicks.get(id) === operation && operation.sequence === sequence;
      const active = kind === 'like' ? Boolean(row.folded || !row.liked) : !row.folded;
      this.startCommentMotion(id, kind, active);
      this.applyCommentRow(optimisticReaction(row, kind, active));
      try {
        const result = await square.commentState(this.data.postId, id, kind, active, row);
        if (!this.valid(epoch, version)) return;
        if (this._commentClicks.get(id) === operation) operation.confirmed = result;
        if (!latestClick()) return;
        const latest = typeof square.cachedComment === 'function' ? square.cachedComment(id) || result : result;
        this.applyCommentRow(latest);
        if (latest.folded && this.data.replyTarget) {
          const target = this.findComment(this.data.replyTarget.id);
          if (target && (target._id === id || (target.ancestorIds || []).includes(id))) {
            // 发送进行中保留请求目标，防止重试时意外变成一级评论。
            if (!this.data.sending) this.cancelReply();
          }
        }
        if (kind === 'fold' && !latest.folded && this._focusRoot) {
          this._locatedReply = '';
          await this.locateReply();
        }
      } catch (error) {
        if (!latestClick()) return;
        if (this.valid(epoch, version)) {
          const confirmed = typeof square.cachedComment === 'function' ? square.cachedComment(id) || operation.confirmed : operation.confirmed;
          this.clearCommentMotions(id, false);
          this.applyCommentRow(confirmed);
          getApp().showGlassToast({ title: error.message || '操作失败，请重试' });
        }
        else if (!this._dead && this._epoch === epoch) this.triggerEvent(users.getCachedUser() ? 'close' : 'login');
      } finally { if (latestClick()) this._commentClicks.delete(id); }
    },
    openReplySort() {
      if (!this.data.embedded || this._dead || this._pageHidden || this.data.replySortExpanded || this._replySortMeasure ||
          typeof this.createSelectorQuery !== 'function') return;
      const ticket = this._replySortMeasure = {}, postId = this.data.postId, version = users.getSessionVersion();
      const query = this.createSelectorQuery();
      query.select('.reply-sort-trigger').boundingClientRect();
      query.select('.reply-sort-trigger .tab-dropdown-chevron').boundingClientRect();
      query.select('.reply-sort-label').boundingClientRect();
      query.exec(result => {
        if (this._replySortMeasure !== ticket) return;
        this._replySortMeasure = null;
        const [trigger, anchor, label] = result || [];
        if (!trigger?.width || !anchor?.width || this._dead || this._pageHidden ||
            version !== users.getSessionVersion() || postId !== this.data.postId) return;
        this.triggerEvent('replysortmenu', { trigger, anchor, labelTop: label?.top ?? trigger.top, sort: this.data.replySort });
      });
    },
    selectReplySort(sort) {
      if (!this.data.embedded || this._dead || this._pageHidden || !['latest', 'hot'].includes(sort) ||
          sort === (this._loading?.sort || this.data.replySort)) return;
      this._loading = null;
      const cached = square.cachedReplies(this.data.postId, sort);
      if (cached) this.showReplies(cached, sort);
      return this.load(false, false, sort);
    },
    async load(append = false, force = false, sort = this.data.replySort) {
      if (this._loading || this._dead) return;
      const ticket = this._loading = { sort };
      const postId = this.data.postId, epoch = this._epoch, version = users.getSessionVersion();
      const current = () => this._loading === ticket && this.data.postId === postId && this.valid(epoch, version);
      this._retryReplySort = '';
      this.setData({ loading: !this.data.items.length && !square.cachedReplies(this.data.postId, sort), loadingMore: append, error: '',
        pendingReplySort: sort === this.data.replySort ? '' : sort });
      try {
        const result = await square.listReplies(postId, { offset: append ? this.data.nextOffset : 0, force, ...(sort === 'hot' ? { sort } : {}) });
        if (current()) this.showReplies(result, sort);
      } catch (error) {
        if (current()) {
          this._retryReplySort = sort;
          if (error.code === 'POST_NOT_FOUND') { this._canModerateComments = false; this._roots = []; this._threads.clear(); }
          this.setData({ error: error.message || '评论读取失败，请重试', ...(error.code === 'POST_NOT_FOUND' ? { items: [], hasMore: false, replyTarget: null } : {}) });
        }
        else if (this._loading === ticket && this.data.postId === postId && !this._dead && this._epoch === epoch) this.triggerEvent('close');
      } finally {
        if (current()) this.setData({ loading: false, loadingMore: false, pendingReplySort: '' });
        if (this._loading === ticket) this._loading = null;
      }
    },
    retry() { return this.load(false, true, this._retryReplySort || this.data.replySort); },
    loadMore() { if (this.data.hasMore && !this._loading) return this.load(true); },
    input(event) {
      if (this.data.sending) return;
      const value = event.detail.value;
      const { askAI, raw } = decodeInput(value, this.data.askAI, this.data.text);
      const maximum = askAI ? COMMENT_MAX - AI_MENTION_CHARS : COMMENT_MAX;
      const text = Array.from(raw).slice(0, maximum).join('');
      if (Array.from(replyText(raw, askAI)).length >= COMMENT_MAX) this.showLimitHint();
      else this.hideLimitHint();
      this._requestId = token();
      this._nativeInputSnapshot = value;
      this.setReplyInput(text, askAI, value);
      this._commentSelection = selectionOf(this.data.inputValue, event.detail);
      return this.data.inputValue;
    },
    setReplyInput(text, askAI, nativeValue, cursor = -1) {
      text = Array.from(text).slice(0, askAI ? COMMENT_MAX - AI_MENTION_CHARS : COMMENT_MAX).join('');
      const content = replyText(text, askAI), count = Array.from(content).length;
      const inputValue = (askAI ? AI_PREFIX : '') + text;
      const values = { text, askAI, inputValue, count, remainingCount: Math.max(0, COMMENT_MAX - count),
        countWarning: count >= COMMENT_MAX - COMMENT_WARNING, countProgress: Math.min(360, count * 360 / COMMENT_MAX),
        canSend: !this.data.choosingImages && Boolean(content.trim() || this.data.selectedImages.length) && count <= COMMENT_MAX, sendError: '' };
      // 正常键入（包括回车、拼音）交给原生控件，模型值与绑定值分离，禁止每字重设value/cursor。
      if (nativeValue !== inputValue) {
        this._commentSelection = selectionOf(inputValue, { cursor });
        const actual = this._nativeInputSnapshot === undefined ? this.data.inputValue : this._nativeInputSnapshot;
        // 原生值已在本地变化，但上次绑定值可能仍是空串；先回显实际值使清空/重复截断也能生效。
        if (this.data.nativeInputValue === inputValue && actual !== inputValue) this.setData({ nativeInputValue: actual });
        values.nativeInputValue = inputValue;
        values.inputCursor = cursor;
        this._nativeInputSnapshot = inputValue;
      }
      this.setData(values);
    },
    closeEmoji() {
      this._emojiSession = null;
      if (this.data.emojiOpen) this.setData({ emojiOpen: false });
    },
    toggleEmoji() {
      if (this.commentsAreClosed() || this._dead || this._pageHidden || this.data.sending || this.data.choosingImages) return;
      const viewer = users.getCachedUser();
      if (!viewer) { this.login(); return; }
      const version = users.getSessionVersion();
      if (viewer._id !== this.data.viewer?._id || version !== this._mediaVersion) return;
      if (this.data.emojiOpen) { this.closeEmoji(); return; }
      const ticket = this._emojiSession = { version };
      const value = this.data.inputValue, focused = this.data.inputFocused;
      captureSelection(wx, detail => {
        if (this._emojiSession === ticket && !ticket.picked && this.data.inputValue === value && users.getSessionVersion() === version) {
          this._commentSelection = selectionOf(value, detail) || this._commentSelection;
        }
      }, focused);
      this.setData({ emojiOpen: true, inputFocused: false, inputFocusRequested: false });
    },
    chooseEmoji(event) {
      if (!this.data.emojiOpen || this.commentsAreClosed() || this._dead || this._pageHidden || this.data.sending || this.data.choosingImages ||
          this._emojiSession?.version !== users.getSessionVersion()) return;
      const askAI = this.data.askAI, prefixLength = askAI ? AI_PREFIX.length : 0;
      const next = insertEmoji(this.data.inputValue, event.currentTarget.dataset.emoji, this._commentSelection,
        askAI ? COMMENT_MAX - AI_MENTION_CHARS : COMMENT_MAX, prefixLength);
      if (!next) return;
      if (next.limited) { this.showLimitHint(); return; }
      this._emojiSession.picked = true;
      this.hideLimitHint();
      this._requestId = token();
      this.setReplyInput(next.value.slice(prefixLength), askAI, undefined, next.cursor);
    },
    askXiaocui() {
      if (this.data.newsComments || this.data.sending || this._dead) return;
      if (!users.getCachedUser()) { this.login(); return; }
      if (Array.from(replyText(this.data.text, true)).length > COMMENT_MAX) {
        getApp().showGlassToast({ title: '请缩短正文后再添加 @小萃' });
        return;
      }
      this.closeEmoji();
      if (!this.data.askAI) this._requestId = token();
      this.setReplyInput(this.data.text, true);
      // hold-keyboard 保留原生焦点；已聚焦时只插入胶囊，不重放 focus。
      const focus = !this.data.inputFocused && !this.data.inputFocusRequested;
      if (focus) this.prepareKeyboardFocus();
      this.setData({ ...(focus ? { inputFocusRequested: true } : {}), inputCursor: this.data.inputValue.length });
    },
    showLimitHint() {
      clearTimeout(this._limitHintTimer);
      this.setData({ limitHintVisible: true });
      this._limitHintTimer = setTimeout(() => { if (!this._dead) this.setData({ limitHintVisible: false }); }, 2500);
    },
    hideLimitHint() { clearTimeout(this._limitHintTimer); if (this.data.limitHintVisible) this.setData({ limitHintVisible: false }); },
    keyboard(event) {
      if (this._dead || this._pageHidden || this.data.closing || this.data.dragging) return;
      const height = Number(event.detail.height);
      if (!Number.isFinite(height) || height < 0 || height && Date.now() < (this._keyboardDismissUntil || 0)) return;
      if (!height) this._keyboardDismissUntil = 0;
      this.traceInput('keyboard', { height });
      if (height === this.data.keyboardHeight) return;
      const duration = Number(event.detail.duration);
      const durationMs = duration > 0 && duration <= 1 ? duration * 1000 : duration;
      const keyboardMotionMs = durationMs > 0 && durationMs <= 1000 ? durationMs : KEYBOARD_MOTION_MS;
      if (!height) this._keyboardResizeUntil = Date.now() + Math.max(KEYBOARD_RESIZE_GRACE_MS, keyboardMotionMs);
      this.setData({ keyboardHeight: height, keyboardTop: this.keyboardTop(this.data.sheetTop, height), keyboardMotionMs,
        ...(!height && this.data.inputFocusRequested ? { inputFocusRequested: false } : {}) });
    },
    resetKeyboard() {
      this._keyboardDismissUntil = this._keyboardResizeUntil = Date.now() + Math.max(KEYBOARD_RESIZE_GRACE_MS, this.data.keyboardMotionMs);
      this.setData({ inputFocused: false, inputFocusRequested: false, keyboardHeight: 0,
        keyboardTop: this.keyboardTop(this.data.sheetTop, 0) });
    },
    dismissKeyboard() {
      if (this._dead || this._pageHidden || this.data.closing) return;
      if (this.data.keyboardHeight || this.data.inputFocused || this.data.inputFocusRequested) this.resetKeyboard();
      try { wx.hideKeyboard?.({ fail() {} }); } catch (_) { /* 保留输入内容，原生焦点请求已解除。 */ }
    },
    async send() {
      if (this.commentsAreClosed()) return;
      const content = replyText(this.data.text, this.data.askAI);
      if (this._dead || this._pageHidden || this.data.sending || this.data.choosingImages || !content.trim() && !this.data.selectedImages.length || Array.from(content).length > COMMENT_MAX) return;
      if (!users.getCachedUser()) { this.login(); return; }
      this.closeEmoji();
      this.dismissKeyboard();
      const epoch = this._epoch, version = users.getSessionVersion();
      this._requestId = this._requestId || token();
      const original = { text: this.data.text, askAI: this.data.askAI, count: this.data.count, target: this.data.replyTarget, images: this.data.selectedImages.map(image => ({ ...image })) };
      const viewer = users.getCachedUser(), targetRow = original.target && this.findComment(original.target.id);
      this._pendingReply = { _id: `pending_${this._requestId}`, content, images: original.images.map(image => image.path || image.fileID), pending: true, createdAt: new Date().toISOString(),
        author: { nickname: viewer.nickname || '', avatarFileID: viewer.avatarFileID || '', accountId: viewer.accountId || '',
          officialVerified: viewer.officialVerified === true,
          verified: viewer.role === 'student' && viewer.certificationStatus === 'approved' && Boolean(viewer.schoolId) },
        ...(original.target ? { rootId: original.target.rootId, replyToId: original.target.id, replyToName: original.target.nickname,
          ancestorIds: targetRow ? [...(targetRow.ancestorIds || []), targetRow._id] : [] } : {}) };
      this.hideLimitHint();
      this.setData({ selectedImages: [] }); this.setReplyInput('', false);
      this.setData({ sending: true, sendError: '', text: '', inputValue: '', inputCursor: -1, askAI: false, count: 0, canSend: false, scrollIntoView: `comment-${this._pendingReply._id}` });
      this.renderComments();
      try {
        const target = original.target;
        const images = original.images.length ? await this.uploadCommentImages(original.images, epoch, version) : [];
        if (!this.valid(epoch, version)) return;
        const result = await square.reply(this.data.postId, content, this._requestId, target && target.id, original.askAI, images);
        if (!this.valid(epoch, version)) return;
        this._pendingReply = null;
        if (target) {
          if (result.root) this._roots = this._roots.map(row => row._id === result.root._id ? result.root : row);
          const thread = this.thread(target.rootId);
          thread.items = [...thread.items.filter(row => row._id !== result.reply._id), result.reply];
          thread.fresh.add(result.reply._id);
        } else this._roots = [...this._roots.filter(row => row._id !== result.reply._id), result.reply];
        this.renderComments();
        this.setData({ text: '', inputValue: '', inputCursor: -1, askAI: false, count: 0, canSend: false, replyTarget: null, scrollIntoView: `comment-${result.reply._id}` });
        this._requestId = null;
        this.discardCommentUploads(); this._knownUploads.clear();
        this.triggerEvent('changed', { id: this.data.postId });
        this.startAIReply(result.reply);
      } catch (error) {
        if (this.valid(epoch, version)) {
          this._pendingReply = null;
          this.renderComments();
          this.setData({ selectedImages: original.images }); this.setReplyInput(original.text, original.askAI);
          this.setData({ replyTarget: original.target, sendError: error.message || '评论发布失败，请重试' });
        } else if (!this._dead && this._epoch === epoch) {
          if (!users.getCachedUser()) this.login();
          else this.triggerEvent('close');
        }
      } finally { if (!this._dead && this._epoch === epoch) this.setData({ sending: false }); }
    },
  },
});
