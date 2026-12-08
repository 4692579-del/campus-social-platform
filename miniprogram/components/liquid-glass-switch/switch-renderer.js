const { createWebglHost } = require('../../utils/liquid-glass-lens');
const { TRACK, MARGIN, UNIT, TOKENS } = require('./switch-settings');
const { QUAD, VERTEX, FRAGMENT, UNIFORMS, SHADER_DPR_REF } = require('./switch-shader');

// Canvas2D track and GL uniforms follow Liquid Glass UI controls/glass/draw.ts and runtime.ts (MIT).
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function roundRect(ctx, x, y, width, height) {
  const radius = height / 2;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, radius);
  } else {
    ctx.arc(x + width - radius, y + radius, radius, -Math.PI / 2, Math.PI / 2);
    ctx.arc(x + radius, y + radius, radius, Math.PI / 2, Math.PI * 1.5);
    ctx.closePath();
  }
}

function drawTrack(ctx, dpr, opacity, accent, width, height) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const x = MARGIN.x * UNIT;
  const y = (MARGIN.top + TRACK.h / 2) * UNIT;
  const w = TRACK.w * UNIT;
  const h = TRACK.h * UNIT;
  const fillEnd = (MARGIN.x + TRACK.w) * UNIT;
  const end = Math.max(x + h, fillEnd);
  roundRect(ctx, x, y - h / 2, w, h);
  ctx.fillStyle = TOKENS.track;
  ctx.fill();
  if (fillEnd <= x || opacity <= 0) return;
  ctx.save();
  ctx.globalAlpha = opacity;
  roundRect(ctx, x, y - h / 2, end - x, h);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();
}

function createProgram(gl) {
  const program = gl.createProgram();
  const shaders = [];
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'aPos');
    gl.bindAttribLocation(program, 1, 'aUv');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

function makeTexture(gl, slot, mipmapped) {
  const texture = gl.createTexture();
  gl.activeTexture(slot);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  return texture;
}

function createTrackUpload(gl, api) {
  const canvas = api.createOffscreenCanvas({ type: '2d', width: 2, height: 2 });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Liquid Glass Switch requires a 2D track canvas');
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  let direct = true;
  let pixels;
  let key;

  return function uploadTrack(width, height, scene) {
    const nextKey = `${width}|${height}|${scene.dpr}|${scene.accent}|${scene.frame.fillOpacity}`;
    if (key === nextKey) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    drawTrack(ctx, scene.dpr, scene.frame.fillOpacity, scene.accent, width, height);
    if (direct) {
      try {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        direct = gl.getError() === gl.NO_ERROR;
      } catch (_) {
        gl.getError();
        direct = false;
      }
    }
    if (!direct) {
      // Some WeChat builds only accept typed pixel uploads between different canvas types.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      const { data } = ctx.getImageData(0, 0, width, height);
      if (pixels?.length !== data.length) pixels = new Uint8Array(data.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) {
        const start = y * row;
        let out = (height - y - 1) * row;
        for (let at = start; at < start + row; at += 4) {
          const alpha = data[at + 3];
          pixels[out++] = Math.round(data[at] * alpha / 255);
          pixels[out++] = Math.round(data[at + 1] * alpha / 255);
          pixels[out++] = Math.round(data[at + 2] * alpha / 255);
          pixels[out++] = alpha;
        }
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Liquid Glass Switch track texture upload failed');
    key = nextKey;
  };
}

const SURFACE = hexToRgb(TOKENS.surface);

function writeUniforms(block, offsets, width, height, scene) {
  const { lens, light, lightDir, lightMix } = scene.frame;
  const unit = UNIT * scene.dpr;
  const values = {
    uSize: [width, height],
    uUnit: unit,
    uDevicePx: 1 / unit,
    uBlurShift: Math.log2(Math.max(unit / SHADER_DPR_REF, 1e-3)),
    uCenter: [lens.x, lens.y],
    uHalf: [Math.max(lens.hx, 0.5), Math.max(lens.hy, 0.5)],
    uRadius: Math.max(0, Math.min(lens.radius, Math.min(lens.hx, lens.hy) - 0.5)),
    uBevel: Math.max(lens.bevel, 1),
    uRefract: lens.refract,
    uMag: lens.mag,
    uDisp: lens.disp,
    uBlurC: lens.blurCenter,
    uBlurE: lens.blurEdge,
    uFrost: lens.frost,
    uRim: lens.rim,
    uCaustic: lens.caustic,
    uInner: lens.inner,
    uTopRefl: lens.topRefl,
    uShOp: lens.shadowOpacity,
    uShSoft: lens.shadowSoftness,
    uShOff: lens.shadowOffset,
    uStretch: [lens.stretchX, lens.stretchY],
    uShift: [lens.shiftX, 0],
    uFrostCenter: hexToRgb(lens.frostCenter),
    uFrostEdge: hexToRgb(lens.frostEdge),
    uSurface: SURFACE,
    uLensOn: 1,
    uLightDir: lightDir,
    uLightMix: lightMix,
    uLight: light,
    uFgHide: 0,
  };
  UNIFORMS.forEach((name, index) => {
    const value = values[name];
    if (typeof value === 'number') block[offsets[index]] = value;
    else block.set(value, offsets[index]);
  });
}

function createLens(gl, api) {
  const uploadTrack = createTrackUpload(gl, api);
  const program = createProgram(gl);
  let quad, lensBuffer, track, foreground, offsets, block;
  const report = { status: '待绘制', draws: 0 };
  const dispose = () => {
    if (quad) gl.deleteBuffer(quad);
    if (lensBuffer) gl.deleteBuffer(lensBuffer);
    if (track) gl.deleteTexture(track);
    if (foreground) gl.deleteTexture(foreground);
    gl.deleteProgram(program);
  };
  try {
    gl.useProgram(program);
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    const index = gl.getUniformBlockIndex(program, 'Lens');
    gl.uniformBlockBinding(program, index, 0);
    const indices = gl.getUniformIndices(program, UNIFORMS);
    offsets = Array.from(gl.getActiveUniforms(program, indices, gl.UNIFORM_OFFSET), offset => offset / 4);
    block = new Float32Array(gl.getActiveUniformBlockParameter(program, index, gl.UNIFORM_BLOCK_DATA_SIZE) / 4);
    lensBuffer = gl.createBuffer();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, lensBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER, block.byteLength, gl.DYNAMIC_DRAW);
    gl.uniform1i(gl.getUniformLocation(program, 'uBack'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'uFront'), 1);
    gl.disable(gl.DEPTH_TEST);

    track = makeTexture(gl, gl.TEXTURE0, true);
    foreground = makeTexture(gl, gl.TEXTURE1, false);
    // Switch.tsx leaves the foreground canvas empty.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Liquid Glass Switch WebGL2 setup failed');
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    draw(width, height, scene) {
      gl.enable(gl.DITHER);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, track);
      uploadTrack(width, height, scene);
      writeUniforms(block, offsets, width, height, scene);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, block);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (gl.getError() !== gl.NO_ERROR) return false;
      report.status = '已绘制';
      report.draws++;
      return true;
    },
    report: () => report,
    dispose,
  };
}

function createSwitchWebgl(node, api) {
  return createWebglHost(node, {
    createLens: gl => createLens(gl, api),
    isValidArgs: scene => !!scene?.frame,
    buildKey: scene => JSON.stringify(scene),
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene),
  });
}

module.exports = { createSwitchWebgl };
