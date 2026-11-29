const STORAGE_KEY = 'dockBlur';
const MIN_BLUR = 3;
const MAX_BLUR = 13;
const DEFAULT_BLUR = 8;
const listeners = new Set();

function clampBlur(value) {
  if (!Number.isFinite(value)) return DEFAULT_BLUR;
  return Math.min(MAX_BLUR, Math.max(MIN_BLUR, value));
}

function transparencyForBlur(value) {
  return 70 - 4 * (clampBlur(value) - MIN_BLUR);
}

function blurStyle(value) {
  return `--dock-material-blur:${Number(clampBlur(value).toFixed(3))}px;`;
}

function readBlur(api) {
  try {
    const blur = api.getStorageSync(STORAGE_KEY);
    if (Number.isFinite(blur)) return clampBlur(blur);
    const transparency = api.getStorageSync('dockTransparency');
    if (Number.isFinite(transparency)) return clampBlur(MIN_BLUR + (70 - transparency) / 4);
    return DEFAULT_BLUR;
  }
  catch (error) { return DEFAULT_BLUR; }
}

function saveBlur(api, value) {
  const blur = clampBlur(value);
  api.setStorageSync(STORAGE_KEY, blur);
  for (const listener of listeners) listener(blur);
}

function observeBlur(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

module.exports = { MIN_BLUR, MAX_BLUR, DEFAULT_BLUR, clampBlur, transparencyForBlur, blurStyle, readBlur, saveBlur, observeBlur };
