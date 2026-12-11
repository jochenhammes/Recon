/**
 * WebGL2 renderer of the cortex surface view. It has its own offscreen canvas because the shared volume renderer
 * (renderer.ts) has no depth buffer; the view copies the result into its 2D canvas. Geometry buffers are cached
 * per position array, colour buffers per colour array. Software WebGL (SwiftShader, llvmpipe) is slower than the
 * CPU rasteriser for this mesh (≈ 200 vs 70 ms per frame at 900 × 450 px) and is used only with ?renderer=gpu.
 */
import { clipMatrix, type SurfaceCamera } from "../../surface/camera";
import { vertexNormals } from "../../surface/mesh";
import { type DrawMesh, LIGHT_DIR } from "../../surface/raster";
import { isSoftwareRenderer } from "./renderer";

const VERT = `#version 300 es
in vec3 aPos;
in vec3 aNormal;
in vec3 aColor;
uniform mat4 uClip;
uniform mat3 uRot;
uniform float uOffsetX;
out vec3 vNormal;
out vec3 vColor;
void main() {
  gl_Position = uClip * vec4(aPos + vec3(uOffsetX, 0.0, 0.0), 1.0);
  vNormal = uRot * aNormal;
  vColor = aColor;
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vColor;
uniform vec3 uLight;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNormal);
  outColor = vec4(vColor * (0.3 + 0.7 * max(0.0, dot(n, uLight))), 1.0);
}`;

interface Geometry {
  pos: WebGLBuffer;
  normal: WebGLBuffer;
  index: WebGLBuffer;
  count: number;
}

export class SurfaceGl {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private loc: { pos: number; normal: number; color: number; clip: WebGLUniformLocation; rot: WebGLUniformLocation; offset: WebGLUniformLocation; light: WebGLUniformLocation };
  private vao: WebGLVertexArrayObject;
  // small LRU caches (Map keeps insertion order): 4 surfaces × 2 hemispheres, a few colourings
  private geometries = new Map<Float32Array, Geometry>();
  private colors = new Map<Uint8Array, WebGLBuffer>();
  lost = false;

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    this.prog = prog;
    const u = (n: string) => gl.getUniformLocation(prog, n)!;
    this.loc = { pos: gl.getAttribLocation(prog, "aPos"), normal: gl.getAttribLocation(prog, "aNormal"), color: gl.getAttribLocation(prog, "aColor"), clip: u("uClip"), rot: u("uRot"), offset: u("uOffsetX"), light: u("uLight") };
    this.vao = gl.createVertexArray()!;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
    });
  }

  private static instance: SurfaceGl | null | undefined;

  /** Shared surface renderer, or null without WebGL2 (or with ?renderer=cpu): CPU rasteriser then. */
  static get(): SurfaceGl | null {
    if (SurfaceGl.instance !== undefined) return SurfaceGl.instance?.lost ? null : SurfaceGl.instance;
    try {
      if (typeof document === "undefined") return (SurfaceGl.instance = null);
      if (typeof location !== "undefined" && /[?&]renderer=cpu\b/.test(location.search)) return (SurfaceGl.instance = null);
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, depth: true, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
      const forced = typeof location !== "undefined" && /[?&]renderer=gpu\b/.test(location.search);
      SurfaceGl.instance = gl && (forced || !isSoftwareRenderer(gl)) ? new SurfaceGl(canvas, gl) : null;
    } catch (e) {
      console.error("WebGL surface renderer unavailable, using the CPU path:", e);
      SurfaceGl.instance = null;
    }
    return SurfaceGl.instance;
  }

  private geometry(m: DrawMesh): Geometry {
    let g = this.geometries.get(m.positions);
    const gl = this.gl;
    if (g) {
      this.geometries.delete(m.positions);
      this.geometries.set(m.positions, g);
      return g;
    }
    if (this.geometries.size >= 10) {
      const [key, old] = this.geometries.entries().next().value!;
      for (const b of [old.pos, old.normal, old.index]) gl.deleteBuffer(b);
      this.geometries.delete(key);
    }
    const buf = (target: number, data: ArrayBufferView) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    gl.bindVertexArray(null);
    g = { pos: buf(gl.ARRAY_BUFFER, m.positions), normal: buf(gl.ARRAY_BUFFER, vertexNormals({ positions: m.positions, triangles: m.triangles })), index: buf(gl.ELEMENT_ARRAY_BUFFER, m.triangles), count: m.triangles.length };
    this.geometries.set(m.positions, g);
    return g;
  }

  private colorBuffer(c: Uint8Array): WebGLBuffer {
    let b = this.colors.get(c);
    const gl = this.gl;
    if (b) {
      this.colors.delete(c);
      this.colors.set(c, b);
      return b;
    }
    if (this.colors.size >= 8) {
      const [key, old] = this.colors.entries().next().value!;
      gl.deleteBuffer(old);
      this.colors.delete(key);
    }
    b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, c, gl.STATIC_DRAW);
    this.colors.set(c, b);
    return b;
  }

  /** Renders the meshes at width × height device pixels; returns the canvas (valid until the next call). */
  render(meshes: DrawMesh[], cam: SurfaceCamera, width: number, height: number, bg: [number, number, number]): HTMLCanvasElement {
    const gl = this.gl;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(bg[0] / 255, bg[1] / 255, bg[2] / 255, 1);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.useProgram(this.prog);
    // depth range: the whole scene fits in ±3 camera radii around the centre
    gl.uniformMatrix4fv(this.loc.clip, false, clipMatrix(cam, width, height, 3 * cam.radius));
    gl.uniformMatrix3fv(this.loc.rot, true, cam.rot);
    gl.uniform3f(this.loc.light, LIGHT_DIR[0], LIGHT_DIR[1], LIGHT_DIR[2]);
    for (const m of meshes) {
      const g = this.geometry(m);
      const col = this.colorBuffer(m.colors);
      gl.bindVertexArray(this.vao);
      const attr = (loc: number, b: WebGLBuffer, type: number, normalized: boolean) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 3, type, normalized, 0, 0);
      };
      attr(this.loc.pos, g.pos, gl.FLOAT, false);
      attr(this.loc.normal, g.normal, gl.FLOAT, false);
      attr(this.loc.color, col, gl.UNSIGNED_BYTE, true);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.index);
      gl.uniform1f(this.loc.offset, m.offsetX ?? 0);
      gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
    return this.canvas;
  }
}
