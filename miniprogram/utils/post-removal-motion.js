const users = require('../services/user');
const { cardPixels } = require('./post-removal-pixels');
const { SWEEP_MS, GRAIN_LIFE_MS, UPWARD_ROOM, createSandFrame, paintSand } = require('./post-removal-sand');

const REFLOW_DURATION = 480;
const PREPARE_TIMEOUT = 6000;
const START_TIMEOUT = 1200;
const ANIMATION_GRACE = 50;

function removalOwner(page) {
  return page.followSessionKey?.() ?? `${page.data.user?._id || ''}:${users.getSessionVersion()}`;
}

function ownsRemoval(page, motion) {
  return page._postRemoval === motion && page.currentView(motion.view) &&
    page.postRemovalTarget(motion.id) === motion.target && removalOwner(page) === motion.owner;
}

function clearRemoval(page) {
  const motion = page._postRemoval;
  if (!motion) return;
  page._postRemoval = null;
  clearTimeout(motion.timer);
  if (motion.frame !== undefined) motion.canvas?.cancelAnimationFrame?.(motion.frame);
  motion.resolveReady?.(false);
  motion.resolveStarted?.(false);
  if (page._unloaded) return;
  if (motion.confirmed) motion.remove();
  page.setData({ postRemoval: null });
  if (motion.feedUpdated && page.currentView(motion.view) && motion.owner === removalOwner(page)) page.restorePostRemovalFeed(motion);
}

function removalArea(page, rect) {
  const viewportHeight = page._chromeViewportHeight || page._profileViewportHeight || 900;
  if (!rect?.width || !rect.height || rect.bottom <= 0 || rect.top >= viewportHeight) return null;
  const top = Math.max(0, -rect.top);
  const height = Math.min(rect.height - top, viewportHeight - rect.top - top);
  const canvasTop = Math.max(-rect.top, top - UPWARD_ROOM);
  return { width: rect.width, top, height, offset: top - canvasTop, canvasTop,
    canvasHeight: Math.ceil(height + top - canvasTop + 3) };
}

