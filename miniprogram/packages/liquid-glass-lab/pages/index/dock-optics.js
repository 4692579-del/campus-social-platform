const { foldShape } = require('./liquid-glass-shader');
const { defaults } = require('./glass-controls');

const IDLE_ICON_BEVEL_PCT = 13;

function lensOptics(width, height, scene) {
  const rect = scene.geometry;
  const settings = scene.glassSettings || defaults;
  const sx = width / scene.canvasWidth, sy = height / scene.canvasHeight;
  const shapeX = rect.scaleX ?? 1, shapeY = rect.scaleY ?? 1;
  const shaderRectPx = [
    (rect.x + scene.padX) * sx, height - (rect.y + scene.padY) * sy,
    rect.width * sx / 2, rect.height * sy / 2,
  ].map(Math.fround);
  const dockHeight = scene.layoutHeight * sy;
  const transition = Math.min(1, Math.max(0, (shapeY - 1) / .20));
  const power = transition * transition * (3 - 2 * transition);
  const lift = Math.min(1, Math.max(0, scene.lift ?? 0));
  const liftOptics = lift * lift * (3 - 2 * lift);
  const edgeBevel = Math.max(dockHeight * (settings.liftedBevel ?? defaults.liftedBevel) / 100, 1);
  const edgeRise = Math.max(settings.edgeRise ?? defaults.edgeRise, .2);
  const edgeFall = Math.max(settings.edgeCurve ?? defaults.edgeCurve, 1);
  const peakT = edgeRise / (edgeRise + edgeFall);
  const peakValue = (peakT ** edgeRise) * ((1 - peakT) ** edgeFall);
  const edgeDist = dockHeight * (settings.edgeRefraction ?? defaults.edgeRefraction) / 100;
  const edge = {
    bevel: edgeBevel,
    dist: edgeDist,
    scale: edgeDist / Math.max(peakValue, 1e-5),
    rise: edgeRise,
    fall: edgeFall,
    sideRatio: settings.sideEdgeRatio ?? defaults.sideEdgeRatio,
  };
  const p = {
    radius: shaderRectPx[3] / shapeY,
    bevel: edgeBevel,
    dist: 0,
    fold: edgeFall,
    bend: 3,
  };
  return { sx, sy, shapeX, shapeY, shaderRectPx, power, liftOptics, edge, p, shape: foldShape(p) };
}

module.exports = { lensOptics, IDLE_ICON_BEVEL_PCT };
