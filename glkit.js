// Minimal WebGL bootstrap shared by the prototype pages.
// Each page supplies only a fragment-shader body; the scene is a single
// full-screen triangle evaluated per-pixel.
(() => {
  "use strict";

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  // Shared uniforms + helpers prepended to every page shader.
  const COMMON = `
precision highp float;
uniform vec2  uRes;     // device px
uniform float uTime;    // seconds
uniform float uLevel;   // 0..1 voice energy
uniform float uAccent;  // 1 while speaking/listening
uniform vec3  uStage;   // center x, center y (device px, y from top), base size (device px)
uniform float uDpr;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = m * p;
    a *= 0.5;
  }
  return v;
}

vec2 rot2(vec2 p, float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c) * p;
}

// Distance (stage units) to an arc of radius R centered on angle mid with
// half-span hf. hf = PI yields a full circle; endpoints get round caps.
float arcDist(vec2 p, float R, float mid, float hf) {
  p = rot2(p, -mid);
  float a = atan(p.y, p.x);
  if (abs(a) <= hf) return abs(length(p) - R);
  vec2 e = R * vec2(cos(hf), sin(hf) * sign(a));
  return length(p - e);
}

// Hash-grid star field; returns twinkling point intensity for this pixel.
float star2(vec2 frag, float cellPx, float seed, float t) {
  vec2 gp = frag / cellPx;
  vec2 id = floor(gp);
  vec2 gv = fract(gp) - 0.5;
  float h = hash(id + seed);
  vec2 sp = (vec2(fract(h * 13.7), fract(h * 71.3)) - 0.5) * 0.8;
  float d = length(gv - sp);
  float tw = 0.5 + 0.5 * sin(t * (1.0 + h * 2.0) + h * 40.0);
  return smoothstep(0.03, 0.0, d) * tw;
}
`;

  const BASE_UNIFORMS = ["uRes", "uTime", "uLevel", "uAccent", "uStage", "uDpr"];

  function mount(canvas, fragBody, extraUniforms) {
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
    if (!gl) {
      console.warn("GLKit: WebGL unavailable");
      return null;
    }
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error("GLKit shader:", gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, COMMON + fragBody);
    if (!vs || !fs) return null;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("GLKit link:", gl.getProgramInfoLog(program));
      return null;
    }
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uni = {};
    for (const name of BASE_UNIFORMS.concat(extraUniforms || [])) {
      uni[name] = gl.getUniformLocation(program, name);
    }

    return {
      gl,
      uni,
      resize(wPx, hPx) {
        canvas.width = wPx;
        canvas.height = hPx;
        gl.viewport(0, 0, wPx, hPx);
      },
      draw() {
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
    };
  }

  window.GLKit = { mount };
})();