function prepareSweep(canvas, pixels, area) {
  if (!pixels?.surface || typeof canvas?.requestAnimationFrame !== 'function') return;
  const ratio = Math.min(wx.getWindowInfo?.().pixelRatio || 1, 2);
  canvas.width = Math.ceil(area.width * ratio);
  canvas.height = Math.ceil(area.canvasHeight * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const frame = createSandFrame(ctx, canvas, pixels, area);
  paintSand(frame, 0);
  return frame;
}

async function captureSweep(page, card, rect, area, current) {
  const surface = new Promise(resolve => {
    const query = page.createSelectorQuery();
    query.select('#post-removal-canvas').fields({ node: true });
    query.exec(result => resolve(result?.[0]?.node));
  });
  const [canvas, firstCapture] = await Promise.all([surface, cardPixels(card, rect, area, current)]);
  if (!canvas || !current()) return;
  const pixels = firstCapture || await cardPixels(card, rect, area, current);
  if (!current()) return;
  const sand = prepareSweep(canvas, pixels, area);
  if (sand) return { canvas, sand };
}

function animationFinished(page, motion) {
  if (page._postRemoval !== motion) return;
  if (motion.confirmed) {
    page.finishPostRemoval();
    return;
  }
  clearTimeout(motion.timer);
  if (motion.frame !== undefined) motion.canvas?.cancelAnimationFrame?.(motion.frame);
  motion.frame = undefined;
  motion.canvas = null;
  motion.sand = null;
  motion.phase = 'pending';
  page.setData({ 'postRemoval.phase': 'pending' });
}

function runSweep(page, motion, resolve) {
  const { sand, canvas } = motion;
  const duration = SWEEP_MS + GRAIN_LIFE_MS;
  motion.phase = 'scatter';
  const settleStart = started => {
    if (!motion.resolveStarted) return;
    clearTimeout(motion.timer);
    motion.resolveStarted = null;
    resolve(started);
  };
  motion.resolveStarted = settleStart;
  motion.timer = setTimeout(() => settleStart(false), START_TIMEOUT);
  const finish = () => {
    if (page._postRemoval !== motion) return;
    if (motion.phase !== 'scatter') { animationFinished(page, motion); return; }
    page.advancePostRemoval(motion);
    motion.timer = setTimeout(() => animationFinished(page, motion), REFLOW_DURATION + ANIMATION_GRACE);
  };
  page.setData({ 'postRemoval.phase': 'scatter' }, () => {
    if (page._postRemoval !== motion || !motion.resolveStarted) return;
    motion.startedAt = Date.now();
    const failed = () => {
      if (motion.resolveStarted) settleStart(false);
      else finish();
    };
    const requestFrame = () => {
      try { motion.frame = canvas.requestAnimationFrame(tick); } catch (_) { failed(); }
    };
    const tick = () => {
      motion.frame = undefined;
      if (page._postRemoval !== motion || !motion.canvas) return;
      const elapsed = Date.now() - motion.startedAt;
      if (elapsed >= duration && motion.phase === 'reflow') { animationFinished(page, motion); return; }
      try { paintSand(sand, elapsed); }
      catch (_) { failed(); return; }
      if (motion.resolveStarted && sand.flying.length) {
        settleStart(true);
        motion.timer = setTimeout(finish, Math.max(0, duration - elapsed) + ANIMATION_GRACE);
      }
      if (sand.released === sand.tiles.length) page.advancePostRemoval(motion);
      requestFrame();
    };
    requestFrame();
  });
}

module.exports = {
  prepareDeletedPost(id) {
    const target = this.postRemovalTarget(id);
    if (!target || this._postRemoval || this.data.pullRefreshing || this.data.profileRefreshing || this.data.menuOpen || this.data.commentPostId ||
        this.data.authorMenu || this.data.postPopover ||
        this.interactionBlocked() ||
        typeof this.createSelectorQuery !== 'function') return;
    const motion = this._postRemoval = { id, target, phase: 'prepare', view: this._viewVersion || 0, owner: removalOwner(this) };
    motion.ready = new Promise(resolve => {
      motion.resolveReady = result => {
        clearTimeout(motion.timer);
        motion.resolveReady = null;
        resolve(result);
      };
    });
    const current = () => Boolean(motion.resolveReady && ownsRemoval(this, motion));
    const ready = rect => {
      if (!current()) return;
      const area = removalArea(this, rect);
      const card = this.selectComponent?.('#' + target + '-post-' + id);
      if (!area || !card) { motion.resolveReady(false); return; }
      this.setData({ postRemoval: {
        id, target, phase: 'prepare', height: rect.height, canvasTop: area.canvasTop, canvasHeight: area.canvasHeight,
        reflowDuration: REFLOW_DURATION,
      } }, () => {
        if (!current()) return;
        captureSweep(this, card, rect, area, current).then(prepared => {
          if (!current()) return;
          if (prepared) Object.assign(motion, prepared);
          motion.resolveReady(Boolean(prepared));
        }, () => {
          if (current()) motion.resolveReady(false);
        });
      });
    };
    motion.timer = setTimeout(() => motion.resolveReady?.(false), PREPARE_TIMEOUT);
    try {
      this.createSelectorQuery().select('#' + target + '-row-' + id).boundingClientRect(ready).exec();
    } catch (_) {
      motion.resolveReady?.(false);
    }
    return motion;
  },
  async animateDeletedPost(motion, remove) {
    const prepared = await motion.ready;
    if (!ownsRemoval(this, motion)) return false;
    if (!prepared) throw new Error('删除动效未准备好，请重试');
    motion.remove = remove;
    const started = await new Promise(resolve => runSweep(this, motion, resolve));
    if (!ownsRemoval(this, motion)) return false;
    if (!started) throw new Error('删除动效未能播放，请重试');
    return started;
  },
  confirmPostRemoval(motion) {
    if (this._postRemoval !== motion || !motion.remove || motion.owner !== removalOwner(this)) return false;
    motion.confirmed = true;
    if (motion.phase === 'pending') this.finishPostRemoval();
    return true;
  },
  advancePostRemoval(motion) {
    if (this._postRemoval !== motion || motion.phase !== 'scatter') return;
    motion.phase = 'reflow';
    this.setData({ 'postRemoval.phase': 'reflow' });
  },
  finishPostRemoval() { clearRemoval(this); },
};
