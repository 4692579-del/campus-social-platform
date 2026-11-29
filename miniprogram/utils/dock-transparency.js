const { DEFAULT_BLUR, blurStyle, readBlur, transparencyForBlur } = require('./dock-blur');

const DEFAULT_TRANSPARENCY = transparencyForBlur(DEFAULT_BLUR);
// Preserve the material already assigned to each transparency value.
const OPTICS_REFERENCE_TRANSPARENCY = 53;
function normalizeTransparency(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : DEFAULT_TRANSPARENCY;
}

function glassStyle(transparency) {
  const value = normalizeTransparency(transparency);
  const materialOffset = (DEFAULT_TRANSPARENCY - Math.min(80, Math.max(20, value))) / 100;
  const materialFallback = .95 + (materialOffset > 0 ? materialOffset / 6 : materialOffset);
  const fill = 1 - value / 100;
  const clearProgress = Math.max(0, (value - OPTICS_REFERENCE_TRANSPARENCY) / (100 - OPTICS_REFERENCE_TRANSPARENCY));
  const fallback = value <= OPTICS_REFERENCE_TRANSPARENCY
    ? 1 - 0.1 * value / OPTICS_REFERENCE_TRANSPARENCY
    : 0.9 * (1 - clearProgress);
  const strength = 1 - clearProgress;
  const blur = (1.5 * (100 - value) / (100 - OPTICS_REFERENCE_TRANSPARENCY)).toFixed(3);
  const contrast = (1 + 0.02 * strength).toFixed(4);
  const surfaceSaturation = (100 + 40 * strength).toFixed(2);
  const lensSaturation = (100 + 45 * strength).toFixed(2);
  return [
    `--dock-material-opacity:${(.60 + materialOffset).toFixed(3)};`,
    `--dock-material-fallback-opacity:${materialFallback.toFixed(3)};`,
    `--dock-glass-fill:${fill.toFixed(3)};`,
    `--dock-glass-fallback:${fallback.toFixed(3)};`,
    `--dock-glass-strength:${strength.toFixed(3)};`,
    `--dock-surface-filter:blur(${blur}px) saturate(${surfaceSaturation}%) contrast(${contrast});`,
    `--dock-lens-filter:blur(${blur}px) saturate(${lensSaturation}%) contrast(${contrast});`,
    `--dock-optics-display:${value === 100 ? 'none' : 'block'};`,
  ].join(' ');
}

function glassMaterialStyle(blur) {
  return `${glassStyle(transparencyForBlur(blur))} ${blurStyle(blur)}`;
}

function readGlassMaterial(api) {
  return glassMaterialStyle(readBlur(api));
}

module.exports = { DEFAULT_TRANSPARENCY, glassStyle, glassMaterialStyle, readGlassMaterial };
