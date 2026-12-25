const { createWebglHost, makeProgram, checkError } = require('../../utils/liquid-glass-lens');
const { MARGIN, TRACK, TOKENS } = require('./switch-settings');
const { FRAGMENT } = require('./switch-shader');

function createLens(gl) {
  const report = { status: '待绘制', draws: 0 };
  const { program, uniforms: u } = makeProgram(gl, FRAGMENT, report);
  return {
    report: () => report,
    draw(width, height, { frame, accent }) {
      const { lens, well } = frame;
      const hex = /^#[0-9a-f]{6}$/i.test(accent) ? accent : TOKENS.accent;
      const rgb = parseInt(hex.slice(1), 16);
      gl.useProgram(program);
      gl.uniform4f(u.uCanvas, width, height, MARGIN.x, MARGIN.top);
      gl.uniform4f(u.uLens, lens.x, TRACK.h / 2, lens.w, lens.h);
      gl.uniform4f(u.uFlex, lens.scaleX, lens.scaleY, lens.expansion, lens.lift);
      gl.uniform4f(u.uTrack, (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, well);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      checkError(gl);
      report.draws++;
      report.status = '成功';
      return true;
    },
    dispose() { gl.deleteProgram(program); },
  };
}

function createSwitchWebgl(node) {
  return createWebglHost(node, {
    createLens,
    isValidArgs: scene => !!scene?.frame,
    buildKey: scene => JSON.stringify(scene),
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene),
  });
}

module.exports = { createSwitchWebgl };
