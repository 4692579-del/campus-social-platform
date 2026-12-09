function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { createTabSelection, DOCK_SLOT_COUNT, PUBLISH_SLOT } = require('../../../../utils/tab-selection');
const { glassMaterialStyle } = require('../../../../utils/dock-transparency');
const { DEFAULT_BLUR, readBlur, transparencyForBlur } = require('../../../../utils/dock-blur');
const { patchState } = require('../../../../utils/tab-page-layout');
const { createDirectionTracker } = require('../../../../utils/home-scroll-chrome');
const { createProbe } = require('./webgl-probe');
const { loadDockTexture } = require('../../../../custom-tab-bar/dock-texture');
const { defaults, groups, valueForTick, ticksForSettings } = require('./glass-controls');
const { backdropClip } = require('../../../../custom-tab-bar/dock-clip');
const { DOCK_PRESS_RISE_MS, DOCK_PRESS_RELEASE_MS, lensGeometry, containsLensPoint, createLensLift, createLensReflection, createFrameStats } = require('../../../../custom-tab-bar/dock-motion');
const { createDockDrag, nearestTab } = require('../../../../custom-tab-bar/dock-drag');
const { createTapFlight } = require('../../../../custom-tab-bar/dock-tap-flight');

const RESTORE_SCROLL_GRACE_MS = 120;
const DOCK_SETTLE_MS = 300;
const TAP_SUPPRESSION_MS = 450;
const PROBE_TYPES = ['webgl2', 'webgl'];
const clock = () => typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

function backdropStyle(settings) {
  return `--lab-backdrop-opacity:${settings.backdropOpacity / 100}; --lab-backdrop-blur:${settings.backdropBlur}px; --lab-backdrop-saturation:${settings.backdropSaturation}%;`;
}

