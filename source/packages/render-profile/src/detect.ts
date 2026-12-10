import type { BenchmarkResult, Capabilities } from './types';

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|microsoft basic render|mesa offscreen/i;

export function detectCapabilities(): Capabilities {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const base: Capabilities = {
    webgl2: false,
    gpuRenderer: 'unknown',
    isSoftwareRenderer: false,
    maxTextureSize: 0,
    maxSamples: 0,
    floatRenderTargets: false,
    deviceMemoryGB: nav?.deviceMemory ?? null,
    cores: nav?.hardwareConcurrency ?? 2,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    touchPrimary: typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches,
    onBattery: false,
  };
  if (typeof document === 'undefined') return base;

  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
  if (!gl) return base;

  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  const caps: Capabilities = {
    ...base,
    webgl2: true,
    gpuRenderer: renderer,
    isSoftwareRenderer: SOFTWARE_RE.test(renderer),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    maxSamples: gl.getParameter(gl.MAX_SAMPLES) as number,
    floatRenderTargets: !!gl.getExtension('EXT_color_buffer_float'),
  };
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return caps;
}

export async function detectBattery(): Promise<boolean> {
  try {
    const b = await (navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean }> }).getBattery?.();
    return b ? !b.charging : false;
  } catch {
    return false;
  }
}

/**
 * ~300 ms fixed micro-benchmark: draws many instanced quads with a
 * fragment-heavy shader into an offscreen target and times sync'd frames.
 * Returns null if anything fails (caller falls back to heuristics).
 */
export function runBenchmark(frames = 12): BenchmarkResult | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 1024;
    const gl = canvas.getContext('webgl2');
    if (!gl) return null;

    const vs = `#version 300 es
      in vec2 p; uniform float t; flat out float id;
      void main(){ id=float(gl_InstanceID); float a=id*0.001+t;
        vec2 o=vec2(sin(a*13.0),cos(a*7.0))*0.8;
        gl_Position=vec4(p*0.12+o,0.0,1.0); }`;
    const fs = `#version 300 es
      precision highp float; flat in float id; out vec4 c;
      void main(){ float v=id; for(int i=0;i<24;i++){ v=fract(sin(v*12.9898)*43758.5453);} c=vec4(v,v*0.5,0.2,1.0); }`;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const tLoc = gl.getUniformLocation(prog, 't');
    gl.viewport(0, 0, 1024, 1024);
    gl.enable(gl.BLEND);

    const px = new Uint8Array(4);
    const times: number[] = [];
    for (let i = 0; i < frames; i++) {
      gl.uniform1f(tLoc, i * 0.1);
      const t0 = performance.now();
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 4000);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // forces GPU sync
      times.push(performance.now() - t0);
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    times.shift(); // discard warm-up
    times.sort((a, b) => a - b);
    return { frameMs: times[Math.floor(times.length / 2)] ?? 0 };
  } catch {
    return null;
  }
}
