const { createLens } = require('../../../../custom-tab-bar/liquid-glass-renderer');

const OPTIONS = {
  alpha: true,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,
  antialias: false,
  depth: false,
  stencil: false,
};

// Coordinates are relative to the unscaled Canvas, with the origin at its top left.
const MARKS = [
  { x: .12, y: .12, color: [1, .24, .34, 1] },
  { x: .50, y: .16, color: [.13, .78, .48, .55] },
  { x: .88, y: .12, color: [.21, .43, 1, 1] },
  { x: .12, y: .88, color: [.21, .43, 1, .55] },
  { x: .88, y: .88, color: [1, .65, .14, 1] },
];

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('createShader 未返回对象');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const log = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw new Error(log || '着色器编译失败');
}

function createDrawing(gl, webgl2) {
  const header = webgl2 ? '#version 300 es\n' : '#version 100\n';
  const attribute = webgl2 ? 'in' : 'attribute';
  const vertexOutput = webgl2 ? 'out' : 'varying';
  const fragmentInput = webgl2 ? 'in' : 'varying';
  const output = webgl2 ? 'fragColor' : 'gl_FragColor';
  const vertex = compile(gl, gl.VERTEX_SHADER, header + [
    `${attribute} vec2 position;`,
    `${attribute} vec4 color;`,
    `${vertexOutput} mediump vec4 pixel;`,
    'void main() { gl_Position = vec4(position, 0.0, 1.0); pixel = color; }',
  ].join('\n'));
  let fragment, program, buffer;
  try {
    fragment = compile(gl, gl.FRAGMENT_SHADER, header + [
      'precision mediump float;',
      `${fragmentInput} mediump vec4 pixel;`,
      webgl2 ? 'out vec4 fragColor;' : '',
      `void main() { ${output} = vec4(pixel.rgb * pixel.a, pixel.a); }`,
    ].join('\n'));
    program = gl.createProgram();
    if (!program) throw new Error('createProgram 未返回对象');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || '着色程序链接失败');
    const vertices = [];
    for (const { x, y, color } of MARKS) {
      const left = x - .018, right = x + .018, top = y - .065, bottom = y + .065;
      for (const [s, t] of [[left, top], [right, top], [left, bottom], [left, bottom], [right, top], [right, bottom]]) {
        vertices.push(2 * s - 1, 1 - 2 * t, ...color);
      }
    }
    buffer = gl.createBuffer();
    if (!buffer) throw new Error('createBuffer 未返回对象');
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    return { program, buffer, vertices: vertices.length / 6 };
  } catch (error) {
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    throw error;
  } finally {
    gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
  }
}

function contextInfo(gl) {
  return {
    version: gl.getParameter(gl.VERSION),
    glsl: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
    renderer: gl.getParameter(gl.RENDERER),
    attributes: gl.getContextAttributes(),
    alphaBits: gl.getParameter(gl.ALPHA_BITS),
    maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    fragmentHighp: gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ?? null,
    texStorage2D: typeof gl.texStorage2D === 'function',
    vao: typeof gl.createVertexArray === 'function',
  };
}

