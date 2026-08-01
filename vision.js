(() => {
  "use strict";

  const canvas = document.getElementById("scene");
  const waveCanvas = document.getElementById("wave");
  const waveCtx = waveCanvas.getContext("2d");
  const statusEl = document.getElementById("status");
  const chipEl = document.getElementById("title-chip");
  const dockEl = document.getElementById("dock");
  const railEl = document.getElementById("proto-rail");
  const textInput = document.getElementById("text-input");
  const btnSpeak = document.getElementById("btn-speak");
  const btnMic = document.getElementById("btn-mic");
  const btnStop = document.getElementById("btn-stop");

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------------
  // Scene renderer — a single full-screen fragment shader.
  // Everything visual (environment, star parallax, the orb's flowing
  // iridescent interior, fresnel rim, specular, halo, ground shadow)
  // is computed per-pixel; this is what buys the "made of light" finish
  // that layered 2D gradients can't reach.
  // ---------------------------------------------------------------------
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false });

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;
uniform vec2  uRes;      // device px
uniform float uTime;     // seconds
uniform float uLevel;    // 0..1 voice energy
uniform float uAccent;   // 1 while speaking/listening
uniform vec2  uPointer;  // -1..1 parallax
uniform vec2  uOrb;      // orb center, device px, y from top
uniform float uOrbR;     // orb radius, device px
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

