const { MESH_VERTEX, MESH, FIELD, DOT, updateLobes, lobes, angles } = require('./field');

const MIST_SPEED = .8;

const TINTS = {
  help: [[236, 173, 145], [255, 255, 255]],
  lost: [[161, 193, 218], [249, 253, 255]],
  events: [[178, 164, 216], [251, 249, 255]],
  partners: [[155, 180, 229], [249, 251, 255]],
  connection: [[224, 158, 187], [255, 249, 252]],
};

function program(gl, vertex, fragment, version2) {
  const shaders = [];
  const handle = gl.createProgram();
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      const modern = type === gl.VERTEX_SHADER
        ? source.replace(/attribute /g, 'in ').replace(/varying /g, 'out ')
        : source.replace(/varying /g, 'in ').replace('precision highp float;', 'precision highp float;\nout vec4 color;').replace('gl_FragColor', 'color');
      gl.shaderSource(shader, version2 ? '#version 300 es\n' + modern : source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(handle, shader);
    }
    gl.bindAttribLocation(handle, 0, 'aPosition');
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
    const uniforms = Object.fromEntries(['uSize', 'uRadius', 'uTime', 'uLow', 'uHigh', 'uPixelScale', 'uLobes[0]', 'uAngles[0]'].map(name => [name, gl.getUniformLocation(handle, name)]));
    return { handle, ...uniforms };
  } catch (error) {
    gl.deleteProgram(handle);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

function grid(width, height) {
  const columns = Math.ceil(width / 5.5), rows = Math.ceil(height / 5);
  const vertices = new Float32Array((columns + 1) * (rows + 2) * 2);
  let offset = 0;
  for (let row = 0; row <= rows + 1; row++) {
    for (let column = 0; column <= columns; column++) {
      vertices[offset++] = (column + (row % 2) * .5) / columns;
      vertices[offset++] = (row - 1) / rows;
    }
  }
  return vertices;
}

function meshGrid(width, height) {
  // Sample the smooth vector field at mesh vertices, keeping Perlin out of the pixel shader.
  const columns = Math.max(24, Math.ceil(width / 12)), rows = Math.max(12, Math.ceil(height / 8));
  const stride = columns + 1;
  const vertices = new Float32Array(stride * (rows + 1) * 2);
  const indices = new Uint16Array(columns * rows * 6);
  let offset = 0;
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= columns; x++) {
      const i = y * stride + x;
      vertices[i * 2] = x * 2 / columns - 1;
      vertices[i * 2 + 1] = y * 2 / rows - 1;
      if (x === columns || y === rows) continue;
      indices.set([i, i + 1, i + stride, i + stride, i + 1, i + stride + 1], offset);
      offset += 6;
    }
  }
  return { vertices, indices };
}

function createRenderer(node, width, height, scale) {
  // The view can be composited on return before the next animation callback.
  const options = { alpha: true, premultipliedAlpha: true, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: true };
  node.width = Math.round(width * scale);
  node.height = Math.round(height * scale);
  const contextNames = ['webgl', 'webgl2'];
  let gl, version2;
  for (const name of contextNames) {
    try { gl = node.getContext(name, options); } catch (_) { continue; }
    if (gl?.createShader) { version2 = name === 'webgl2'; break; }
  }
  if (!gl?.createShader) throw new Error('Campus card WebGL context unavailable');

  const programs = [], buffers = [];
  const dispose = releaseContext => {
    if (gl.isContextLost?.()) return;
    for (const item of programs) gl.deleteProgram(item.handle);
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    if (releaseContext) gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  const upload = (data, target = gl.ARRAY_BUFFER) => {
    const buffer = gl.createBuffer();
    buffers.push(buffer);
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return buffer;
  };
  const bind = (stage, buffer) => {
    gl.useProgram(stage.handle);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  };

  try {
    const mesh = program(gl, MESH_VERTEX, MESH, version2);
    programs.push(mesh);
    const field = program(gl, FIELD, DOT, version2);
    programs.push(field);
    const vertices = grid(width, height);
    const surface = meshGrid(width, height);
    const meshBuffer = upload(surface.vertices);
    upload(surface.indices, gl.ELEMENT_ARRAY_BUFFER);
    const pointBuffer = upload(vertices);
    gl.viewport(0, 0, node.width, node.height);
    gl.enableVertexAttribArray(0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    for (const stage of programs) {
      gl.useProgram(stage.handle);
      gl.uniform2f(stage.uSize, node.width, node.height);
      gl.uniform1f(stage.uRadius, node.height / 6);
    }
    gl.uniform1f(field.uPixelScale, scale);

    return {
      setTheme(theme) {
        const [low, high] = TINTS[theme];
        gl.useProgram(mesh.handle);
        gl.uniform3f(mesh.uLow, low[0] / 255, low[1] / 255, low[2] / 255);
        gl.uniform3f(mesh.uHigh, high[0] / 255, high[1] / 255, high[2] / 255);
      },
      draw(time) {
        if (gl.isContextLost?.()) return false;
        gl.clear(gl.COLOR_BUFFER_BIT);
        bind(mesh, meshBuffer);
        const mistTime = time * MIST_SPEED;
        updateLobes(mistTime);
        gl.uniform4fv(mesh['uLobes[0]'], lobes);
        gl.uniform2fv(mesh['uAngles[0]'], angles);
        gl.uniform1f(mesh.uTime, mistTime);
        gl.drawElements(gl.TRIANGLES, surface.indices.length, gl.UNSIGNED_SHORT, 0);
        bind(field, pointBuffer);
        gl.uniform1f(field.uTime, time);
        gl.drawArrays(gl.POINTS, 0, vertices.length / 2);
        return true;
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

module.exports = { createRenderer };
