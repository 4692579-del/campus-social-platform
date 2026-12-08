const { createSweepMotion } = require('./complete-sweep-motion');
const { createSweepScene } = require('./complete-sweep-scene');
const { createSweepWebGL } = require('./complete-sweep-webgl');
const { createSweep2D } = require('./complete-sweep-2d');

const TEXT_STYLE = ['color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing'];
const ELEMENTS = {
  logo: ['.ob-complete-wordmark', []],
  title: ['.ob-complete-title', TEXT_STYLE],
  subtitle: ['.ob-complete-subtitle', TEXT_STYLE],
};

function playCompleteSweep(page, api, morph, onVisible, onEnd) {
  let stopped = false;
  let frame;
  let node;
  let renderer;
  function stop() {
    if (stopped) return;
    stopped = true;
    if (frame !== undefined) node?.cancelAnimationFrame?.(frame);
    try { renderer?.dispose(); } catch (_) { /* The canvas may already have been detached. */ }
  }
  function finish() {
    if (stopped) return;
    stop();
    onEnd();
  }
  try {
    const query = typeof page.createSelectorQuery === 'function' ? page.createSelectorQuery() : api.createSelectorQuery().in(page);
    query.select('.ob-page').boundingClientRect();
    for (const [selector, computedStyle] of Object.values(ELEMENTS)) {
      if (computedStyle.length) query.select(selector).fields({ rect: true, size: true, computedStyle });
      else query.select(selector).boundingClientRect();
    }
    query.select('#ob-sweep-gl').fields({ node: true });
    query.select('#ob-sweep-2d').fields({ node: true });
    query.exec((result = []) => {
      if (stopped) return;
      const viewport = result[0];
      const keys = Object.keys(ELEMENTS);
      const rects = Object.fromEntries(keys.map((key, i) => [key, result[i + 1]]));
      const glCanvas = result[keys.length + 1]?.node;
      const fallback = result[keys.length + 2]?.node;
      if (!viewport?.width || !viewport.height || Object.values(rects).some(rect => !(rect?.width > 0 && rect.height > 0))) {
        finish();
        return;
      }
      let scene;
      let motion;
      let mode;
      try {
        scene = createSweepScene(api, viewport, rects, morph);
        motion = createSweepMotion(scene.width, scene.height, scene.source);
        if (glCanvas?.requestAnimationFrame) {
          try {
            renderer = createSweepWebGL(glCanvas, scene, motion);
            node = glCanvas;
            mode = 'webgl';
          } catch (_) { /* Run the same timeline on the 2D canvas. */ }
        }
        if (!renderer && fallback?.requestAnimationFrame) {
          renderer = createSweep2D(api, fallback, scene, motion);
          node = fallback;
          mode = '2d';
        }
      } catch (_) { /* The underlying page stays live if scene capture fails. */ }
      if (!renderer) {
        finish();
        return;
      }

      const start = Date.now();
      const tick = () => {
        if (stopped) return;
        frame = undefined;
        const state = motion.sample(Math.max(0, Date.now() - start));
        if (state.finished) {
          finish();
          return;
        }
        try {
          if (!renderer.draw(state)) {
            if (mode !== 'webgl' || !fallback?.requestAnimationFrame) {
              finish();
              return;
            }
            renderer.dispose();
            renderer = createSweep2D(api, fallback, scene, motion);
            node = fallback;
            mode = '2d';
            renderer.draw(state);
            onVisible(mode);
          }
          frame = node.requestAnimationFrame(tick);
        } catch (_) {
          finish();
        }
      };
      tick();
      if (!stopped) onVisible(mode);
    });
  } catch (_) {
    finish();
  }
  return stop;
}

module.exports = { playCompleteSweep };