const vec3 CY = vec3(0.43, 0.91, 0.98);
const vec3 VI = vec3(0.60, 0.50, 0.98);
const vec3 MA = vec3(0.94, 0.63, 0.99);
const vec3 DB = vec3(0.05, 0.06, 0.16);

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = frag / uRes;

  // environment: soft vertical falloff + slow aurora wash
  vec3 col = mix(vec3(0.045, 0.045, 0.088), vec3(0.015, 0.015, 0.030), uv.y);
  float aw = fbm(uv * 2.0 + vec2(uTime * 0.010, -uTime * 0.008) + uPointer * 0.05);
  col += mix(VI, CY, uv.x) * aw * aw * (0.05 + uLevel * 0.03);

  // stars on three parallax depths
  for (int L = 0; L < 3; L++) {
    float fl = float(L);
    float cell = (90.0 - fl * 25.0) * uDpr;
    vec2 off = uPointer * (6.0 + fl * 10.0) * uDpr + vec2(0.0, uTime * (1.5 + fl) * uDpr);
    vec2 gp = (frag + off) / cell;
    vec2 id = floor(gp);
    vec2 gv = fract(gp) - 0.5;
    float h = hash(id + fl * 17.0);
    vec2 spos = (vec2(fract(h * 13.7), fract(h * 71.3)) - 0.5) * 0.8;
    float d = length(gv - spos);
    float tw = 0.5 + 0.5 * sin(uTime * (1.0 + h * 2.0) + h * 40.0);
    col += vec3(0.87, 0.90, 1.0) * smoothstep(0.022 + fl * 0.012, 0.0, d) * tw * (0.22 + fl * 0.16);
  }

  vec2 q = (frag - uOrb) / uOrbR;
  float r2 = dot(q, q);
  float r = sqrt(r2);

  // ground shadow — anchors the sphere in the room
  vec2 sp = (frag - (uOrb + vec2(0.0, uOrbR * 2.05))) / uOrbR;
  sp.y *= 4.5;
  col *= 1.0 - (1.0 - smoothstep(0.0, 1.15, length(sp))) * (0.45 + uLevel * 0.10);

  // halo — the orb lights the air around it
  float glow = exp(-max(r - 1.0, 0.0) * 3.2) * step(1.0, r);
  col += mix(CY, VI, fbm(q * 1.5 + uTime * 0.05)) * glow * (0.10 + uLevel * 0.30);

  if (r < 1.02) {
    float z = sqrt(max(0.0, 1.0 - r2));
    vec3 n = vec3(q, z);

    // refraction: the sphere magnifies its own interior toward the center
    vec2 pin = q * (0.75 + 0.25 * z);
    float t = uTime * (0.16 + uLevel * 0.55);

    // domain-warped fbm — continuous silk-like plasma, no discrete blobs
    vec2 w = vec2(
      fbm(pin * 1.7 + vec2(0.0, t * 0.7)),
      fbm(pin * 1.7 - vec2(t * 0.6, 0.0))
    );
    float f1 = fbm(pin * 2.3 + 2.3 * w + vec2(t * 0.35, -t * 0.20));
    float f2 = fbm(pin * 3.8 - 1.6 * w + vec2(-t * 0.25, t * 0.30));

    vec3 pc = mix(DB, VI, smoothstep(0.25, 0.80, f1));
    pc = mix(pc, CY, smoothstep(0.45, 0.95, f2) * 0.85);
    pc = mix(pc, MA, smoothstep(0.60, 1.00, w.x) * 0.45);

    // white heart that ignites as the voice pushes
    pc += vec3(1.0) * exp(-r2 * 2.2) * (0.10 + 0.60 * uLevel) * smoothstep(0.30, 0.90, f1 + uLevel * 0.4);

    pc *= 0.80 + 1.00 * uLevel;       // energy
    pc *= 0.45 + 0.55 * z;            // spherical volume shading

    // fresnel rim + key-light specular = glass
    float fr = pow(1.0 - z, 3.0);
    pc += vec3(0.75, 0.85, 1.0) * fr * (0.35 + 0.45 * uLevel + 0.10 * uAccent);
    vec3 Ld = normalize(vec3(-0.45, -0.55, 0.72));
    vec3 R = reflect(vec3(0.0, 0.0, -1.0), n);
    pc += vec3(1.0) * pow(max(dot(R, Ld), 0.0), 70.0) * 0.9;

    col = mix(col, pc, smoothstep(1.02, 0.995, r));
  }

  // vignette + dither (kills gradient banding)
  vec2 vc = uv - 0.5;
  col *= 1.0 - 0.32 * dot(vc, vc) * 2.2;
  col += (hash(frag) - 0.5) * 0.006;

  gl_FragColor = vec4(col, 1.0);
}
`;

  let program = null;
  let uni = {};
  if (gl) {
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error("shader:", gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (vs && fs) {
      program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.error("link:", gl.getProgramInfoLog(program));
        program = null;
      }
    }
    if (program) {
      gl.useProgram(program);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(program, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      for (const name of ["uRes", "uTime", "uLevel", "uAccent", "uPointer", "uOrb", "uOrbR", "uDpr"]) {
        uni[name] = gl.getUniformLocation(program, name);
      }
    }
  }

  // ---------------------------------------------------------------------
  // Canvas sizing
  // ---------------------------------------------------------------------
  let W = 0, H = 0;
  const DPR = Math.min(window.devicePixelRatio || 1, 1.75);
  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener("resize", resize);

  // ---------------------------------------------------------------------
  // Audio-reactive level state
  // ---------------------------------------------------------------------
  let level = 0;
  let targetLevel = 0;
  let idlePhase = 0;
  let accentActive = false;
  const SPEAKING_BASELINE = 0.12;

  // ---------------------------------------------------------------------
  // Head-motion parallax — pointer drives a smoothed offset; with no
  // pointer activity the view drifts on its own.
  // ---------------------------------------------------------------------
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, lastAt: -1e9 };
  window.addEventListener("pointermove", (e) => {
    pointer.tx = (e.clientX / W) * 2 - 1;
    pointer.ty = (e.clientY / H) * 2 - 1;
    pointer.lastAt = performance.now();
  });

  function updateParallax(t) {
    if (REDUCED) { pointer.x = 0; pointer.y = 0; return; }
    if (t - pointer.lastAt > 4000) {
      pointer.tx = Math.sin(t * 0.00011) * 0.35;
      pointer.ty = Math.cos(t * 0.00009) * 0.25;
    }
    pointer.x = lerp(pointer.x, pointer.tx, 0.05);
    pointer.y = lerp(pointer.y, pointer.ty, 0.05);
  }

  function orbGeometry(t) {
    const r = clamp(Math.min(W, H) * 0.165, 80, 190) * (1 + level * 0.07);
    const bob = REDUCED ? 0 : Math.sin(t * 0.0008) * (6 - level * 3);
    const x = W / 2 + pointer.x * 14;
    const y = H * 0.42 + pointer.y * 10 + bob;
    return { x, y, r };
  }

  // ---------------------------------------------------------------------
  // Waveform — rounded glass bars in the dock
  // ---------------------------------------------------------------------
  const waveHistory = new Array(48).fill(0);
  function pushWave(v) {
    waveHistory.push(clamp(v, 0, 1));
    if (waveHistory.length > 48) waveHistory.shift();
  }
  function drawWave() {
    const w = waveCanvas.clientWidth, h = waveCanvas.clientHeight;
    if (!w) return;
    const d = Math.min(window.devicePixelRatio || 1, 2);
    if (waveCanvas.width !== w * d || waveCanvas.height !== h * d) {
      waveCanvas.width = w * d;
      waveCanvas.height = h * d;
      waveCtx.setTransform(d, 0, 0, d, 0, 0);
    }
    waveCtx.clearRect(0, 0, w, h);
    const hue = accentActive ? "125,211,252" : "255,255,255";
    const n = waveHistory.length;
    const step = w / n;
    waveCtx.lineCap = "round";
    waveCtx.lineWidth = Math.min(3, step * 0.45);
    for (let i = 0; i < n; i++) {
      const v = waveHistory[i];
      const bh = 3 + v * (h - 8);
      const x = step * i + step / 2;
      waveCtx.strokeStyle = `rgba(${hue},${0.22 + v * 0.65})`;
      waveCtx.beginPath();
      waveCtx.moveTo(x, h / 2 - bh / 2);
      waveCtx.lineTo(x, h / 2 + bh / 2);
      waveCtx.stroke();
    }
  }

  // ---------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------
  let lastT = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;
    idlePhase += dt;
    updateParallax(t);

    if (isSpeaking) {
      targetLevel = lerp(targetLevel, SPEAKING_BASELINE, dt * 2.2);
    }
    const idleTarget = isSpeaking || isMicActive ? targetLevel : 0.05 + 0.04 * Math.sin(idlePhase * 1.1);
    level = lerp(level, idleTarget, isMicActive ? 0.35 : isSpeaking ? 0.25 : 0.1);
    pushWave((Math.sin(idlePhase * 3.2) * 0.12 + level) * (0.7 + level * 0.6));

    if (gl && program) {
      const o = orbGeometry(t);
      gl.uniform2f(uni.uRes, canvas.width, canvas.height);
      gl.uniform1f(uni.uTime, t * 0.001 * (REDUCED ? 0.4 : 1));
      gl.uniform1f(uni.uLevel, level);
      gl.uniform1f(uni.uAccent, accentActive ? 1 : 0);
      gl.uniform2f(uni.uPointer, pointer.x, pointer.y);
      gl.uniform2f(uni.uOrb, o.x * DPR, o.y * DPR);
      gl.uniform1f(uni.uOrbR, o.r * DPR);
      gl.uniform1f(uni.uDpr, DPR);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    drawWave();

    // spatial tilt on the DOM panels
    const px = pointer.x, py = pointer.y;
    dockEl.style.transform =
      `translate3d(${-px * 10}px, ${-py * 6}px, 0) rotateX(${-py * 1.6}deg) rotateY(${px * 2.2}deg)`;
    chipEl.style.transform = `translate3d(${-px * 6}px, ${-py * 4}px, 0)`;
    railEl.style.transform = `translateY(-50%) translate3d(${-px * 4}px, ${-py * 3}px, 0)`;

    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------
  // Speech synthesis — the orb blooms on every spoken word
  // ---------------------------------------------------------------------
  let isSpeaking = false;
  let lastBoundaryAt = 0;
  let fallbackPulseTimer = null;

  function setStatus(text, state) {
    statusEl.textContent = text;
    chipEl.dataset.state = state;
    accentActive = state === "speaking" || state === "listening";
  }

  function pickVoice(lang) {
    const voices = speechSynthesis.getVoices();
    return voices.find(v => v.lang === lang) || voices.find(v => v.lang.startsWith(lang.slice(0, 2)));
  }

  function speak() {
    const text = textInput.value.trim();
    if (!text) return;
    stopMic();
    speechSynthesis.cancel();

    const isJa = /[぀-ヿ㐀-鿿]/.test(text);
    const lang = isJa ? "ja-JP" : "en-US";
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    const v = pickVoice(lang);
    if (v) utter.voice = v;

    utter.onstart = () => {
      isSpeaking = true;
      targetLevel = 0.32;
      setStatus("speaking", "speaking");
      btnSpeak.classList.add("on");
      clearInterval(fallbackPulseTimer);
      fallbackPulseTimer = setInterval(() => {
        if (performance.now() - lastBoundaryAt > 420) {
          targetLevel = clamp(targetLevel + 0.35, 0, 1);
        }
      }, 260);
    };
    utter.onboundary = () => {
      lastBoundaryAt = performance.now();
      targetLevel = clamp(0.55 + Math.random() * 0.35, 0, 1);
    };
    utter.onend = utter.onerror = () => {
      isSpeaking = false;
      targetLevel = 0;
      setStatus("standby", "idle");
      btnSpeak.classList.remove("on");
      clearInterval(fallbackPulseTimer);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------------------------------------------------------------
  // Mic input — live amplitude drives the orb directly
  // ---------------------------------------------------------------------
  let isMicActive = false;
  let audioCtx = null, analyser = null, micStream = null, micRaf = null;
  let smoothedVol = 0;

  async function startMic() {
    if (isMicActive) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setStatus("mic denied", "error");
      return;
    }
    speechSynthesis.cancel();
    isSpeaking = false;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioCtx.createMediaStreamSource(micStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);

    isMicActive = true;
    btnMic.classList.add("on");
    setStatus("listening", "listening");

    const buf = new Uint8Array(analyser.fftSize);
    const tick = () => {
      if (!isMicActive) return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const vol = clamp(rms * 4.5, 0, 1);
      smoothedVol = lerp(smoothedVol, vol, 0.4);
      targetLevel = smoothedVol;
      micRaf = requestAnimationFrame(tick);
    };
    tick();
  }

  function stopMic() {
    if (!isMicActive) return;
    isMicActive = false;
    cancelAnimationFrame(micRaf);
    if (micStream) micStream.getTracks().forEach(tr => tr.stop());
    if (audioCtx) audioCtx.close();
    micStream = null; audioCtx = null; analyser = null;
    targetLevel = 0;
    btnMic.classList.remove("on");
    setStatus("standby", "idle");
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setStatus("standby", "idle");
  }

  // ---------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------
  btnSpeak.addEventListener("click", speak);
  btnMic.addEventListener("click", () => (isMicActive ? stopMic() : startMic()));
  btnStop.addEventListener("click", stopAll);

  // Enter reads the text aloud; Shift+Enter inserts a newline.
  // isComposing guard keeps Japanese IME confirmation from triggering it.
  textInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      speak();
    }
  });

  function autosize() {
    textInput.style.height = "auto";
    textInput.style.height = textInput.scrollHeight + "px";
  }
  textInput.addEventListener("input", autosize);

  if (speechSynthesis.onvoiceschanged !== undefined) {
    speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
  }

  resize();
  autosize();
  requestAnimationFrame(frame);
})();
