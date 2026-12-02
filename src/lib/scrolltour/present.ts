import type { Presenter, Ready } from './types';

/** object-fit: cover, held on the subject: the part of the picture to show, in picture pixels */
function cover(item: Ready, cw: number, ch: number, focusX: number) {
  const scale = Math.max(cw / item.w, ch / item.h);
  const sw = cw / scale;
  const sh = ch / scale;
  // portrait pictures are already cut round the subject
  const fx = item.portrait ? 0.5 : focusX;
  const sx = Math.min(Math.max(item.w * fx - sw / 2, 0), item.w - sw);
  return { sx, sy: (item.h - sh) / 2, sw, sh };
}

export class Canvas2DPresenter implements Presenter {
  readonly name = 'Canvas 2D';
  private ctx: CanvasRenderingContext2D;
  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }
  draw(item: Ready, focusX: number) {
    if (!item.bitmap) return;
    const { canvas, ctx } = this;
    const c = cover(item, canvas.width, canvas.height, focusX);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(item.bitmap, c.sx, c.sy, c.sw, c.sh, 0, 0, canvas.width, canvas.height);
  }
  destroy() {}
}

const VS = `#version 300 es
out vec2 uv;
uniform vec4 crop; // x, y, w, h of the picture to show, 0 → 1
void main() {
  // one triangle that covers the screen
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = crop.xy + vec2(p.x, 1.0 - p.y) * crop.zw;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
// the picture exactly as decoded: no filter, no grading. Sampling is bilinear, which is exact when
// the picture and the canvas have the same pixels and the gentlest choice when they do not.
const FS = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D frame;
out vec4 color;
void main() { color = vec4(texture(frame, uv).rgb, 1.0); }`;

export function createGl(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  return canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
}

export function gpuName(gl: WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

export class WebGLPresenter implements Presenter {
  readonly name = 'WebGL2';
  private program: WebGLProgram;
  private crop: WebGLUniformLocation | null;
  private vao: WebGLVertexArrayObject | null;
  constructor(
    private canvas: HTMLCanvasElement,
    private gl: WebGL2RenderingContext,
  ) {
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    this.program = gl.createProgram()!;
    gl.attachShader(this.program, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(this.program, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program) ?? 'link');
    this.crop = gl.getUniformLocation(this.program, 'crop');
    this.vao = gl.createVertexArray();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  }
  draw(item: Ready, focusX: number) {
    if (!item.texture) return;
    const { gl, canvas } = this;
    const c = cover(item, canvas.width, canvas.height, focusX);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, item.texture);
    gl.uniform4f(this.crop, c.sx / item.w, c.sy / item.h, c.sw / item.w, c.sh / item.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  destroy() {
    this.gl.deleteProgram(this.program);
    this.gl.deleteVertexArray(this.vao);
  }
}

/** a fixed set of same-sized textures, reused: the GPU never holds more frames than this */
export class TexturePool {
  private free: WebGLTexture[] = [];
  private made = 0;
  constructor(
    private gl: WebGL2RenderingContext,
    readonly w: number,
    readonly h: number,
    readonly cap: number,
  ) {}
  /** a texture to fill, or null when every one is in use */
  take(): WebGLTexture | null {
    const t = this.free.pop();
    if (t) return t;
    if (this.made >= this.cap) return null;
    const { gl } = this;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.w, this.h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.made++;
    return tex;
  }
  /** copy a decoded picture into a texture */
  fill(tex: WebGLTexture, src: TexImageSource) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }
  give(tex: WebGLTexture) {
    this.free.push(tex);
  }
  get bytes() {
    return this.made * this.w * this.h * 4;
  }
  destroy() {
    for (const t of this.free) this.gl.deleteTexture(t);
    this.free = [];
  }
}
