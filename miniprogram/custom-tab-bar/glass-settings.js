const { DEFAULT_BLUR, clampBlur, transparencyForBlur } = require('../utils/dock-blur');

// Validated formal Liquid Glass dock optical and material parameters.
const GLASS_DEFAULTS = Object.freeze({
  iconZoom: 1,
  iconBevel: 29,
  iconThickness: 21,
  iconDomeHeight: 30,
  iconIor: 1.55,
  iconCurve: 3,
  iconDispersion: 0.2,
  iconRimBlur: 1.8,
  liftedBevel: 43,
  edgeRefraction: 8.2,
  edgeRise: 0.92,
  edgeCurve: 2,
  sideEdgeRatio: 0.65,
  edgeDispersion: 1.2,
  edgeFeather: 3.6,
  edgeOutlineKeep: 58,
  reflection: 100,
  bevelGlow: 100,
  domeClarity: 80,
  reflectionBlur: 1.4,
  topHighlight: 94,
  bottomHighlight: 88,
  topHighlightOffset: 1.4,
  bottomHighlightOffset: 1.4,
  straightHighlight: 42,
  dropShadow: 100,
  edgeWidth: 0.65,
  edgeStrength: 100,
  sideEdgeStrength: 100,
  shadowStrength: 65,
  shadowBlur: 1,
  shadowOffset: 1,
  shadowSpread: 1,
  idleOpacity: 16,
  transitionOpacity: 7.5,
  glassOpacity: 0,
  tintRed: 104,
  tintGreen: 112,
  tintBlue: 126,
  backdropBlur: 8,
  backdropOpacity: 60,
  backdropSaturation: 100,
});

function settingsForBlur(blur) {
  const clamped = clampBlur(blur);
  return {
    ...GLASS_DEFAULTS,
    backdropBlur: Math.round(clamped * 10) / 10,
    backdropOpacity: Math.round(
      GLASS_DEFAULTS.backdropOpacity + transparencyForBlur(DEFAULT_BLUR) - transparencyForBlur(clamped)
    ),
  };
}

function backdropStyle(settings = GLASS_DEFAULTS) {
  return `--lab-backdrop-opacity:${settings.backdropOpacity / 100}; --lab-backdrop-blur:${settings.backdropBlur}px; --lab-backdrop-saturation:${settings.backdropSaturation}%;`;
}

module.exports = { GLASS_DEFAULTS, defaults: GLASS_DEFAULTS, settingsForBlur, backdropStyle };
