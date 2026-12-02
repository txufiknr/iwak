/**
 * Framework-agnostic TypeScript port of the water simulation used by iwak.
 *
 * The simulation and GLSL passes are adapted from jQuery Ripples v0.2.0
 * by Pim Schreurs (sirxemic): https://github.com/sirxemic/jquery.ripples
 * Original project license: MIT.
 *
 * This implementation intentionally does not include jQuery or synthesize
 * DOM events. Ambient movement injects impulses directly into the simulation.
 */

import { calculateBackgroundRect } from "./background";
import type {
  AutoRippleOptions,
  ResolvedWaterRipplesOptions,
  WaterRipplesOptions,
  WaterRipplesRuntimeOptions,
} from "./types";

const DEFAULT_AUTO_RIPPLES: AutoRippleOptions = {
  interval: 900,
  stepDistance: 300,
  stepDelay: 1_000,
  radius: 20,
  strength: 0.01,
  initialDrop: true,
};

const VERTEX_SHADER = [
  "attribute vec2 vertex;",
  "varying vec2 coord;",
  "void main() {",
  "  coord = vertex * 0.5 + 0.5;",
  "  gl_Position = vec4(vertex, 0.0, 1.0);",
  "}",
].join("\n");

const DROP_FRAGMENT_SHADER = [
  "precision highp float;",
  "const float PI = 3.141592653589793;",
  "uniform sampler2D texture;",
  "uniform vec2 center;",
  "uniform float radius;",
  "uniform float strength;",
  "varying vec2 coord;",
  "void main() {",
  "  vec4 info = texture2D(texture, coord);",
  "  float drop = max(0.0, 1.0 - length(center * 0.5 + 0.5 - coord) / radius);",
  "  drop = 0.5 - cos(drop * PI) * 0.5;",
  "  info.r += drop * strength;",
  "  gl_FragColor = info;",
  "}",
].join("\n");

const UPDATE_HEIGHT_FRAGMENT_SHADER = [
  "precision highp float;",
  "uniform sampler2D texture;",
  "uniform vec2 delta;",
  "varying vec2 coord;",
  "void main() {",
  "  vec4 info = texture2D(texture, coord);",
  "  vec2 dx = vec2(delta.x, 0.0);",
  "  vec2 dy = vec2(0.0, delta.y);",
  "  float average = (",
  "    texture2D(texture, coord - dx).r +",
  "    texture2D(texture, coord - dy).r +",
  "    texture2D(texture, coord + dx).r +",
  "    texture2D(texture, coord + dy).r",
  "  ) * 0.25;",
  "  info.g += (average - info.r) * 2.0;",
  "  info.g *= 0.995;",
  "  info.r += info.g;",
  "  gl_FragColor = info;",
  "}",
].join("\n");

const UPDATE_NORMAL_FRAGMENT_SHADER = [
  "precision highp float;",
  "uniform sampler2D texture;",
  "uniform vec2 delta;",
  "varying vec2 coord;",
  "void main() {",
  "  vec4 info = texture2D(texture, coord);",
  "  vec3 dx = vec3(delta.x, texture2D(texture, vec2(coord.x + delta.x, coord.y)).r - info.r, 0.0);",
  "  vec3 dy = vec3(0.0, texture2D(texture, vec2(coord.x, coord.y + delta.y)).r - info.r, delta.y);",
  "  info.ba = normalize(cross(dy, dx)).xz;",
  "  gl_FragColor = info;",
  "}",
].join("\n");

const RENDER_VERTEX_SHADER = [
  "precision highp float;",
  "attribute vec2 vertex;",
  "uniform vec2 topLeft;",
  "uniform vec2 bottomRight;",
  "uniform vec2 containerRatio;",
  "varying vec2 ripplesCoord;",
  "varying vec2 backgroundCoord;",
  "void main() {",
  "  backgroundCoord = mix(topLeft, bottomRight, vertex * 0.5 + 0.5);",
  "  backgroundCoord.y = 1.0 - backgroundCoord.y;",
  "  ripplesCoord = vec2(vertex.x, -vertex.y) * containerRatio * 0.5 + 0.5;",
  "  gl_Position = vec4(vertex.x, -vertex.y, 0.0, 1.0);",
  "}",
].join("\n");

