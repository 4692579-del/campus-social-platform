const { PALETTE_LAB, PALE_LAB, DEEP_LAB } = require('./complete-sweep-motion');
const { QUAD_VERTEX, SWEEP_FRAGMENT, DOT_VERTEX, DOT_FRAGMENT } = require('./complete-sweep-shader');

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const reason = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw new Error(reason || 'Sweep shader compilation failed');
}

function program(gl, vertex, fragment, uniformNames) {
  const handle = gl.createProgram();
  let vs;
  let fs;
  try {
    vs = compile(gl, gl.VERTEX_SHADER, vertex);
    fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(handle, vs);
    gl.attachShader(handle, fs);
    gl.bindAttribLocation(handle, 0, 'aPosition');
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
    const uniforms = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(handle, name)]));
    return { handle, uniforms };
  } catch (error) {
    gl.deleteProgram(handle);
    throw error;
  } finally {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
  }
}

function getContext(canvas) {
  const options = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false };
  for (const type of ['webgl2', 'webgl']) {
    try {
      const gl = canvas.getContext(type, options);
      if (gl?.createShader) return gl;
    } catch (_) { /* Some Mini Program engines only expose WebGL 1. */ }
  }
  throw new Error('Sweep WebGL context unavailable');
}

function createSweepWebGL(canvas, scene, motion) {
  canvas.width = scene.canvas.width;
  canvas.height = scene.canvas.height;
  const gl = getContext(canvas);
  const pixelScale = canvas.width / motion.w;
  const texture = gl.createTexture();
  const programs = [];
  const quad = gl.createBuffer();
  const points = gl.createBuffer();
  const dispose = () => {
    if (!gl.isContextLost?.()) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.deleteTexture(texture);
      for (const item of programs) gl.deleteProgram(item.handle);
      gl.deleteBuffer(quad);
      gl.deleteBuffer(points);
    }
  };

  function uploadScene() {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scene.canvas);
      if (gl.getError() === gl.NO_ERROR) return;
    } catch (_) {
      gl.getError();
    }
    // Some Mini Program engines cannot share canvas handles across contexts.
    const { data } = scene.ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }

  function useBuffer(buffer, size) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0);
  }

  try {
    const screen = program(gl, QUAD_VERTEX, SWEEP_FRAGMENT, [
      'uPage', 'uTexel', 'uSize', 'uOrigin', 'uStartRadius',
      'uSpan', 'uScale', 'uPull', 'uFront', 'uLight', 'uPalette[0]', 'uPale', 'uDeep', 'uLumps[0]',
    ]);
    programs.push(screen);
    const dots = program(gl, DOT_VERTEX, DOT_FRAGMENT, ['uSize', 'uPixelScale']);
    programs.push(dots);
    useBuffer(quad, 2);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.activeTexture(gl.TEXTURE0);
    uploadScene();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(screen.handle);
    const u = screen.uniforms;
    gl.uniform1i(u.uPage, 0);
    gl.uniform2f(u.uTexel, 1 / canvas.width, 1 / canvas.height);
    gl.uniform2f(u.uSize, motion.w, motion.h);
    gl.uniform2f(u.uOrigin, motion.x, motion.y);
    gl.uniform1f(u.uStartRadius, motion.startRadius);
    gl.uniform1f(u.uSpan, motion.span);
    gl.uniform1f(u.uScale, motion.scale);
    gl.uniform3fv(u['uPalette[0]'], PALETTE_LAB);
    gl.uniform3fv(u.uPale, PALE_LAB);
    gl.uniform3fv(u.uDeep, DEEP_LAB);
    gl.useProgram(dots.handle);
    gl.uniform2f(dots.uniforms.uSize, motion.w, motion.h);
    gl.uniform1f(dots.uniforms.uPixelScale, pixelScale);
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost?.()) throw new Error('Sweep WebGL setup failed');

    function draw(f) {
      if (gl.isContextLost?.()) return false;
      gl.disable(gl.BLEND);
      gl.useProgram(screen.handle);
      useBuffer(quad, 2);
      gl.uniform1f(u.uPull, f.gather);
      gl.uniform4f(u.uFront, f.time, f.radius, f.swell, f.energy);
      gl.uniform3f(u.uLight, f.glow, f.rim, f.clearRadius);
      gl.uniform3fv(u['uLumps[0]'], motion.lumps);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (f.count > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(dots.handle);
        useBuffer(points, 3);
        gl.bufferData(gl.ARRAY_BUFFER, motion.dots, gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.POINTS, 0, f.count);
      }
      return true;
    }
    return { draw, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

module.exports = { createSweepWebGL };
