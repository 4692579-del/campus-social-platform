const { openTab } = require('../../../../shell/navigation');
const { DEFAULT_LAYOUT, readTabLayout, patchState } = require('../../../../utils/tab-page-layout');
const { DEFAULT_TRANSPARENCY, glassStyle } = require('../../../../utils/dock-transparency');
const { MIN_BLUR, MAX_BLUR, DEFAULT_BLUR, clampBlur, readBlur, saveBlur } = require('../../../../utils/dock-blur');

const { SLIDER_STYLE, normalized } = require('../../components/liquid-glass-slider/slider-settings');
const TRACK_START = SLIDER_STYLE.trackStart;
const TRACK_END = SLIDER_STYLE.trackEnd;
const TRACK_MID = (TRACK_START + TRACK_END) / 2;
const TRACK_SPAN = TRACK_END - TRACK_START;
const SNAP_RADIUS_PX = 4;
const SNAP_BLEND_PX = 10;
const SNAP_HAPTIC_REARM_PX = 12;
const DRAG_MOTION_THRESHOLD_PX = 4;
const THUMB_TRANSPARENCY = DEFAULT_TRANSPARENCY * 0.7;
const PREVIEW_HINT_OFFSET = 150;
const PREVIEW_HINT_DELAY = 400;
const PREVIEW_HINT_SLIDE = 960;
const PREVIEW_HINT_PAUSE = 140;
const PREVIEW_HINT_FRAME = 16;

const PREVIEW_CITIES = [
  { id: 'hong-kong', name: '香港', description: '维多利亚港两岸，高楼灯火与山海相映。' },
  { id: 'tokyo', name: '东京', description: '从热闹的街区到安静的神社，日本首都处处可见新旧交融。' },
  { id: 'sydney', name: '悉尼', description: '歌剧院的白帆与海港大桥勾勒出悉尼的海岸线。' },
  { id: 'new-york', name: '纽约', description: '从自由女神像到曼哈顿天际线，纽约的故事沿着港湾展开。' },
];

function sliderPosition(blur) {
  return TRACK_START + TRACK_SPAN * (blur - MIN_BLUR) / (MAX_BLUR - MIN_BLUR);
}