function createProbe(node, type) {
  const result = { context: '未创建', status: '失败', reason: '' };
  let gl, drawing, lens, drawKey;
  let drawnSettings;
  try {
    if (!node || typeof node.getContext !== 'function') throw new Error('未取得 Canvas 节点');
    gl = node.getContext(type, OPTIONS);
    if (!gl) throw new Error(`getContext('${type}') 返回 ${String(gl)}`);
    result.context = '已返回';
    Object.assign(result, contextInfo(gl));
    if (type === 'webgl2' && !result.texStorage2D && !result.vao && !/WebGL\s+2/i.test(result.version)) {
      throw new Error('请求 WebGL2，但返回的版本和接口无法确认 WebGL2');
    }
    if (type === 'webgl' && /WebGL\s+2/i.test(result.version)) {
      throw new Error('请求 WebGL1，但返回的是 WebGL2');
    }
    if (!result.attributes?.alpha || !result.alphaBits) throw new Error('实际上下文没有 Alpha 通道');
    if (!result.attributes.premultipliedAlpha || !result.attributes.preserveDrawingBuffer) {
      throw new Error('实际上下文未启用预乘 Alpha 或绘制缓冲保留');
    }
    drawing = createDrawing(gl, type === 'webgl2');
    result.status = '着色器已通过';
  } catch (error) {
    result.reason = error.message || String(error);
  }
  return {
    result,
    canAnimate: typeof node?.requestAnimationFrame === 'function' && typeof node?.cancelAnimationFrame === 'function',
    requestFrame: callback => node.requestAnimationFrame(callback),
    cancelFrame: id => node.cancelAnimationFrame(id),
    clearLensFailure(reason) {
      drawKey = null;
      result.lensError = reason;
      if (drawing && !gl.isContextLost()) gl.clear(gl.COLOR_BUFFER_BIT);
    },
    draw(width, height, mode = 'markers', scene) {
      if (!drawing) return false;
      const resized = result.buffer?.[0] !== width || result.buffer?.[1] !== height;
      const rect = mode === 'lens' ? scene?.geometry : null;
      const key = [mode, scene?.layoutWidth, scene?.layoutHeight, scene?.rpx,
        rect?.x, rect?.y, rect?.width, rect?.height, rect?.scaleX, rect?.scaleY,
        rect ? scene.lift ?? 0 : null, rect ? scene.dispersion ?? 0 : null, rect ? scene.glassMix ?? 0 : null, rect ? scene.reflection ?? 0 : null,
        rect && scene.reflection ? scene.reflectionBlur : null].join(':');
      const settings = rect ? scene.glassSettings : undefined;
      if (!resized && drawKey === key && drawnSettings === settings && !gl.isContextLost()) return false;
      try {
        if (gl.isContextLost()) throw new Error('WebGL 上下文已丢失');
        if (resized) {
          node.width = width;
          node.height = height;
          result.buffer = [width, height];
        }
        drawKey = null;
        result.actualBuffer = [gl.drawingBufferWidth, gl.drawingBufferHeight];
        if (result.actualBuffer[0] !== width || result.actualBuffer[1] !== height) throw new Error('实际绘制缓冲区与请求尺寸不同');
        gl.viewport(0, 0, width, height);
        gl.disable(gl.BLEND);
        gl.disable(gl.DITHER);
        gl.clearColor(0, 0, 0, 0);
        if (mode !== 'markers') {
          lens ||= createLens(gl, scene.atlas);
          delete result.lensError;
          const drawn = lens.draw(width, height, mode === 'lens', scene);
          if (drawn) {
            drawKey = key;
            drawnSettings = settings;
          }
          else gl.clear(gl.COLOR_BUFFER_BIT);
          return drawn;
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
        result.draws = (result.draws || 0) + 1;
        gl.useProgram(drawing.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, drawing.buffer);
        const position = gl.getAttribLocation(drawing.program, 'position');
        const color = gl.getAttribLocation(drawing.program, 'color');
        gl.enableVertexAttribArray(position);
        gl.enableVertexAttribArray(color);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 24, 0);
        gl.vertexAttribPointer(color, 4, gl.FLOAT, false, 24, 8);
        gl.drawArrays(gl.TRIANGLES, 0, drawing.vertices);
        const read = (x, y) => {
          const pixel = new Uint8Array(4);
          gl.readPixels(Math.floor(x * width), height - 1 - Math.floor(y * height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          return Array.from(pixel);
        };
        result.pixels = { transparent: read(.5, .5), marks: MARKS.map(({ x, y }) => read(x, y)) };
        const error = gl.getError();
        if (error !== gl.NO_ERROR) throw new Error(`GL 错误 0x${error.toString(16)}`);
        const matches = result.pixels.marks.every((pixel, i) => {
          const rgba = MARKS[i].color;
          return pixel.every((value, channel) => Math.abs(value - 255 * rgba[channel] * (channel === 3 ? 1 : rgba[3])) <= 3);
        });
        if (!matches || result.pixels.transparent.some(Boolean)) throw new Error('彩色定位标记或透明区的 RGBA 读回不符');
        result.status = '绘制与读回通过';
        result.reason = '';
        drawKey = key;
        drawnSettings = settings;
        return true;
      } catch (error) {
        if (mode !== 'markers') {
          this.clearLensFailure(error.message || String(error));
          return false;
        }
        result.status = '绘制失败';
        result.reason = error.message || String(error);
        return false;
      }
    },
    verifyCoverage(layout, dispersion, glassSettings) {
      return lens?.verifyCoverage(...layout.buffer, layout, dispersion, glassSettings) ?? { status: '待绘制', reason: result.lensError || result.reason };
    },
    report() {
      const report = { ...result, frameScheduler: this.canAnimate ? 'Canvas.requestAnimationFrame' : null };
      if (type === 'webgl2') {
        report.lens = lens?.report() ?? { status: '未运行', reason: result.reason };
        if (result.lensError) report.lens = { ...report.lens, status: '失败', reason: result.lensError };
      }
      return gl?.isContextLost() ? { ...report, status: '上下文丢失', reason: 'isContextLost() 返回 true' } : report;
    },
    dispose() {
      if (!drawing || gl.isContextLost()) return;
      lens?.dispose();
      gl.deleteBuffer(drawing.buffer);
      gl.deleteProgram(drawing.program);
    },
  };
}

module.exports = { createProbe };