const RENDER_FRAGMENT_SHADER = [
  "precision highp float;",
  "uniform sampler2D samplerBackground;",
  "uniform sampler2D samplerRipples;",
  "uniform float perturbance;",
  "varying vec2 ripplesCoord;",
  "varying vec2 backgroundCoord;",
  "void main() {",
  "  vec2 offset = -texture2D(samplerRipples, ripplesCoord).ba;",
  "  float specular = pow(max(0.0, dot(offset, normalize(vec2(-0.6, 1.0)))), 4.0);",
  "  gl_FragColor = texture2D(samplerBackground, backgroundCoord + offset * perturbance) + specular;",
  "}",
].join("\n");

interface ProgramInfo {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface OriginalStyles {
  position: string;
  isolation: string;
  backgroundImage: string;
}

function extractBackgroundUrl(backgroundImage: string): string | undefined {
  const match = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^'")]+))\s*\)/i.exec(backgroundImage);
  return match?.[1] ?? match?.[2] ?? match?.[3]?.trim();
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function normalizeOptions(options: WaterRipplesOptions): ResolvedWaterRipplesOptions {
  const resolution = options.resolution ?? 512;
  const dropRadius = options.dropRadius ?? 20;
  const perturbance = options.perturbance ?? 0.04;
  const maxPixelRatio = options.maxPixelRatio ?? 2;

  if (!Number.isInteger(resolution) || resolution < 16) {
    throw new RangeError("resolution must be an integer greater than or equal to 16.");
  }
  if (!Number.isFinite(dropRadius) || dropRadius <= 0) {
    throw new RangeError("dropRadius must be a positive number.");
  }
  if (!Number.isFinite(perturbance) || perturbance < 0) {
    throw new RangeError("perturbance must be a non-negative number.");
  }
  if (!Number.isFinite(maxPixelRatio) || maxPixelRatio <= 0) {
    throw new RangeError("maxPixelRatio must be a positive number.");
  }

  let autoRipples: false | AutoRippleOptions = false;
  if (options.autoRipples) {
    const auto = typeof options.autoRipples === "boolean" ? {} : options.autoRipples;
    autoRipples = { ...DEFAULT_AUTO_RIPPLES, ...auto };

    if (
      !Number.isFinite(autoRipples.interval) ||
      autoRipples.interval < 100 ||
      !Number.isFinite(autoRipples.stepDistance) ||
      autoRipples.stepDistance <= 0 ||
      !Number.isFinite(autoRipples.stepDelay) ||
      autoRipples.stepDelay < 0 ||
      !Number.isFinite(autoRipples.radius) ||
      autoRipples.radius <= 0 ||
      !Number.isFinite(autoRipples.strength) ||
      autoRipples.strength < 0
    ) {
      throw new RangeError("autoRipples contains an invalid interval, distance, delay, radius, or strength.");
    }
  }

  return {
    resolution,
    dropRadius,
    perturbance,
    interactive: options.interactive ?? true,
    imageUrl: options.imageUrl,
    crossOrigin: options.crossOrigin === undefined ? "" : options.crossOrigin,
    maxPixelRatio,
    autoRipples,
  };
}

export class WaterRipples {
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly ready: Promise<this>;

  private readonly win: Window & typeof globalThis;
  private readonly originalStyles: OriginalStyles;
  private readonly backgroundSize: string;
  private readonly backgroundPosition: string;
  private readonly options: ResolvedWaterRipplesOptions;
  private readonly imageUrl: string;
  private readonly animationFrame = { id: 0 };
  private readonly ambientTimeouts = new Set<number>();
  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.canInteract()) return;
    if (event.pointerType === "mouse" && event.buttons !== 0) return;

    const point = this.getLocalPoint(event);
    this.drop(point.x, point.y, this.options.dropRadius, 0.01);
  };
  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!this.canInteract() || (event.button !== 0 && event.pointerType === "mouse")) return;

    const point = this.getLocalPoint(event);
    this.drop(point.x, point.y, this.options.dropRadius * 1.5, 0.14);
  };
  private readonly handleWindowResize = (): void => this.updateSize();
  private readonly handleVisibilityChange = (): void => {
    if (this.element.ownerDocument.visibilityState === "hidden") {
      this.stopAnimation();
    } else if (this.running && this.visible) {
      this.startAnimation();
    }
  };

  private readonly textureDelta: Float32Array;
  private gl: WebGLRenderingContext | null = null;
  private backgroundTexture: WebGLTexture | null = null;
  private textures: WebGLTexture[] = [];
  private framebuffers: WebGLFramebuffer[] = [];
  private quad: WebGLBuffer | null = null;
  private dropProgram: ProgramInfo | null = null;
  private updatePrograms: ProgramInfo[] = [];
  private renderProgram: ProgramInfo | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private loadingImage: HTMLImageElement | null = null;
  private rejectImageLoad: ((error: Error) => void) | null = null;
  private autoIntervalId = 0;
  private width = 0;
  private height = 0;
  private visible = true;
  private running = true;
  private destroyed = false;
  private stylesApplied = false;
  private ambientPoint = { x: 0, y: 0 };
  private ambientSeeded = false;

  constructor(element: HTMLElement, options: WaterRipplesOptions = {}) {
    if (!element || element.nodeType !== 1) {
      throw new TypeError("WaterRipples requires an HTMLElement.");
    }

    this.element = element;
    this.win = (element.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    this.options = normalizeOptions(options);
    this.textureDelta = new Float32Array([
      1 / this.options.resolution,
      1 / this.options.resolution,
    ]);

    const computedStyle = this.win.getComputedStyle(element);
    this.backgroundSize = computedStyle.backgroundSize;
    this.backgroundPosition = computedStyle.backgroundPosition;
    this.originalStyles = {
      position: element.style.position,
      isolation: element.style.isolation,
      backgroundImage: element.style.backgroundImage,
    };

    const sourceUrl =
      this.options.imageUrl ?? extractBackgroundUrl(computedStyle.backgroundImage);
    if (!sourceUrl) {
      throw new Error(
        "WaterRipples needs a CSS background-image with url(), or an explicit imageUrl option.",
      );
    }
    this.imageUrl = sourceUrl;

    this.canvas = element.ownerDocument.createElement("canvas");
    this.canvas.className = "water-ripples__canvas";
    this.canvas.setAttribute("aria-hidden", "true");
    Object.assign(this.canvas.style, {
      position: "absolute",
      inset: "0",
      display: "block",
      width: "100%",
      height: "100%",
      zIndex: "-1",
      pointerEvents: "none",
    });

    this.ready = this.initialize();
  }

  private async initialize(): Promise<this> {
    try {
      const image = await this.loadImage();
      this.assertNotDestroyed();
      this.backgroundImageWidth = image.naturalWidth;
      this.backgroundImageHeight = image.naturalHeight;

      this.gl =
        (this.canvas.getContext("webgl", {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          premultipliedAlpha: false,
          powerPreference: "low-power",
        }) as WebGLRenderingContext | null) ??
        (this.canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);

      if (!this.gl) {
        throw new Error("WaterRipples requires WebGL 1.0. WebGL is unavailable in this browser.");
      }

      if (!this.gl.getExtension("OES_texture_float")) {
        throw new Error("WaterRipples requires the WebGL OES_texture_float extension.");
      }
      if (!this.gl.getExtension("OES_texture_float_linear")) {
        throw new Error("WaterRipples requires the WebGL OES_texture_float_linear extension.");
      }

      this.initializeSimulationTextures();
      this.initializePrograms();
      this.initializeBackgroundTexture(image);
      this.applyElementStyles();
      this.element.append(this.canvas);
      this.setupResizeHandling();
      this.setupPointerHandling();
      this.updateSize();
      this.startAnimation();
      this.startAmbientRipples();

      return this;
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  private loadImage(): Promise<HTMLImageElement> {
    const image = new this.win.Image();
    this.loadingImage = image;
    if (this.options.crossOrigin !== null) {
      image.crossOrigin = this.options.crossOrigin;
    }

    return new Promise((resolve, reject) => {
      this.rejectImageLoad = reject;
      image.onload = () => {
        this.rejectImageLoad = null;
        this.loadingImage = null;
        if (image.naturalWidth === 0 || image.naturalHeight === 0) {
          reject(new Error("The water background image has no intrinsic dimensions."));
          return;
        }
        resolve(image);
      };
      image.onerror = () => {
        this.rejectImageLoad = null;
        this.loadingImage = null;
        reject(
          new Error(
            "Unable to load the water background image. Check the image URL and its CORS response headers.",
          ),
        );
      };
      image.src = this.imageUrl;
    });
  }

  private applyElementStyles(): void {
    if (this.win.getComputedStyle(this.element).position === "static") {
      this.element.style.position = "relative";
    }
    this.element.style.isolation = "isolate";
    this.element.style.backgroundImage = "none";
    this.stylesApplied = true;
  }

  private setupResizeHandling(): void {
    if ("ResizeObserver" in this.win) {
      this.resizeObserver = new this.win.ResizeObserver(() => this.updateSize());
      this.resizeObserver.observe(this.element);
    }
    this.win.addEventListener("resize", this.handleWindowResize, { passive: true });
    this.element.ownerDocument.addEventListener(
      "visibilitychange",
      this.handleVisibilityChange,
    );
  }

  private setupPointerHandling(): void {
    if (!this.options.interactive) return;
    this.element.addEventListener("pointermove", this.handlePointerMove, { passive: true });
    this.element.addEventListener("pointerdown", this.handlePointerDown, { passive: true });
  }

  private initializeSimulationTextures(): void {
    const gl = this.requireGL();
    gl.clearColor(0, 0, 0, 0);

    for (let index = 0; index < 2; index += 1) {
      const texture = gl.createTexture();
      const framebuffer = gl.createFramebuffer();
      if (!texture || !framebuffer) {
        throw new Error("Unable to allocate the water simulation textures.");
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        this.options.resolution,
        this.options.resolution,
        0,
        gl.RGBA,
        gl.FLOAT,
        null,
      );
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        texture,
        0,
      );

      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error(
          "This browser/GPU cannot render to floating-point WebGL textures required by WaterRipples.",
        );
      }

      this.textures.push(texture);
      this.framebuffers.push(framebuffer);
    }

    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.quad = gl.createBuffer();
    if (!this.quad) throw new Error("Unable to create the WebGL drawing buffer.");

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]),
      gl.STATIC_DRAW,
    );
  }

  private initializePrograms(): void {
    const gl = this.requireGL();
    this.dropProgram = this.createProgram(VERTEX_SHADER, DROP_FRAGMENT_SHADER);
    this.updatePrograms = [
      this.createProgram(VERTEX_SHADER, UPDATE_HEIGHT_FRAGMENT_SHADER),
      this.createProgram(VERTEX_SHADER, UPDATE_NORMAL_FRAGMENT_SHADER),
    ];
    this.renderProgram = this.createProgram(RENDER_VERTEX_SHADER, RENDER_FRAGMENT_SHADER);

    for (const program of this.updatePrograms) {
      gl.useProgram(program.program);
      gl.uniform1i(program.uniforms.texture, 0);
      gl.uniform2fv(program.uniforms.delta, this.textureDelta);
    }

    gl.useProgram(this.dropProgram.program);
    gl.uniform1i(this.dropProgram.uniforms.texture, 0);

    gl.useProgram(this.renderProgram.program);
    gl.uniform1i(this.renderProgram.uniforms.samplerBackground, 0);
    gl.uniform1i(this.renderProgram.uniforms.samplerRipples, 1);
    gl.uniform1f(this.renderProgram.uniforms.perturbance, this.options.perturbance);
  }

  private createProgram(vertexSource: string, fragmentSource: string): ProgramInfo {
    const gl = this.requireGL();

    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("Unable to allocate a WebGL shader.");

      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) ?? "Unknown shader compilation error.";
        gl.deleteShader(shader);
        throw new Error(message);
      }
      return shader;
    };

    const vertexShader = compile(gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = compile(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();

    if (!program) {
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      throw new Error("Unable to allocate a WebGL program.");
    }

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.bindAttribLocation(program, 0, "vertex");
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) ?? "Unknown shader link error.";
      gl.deleteProgram(program);
      throw new Error(message);
    }

    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    const uniformPattern = /uniform\s+\w+\s+(\w+)/g;
    const combinedSource = vertexSource + "\n" + fragmentSource;
    let match: RegExpExecArray | null;

    while ((match = uniformPattern.exec(combinedSource)) !== null) {
      uniforms[match[1]] = gl.getUniformLocation(program, match[1]);
    }

    return { program, uniforms };
  }

  private initializeBackgroundTexture(image: HTMLImageElement): void {
    const gl = this.requireGL();
    const texture = gl.createTexture();
    if (!texture) throw new Error("Unable to allocate the background texture.");

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

    const wrapping =
      isPowerOfTwo(image.naturalWidth) && isPowerOfTwo(image.naturalHeight)
        ? gl.REPEAT
        : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapping);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapping);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);

    this.backgroundTexture = texture;
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private drawQuad(): void {
    const gl = this.requireGL();
    if (!this.quad) return;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
  }

  private updateSimulation(): void {
    const gl = this.requireGL();
    gl.viewport(0, 0, this.options.resolution, this.options.resolution);

    for (let index = 0; index < 2; index += 1) {
      const program = this.updatePrograms[index];
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffers[index]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[1 - index]);
      gl.useProgram(program.program);
      this.drawQuad();
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private render(): void {
    const gl = this.requireGL();
    if (!this.renderProgram || !this.backgroundTexture || !this.canvas.width || !this.canvas.height) {
      return;
    }

    const imageRect = calculateBackgroundRect(
      this.backgroundSize,
      this.backgroundPosition,
      this.width,
      this.height,
      this.loadingImage?.naturalWidth ?? this.backgroundImageWidth,
      this.loadingImage?.naturalHeight ?? this.backgroundImageHeight,
    );
    const maxSide = Math.max(this.width, this.height);
    if (maxSide <= 0 || imageRect.width <= 0 || imageRect.height <= 0) return;

    const topLeft = new Float32Array([
      -imageRect.x / imageRect.width,
      -imageRect.y / imageRect.height,
    ]);
    const bottomRight = new Float32Array([
      topLeft[0] + this.width / imageRect.width,
      topLeft[1] + this.height / imageRect.height,
    ]);
    const containerRatio = new Float32Array([
      this.width / maxSide,
      this.height / maxSide,
    ]);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.renderProgram.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.backgroundTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);

    gl.uniform2fv(this.renderProgram.uniforms.topLeft, topLeft);
    gl.uniform2fv(this.renderProgram.uniforms.bottomRight, bottomRight);
    gl.uniform2fv(this.renderProgram.uniforms.containerRatio, containerRatio);
    this.drawQuad();
  }

  private backgroundImageWidth = 0;
  private backgroundImageHeight = 0;

  private getLocalPoint(event: PointerEvent): { x: number; y: number } {
    const rect = this.element.getBoundingClientRect();
    return {
      x: event.clientX - rect.left - this.element.clientLeft,
      y: event.clientY - rect.top - this.element.clientTop,
    };
  }

  private canSimulate(): boolean {
    return !this.destroyed && this.visible && this.running && this.gl !== null;
  }

  private canInteract(): boolean {
    return this.canSimulate() && this.options.interactive;
  }

  private requireGL(): WebGLRenderingContext {
      if (!this.gl) throw new Error("The WebGL context is not initialized.");
    return this.gl;
  }

  private assertNotDestroyed(): void {
    if (this.destroyed) throw new Error("This WaterRipples instance has been destroyed.");
  }

  private startAnimation(): void {
    if (this.animationFrame.id || !this.running || !this.visible || this.destroyed) return;

    const frame = (): void => {
      this.animationFrame.id = 0;
      if (this.destroyed || !this.visible || !this.running) return;

      if (this.gl && this.backgroundTexture) {
        this.updateSimulation();
        this.render();
      }
      this.animationFrame.id = this.win.requestAnimationFrame(frame);
    };

    this.animationFrame.id = this.win.requestAnimationFrame(frame);
  }

  private stopAnimation(): void {
    if (!this.animationFrame.id) return;
    this.win.cancelAnimationFrame(this.animationFrame.id);
    this.animationFrame.id = 0;
  }

  private startAmbientRipples(): void {
    this.stopAmbientRipples();
    if (!this.options.autoRipples || !this.running || !this.visible || this.destroyed) return;

    this.autoIntervalId = this.win.setInterval(
      () => this.injectAmbientSweep(),
      this.options.autoRipples.interval,
    );
  }

  private stopAmbientRipples(): void {
    if (this.autoIntervalId) {
      this.win.clearInterval(this.autoIntervalId);
      this.autoIntervalId = 0;
    }
    for (const timeout of this.ambientTimeouts) {
      this.win.clearTimeout(timeout);
    }
    this.ambientTimeouts.clear();
  }

  private injectAmbientSweep(): void {
    const auto = this.options.autoRipples;
    if (!auto || !this.canSimulate() || this.width <= 0 || this.height <= 0) return;

    if (!this.ambientSeeded) {
      this.ambientPoint = { x: this.width / 2, y: this.height / 2 };
      if (auto.initialDrop) {
        this.drop(
          this.ambientPoint.x,
          this.ambientPoint.y,
          this.options.dropRadius * 1.5,
          0.14,
        );
      }
      this.ambientSeeded = true;
    }

    const start = this.ambientPoint;
    const end = {
      x: Math.max(0, Math.min(this.width, start.x + (Math.random() - 0.5) * this.width)),
      y: Math.max(0, Math.min(this.height, start.y + (Math.random() - 0.5) * this.height)),
    };
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    const steps = Math.max(1, Math.floor(distance / auto.stepDistance));

    for (let step = 1; step <= steps; step += 1) {
      const progress = step / steps;
      const timeout = this.win.setTimeout(() => {
        this.ambientTimeouts.delete(timeout);
        if (!this.canInteract()) return;

        this.drop(
          start.x + (end.x - start.x) * progress,
          start.y + (end.y - start.y) * progress,
          auto.radius,
          auto.strength,
        );
      }, step * auto.stepDelay);
      this.ambientTimeouts.add(timeout);
    }

    this.ambientPoint = end;
  }

  /**
   * Injects a ripple at element-local CSS pixel coordinates.
   * Radius is measured in CSS pixels; strength controls the initial wave amplitude.
   */
  drop(x: number, y: number, radius = this.options.dropRadius, strength = 0.14): void {
    if (this.destroyed || !this.gl || !this.dropProgram || !this.framebuffers.length) return;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius <= 0) {
      throw new RangeError("drop coordinates must be finite and radius must be positive.");
    }
    if (!Number.isFinite(strength)) {
      throw new RangeError("drop strength must be a finite number.");
    }

    const gl = this.requireGL();
    const width = this.width;
    const height = this.height;
    const longestSide = Math.max(width, height);
    if (longestSide <= 0) return;

    const dropPosition = new Float32Array([
      (2 * x - width) / longestSide,
      (height - 2 * y) / longestSide,
    ]);

    gl.viewport(0, 0, this.options.resolution, this.options.resolution);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffers[0]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[1]);
    gl.useProgram(this.dropProgram.program);
    gl.uniform2fv(this.dropProgram.uniforms.center, dropPosition);
    gl.uniform1f(this.dropProgram.uniforms.radius, radius / longestSide);
    gl.uniform1f(this.dropProgram.uniforms.strength, strength);
    this.drawQuad();

    [this.framebuffers[0], this.framebuffers[1]] = [
      this.framebuffers[1],
      this.framebuffers[0],
    ];
    [this.textures[0], this.textures[1]] = [this.textures[1], this.textures[0]];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Recalculates canvas backing dimensions after the element changes size. */
  updateSize(): void {
    if (this.destroyed || !this.gl) return;

    const width = this.element.clientWidth;
    const height = this.element.clientHeight;
    if (width <= 0 || height <= 0) return;

    const pixelRatio = Math.min(this.win.devicePixelRatio || 1, this.options.maxPixelRatio);
    this.width = width;
    this.height = height;
    this.canvas.width = Math.max(1, Math.round(width * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(height * pixelRatio));

    this.backgroundImageWidth = this.loadingImage?.naturalWidth ?? this.backgroundImageWidth;
    this.backgroundImageHeight = this.loadingImage?.naturalHeight ?? this.backgroundImageHeight;

    if (this.ambientPoint.x > width || this.ambientPoint.y > height) {
      this.ambientPoint = {
        x: Math.min(this.ambientPoint.x, width),
        y: Math.min(this.ambientPoint.y, height),
      };
    }
  }

  /** Stops the simulation and ambient ripple scheduler. */
  pause(): void {
    this.running = false;
    this.stopAnimation();
    this.stopAmbientRipples();
  }

  /** Resumes the simulation and ambient ripple scheduler. */
  play(): void {
    this.assertNotDestroyed();
    if (this.running) return;
    this.running = true;
      this.startAnimation();
    this.startAmbientRipples();
  }

  /** Hides the canvas and restores the element's original CSS background image. */
  hide(): void {
    if (this.destroyed || !this.visible) return;
    this.visible = false;
    this.stopAnimation();
    this.stopAmbientRipples();
    this.canvas.hidden = true;
    this.element.style.backgroundImage = this.originalStyles.backgroundImage;
  }

  /** Shows the canvas and hides the CSS background image it is rendering. */
  show(): void {
    this.assertNotDestroyed();
    if (this.visible) return;
    this.visible = true;
    this.canvas.hidden = false;
    this.element.style.backgroundImage = "none";
    if (this.running) {
      this.startAnimation();
      this.startAmbientRipples();
    }
  }

  /** Updates options that are safe to change without rebuilding WebGL resources. */
  setOptions(options: WaterRipplesRuntimeOptions): void {
    this.assertNotDestroyed();

    if (options.dropRadius !== undefined) {
      if (!Number.isFinite(options.dropRadius) || options.dropRadius <= 0) {
        throw new RangeError("dropRadius must be a positive number.");
      }
      this.options.dropRadius = options.dropRadius;
    }

    if (options.perturbance !== undefined) {
      if (!Number.isFinite(options.perturbance) || options.perturbance < 0) {
        throw new RangeError("perturbance must be a non-negative number.");
      }
      this.options.perturbance = options.perturbance;
      if (this.gl && this.renderProgram) {
        this.gl.useProgram(this.renderProgram.program);
        this.gl.uniform1f(
          this.renderProgram.uniforms.perturbance,
          this.options.perturbance,
        );
      }
    }

    if (options.interactive !== undefined && options.interactive !== this.options.interactive) {
      this.element.removeEventListener("pointermove", this.handlePointerMove);
      this.element.removeEventListener("pointerdown", this.handlePointerDown);
      this.options.interactive = options.interactive;
      if (this.options.interactive) this.setupPointerHandling();
    }

    if (options.autoRipples !== undefined) {
      const merged = normalizeOptions({
        resolution: this.options.resolution,
        dropRadius: this.options.dropRadius,
        perturbance: this.options.perturbance,
        interactive: this.options.interactive,
        crossOrigin: this.options.crossOrigin,
        maxPixelRatio: this.options.maxPixelRatio,
        autoRipples: options.autoRipples,
      });
      this.options.autoRipples = merged.autoRipples;
      this.ambientSeeded = false;
      if (this.running && this.visible) this.startAmbientRipples();
    }
  }

  /** Releases listeners, timers, animation frames, textures, programs, and the canvas. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.rejectImageLoad?.(new Error("WaterRipples was destroyed before its background image loaded."));
    this.rejectImageLoad = null;
    if (this.loadingImage) {
      this.loadingImage.onload = null;
      this.loadingImage.onerror = null;
      this.loadingImage = null;
    }

    this.stopAnimation();
    this.stopAmbientRipples();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.win.removeEventListener("resize", this.handleWindowResize);
    this.element.ownerDocument.removeEventListener(
      "visibilitychange",
      this.handleVisibilityChange,
    );
    this.element.removeEventListener("pointermove", this.handlePointerMove);
    this.element.removeEventListener("pointerdown", this.handlePointerDown);

    const gl = this.gl;
    if (gl) {
      for (const texture of this.textures) gl.deleteTexture(texture);
      for (const framebuffer of this.framebuffers) gl.deleteFramebuffer(framebuffer);
      if (this.backgroundTexture) gl.deleteTexture(this.backgroundTexture);
      if (this.quad) gl.deleteBuffer(this.quad);
      if (this.dropProgram) gl.deleteProgram(this.dropProgram.program);
      for (const program of this.updatePrograms) gl.deleteProgram(program.program);
      if (this.renderProgram) gl.deleteProgram(this.renderProgram.program);
    }

    this.textures = [];
    this.framebuffers = [];
    this.backgroundTexture = null;
    this.quad = null;
    this.dropProgram = null;
    this.updatePrograms = [];
    this.renderProgram = null;
    this.gl = null;
    this.canvas.remove();

    if (this.stylesApplied) {
      this.element.style.position = this.originalStyles.position;
      this.element.style.isolation = this.originalStyles.isolation;
      this.element.style.backgroundImage = this.originalStyles.backgroundImage;
      this.stylesApplied = false;
    }
  }
}

/** Creates a WaterRipples instance. Await instance.ready before using its WebGL methods. */
export function createWaterRipples(
  element: HTMLElement,
  options: WaterRipplesOptions = {},
): WaterRipples {
  return new WaterRipples(element, options);
}
