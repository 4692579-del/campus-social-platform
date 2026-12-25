const stories = require('../../services/stories');
const users = require('../../services/user');
const { showGlassModal } = require('../../utils/glass-dialog');
const { glassMaterialStyle } = require('../../utils/dock-transparency');
const { DEFAULT_BLUR, readBlur, observeBlur } = require('../../utils/dock-blur');

const STORY_DURATION_MS = 5000;
const TICK_MS = 40;
const CLOSE_DURATION_MS = 250;

function flattenSlides(groups) {
  const slides = [];
  const list = Array.isArray(groups) ? groups : [];
  for (let gIdx = 0; gIdx < list.length; gIdx++) {
    const group = list[gIdx];
    const items = Array.isArray(group && group.items) ? group.items : [];
    for (let iIdx = 0; iIdx < items.length; iIdx++) {
      const item = items[iIdx];
      slides.push({
        _id: item._id,
        groupIndex: gIdx,
        itemIndex: iIdx,
        imageFileID: item.imageFileID,
        videoFileID: item.videoFileID || '',
        caption: item.caption || '',
        expiresAt: item.expiresAt,
      });
    }
  }
  return slides;
}

Component({
  properties: {
    mode: { type: String, value: '' }, // '' | 'view' | 'compose'
    groups: { type: Array, value: [] },
    initialAuthorId: { type: String, value: '' },
    composeImage: { type: Object, value: null },
    targetRect: { type: Object, value: null },
  },
  data: {
    statusBarHeight: 44,
    headerTop: 94,
    windowWidth: 375,
    windowHeight: 812,
    glassStyle: glassMaterialStyle(DEFAULT_BLUR),
    entered: false,
    closing: false,
    flyClosing: false,
    flyActive: false,
    flyStageStyle: '',
    flyContentStyle: '',
    slides: [],
    loadedMap: {},
    slideIndex: 0,
    slideAnimate: false,
    draggingX: false,
    dragOffsetX: 0,
    draggingDown: false,
    dragLayerStyle: '',
    dragStageStyle: '',
    groupIndex: 0,
    itemIndex: 0,
    currentGroup: null,
    currentItem: null,
    timeText: '',
    progress: 0,
    paused: false,
    chromeHidden: false,
    likePulse: false,
    viewersOpen: false,
    viewersLoading: false,
    viewers: [],
    composeCaption: '',
    keyboardHeight: 0,
    publishing: false,
  },
  lifetimes: {
    attached() {
      let statusBarHeight = 44;
      let windowWidth = 375;
      let windowHeight = 812;
      let headerTop = 94;
      try {
        const info = wx.getWindowInfo();
        statusBarHeight = info.statusBarHeight || 44;
        windowWidth = info.windowWidth || 375;
        windowHeight = info.windowHeight || 812;
        headerTop = statusBarHeight + 48;
      } catch (_) {}
      try {
        if (typeof wx.getMenuButtonBoundingClientRect === 'function') {
          const rect = wx.getMenuButtonBoundingClientRect();
          if (rect && rect.bottom > 0) {
            headerTop = Math.max(statusBarHeight + 12, Math.ceil(rect.bottom) + 10);
          }
        }
      } catch (_) {}
      this.setData({ statusBarHeight, windowWidth, windowHeight, headerTop, glassStyle: glassMaterialStyle(readBlur(wx)) });
      this._stopObservingBlur = observeBlur(value => {
        const next = glassMaterialStyle(value);
        if (next !== this.data.glassStyle) this.setData({ glassStyle: next });
      });
    },
    detached() {
      this.cancelViewers();
      this._storySession = null;
      this._stopObservingBlur?.();
      this.stopTimer();
      clearTimeout(this._holdTimer);
      clearTimeout(this._closeTimer);
      clearTimeout(this._enterTimer);
    },
  },
  observers: {
    groups(list) {
      const { mode, closing, currentItem, slides } = this.data;
      if (mode !== 'view' || closing || !currentItem || !this.isCurrentStorySession()) return;
      const now = Date.now();
      if (!(currentItem.expiresAt <= now) && !slides.some(slide => slide.expiresAt <= now)) return;
      const updated = flattenSlides(list);
      const slideIndex = updated.findIndex(slide => slide._id === currentItem._id);
      if (slideIndex < 0 || currentItem.expiresAt <= now) {
        this.stopTimer();
        this.triggerEvent('close');
        return;
      }
      const { groupIndex, itemIndex } = updated[slideIndex];
      this.setData({ slides: updated, slideIndex, slideAnimate: false, groupIndex, itemIndex, currentGroup: list[groupIndex] });
    },
    'paused, viewersOpen, closing': function (paused, viewersOpen, closing) {
      if (!this.data.videoURL || this.data.mode !== 'view') return;
      const ctx = wx.createVideoContext('story-player', this);
      if (paused || viewersOpen || closing) ctx.pause(); else ctx.play();
    },
    'mode, initialAuthorId': function (mode, authorId) {
      if (mode === 'view') {
        this.openViewer(authorId);
      } else if (mode === 'compose') {
        this.stopTimer();
        clearTimeout(this._enterTimer);
        this.setData({
          entered: false,
          closing: false,
          flyClosing: false,
          flyActive: false,
          flyStageStyle: '',
          flyContentStyle: '',
          draggingDown: false,
          dragLayerStyle: '',
          dragStageStyle: '',
          composeCaption: '',
          keyboardHeight: 0,
          publishing: false,
        });
        this.triggerEnter();
      } else {
        this.stopTimer();
      }
    },
  },
  methods: {
    noop() {},
    stopTimer() {
      clearInterval(this._timer);
      this._timer = null;
    },
    triggerEnter() {
      clearTimeout(this._enterTimer);
      const enter = () => {
        if (!this.data.closing && this.data.mode) {
          this.setData({ entered: true });
        }
      };
      this._enterTimer = setTimeout(enter, 20);
    },
    openViewer(authorId) {
      if (!users.getCachedUser()) {
        this.triggerEvent('close');
        return;
      }
      this.cancelViewers();
      this._storySession = users.searchSessionKey();
      const list = this.data.groups || [];
      const slides = flattenSlides(list);
      if (!slides.length) {
        this.triggerEvent('close');
        return;
      }
      let gIdx = list.findIndex(g => g.authorId === authorId);
      if (gIdx < 0) gIdx = 0;
      const group = list[gIdx];
      // 同一用户内已按最新优先排序：有未看优先从最新一条未看开始，否则从最新一条开始。
      let iIdx = group.items.findIndex(i => !i.viewed);
      if (iIdx < 0) iIdx = 0;
      const sIdx = slides.findIndex(s => s.groupIndex === gIdx && s.itemIndex === iIdx);
      const startIndex = sIdx >= 0 ? sIdx : 0;
      this.setData({
        entered: false,
        closing: false,
        slides,
        slideIndex: startIndex,
        slideAnimate: false,
        draggingX: false,
        dragOffsetX: 0,
        draggingDown: false,
        dragLayerStyle: '',
        dragStageStyle: '',
        viewersOpen: false,
        viewers: [],
        paused: false,
        chromeHidden: false,
      });
      this.showSlide(startIndex, false);
      this.triggerEnter();
    },
    showSlide(slideIndex, animate = true) {
      const slides = this.data.slides || [];
      const list = this.data.groups || [];
      const target = slides[slideIndex];
      if (!target) {
        this.close();
        return;
      }
      const group = list[target.groupIndex];
      const item = group && group.items && group.items[target.itemIndex];
      if (!group || !item || item.expiresAt <= Date.now()) {
        this.close();
        return;
      }
      this.stopTimer();
      this._elapsed = 0;
      this.setData({
        slideIndex,
        slideAnimate: animate,
        draggingX: false,
        dragOffsetX: 0,
        groupIndex: target.groupIndex,
        itemIndex: target.itemIndex,
        currentGroup: group,
        currentItem: item,
        videoURL: '',
        videoFitStyle: this.videoFit(item.width, item.height),
        timeText: stories.relativeTime(item.createdAt),
        progress: 0,
      });
      stories.markViewed(item._id);
      if (item.videoFileID) {
        require('../../services/post-images').resolveVideoPlayback(item.videoFileID).then(url => {
          if (this.data.mode === 'view' && !this.data.closing && this.data.currentItem?._id === item._id) this.setData({ videoURL: url });
        }).catch(() => { if (this.data.currentItem?._id === item._id) getApp().showGlassToast({ title: '视频暂时无法播放' }); });
      } else this.startTimer();
    },
    startTimer() {
      this.stopTimer();
      this._lastTick = Date.now();
      this._timer = setInterval(() => {
        const curId = this.data.currentItem && this.data.currentItem._id;
        const ready = curId ? Boolean(this.data.loadedMap && this.data.loadedMap[curId]) : true;
        if (!ready || this.data.paused || this.data.viewersOpen || this.data.closing || this.data.draggingDown || this.data.draggingX || this.data.mode !== 'view') {
          this._lastTick = Date.now();
          return;
        }
        const now = Date.now();
        this._elapsed += Math.min(120, Math.max(0, now - this._lastTick));
        this._lastTick = now;
        const pct = Math.min(100, (this._elapsed / STORY_DURATION_MS) * 100);
        if (pct >= 100) {
          this.nextStory();
        } else {
          this.setData({ progress: pct });
        }
      }, TICK_MS);
    },
    videoFit(width, height) {
      if (!(width > 0 && height > 0)) return '';
      const scale = Math.min(this.data.windowWidth / width, this.data.windowHeight / height);
      return `width:${width * scale}px;height:${height * scale}px;left:50%;top:50%;transform:translate(-50%,-50%);`;
    },
    onVideoMetadata(event) {
      const { width, height } = event.detail;
      if (this.data.mode === 'compose') this.setData({ composeVideoFit: this.videoFit(width, height) });
      else if (event.currentTarget.dataset.id === this.data.currentItem?._id) {
        this.setData({ videoFitStyle: this.videoFit(width, height) });
        this.onSlideImageLoad(event);
      }
    },
    onVideoTime(event) {
      if (event.currentTarget.dataset.id !== this.data.currentItem?._id || !event.detail.duration) return;
      this.setData({ progress: Math.min(100, 100 * event.detail.currentTime / event.detail.duration) });
    },
    onVideoEnded(event) {
      if (!this.data.closing && !this.data.paused && event.currentTarget.dataset.id === this.data.currentItem?._id) this.nextStory();
    },
    onVideoError() { getApp().showGlassToast({ title: '时刻视频暂时无法播放' }); },
    onSlideImageLoad(event) {
      const id = event && event.currentTarget && event.currentTarget.dataset && event.currentTarget.dataset.id;
      if (!id || (this.data.loadedMap && this.data.loadedMap[id])) return;
      this.setData({ [`loadedMap.${id}`]: true });
    },
    nextStory() {
      const next = this.data.slideIndex + 1;
      if (next < (this.data.slides || []).length) {
        this.showSlide(next, true);
      } else {
        this.close();
      }
    },
    onStageTouchStart(event) {
      if (this.data.viewersOpen || this.data.closing) return;
      const touch = event.touches && event.touches[0];
      if (!touch) return;
      this._touch = {
        x: touch.clientX,
        y: touch.clientY,
        time: Date.now(),
        held: false,
        axis: '', // '' | 'x' | 'y'
        dx: 0,
        dy: 0,
      };
      clearTimeout(this._holdTimer);
      this._holdTimer = setTimeout(() => {
        if (this._touch && !this._touch.axis) {
          this._touch.held = true;
          this.setData({ paused: true, chromeHidden: true });
        }
      }, 190);
    },
    onStageTouchMove(event) {
      const t = this._touch;
      if (!t || this.data.closing) return;
      const touch = event.touches && event.touches[0];
      if (!touch) return;
      const dx = touch.clientX - t.x;
      const dy = touch.clientY - t.y;
      t.dx = dx;
      t.dy = dy;

      if (!t.axis && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        clearTimeout(this._holdTimer);
        if (t.held) {
          t.held = false;
          this.setData({ paused: false, chromeHidden: false });
        }
        if (dy > 10 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          t.axis = 'y';
          this.setData({ draggingDown: true });
        } else if (Math.abs(dx) > Math.abs(dy)) {
          t.axis = 'x';
          this.setData({ draggingX: true });
        }
      }

      if (t.axis === 'y') {
        const offset = Math.max(0, dy);
        const progress = Math.min(1, offset / 260);
        const scale = (1 - progress * 0.14).toFixed(4);
        const radius = Math.round(progress * 44);
        const bgAlpha = (1 - progress * 0.72).toFixed(3);
        this.setData({
          dragLayerStyle: `background: rgba(12, 14, 18, ${bgAlpha});`,
          dragStageStyle: `transform: translate3d(0, ${Math.round(offset)}px, 0) scale(${scale}); border-radius: ${radius}rpx;`,
        });
      } else if (t.axis === 'x') {
        const atFirst = this.data.slideIndex === 0 && dx > 0;
        const atLast = this.data.slideIndex >= (this.data.slides || []).length - 1 && dx < 0;
        const dampened = (atFirst || atLast) ? dx * 0.28 : dx;
        this.setData({ dragOffsetX: Math.round(dampened) });
      }
    },
    onStageTouchEnd(event) {
      clearTimeout(this._holdTimer);
      const t = this._touch;
      this._touch = null;
      if (!t || this.data.closing) return;

      if (t.axis === 'y') {
        if (t.dy > 90) {
          this.close(true);
        } else {
          this.setData({ draggingDown: false, dragLayerStyle: '', dragStageStyle: '' });
        }
        return;
      }

      if (t.axis === 'x') {
        const threshold = Math.max(48, this.data.windowWidth * 0.16);
        if (t.dx < -threshold && this.data.slideIndex + 1 < (this.data.slides || []).length) {
          this.showSlide(this.data.slideIndex + 1, true);
        } else if (t.dx > threshold && this.data.slideIndex > 0) {
          this.showSlide(this.data.slideIndex - 1, true);
        } else {
          this.setData({ draggingX: false, slideAnimate: true, dragOffsetX: 0 });
        }
        return;
      }

      if (t.held) {
        this.setData({ paused: false, chromeHidden: false });
      }
    },
    onAuthorTap() {
      const group = this.data.currentGroup;
      if (!group || !group.accountId) return;
      const accountId = group.accountId;
      this.close(false, () => {
        this.triggerEvent('author', { accountId });
      });
    },
    isCurrentStorySession() {
      return Boolean(users.getCachedUser()) && this._storySession === users.searchSessionKey();
    },
    canManageStory(item) {
      return this.isCurrentStorySession() && !this.data.closing && item?.isOwn && !item.pending &&
        this.data.currentItem?._id === item._id && this.data.currentGroup?.authorId === users.getCachedUser()?._id;
    },
    onToggleLike() {
      const item = this.data.currentItem;
      if (!item || item.isOwn) return;
      if (!users.getCachedUser()) {
        this.close(false, () => this.triggerEvent('login'));
        return;
      }
      if (!this.isCurrentStorySession()) return;
      const prevLiked = Boolean(item.liked);
      const prevCount = Math.max(0, Number(item.likeCount) || 0);
      const nextLiked = !prevLiked;
      const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));
      stories.setLikedLocal(item._id, nextLiked, nextCount);
      this.setData({
        'currentItem.liked': nextLiked,
        'currentItem.likeCount': nextCount,
        likePulse: nextLiked,
      });
      if (nextLiked) setTimeout(() => this.setData({ likePulse: false }), 220);
      stories.toggleLike(item._id, nextLiked).catch(() => {
        if (!this.isCurrentStorySession()) return;
        stories.setLikedLocal(item._id, prevLiked, prevCount);
        if (this.data.currentItem && this.data.currentItem._id === item._id) {
          this.setData({ 'currentItem.liked': prevLiked, 'currentItem.likeCount': prevCount });
        }
      });
    },
    async openViewers() {
      const item = this.data.currentItem;
      if (!this.canManageStory(item) || this.data.viewersOpen || this.data.closing) return;
      const request = this._viewerRequest = {};
      const current = () => this._viewerRequest === request && this.data.viewersOpen && this.canManageStory(item);
      this.setData({ viewersOpen: true, viewersClosing: false, viewersReady: false, viewersLoading: true, paused: true }, () => {
        if (this._viewerRequest === request && this.data.viewersOpen) this.setData({ viewersReady: true });
      });
      try {
        const list = await stories.listViewers(item._id);
        if (!current()) return;
        this.setData({
          viewersLoading: false,
          viewers: list.map(v => ({ ...v, timeText: stories.relativeTime(v.viewedAt) })),
        });
      } catch (_) {
        if (current()) this.setData({ viewersLoading: false, viewers: [] });
      }
    },
    cancelViewers() {
      this._viewerRequest = null;
      if (this._viewersTimer != null) clearTimeout(this._viewersTimer);
      this._viewersTimer = null;
    },
    closeViewers() {
      if (!this.data.viewersOpen || this.data.viewersClosing) return;
      this.cancelViewers();
      this.setData({ viewersClosing: true });
      this._viewersTimer = setTimeout(() => this.finishViewers(), 260);
    },
    finishViewers(event) {
      if (!this._storySession || !this.data.viewersOpen || !this.data.viewersClosing ||
          (event && (event.target?.id !== 'viewer-motion' || event.detail?.propertyName !== 'transform'))) return;
      this.cancelViewers();
      this.setData({ viewersOpen: false, viewersClosing: false, paused: false });
    },
    async onDeleteStory() {
      const item = this.data.currentItem;
      if (!this.canManageStory(item)) return;
      this.setData({ paused: true });
      const confirm = await showGlassModal(this, {
        title: '删除时刻',
        content: '确定删除这条时刻吗？删除后将不再展示。',
        confirmText: '删除',
        confirmTone: 'danger',
      });
      if (!this.canManageStory(item)) return;
      if (!confirm.confirm) {
        this.setData({ paused: false });
        return;
      }
      const storyId = item._id;
      this.close(false, () => {
        this.triggerEvent('deleted', { storyId });
      });
      stories.remove(storyId).catch(err => {
        getApp().showGlassToast({ title: err?.message || '删除失败，请重试' });
        this.triggerEvent('refresh');
      });
    },
    onAddMore() {
      this.close(false, () => {
        this.triggerEvent('create');
      });
    },
    onCaptionInput(event) {
      this.setData({ composeCaption: event.detail.value || '' });
    },
    onComposeKeyboard(event) {
      const h = Math.max(0, Math.round(Number(event?.detail?.height) || 0));
      if (h !== this.data.keyboardHeight) this.setData({ keyboardHeight: h });
    },
    onComposeBlur() {
      if (this.data.keyboardHeight) this.setData({ keyboardHeight: 0 });
    },
    onRepickImage() {
      if (this.data.publishing) return;
      this.triggerEvent('repick');
    },
    async onPublishStory() {
      const img = this.data.composeImage;
      if (!img || this.data.publishing || this.data.closing) return;
      if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
      const caption = (this.data.composeCaption || '').trim();
      this.setData({ publishing: true });
      try {
        if (img.type === 'mp4') {
          await stories.publish(img, caption);
          if (this.data.mode !== 'compose' || this.data.composeImage?.key !== img.key || this.data.closing) return;
        } else stories.publishOptimistic(img, caption);
        this.triggerEvent('published');
        this.flyIntoAvatarAndClose();
      } catch (err) {
        this.setData({ publishing: false });
        getApp().showGlassToast({ title: err?.message || '发布失败，请重试' });
      }
    },
    flyIntoAvatarAndClose() {
      if (this.data.closing) return;
      this.stopTimer();
      clearTimeout(this._holdTimer);
      clearTimeout(this._enterTimer);
      const w = this.data.windowWidth || 375;
      const h = this.data.windowHeight || 812;
      const target = this.data.targetRect;
      const cx = Math.round(target && Number.isFinite(target.cx) ? target.cx : 50);
      const cy = Math.round(target && Number.isFinite(target.cy) ? target.cy : (this.data.headerTop + 98));
      const size = target && Number.isFinite(target.size) && target.size > 0 ? target.size : 68;
      const startR = Math.ceil(Math.hypot(w / 2, h / 2));
      const endR = Math.max(18, Math.round(size / 2));
      const dx = Math.round(cx - w / 2);
      const dy = Math.round(cy - h / 2);
      const contentScale = Math.max(0.16, Math.min(0.32, (size * 1.15) / w)).toFixed(4);
      const startClip = `circle(${startR}px at ${Math.round(w / 2)}px ${Math.round(h / 2)}px)`;
      const endClip = `circle(${endR}px at ${cx}px ${cy}px)`;

      // 先锁定起始纯圆 clip-path（避免初始帧为矩形），下一帧再过渡到头像正圆，全程零椭圆。
      this.setData({
        closing: true,
        flyClosing: true,
        flyActive: false,
        keyboardHeight: 0,
        flyStageStyle: `-webkit-clip-path: ${startClip}; clip-path: ${startClip}; opacity: 1;`,
        flyContentStyle: 'transform: translate3d(0, 0, 0) scale(1);',
      }, () => {
        setTimeout(() => {
          this.setData({
            flyActive: true,
            flyStageStyle: `-webkit-clip-path: ${endClip}; clip-path: ${endClip}; opacity: 0;`,
            flyContentStyle: `transform: translate3d(${dx}px, ${dy}px, 0) scale(${contentScale});`,
          });
          this._closeTimer = setTimeout(() => {
            this._closeTimer = null;
            this.triggerEvent('publishlanded');
            this.triggerEvent('close');
          }, 375);
        }, 16);
      });
    },
    close(fromDrag = false, afterClose) {
      if (this.data.closing || !this.data.mode) return;
      this.cancelViewers();
      const isDragClose = fromDrag === true;
      this.stopTimer();
      clearTimeout(this._holdTimer);
      clearTimeout(this._enterTimer);
      if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
      // 保持 closing: true 直至父级卸载组件，绝不提前复位，彻底消除退出末帧闪回。
      this.setData({
        closing: true,
        entered: false,
        viewersOpen: false,
        paused: true,
        draggingDown: false,
        ...(isDragClose ? {
          dragLayerStyle: 'background: rgba(12, 14, 18, 0);',
          dragStageStyle: 'transform: translate3d(0, 260rpx, 0) scale(.86); border-radius: 44rpx;',
        } : {
          dragLayerStyle: '',
          dragStageStyle: '',
        }),
      });
      this._closeTimer = setTimeout(() => {
        this._closeTimer = null;
        this.triggerEvent('close');
        if (typeof afterClose === 'function') afterClose();
      }, CLOSE_DURATION_MS);
    },
  },
});