Page({
  data: {
    ...DEFAULT_LAYOUT,
    previewCities: PREVIEW_CITIES,
    previewScrollTop: 0,
    previewScrollTarget: '',
    minBlur: MIN_BLUR,
    maxBlur: MAX_BLUR,
    thumbGlassStyle: glassStyle(THUMB_TRANSPARENCY),
    blur: DEFAULT_BLUR,
    sliderPosition: sliderPosition(DEFAULT_BLUR),
    snapped: false,
    draggingSlider: false,
    sliderWebglActive: false,
  },
  onLoad() {
    const pages = getCurrentPages();
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage;
    this._savedBlur = readBlur(wx);
    this.updateLayout();
    this.paintSlider(this._savedBlur);
  },
  onReady() {
    if (!this._track && !this._trackQuery && typeof wx !== 'undefined' && wx.createSelectorQuery) {
      this.measureTrack();
    }
    if (this._previewHintCancelled) return;
    this._previewHintTimer = setTimeout(() => this.playPreviewHint(), PREVIEW_HINT_DELAY);
  },
  onHide() {
    this.cancelPreviewHint();
    this.cancelSliderDrag(true);
  },
  onResize() {
    this.cancelSliderDrag(true);
    this._track = null;
    this._trackQuery = null;
    this.updateLayout();
  },
  onUnload() {
    this.cancelPreviewHint();
    this._drag = null;
    this._trackQuery = null;
    this.prepareReturn();
    this._returnPage = null;
  },
  sliderGlass() {
    return typeof this.selectComponent === 'function' ? this.selectComponent('#dock-slider-glass') : null;
  },
  onSliderWebglChange(event) {
    patchState(this, { sliderWebglActive: Boolean(event?.detail?.active) });
  },
  cancelPreviewHint() {
    this._previewHintCancelled = true;
    if (this._previewHintTimer != null) clearTimeout(this._previewHintTimer);
    this._previewHintTimer = null;
  },
  playPreviewHint() {
    const startedAt = Date.now();
    const returnAt = PREVIEW_HINT_SLIDE + PREVIEW_HINT_PAUSE;
    const endAt = returnAt + PREVIEW_HINT_SLIDE;
    const frame = () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= endAt) {
        this._previewHintTimer = null;
        this.setData({ previewScrollTop: 0, previewScrollTarget: 'dock-preview-start' });
        return;
      }
      const legTime = Math.min(elapsed, PREVIEW_HINT_SLIDE, endAt - elapsed);
      const progress = legTime / PREVIEW_HINT_SLIDE;
      const eased = progress * progress * (3 - 2 * progress);
      patchState(this, { previewScrollTop: Math.round(PREVIEW_HINT_OFFSET * eased) });
      const delay = elapsed >= PREVIEW_HINT_SLIDE && elapsed < returnAt ? returnAt - elapsed : PREVIEW_HINT_FRAME;
      this._previewHintTimer = setTimeout(frame, delay);
    };
    frame();
  },
  updateLayout() {
    const { navTop, navButtonHeight, navHeight } = readTabLayout(wx);
    patchState(this, { navTop, navButtonHeight, navHeight });
  },
  paintSlider(blur, state = {}) {
    const position = sliderPosition(blur);
    const u = normalized(position);
    const inset = SLIDER_STYLE.w * (.5 - u);
    const thumbCenter = `calc(${100 * u}% ${inset < 0 ? '-' : '+'} ${Math.abs(inset)}px)`;
    patchState(this, { blur, sliderPosition: position, thumbCenter, ...state });
  },
  measureTrack(onMeasured) {
    const query = wx.createSelectorQuery();
    this._trackQuery = query;
    query.select('#dock-slider-track').boundingClientRect(rect => {
      if (this._trackQuery !== query) return;
      if (rect?.width > 0) this._track = rect;
      onMeasured?.(this._track);
    }).exec();
  },
  startSliderDrag(event) {
    if (this._drag || event.touches.length !== 1) return;
    const { identifier, clientX } = event.touches[0];
    if (!Number.isFinite(clientX)) return;
    const glass = this.sliderGlass();
    const presented = glass?.presentedValue?.();
    const startPosition = this.data.sliderPosition;
    const drag = this._drag = {
      identifier, startX: clientX, x: clientX, presented,
      moved: false, sampleX: clientX, sampleTime: event.timeStamp,
    };
    patchState(this, { draggingSlider: true });
    const begin = track => {
      if (this._drag !== drag) return;
      if (!track) { this.cancelSliderDrag(); return; }
      const { left, width } = track;
      const center = left + width * startPosition / 100;
      // The hidden DOM thumb can already be at the destination while the glass
      // is still in flight. Use the presented lens for both hit testing and pan.
      drag.grabbedThumb = Number.isFinite(presented) && glass?.hitsThumb
        ? glass.hitsThumb(clientX - left)
        : Boolean(event.target?.dataset?.thumb);
      drag.snapPulsePlayed = drag.grabbedThumb && this.data.blur === DEFAULT_BLUR;
      drag.offset = drag.grabbedThumb ? drag.startX - center : 0;
      if (drag.grabbedThumb) {
        glass?.onPressStart?.({ position: startPosition, targetPosition: startPosition, grabbedThumb: true });
      }
      const latestX = drag.x;
      drag.x = drag.startX;
      if (!drag.grabbedThumb) {
        this.moveSliderTo(latestX, true);
        this.sliderGlass()?.onPressStart?.({
          position: startPosition,
          targetPosition: this.data.sliderPosition,
          grabbedThumb: false,
        });
        if (Math.abs(latestX - drag.startX) >= DRAG_MOTION_THRESHOLD_PX) {
          drag.moved = true;
          this.sliderGlass()?.onDragMove?.({
            position: this.data.sliderPosition,
            rawPosition: drag.rawPosition,
          });
        }
      } else if (latestX !== drag.startX) {
        this.moveSliderTo(latestX);
      }
      if (drag.ended) this.finishSliderDrag();
    };
    if (this._track) begin(this._track);
    else this.measureTrack(begin);
  },
  moveSliderDrag(event) {
    const drag = this._drag;
    const touch = drag && event.touches.find(item => item.identifier === drag.identifier);
    if (!touch || drag.ended || !Number.isFinite(touch.clientX)) return;
    // PanGestureRecognizer weights the last two deltas separately (timestamps in ms).
    const dt = event.timeStamp - drag.sampleTime;
    if (dt > 0) {
      drag.previousSpeed = drag.speed;
      drag.speed = dt < 1 ? 0 : (touch.clientX - drag.sampleX) * 1000 / dt;
    }
    drag.sampleX = touch.clientX;
    drag.sampleTime = event.timeStamp;
    this.moveSliderTo(touch.clientX);
  },
  moveSliderTo(x, isInitialJump = false) {
    if (!Number.isFinite(x)) return;
    const drag = this._drag;
    if (drag.offset !== undefined && drag.grabbedThumb && x === drag.x) return;
    drag.x = x;
    if (drag.offset === undefined) return;
    const { left, width } = this._track;
    const distance = x - drag.offset - left;
    const rawUnclamped = drag.grabbedThumb && Number.isFinite(drag.presented)
      ? TRACK_START + TRACK_SPAN * (drag.presented + (x - drag.startX) / width)
      : 100 * distance / width;
    const raw = Math.min(TRACK_END, Math.max(TRACK_START, rawUnclamped));
    const centerDistance = drag.grabbedThumb && Number.isFinite(drag.presented)
      ? Math.abs((rawUnclamped - TRACK_MID) * width / TRACK_SPAN)
      : Math.abs(distance - width * TRACK_MID / 100);
    // Ease into and out of the center so the thumb never jumps when the snap releases.
    const blend = Math.max(0, Math.min(1, (centerDistance - SNAP_RADIUS_PX) / SNAP_BLEND_PX));
    const position = TRACK_MID + (raw - TRACK_MID) * blend * blend * (3 - 2 * blend);
    const snapped = blend === 0;
    drag.rawPosition = rawUnclamped;
    this.paintSlider(MIN_BLUR + (MAX_BLUR - MIN_BLUR) * (position - TRACK_START) / TRACK_SPAN,
      { snapped });
    if (centerDistance >= SNAP_HAPTIC_REARM_PX) drag.snapPulsePlayed = false;
    if (snapped && !drag.snapPulsePlayed) {
      drag.snapPulsePlayed = true;
      if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light', fail() {} });
    }
    if (!isInitialJump) {
      if (Math.abs(x - drag.startX) >= DRAG_MOTION_THRESHOLD_PX) drag.moved = true;
      if (drag.grabbedThumb || drag.moved) {
        this.sliderGlass()?.onDragMove?.({
          position: this.data.sliderPosition,
          rawPosition: rawUnclamped,
        });
      }
    }
  },
  endSliderDrag(event) {
    const drag = this._drag;
    const touch = drag && event.changedTouches.find(item => item.identifier === drag.identifier);
    if (!touch) return;
    this.moveSliderTo(touch.clientX);
    drag.releaseTime = event.timeStamp;
    if (drag.offset === undefined) drag.ended = true;
    else this.finishSliderDrag();
  },
  finishSliderDrag() {
    const drag = this._drag;
    this._drag = null;
    let blur = this.data.blur;
    // Project only an actual pan, from the last drawn value. Cui's center detent
    // takes precedence and failed writes still roll back to the confirmed value.
    const presented = this.sliderGlass()?.presentedValue?.();
    const elapsed = drag.releaseTime - drag.sampleTime;
    if (drag.moved && !this.data.snapped && Number.isFinite(presented) &&
        elapsed >= 0 && elapsed <= 130 && Number.isFinite(drag.speed)) {
      const speed = drag.previousSpeed == null ? drag.speed : .2 * drag.speed + .8 * drag.previousSpeed;
      const offset = .099 * speed;
      if (Math.abs(offset) >= 10) {
        const target = Math.min(1, Math.max(0, presented + offset / this._track.width));
        blur = MIN_BLUR + target * (MAX_BLUR - MIN_BLUR);
      }
    }
    this.commitSlider(blur);
    this.sliderGlass()?.onPressEnd?.({
      position: this.data.sliderPosition,
      dragged: Boolean(drag?.moved),
      grabbedThumb: Boolean(drag?.grabbedThumb),
    });
  },
  cancelSliderDrag(immediate = false) {
    if (!this._drag) return;
    this._drag = null;
    this.paintSlider(this._savedBlur, { draggingSlider: false, snapped: false });
    this.sliderGlass()?.onPressCancel?.({
      position: this.data.sliderPosition,
      immediate: immediate === true,
    });
  },
  selectSlider(event) {
    if (this._drag) return;
    const from = this.data.sliderPosition;
    this.commitSlider(event.currentTarget.dataset.value);
    if (this.data.sliderPosition !== from) {
      this.sliderGlass()?.onTapJump?.({ from, to: this.data.sliderPosition });
    }
  },
  commitSlider(value) {
    const blur = clampBlur(value);
    try {
      if (blur !== this._savedBlur) saveBlur(wx, blur);
      this._savedBlur = blur;
      this.paintSlider(blur, { draggingSlider: false, snapped: false });
    } catch (error) {
      this.paintSlider(this._savedBlur, { draggingSlider: false, snapped: false });
      getApp().showGlassToast({ title: '玻璃效果保存失败，请重试' });
    }
  },
  prepareReturn() {
    if (this._returnPrepared || typeof this._returnPage?.prepareMenuReturn !== 'function') return false;
    this._returnPage.prepareMenuReturn();
    this._returnPrepared = true;
    return true;
  },
  back() {
    if (this._returning) return;
    this._returning = true;
    const prepared = this.prepareReturn();
    const fallbackUrl = this._returnPage?.route === 'pages/search/index' ? '/pages/search/index' : '/pages/home/index';
    const navigate = () => wx.navigateBack({ fail: () => openTab({
      url: fallbackUrl,
      fail: () => { this._returning = false; },
    }) });
    if (prepared && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
});
