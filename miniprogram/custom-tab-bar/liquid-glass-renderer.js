const { makeProgram, checkError, createWebglHost } = require('../utils/liquid-glass-lens');
const { setLensUniforms } = require('../utils/motion/lens-optics');
const { DOCK_FRAG } = require('./dock-optics');
const { buildDockTexture } = require('./dock-texture');

function createLens(gl) {
  const report = { status: '正在初始化', stage: '编译与链接', programs: {}, draws: 0, textureUploads: 0 };
  let lens, textures, vao, textureKey;
  try {
    lens = makeProgram(gl, DOCK_FRAG, report.programs.lens = {});
    report.stage = '分配资源';
    textures = ['idle', 'active', 'outline'].map(() => gl.createTexture());
    vao = gl.createVertexArray();
    if (textures.some(texture => !texture) || !vao) throw new Error('纹理或 VAO 创建失败');
    report.status = '待绘制';
  } catch (error) {
    report.status = '失败';
    report.reason = error.message || String(error);
  }

  function draw(width, height, refract, scene) {
    if (!textures || textures.some(texture => !texture) || !vao || !lens) return false;
    try {
      report.stage = '上传纹理';
      const key = [width, height, scene.canvasWidth, scene.canvasHeight, scene.layoutWidth, scene.layoutHeight, scene.rpx, scene.metricKey].join(':');
      if (textureKey !== key) {
        textures.forEach((texture, index) => {
          gl.activeTexture(gl.TEXTURE0 + index);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          const pixels = buildDockTexture(scene.atlas, width, height, scene, ['idle', 'active', 'outline'][index]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          checkError(gl);
          report.textureUploads++;
        });
        textureKey = key;
        report.cachedIcons = scene.items.length * 2 + 1;
      }
      textures.forEach((texture, index) => {
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      });
      report.stage = '绘制';
      gl.bindVertexArray(vao);
      drawPass(width, height, scene);
      checkError(gl);
      gl.bindVertexArray(null);
      report.draws++;
      report.mode = refract ? 'lens' : 'reference';
      report.status = refract ? '动态绘制通过' : '原纹理绘制通过';
      report.reason = '';
      report.coverage = refract ? 'capsule-sdf' : 'idle-reference';
      return true;
    } catch (error) {
      gl.bindVertexArray(null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      report.status = '失败';
      report.reason = error.message || String(error);
      return false;
    }
  }

  function drawPass(width, height, scene) {
    gl.useProgram(lens.program);
    const u = lens.uniforms;
    gl.uniform1i(u.uBg, 0);
    gl.uniform1i(u.uActive, 1);
    gl.uniform1i(u.uOutline, 2);
    const glow = scene.frame.glow;
    gl.uniform1f(u.uSlots, scene.items.length + Number(!scene.metricKey));
    gl.uniform4f(u.uGlow, glow ? glow[0] : 0, glow ? glow[1] : 0, glow ? glow[2] : 0, glow ? glow[3] : 0);
    gl.uniform1f(u.uDiameter, Math.min(160, 1.5 * scene.layoutHeight) * (glow ? glow[4] : 1));
    setLensUniforms(gl, u, width, height, scene);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  return {
    draw,
    report: () => ({ ...report }),
    dispose() {
      if (vao) gl.deleteVertexArray(vao);
      for (const texture of textures || []) if (texture) gl.deleteTexture(texture);
      if (lens) gl.deleteProgram(lens.program);
    },
  };
}

function createDockWebgl(node) {
  return createWebglHost(node, {
    createLens,
    isValidArgs: (mode, scene) => !!scene?.atlas,
    buildKey: (mode, scene) => JSON.stringify([mode, scene.layoutWidth, scene.layoutHeight,
      scene.canvasWidth, scene.canvasHeight, scene.rpx, scene.metricKey, scene.frame.lens, scene.frame.glow]),
    invokeDraw: (lens, width, height, mode, scene) => lens.draw(width, height, mode === 'lens', scene),
  });
}

module.exports = { createDockWebgl };