Page({
  data: {
    photos: ['hong-kong', 'tokyo', 'sydney', 'new-york'],
    probeMode: 'webgl2',
    glassGroups: groups,
    glassSettings: defaults,
    glassTicks: ticksForSettings(defaults),
    backdropClipStyle: '',
    probeLines: ['正在探测 WebGL 上下文…'],
    previewBlur: -1,
    dockGlassStyle: glassMaterialStyle(DEFAULT_BLUR),
    labBackdropStyle: backdropStyle(defaults),
    dockSlotCount: DOCK_SLOT_COUNT,
    publishSlot: PUBLISH_SLOT,
    compact: false,
    dockScrollMotion: false,
    glassPress: '',
    dockPressExpanded: false,
    dockTracksLens: false,
    dockLiftScale: 1,
    dockLensExpanded: false,
    dockPressRiseMs: DOCK_PRESS_RISE_MS,
    dockPressReleaseMs: DOCK_PRESS_RELEASE_MS,
    glassPressedIndex: -1,
    selected: 0,
    indicatorPosition: 0,
    indicatorTo: 0,
    indicatorScale: 'scale(1,1)',
    indicatorMotionStyle: '',
    indicatorDuration: 0,
    indicatorDelay: 0,
    indicatorAnimating: false,
    indicatorVariant: false,
    items: [
      { label: '首页', path: '/pages/home/index', icon: 'home' },
      { label: '消息', path: '/pages/inbox/index', icon: 'paper-plane' },
      { label: '私信', path: '/pages/messages/index', icon: 'bell' },
      { label: '搜索', path: '/pages/search/index', icon: 'search' },
    ],
  },

  onLoad() {
    const blur = readBlur(wx);
    this._glassDefaults = {
      ...defaults,
      backdropBlur: Math.round(blur * 10) / 10,
      backdropOpacity: Math.round(60 + transparencyForBlur(DEFAULT_BLUR) - transparencyForBlur(blur)),
    };
    this.setData({
      dockGlassStyle: glassMaterialStyle(blur),
      labBackdropStyle: backdropStyle(this._glassDefaults),
      glassSettings: this._glassDefaults,
      glassTicks: ticksForSettings(this._glassDefaults),
    });
    this._selection = createTabSelection();
    this._lensLift = createLensLift(clock);
    this._lensReflection = createLensReflection(clock);
    this._lensDrag = createDockDrag(clock);
    this._lensTap = createTapFlight(clock);
    this._scrollDirection = createDirectionTracker();
    this._scrollTop = 0;
    this._needsScrollBaseline = true;
  },
  onShow() {
    this._visible = true;
    this.updateScrollViewport();
    if (this._shown) this.restoreScrollBaseline();
    this._shown = true;
    if (this._probes) this.measureProbes(true);
  },
  onReady() {
    this.measureProbes(true);
    Promise.resolve().then(loadDockTexture).then(atlas => {
      if (this._unloaded) return;
      this._dockAtlas = atlas;
      this.measureProbes(true);
    }).catch(error => {
      if (this._unloaded) return;
      this._dockAtlasError = error.message || String(error);
      this.measureProbes();
    });
  },
  onResize() {
    if (this._glassTouch) this.cancelGlassPress();
    this.updateScrollViewport();
    if (this._probes) this.measureProbes(true);
  },
  onHide() {
    this._visible = false;
    this._clipCommit = null;
    this.stopLensFrames('页面隐藏');
    clearTimeout(this._probeTimer);
    this.clearGlassPress();
    this._scrollPausedByDock = false;
    this._lensLift.reset();
    this._lensReflection.reset();
    this._lensDrag.reset();
    this._lensTap.reset();
    this.settleSelection();
    this._selection = createTabSelection();
    patchState(this, { compact: false, dockScrollMotion: false, backdropClipStyle: '', dockTracksLens: false, dockLiftScale: 1 });
  },
  onUnload() {
    this._unloaded = true;
    clearTimeout(this._dockPressTimer);
    this._clipCommit = null;
    this._glassTouch = null;
    this.stopLensFrames('页面卸载');
    clearTimeout(this._selectionTimer);
    clearTimeout(this._probeTimer);
    for (const probe of Object.values(this._probes || {})) probe.dispose();
  },

  measureProbes(resize = false, onReport) {
    const query = this.createSelectorQuery();
    for (const type of PROBE_TYPES) {
      query.select('#lab-' + type).fields({ node: true, rect: true, computedStyle: ['width', 'height'] });
    }
    query.select('.dock-glass-surface').fields({ computedStyle: ['backdrop-filter', '-webkit-backdrop-filter', 'clip-path', '-webkit-clip-path'] });
    query.select('.tab-bar').fields({ computedStyle: ['width', 'height'] });
    query.exec(rows => {
      if (!this._visible || this._unloaded || !rows) return;
      const { pixelRatio: dpr = 1, windowWidth } = wx.getWindowInfo();
      this._probes ||= {};
      const contexts = Object.fromEntries(PROBE_TYPES.map((type, i) => {
        const box = rows[i] || {};
        const probe = this._probes[type] ||= createProbe(box.node, type);
        const width = parseFloat(box.width), height = parseFloat(box.height);
        if (resize && width > 0 && height > 0) {
          const buffer = [Math.round(width * dpr), Math.round(height * dpr)];
          if (type === 'webgl') probe.draw(...buffer);
          else if (this._dockAtlas && width >= 1 && height >= 1) {
            if (!probe.result.buffer) probe.draw(...buffer);
            const layoutWidth = parseFloat(rows[3]?.width), layoutHeight = parseFloat(rows[3]?.height);
            if (layoutWidth > 0 && layoutHeight > 0) {
              this._lensLayout = {
                atlas: this._dockAtlas, buffer, layoutWidth, layoutHeight, rpx: windowWidth / 750,
                canvasWidth: width, canvasHeight: height, padX: (width - layoutWidth) / 2, padY: (height - layoutHeight) / 2,
                items: this.data.items, publishSlot: this.data.publishSlot,
              };
              this.refreshLensFrame();
            }
          }
        }
        const result = probe.report();
        const visible = [box.right - box.left, box.bottom - box.top];
        const mapping = result.buffer && visible.every(value => value > 0)
          ? result.buffer.map((value, axis) => Number((value / visible[axis]).toFixed(3))) : null;
        return [type, {
          ...result,
          layoutCss: [width, height],
          visibleCss: visible.map(value => Number(value.toFixed(2))),
          viewportOriginCss: [box.left, box.top],
          bufferPixelsPerScreenCssPixel: mapping,
        }];
      }));
      const app = wx.getAppBaseInfo();
      const glass = rows[2] || {};
      const report = {
        renderer: this.renderer,
        platform: wx.getDeviceInfo().platform,
        wechat: app.version,
        SDKVersion: app.SDKVersion,
        dpr,
        selectedCanvas: this.data.probeMode === 'webgl' ? 'webgl' : 'webgl2',
        selectedMode: this.data.probeMode === 'webgl2' ? 'lens' : this.data.probeMode,
        scaleTarget: this.data.compact ? .8 : 1,
        selectedTab: this.data.selected,
        glassSettings: this.data.glassSettings,
        lift: this._lensLift.read().value,
        coverageCheck: this._coverageCheck,
        dockTexture: { ready: Boolean(this._dockAtlas), error: this._dockAtlasError || '' },
        motion: this._lensMotion,
        lastDrag: this._lastDragMotion,
        backdropClip: {
          active: Boolean(this.data.backdropClipStyle),
          applied: [glass['clip-path'], glass['-webkit-clip-path']].some(value => value?.startsWith('path(')),
        },
        backdropFilter: glass['backdrop-filter'] || glass['-webkit-backdrop-filter'] || null,
        contexts,
      };
      this._probeReport = report;
      const samples = this._probeSamples ||= {};
      // Keep both settled measurements available after scrolling back to the controls.
      for (const [type, info] of Object.entries(contexts)) {
        if (!info.buffer || !info.visibleCss.every(value => value > 0)) continue;
        if (type === 'webgl2' && this.data.probeMode === 'reference') continue;
        const scale = report.scaleTarget;
        const settled = info.layoutCss.every((size, axis) => Math.abs(size * scale - info.visibleCss[axis]) < 1);
        if (!settled) continue;
        const sizes = samples[type] ||= {};
        const lensSample = type === 'webgl2' && report.selectedMode === 'lens' ? {
          lens: { status: info.lens.status, draws: info.lens.draws, textureUploads: info.lens.textureUploads,
            dispersion: info.lens.optics?.dispersion },
        } : {};
        sizes[String(scale * 100)] = {
          layoutCss: info.layoutCss, visibleCss: info.visibleCss, viewportOriginCss: info.viewportOriginCss,
          buffer: info.actualBuffer, mapping: info.bufferPixelsPerScreenCssPixel, draws: info.draws,
          backdropFilter: report.backdropFilter,
          ...lensSample,
        };
      }
      const current = contexts[report.selectedCanvas];
      const lines = [`${report.renderer || 'WebView'} · ${report.platform} · DPR ${dpr} · ${report.scaleTarget * 100}%`];
      for (const [label, type] of [['WebGL2', 'webgl2'], ['WebGL1', 'webgl']]) {
        const info = contexts[type];
        lines.push(`${label} ${info.context} · ${info.status}`);
        if (info.glsl || info.reason) lines.push([info.glsl, info.reason].filter(Boolean).join(' · '));
      }
      if (current.buffer) {
        lines.push(`布局 ${current.layoutCss.join(' × ')} CSS px · 可见 ${current.visibleCss.join(' × ')}`);
        lines.push(`缓冲 ${current.actualBuffer.join(' × ')} px · Alpha ${current.alphaBits} 位`);
      }
      const lens = contexts.webgl2.lens;
      if (lens) {
        lines.push(`原仓库 Shader · ${lens.status}${lens.reason ? ' · ' + lens.reason : ''}`);
        if (!report.dockTexture.ready) lines.push(report.dockTexture.error || '正在读取正式图标纹理…');
        if (lens.optics) {
          lines.push(`透镜中心 ${lens.optics.capsuleCss.x.toFixed(2)} CSS px · 坐标误差 ${lens.optics.mappingErrorCssPx.toFixed(4)} px`);
          lines.push(`Shader 绘制 ${lens.draws} 次 · 纹理上传 ${lens.textureUploads} 次`);
        }
      }
      if (report.motion) {
        const { outcome, frames, drawFps, meanSubmitMs, maxFrameGapMs, textureUploads, maxClipCommitMs } = report.motion;
        lines.push(`动画 ${outcome} · ${frames} 帧 · ${drawFps ?? '—'} FPS · 单帧计算与绘制提交 ${meanSubmitMs ?? '—'} ms`);
        lines.push(`最大帧间隔 ${maxFrameGapMs ?? '—'} ms · 本次纹理上传 ${textureUploads} 次`);
        if (maxClipCommitMs) lines.push(`裁切样式回调最长 ${maxClipCommitMs.toFixed(2)} ms`);
      }
      if (report.lastDrag) {
        const { dragFrames, drawFps, maxInputToDrawMs, maxClipCommitMs, textureUploads } = report.lastDrag;
        lines.push(`最近一段拖拽 ${dragFrames} 帧 · ${drawFps ?? '—'} FPS · 触点到绘制提交最长 ${maxInputToDrawMs ?? '—'} ms`);
        lines.push(`裁切样式回调最长 ${maxClipCommitMs.toFixed(2)} ms · 纹理上传 ${textureUploads} 次`);
      }
      if (report.coverageCheck) {
        const { status, reason, exteriorIconPixels, interiorIconPixels, mixedEdgePixels, warpedIconPixels } = report.coverageCheck;
        lines.push(reason ? `${status} · ${reason}` : status);
        if (exteriorIconPixels != null) {
          lines.push(`外侧图标 ${exteriorIconPixels} · 内侧图标 ${interiorIconPixels} · 折射 ${warpedIconPixels} · 混合边缘 ${mixedEdgePixels}`);
        }
        if (report.coverageCheck.outline) {
          const { upperChanged, lowerChanged, outsideChanged } = report.coverageCheck.outline;
          lines.push(`边线变化像素 · 上 ${upperChanged} · 下 ${lowerChanged} · 透镜外 ${outsideChanged}`);
        }
        const colorSplit = report.coverageCheck.dispersion;
        if (colorSplit?.strength) {
          lines.push(`图标色散 ${colorSplit.strength} · 透镜内 ${colorSplit.composite.insideChanged} 个像素变化`);
        }
      }
      this.setData({ probeLines: lines });
      if (onReport) onReport(report);
    });
  },

  queueProbeReport() {
    clearTimeout(this._probeTimer);
    this._probeTimer = setTimeout(() => {
      if (this._visible) this.measureProbes();
    }, DOCK_SETTLE_MS);
  },

  selectProbe({ currentTarget: { dataset: { mode } } }) {
    if ((PROBE_TYPES.includes(mode) || mode === 'reference') && mode !== this.data.probeMode) {
      this.clearGlassPress();
      this._lensLift.reset();
      this._lensReflection.reset();
      this._lensDrag.reset();
      this._lensTap.reset();
      this.stopLensFrames('切换诊断模式');
      this._clipCommit = null;
      this.setData({ probeMode: mode, backdropClipStyle: '', dockTracksLens: false, dockLiftScale: 1 }, () => {
        this.measureProbes(true);
      });
    }
  },

  copyProbeReport() {
    this.measureProbes(false, report => wx.setClipboardData({
      data: JSON.stringify({ ...report, settledSamples: this._probeSamples }, null, 2),
    }));
  },

  changeGlassSetting({ detail, currentTarget: { dataset: { parameter } } }) {
    const value = valueForTick(parameter, detail.value);
    if (value === undefined || value === this.data.glassSettings[parameter]) return;
    this.applyGlassSettings({ ...this.data.glassSettings, [parameter]: value });
  },

  resetGlassSettings() {
    this.applyGlassSettings(this._glassDefaults);
  },

  copyGlassSettings() {
    wx.setClipboardData({ data: JSON.stringify(this.data.glassSettings, null, 2) });
  },

  applyGlassSettings(settings) {
    this._coverageCheck = null;
    this.setData({
      glassSettings: settings,
      glassTicks: ticksForSettings(settings),
      labBackdropStyle: backdropStyle(settings),
    });
    this.requestLensFrame();
    this.queueProbeReport();
  },

  checkIconCoverage() {
    const probe = this._probes?.webgl2;
    if (this._lensRun || this._clipCommit) {
      showAppToast({ title: '请等胶囊停稳', icon: 'none' });
      return;
    }
    this._coverageCheck = this._lensLayout && probe
      ? probe.verifyCoverage(this._lensLayout, 0, this.data.glassSettings)
      : { status: '待绘制', reason: 'WebGL2 底栏纹理尚未就绪' };
    this.measureProbes();
  },

  updateScrollViewport() {
    this._scrollViewportHeight = wx.getWindowInfo().windowHeight;
    this._needsScrollBaseline = true;
  },

  restoreScrollBaseline() {
    this._scrollRestoreUntil = Date.now() + RESTORE_SCROLL_GRACE_MS;
    this._needsScrollBaseline = true;
  },

  beginBackgroundScroll() {
    if (this._glassTouch) return;
    this._scrollPausedByDock = false;
    this._scrollRestoreUntil = 0;
    this._needsScrollBaseline = false;
    this._scrollDirection.reset(this._scrollTop);
  },

  beginBackgroundDrag() {
    if (this._scrollPausedByDock || this._needsScrollBaseline || this._scrollRestoreUntil) this.beginBackgroundScroll();
  },

  onBackgroundScroll({ detail }) {
    if (!this._visible) return;
    const raw = Number(detail.scrollTop);
    if (!Number.isFinite(raw)) return;
    const height = Number(detail.scrollHeight);
    const max = height > 0 && this._scrollViewportHeight > 0 ? Math.max(0, height - this._scrollViewportHeight) : Infinity;
    const top = this._scrollTop = Math.max(0, Math.min(raw, max));
    // A dock touch owns the interaction until a new touch starts on the
    // background. Keep the current position through inertia and bounce.
    if (this._scrollPausedByDock) {
      this._scrollDirection.reset(top);
      return;
    }
    if (Date.now() < this._scrollRestoreUntil || this._needsScrollBaseline) {
      this._needsScrollBaseline = false;
      this._scrollDirection.reset(top);
      if (top <= 1) this.setDockCompact(false);
      return;
    }
    this._scrollRestoreUntil = 0;
    const compact = this._scrollDirection.update(top);
    if (compact !== null) this.setDockCompact(compact);
  },

  setDockCompact(compact) {
    if (compact === this.data.compact) return;
    this.setData({ compact, dockScrollMotion: true });
    this.queueProbeReport();
  },

  refreshLensFrame() {
    if (this._lensRun || !this._lensLayout || this.data.probeMode === 'webgl') return;
    if (this._clipCommit) {
      this._clipCommit.resume = () => this.refreshLensFrame();
      return;
    }
    const lift = this._lensLift.read();
    const frame = this.readLensFrame(lift);
    const reflection = this._lensReflection.read();
    if (frame.active || lift.moving || reflection.moving) this.startLensFrames();
    else this.drawLensFrame(frame, lift, reflection);
  },

  readLensFrame(lift, time) {
    return this._lensDrag.read(this._lensLayout, lift.value, time) ||
      this._lensTap.read(this.data.selected, this.data.publishSlot, time);
  },

  drawLensFrame(frame, lift, reflection, onDraw = () => {}) {
    const layout = this._lensLayout;
    const glassSettings = this.data.glassSettings;
    const start = clock();
    const mode = this.data.probeMode === 'reference' ? 'reference' : 'lens';
    const probe = this._probes.webgl2;
    const isTap = frame.gesture === 'tap';
    const effectiveLift = isTap ? frame.lift : lift.value;
    const effectiveGlassMix = isTap ? frame.glassMix : reflection.value;
    const geometry = lensGeometry(layout, frame, isTap ? 0 : lift.value);
    const scene = {
      ...layout,
      glassSettings,
      dispersion: 0,
      lift: effectiveLift,
      geometry,
      glassMix: effectiveGlassMix,
      reflection: effectiveGlassMix * glassSettings.reflection / 100,
    };
    const path = mode === 'lens' && probe.result.context === '已返回' ? backdropClip(...layout.buffer, scene) : '';
    const style = path ? `--lab-glass-clip:${path};` : '';
    const draw = (wait = 0) => {
      const drawn = probe.draw(...layout.buffer, mode, scene);
      onDraw(drawn, clock() - start - wait, wait);
    };
    const changes = {};
    if (style !== this.data.backdropClipStyle) changes.backdropClipStyle = style;
    // Commit the dock scale with the cutout for this exact canvas pose.
    const dockScale = 1 + .035 * lift.value;
    if (this.data.dockTracksLens && this.data.dockLiftScale !== dockScale) changes.dockLiftScale = dockScale;
    if (!Object.keys(changes).length) {
      draw();
      return;
    }
    const started = clock();
    const commit = this._clipCommit = {};
    // Render the exact pose used by this clip once the view receives it.
    this.setData(changes, () => {
      if (this._clipCommit !== commit || !this._visible || this._unloaded) return;
      this._clipCommit = null;
      draw(clock() - started);
      commit.resume?.();
    });
  },

  startLensFrames(restart = false) {
    const probe = this._probes?.webgl2;
    if (!probe?.result.buffer || !this._lensLayout || this.data.probeMode === 'webgl') return;
    if (this._lensRun && !restart) return;
    this.stopLensFrames('接续下一次切换');
    const stats = createFrameStats(clock);
    const textureUploads = probe.report().lens.textureUploads || 0;
    const run = this._lensRun = { stats, textureUploads, positions: [], maxMappingErrorCssPx: 0, maxClipCommitMs: 0,
      startedAt: clock(), dispersion: this.data.glassSettings.iconDispersion, dragFrames: 0, maxInputToDrawMs: null };
    const fail = reason => {
      probe.clearLensFailure(reason);
      this.stopLensFrames(reason);
      this.measureProbes();
    };
    let frameDue = false;
    const schedule = () => {
      if (this._lensRun !== run || this._lensRaf != null) return;
      if (this._clipCommit) {
        this._clipCommit.resume = schedule;
        return;
      }
      if (!probe.canAnimate) {
        fail('Canvas 缺少帧调度接口');
        return;
      }
      try { this._lensRaf = probe.requestFrame(tick); }
      catch (error) { fail(error.message || String(error)); }
    };
    const tick = () => {
      if (this._lensRun !== run) return;
      this._lensRaf = null;
      if (!this._visible || this._unloaded) return;
      if (this._clipCommit) {
        frameDue = true;
        return;
      }
      frameDue = false;
      const layout = this._lensLayout;
      const revision = this._lensRevision;
      const start = clock();
      const lift = this._lensLift.read(start);
      const frame = this.readLensFrame(lift, start);
      const reflection = this._lensReflection.read(start);
      // Reserve the next display frame while the current cutout is in transit.
      if (this.data.dockTracksLens && lift.moving) schedule();
      this.drawLensFrame(frame, lift, reflection, (drawn, submitMs, clipWait) => {
        if (this._lensRun !== run || !this._visible || this._unloaded) return;
        run.maxClipCommitMs = Math.max(run.maxClipCommitMs, clipWait);
        const result = probe.report();
        const lens = result.lens;
        if (drawn) {
          stats.record(submitMs);
          if (frame.gesture === 'drag') {
            run.dragFrames++;
            if (run.lastPresentedInput !== frame.inputAt) {
              run.lastPresentedInput = frame.inputAt;
              run.maxInputToDrawMs = Math.max(run.maxInputToDrawMs, clock() - frame.inputAt);
            }
          }
          if (lens.optics) {
            const { capsuleCss, shaderRectPx, mappingErrorCssPx, reflection: rim } = lens.optics;
            run.maxMappingErrorCssPx = Math.max(run.maxMappingErrorCssPx, mappingErrorCssPx);
            if (run.positions.length === 120) run.positions.shift();
            run.positions.push({ elapsedMs: Math.round(start - run.startedAt), lift: lift.value, reflection: rim,
              capsuleCss, shaderRectPx, selectedTab: this.data.selected, gesture: frame.gesture });
          }
        }
        if (lens.status === '失败' || result.status === '上下文丢失') {
          this.stopLensFrames(lens.reason || '上下文丢失');
        } else if (frame.active || (this.data.probeMode === 'webgl2' && (lift.moving || reflection.moving)) ||
            layout !== this._lensLayout || revision !== this._lensRevision) {
          if (frameDue) tick();
          else schedule();
          return;
        } else {
          this.stopLensFrames('完成');
        }
        this.measureProbes();
      });
    };
    schedule();
  },

  stopLensFrames(outcome) {
    if (this._lensRaf != null) this._probes.webgl2.cancelFrame(this._lensRaf);
    this._lensRaf = null;
    const run = this._lensRun;
    if (!run) return;
    this._lensRun = null;
    const lens = this._probes.webgl2.report().lens;
    this._lensMotion = {
      outcome, ...run.stats.report(), dispersion: run.dispersion,
      dragFrames: run.dragFrames, maxInputToDrawMs: run.maxInputToDrawMs == null ? null : Number(run.maxInputToDrawMs.toFixed(2)),
      textureUploads: (lens.textureUploads || 0) - run.textureUploads,
      maxMappingErrorCssPx: run.maxMappingErrorCssPx, maxClipCommitMs: run.maxClipCommitMs, samples: run.positions,
    };
    if (run.dragFrames) this._lastDragMotion = this._lensMotion;
  },

  switchTab(event) {
    if (this.suppressDockTap()) return;
    const index = Number(event.currentTarget.dataset.index);
    const previous = this.data.selected;
    if (!Number.isInteger(index) || !this.data.items[index] || index === previous) return;

    const now = clock();
    const lift = this._lensLift.read(now);
    const reflection = this._lensReflection.read(now);
    const carried = this._lensDrag.read(this._lensLayout, lift.value, now);
    if (carried) {
      this._lensDrag.reset();
      this._lensLift.reset();
      this._lensReflection.reset();
      const carriedRect = lensGeometry(this._lensLayout, carried, lift.value);
      this._lensTap.start(index, this.data.publishSlot, this.data.items.length, {
        position: carried.position,
        scaleX: carriedRect.scaleX,
        scaleY: carriedRect.scaleY,
        lift: lift.value,
        glassMix: reflection.value,
      }, now);
    } else {
      const currentTap = this._lensTap.read(previous, this.data.publishSlot, now);
      const fromPose = this._lensTap.isActive() ? currentTap : {
        ...currentTap,
        scaleX: currentTap.scaleX * (1 + .36 * lift.value),
        scaleY: currentTap.scaleY * (1 + .38 * lift.value),
        lift: lift.value,
        glassMix: reflection.value,
      };
      this._lensLift.reset();
      this._lensReflection.reset();
      this._lensTap.start(index, this.data.publishSlot, this.data.items.length, fromPose, now);
    }

    const id = this._selection.begin(previous, index);
    this._selection.start(index, id);
    const state = this._selection.read(index);
    clearTimeout(this._selectionTimer);
    this.restoreScrollBaseline();
    this.setData({
      // 同一个外层延续当前缩放过渡，胶囊和将来的画布共享它的变换。
      compact: false,
      selected: index,
      indicatorPosition: state.position,
      indicatorTo: state.to,
      indicatorMotionStyle: state.motionStyle,
      indicatorDuration: state.duration,
      indicatorDelay: -state.elapsed || 0,
      indicatorAnimating: true,
      indicatorVariant: !this.data.indicatorVariant,
    });
    this.startLensFrames(true);
    this._selectionTimer = setTimeout(() => this.settleSelection(), state.duration - state.elapsed);
    this.queueProbeReport();
  },

  settleSelection() {
    clearTimeout(this._selectionTimer);
    if (!this.data.indicatorAnimating) return;
    this.setData({
      indicatorAnimating: false, indicatorPosition: this.data.indicatorTo, indicatorMotionStyle: '',
    });
  },

  openComposer() {
    if (this.suppressDockTap()) return;
    this.restoreScrollBaseline();
    this.setDockCompact(false);
    showAppToast({ title: '发布键预览', icon: 'none' });
  },

  pressGlass(event) {
    this._scrollPausedByDock = true;
    if (event.touches.length !== 1) {
      this.cancelGlassPress();
      this._ignoreDockTapUntil = clock() + TAP_SUPPRESSION_MS;
      return;
    }
    this._ignoreDockTapUntil = 0;
    const { glass, index } = event.currentTarget.dataset;
    const { identifier, clientX, clientY } = event.touches[0];
    const tab = glass === 'tabs' ? Number(index) : -1;
    const awaitingHit = this.data.probeMode === 'webgl2' && !!this._lensLayout && tab === this.data.selected;
    const touch = this._glassTouch = { identifier, clientX, clientY, tab, at: clock(), lifted: false, awaitingHit };
    clearTimeout(this._dockPressTimer);
    if (!awaitingHit) this.setLensHeld(false);
    patchState(this, { glassPress: glass, glassPressedIndex: tab,
      dockPressExpanded: tab >= 0 && !awaitingHit, dockTracksLens: awaitingHit && this.data.dockTracksLens,
      dockLensExpanded: tab >= 0 && tab === this.data.selected });
    if (awaitingHit) this.liftSelectedCapsule(touch);
  },

  liftSelectedCapsule(touch) {
    if (!this._visible || this._glassTouch !== touch || this.data.probeMode !== 'webgl2' || touch.tab !== this.data.selected) return;
    this.createSelectorQuery().select('.tab-bar').boundingClientRect(box => {
      if (!this._visible || this._glassTouch !== touch || this.data.probeMode !== 'webgl2' || touch.tab !== this.data.selected) return;
      touch.awaitingHit = false;
      const lift = this._lensLift.read();
      const frame = this.readLensFrame(lift);
      const rect = lensGeometry(this._lensLayout, frame, frame.gesture === 'tap' ? 0 : lift.value);
      if (!containsLensPoint(rect, box, this._lensLayout, touch)) {
        this.setLensHeld(false);
        patchState(this, { dockTracksLens: false, dockPressExpanded: true });
        if (Math.abs((touch.latest?.clientX ?? touch.clientX) - touch.clientX) > 12) this.cancelGlassPress();
        return;
      }
      this._lensTap.reset();
      touch.lifted = true;
      touch.at = clock();
      patchState(this, { dockTracksLens: true, dockLiftScale: 1 + .035 * lift.value, dockPressExpanded: true });
      touch.layoutPixelsPerScreenPixel = this._lensLayout.layoutWidth / box.width;
      this.setLensHeld(true);
      if (touch.latest) this.moveLens(touch, touch.latest.clientX);
    }).exec();
  },

  setLensHeld(held) {
    if (!this._lensLift.set(held)) return;
    if (held) this._lensReflection.activate();
    else this._lensReflection.release();
    this.requestLensFrame();
  },

  requestLensFrame() {
    this._lensRevision = (this._lensRevision || 0) + 1;
    if (this._visible) this.startLensFrames();
  },

  moveLens(start, clientX) {
    if (!Number.isFinite(clientX)) return;
    const frame = this.readLensFrame(this._lensLift.read());
    if (!this._lensDrag.move(start, clientX, frame, this._lensLayout)) return;
    start.dragged = true;
    this.requestLensFrame();
  },

  suppressDockTap() {
    return this._glassTouch?.lifted || clock() < (this._ignoreDockTapUntil || 0);
  },

  moveGlassPress(event) {
    const start = this._glassTouch;
    if (!start) return;
    const touch = event.touches.length === 1 && event.touches[0];
    if (!touch || touch.identifier !== start.identifier) return this.cancelGlassPress();
    if (start.lifted) return this.moveLens(start, touch.clientX);
    start.latest = touch;
    const dx = Math.abs(touch.clientX - start.clientX), dy = Math.abs(touch.clientY - start.clientY);
    if (dy > 12 || (dx > 12 && !start.awaitingHit)) this.cancelGlassPress();
  },

  releaseGlass(event) {
    const start = this._glassTouch;
    if (!start || event.touches.some(touch => touch.identifier === start.identifier)) return;
    if (start.dragged) {
      const last = event.changedTouches?.find(touch => touch.identifier === start.identifier);
      if (last) this.moveLens(start, last.clientX);
      this.settleLensDrag(false);
    }
    if (this.data.compact && (start.dragged || start.tab === this.data.selected)) {
      this.restoreScrollBaseline();
      this.setDockCompact(false);
    }
    this.clearGlassPress(start.tab >= 0 && !start.dragged ? Math.max(0, DOCK_PRESS_RISE_MS - (clock() - start.at)) : 0);
  },

  cancelGlassPress() {
    if (this._glassTouch) this._ignoreDockTapUntil = clock() + TAP_SUPPRESSION_MS;
    if (this._glassTouch?.dragged) this.settleLensDrag(true);
    this.clearGlassPress();
  },

  settleLensDrag(cancelled, targetIndex) {
    const from = this.readLensFrame(this._lensLift.read());
    const current = this.data.selected;
    const index = targetIndex ?? (cancelled ? current : nearestTab(from.position, this.data.items, this.data.publishSlot, current));
    clearTimeout(this._selectionTimer);
    this._selection = createTabSelection();
    this._lensTap.reset();
    const { position } = this._selection.read(index);
    const duration = this._lensDrag.settle(position, from);
    if (targetIndex !== undefined && this.data.probeMode === 'webgl2') this._lensReflection.activate(duration);
    patchState(this, { selected: index, indicatorAnimating: false, indicatorPosition: position, indicatorTo: position, indicatorMotionStyle: '' });
    this.requestLensFrame();
  },

  clearGlassPress(releaseDelay = 0) {
    if (this._glassTouch?.lifted) this._ignoreDockTapUntil = clock() + TAP_SUPPRESSION_MS;
    this._glassTouch = null;
    clearTimeout(this._dockPressTimer);
    patchState(this, { glassPress: '', glassPressedIndex: -1,
      dockLensExpanded: releaseDelay > 0 && this.data.dockLensExpanded, dockPressExpanded: releaseDelay > 0 });
    if (releaseDelay > 0) {
      this._dockPressTimer = setTimeout(() => {
        this.setLensHeld(false);
        patchState(this, { dockPressExpanded: false, dockLensExpanded: false });
      }, releaseDelay);
    } else this.setLensHeld(false);
  },
});
