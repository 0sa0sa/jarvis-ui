(() => {
  "use strict";

  const canvas = document.getElementById("scene");
  const waveCanvas = document.getElementById("wave");
  const waveCtx = waveCanvas.getContext("2d");
  const statusEl = document.getElementById("status");
  const sysLineEl = document.getElementById("sys-line");
  const levelReadoutEl = document.getElementById("level-readout");
  const textInput = document.getElementById("text-input");
  const btnSpeak = document.getElementById("btn-speak");
  const btnMic = document.getElementById("btn-mic");
  const btnStop = document.getElementById("btn-stop");

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------------------------------------------------------------------
  // Scene shader — the blueprint dial. A fixed key light (upper-left)
  // shades every element; bezel teeth get a parabolic cross-section
  // profile so they read as beveled metal, and the whole dial sits on a
  // drafting-grid backdrop. uSpin (integrated in JS) drives the yellow
  // active arc so its speed can track speech level without phase jumps.
  // ---------------------------------------------------------------------
  const FRAG = `
const vec3 ICEb = vec3(0.918, 0.965, 0.961);
const vec3 TEB  = vec3(0.361, 0.788, 0.761);
const vec3 YEL  = vec3(0.910, 0.761, 0.353);
const float TAU = 6.28318530718;
const float LIT = -2.35;
uniform float uSpin;

float lf(float a) { return 0.22 + 0.85 * max(0.0, cos(a - LIT)); }

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = frag / uRes;

  vec2 cc = vec2(uRes.x * 0.5, uRes.y * 0.45);
  float rr = length(frag - cc) / max(uRes.x, uRes.y);
  vec3 col = mix(vec3(0.031, 0.082, 0.090), vec3(0.008, 0.024, 0.027), smoothstep(0.0, 0.8, rr));

  // drafting grid
  vec2 gp = frag / uDpr;
  float gx = min(mod(gp.x, 46.0), 46.0 - mod(gp.x, 46.0));
  float gy = min(mod(gp.y, 46.0), 46.0 - mod(gp.y, 46.0));
  col += TEB * 0.05 * (smoothstep(0.8, 0.0, gx) + smoothstep(0.8, 0.0, gy));

  // schematic decorations: faint survey circles + crosshairs per cell
  vec2 cell = floor(gp / 230.0);
  float ch = hash(cell + 11.0);
  vec2 co = (vec2(hash(cell + 3.0), hash(cell + 5.0)) - 0.5) * 140.0;
  vec2 cp = mod(gp, 230.0) - 115.0 - co;
  float cR = 24.0 + ch * 30.0;
  float dec = step(0.55, ch) * (smoothstep(0.9, 0.0, abs(length(cp) - cR)) * 0.10
    + smoothstep(0.9, 0.0, min(abs(cp.x), abs(cp.y))) * step(length(cp), cR * 1.5) * 0.06);
  col += TEB * dec;

  vec2 p = (frag - uStage.xy) / uStage.z;
  float S = uStage.z;
  float rad = length(p);
  float ang = atan(p.y, p.x);

  // dial drop shadow
  col *= 1.0 - 0.30 * exp(-rad * rad * 3.5);

  // bezel teeth — parabolic bevel profile × directional key light
  float rMid = 0.40 * (1.0 + uLevel * 0.05);
  float wpx = 0.05 * S * (1.0 + uLevel * 0.2);
  float aT = ang - uTime * 0.05;
  float cellT = fract(aT * 48.0 / TAU);
  float tm = smoothstep(0.13, 0.20, cellT) * (1.0 - smoothstep(0.80, 0.87, cellT));
  float x = (rad - rMid) * S / (wpx * 0.5);
  float prof = max(0.0, 1.0 - x * x);
  col += ICEb * tm * prof * prof * lf(ang) * (0.85 + uLevel * 0.30);
  col += ICEb * exp(-abs(rad - rMid) * S / ((5.0 + uLevel * 16.0) * uDpr)) * 0.10 * lf(ang) * tm;

  // tick ring
  float tickR = 0.345 * (1.0 + uLevel * 0.045);
  float da72 = (fract(ang * 72.0 / TAU + 0.5) - 0.5) * TAU / 72.0;
  float cpx = abs(da72) * rad * S;
  float da12 = (fract(ang * 12.0 / TAU + 0.5) - 0.5) * TAU / 12.0;
  float isMaj = step(abs(da12), 0.0218);
  float len = mix(5.0, 10.0, isMaj) * uDpr;
  float lw = mix(0.8, 1.4, isMaj) * uDpr;
  float rWin = smoothstep(-1.0, 0.5, (rad - tickR) * S) * smoothstep(len + 1.0, len - 0.5, (rad - tickR) * S);
  col += ICEb * smoothstep(lw, lw * 0.35, cpx) * rWin * lf(ang) * mix(0.30, 0.60, isMaj);

  // segmented teal collar
  float Rb = 0.30 * (1.0 + uLevel * 0.04);
  float wb = 0.022 * S;
  float aB = ang + uTime * 0.09;
  float cellB = fract(aB * 40.0 / TAU);
  float bm = smoothstep(0.20, 0.26, cellB) * (1.0 - smoothstep(0.74, 0.80, cellB));
  float xb = (rad - Rb) * S / (wb * 0.5);
  float profb = max(0.0, 1.0 - xb * xb);
  col += TEB * bm * profb * lf(ang) * (0.35 + uLevel * 0.45);

  // status LEDs on the collar
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float la = hash(vec2(fi, 9.1)) * TAU;
    float sp = 0.6 + hash(vec2(fi, 4.2)) * 0.8;
    float ph = hash(vec2(fi, 6.6)) * TAU;
    float blink = 0.4 + 0.6 * (0.5 + 0.5 * sin(uTime * 2.4 * sp + ph));
    vec2 lp = vec2(cos(la), sin(la)) * Rb;
    float dpx = length(p - lp) * S;
    float sz = max(wb * 0.4, 1.5 * uDpr);
    col += YEL * blink * (0.6 + uLevel * 0.4)
         * (exp(-dpx * dpx / (sz * sz * 2.0)) + exp(-dpx / ((8.0 + uLevel * 10.0) * uDpr)) * 0.4);
  }

  // active arc — its length tracks the voice level
  float alen = (0.06 + uLevel * 0.30) * TAU;
  float dA = arcDist(p, Rb, uSpin + alen * 0.5, alen * 0.5) * S;
  float wA = wb * 0.575;
  col += YEL * ((0.75 + uLevel * 0.25) * exp(-dA * dA / (wA * wA * 2.0))
              + exp(-dA / ((10.0 + uLevel * 24.0) * uDpr)) * 0.45);

  // bright ring with a specular glint facing the key light
  float Rr2 = 0.235 * (1.0 + uLevel * 0.06);
  float dR = abs(rad - Rr2) * S;
  float wR = (1.6 + uLevel * 1.2) * uDpr;
  col += ICEb * (exp(-dR * dR / (wR * wR * 2.0)) * (0.55 + uLevel * 0.35)
               + exp(-dR / ((8.0 + uLevel * 26.0) * uDpr)) * 0.30);
  float dg = abs(atan(sin(ang - LIT), cos(ang - LIT)));
  col += vec3(1.0) * exp(-dR * dR / (wR * wR * 2.0)) * smoothstep(0.26, 0.0, dg) * 0.8;

  // recessed core lens
  float Rl = 0.14 * (1.0 + uLevel * 0.10);
  if (rad < Rl * 1.01) {
    vec2 pl = p / Rl;
    float t1 = exp(-length(pl + vec2(0.35, 0.42)) * 0.9);
    vec3 lc = vec3(0.016, 0.045, 0.049);
    lc += TEB * t1 * (0.20 + uLevel * 0.28);
    lc += TEB * (smoothstep(0.02, 0.0, abs(length(pl) - 0.40))
               + smoothstep(0.02, 0.0, abs(length(pl) - 0.70))) * (0.20 + uLevel * 0.20);

    vec2 pc = rot2(pl, uTime * 0.10);
    float ac = atan(pc.y, pc.x);
    float dac = (fract(ac * 4.0 / TAU + 0.5) - 0.5) * TAU / 4.0;
    float ccpx = abs(dac) * rad * S;
    float rwc = smoothstep(0.76, 0.80, length(pl)) * (1.0 - smoothstep(0.94, 0.98, length(pl)));
    lc += ICEb * (0.35 + uLevel * 0.40) * smoothstep(1.2 * uDpr, 0.4 * uDpr, ccpx) * rwc;

    float ddot = rad * S;
    float ds = (1.6 + uLevel * 1.4) * uDpr;
    lc += YEL * (exp(-ddot * ddot / (ds * ds * 2.0)) * 0.9
               + exp(-ddot / ((6.0 + uLevel * 12.0) * uDpr)) * 0.5);
    col = mix(col, lc, smoothstep(Rl * 1.01, Rl * 0.99, rad));
  }

  vec2 vc = uv - 0.5;
  col *= 1.0 - 0.30 * dot(vc, vc) * 2.0;
  col += (hash(frag) - 0.5) * 0.006;
  gl_FragColor = vec4(col, 1.0);
}
`;

  const R = window.GLKit.mount(canvas, FRAG, ["uSpin"]);

  // ---------------------------------------------------------------------
  // Canvas sizing / stage
  // ---------------------------------------------------------------------
  let W = 0, H = 0;
  const DPR = Math.min(window.devicePixelRatio || 1, 1.75);
  let stageCX = 0, stageCY = 0, stageBase = 0;
  const mastheadEl = document.querySelector(".masthead");
  const consoleEl = document.querySelector(".console");

  function updateStage() {
    const top = mastheadEl.getBoundingClientRect().bottom + 24;
    const bottom = consoleEl.getBoundingClientRect().top - 24;
    stageCX = W / 2;
    stageCY = (top + bottom) / 2;
    stageBase = Math.min(W * 0.92, Math.max(120, bottom - top));
  }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    if (R) R.resize(Math.round(W * DPR), Math.round(H * DPR));
    updateStage();
  }
  window.addEventListener("resize", resize);

  // ---------------------------------------------------------------------
  // Audio-reactive level state
  // ---------------------------------------------------------------------
  let level = 0;
  let targetLevel = 0;
  let idlePhase = 0;
  let activeRot = 0;
  let accentActive = false;
  const SPEAKING_BASELINE = 0.12;

  // ---------------------------------------------------------------------
  // Oscilloscope readout
  // ---------------------------------------------------------------------
  const waveHistory = new Array(96).fill(0);
  function pushWave(v) {
    waveHistory.push(v);
    if (waveHistory.length > 96) waveHistory.shift();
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
    const hue = accentActive ? "232,194,90" : "92,201,194";
    const mid = h / 2;
    waveCtx.beginPath();
    waveHistory.forEach((v, i) => {
      const x = (i / (waveHistory.length - 1)) * w;
      const y = mid - v * (h * 0.42);
      i === 0 ? waveCtx.moveTo(x, y) : waveCtx.lineTo(x, y);
    });
    waveCtx.strokeStyle = `rgba(${hue},0.8)`;
    waveCtx.lineWidth = 1.2;
    waveCtx.shadowColor = `rgba(${hue},0.7)`;
    waveCtx.shadowBlur = 5;
    waveCtx.stroke();

    waveCtx.strokeStyle = "rgba(234,246,245,0.08)";
    waveCtx.lineWidth = 1;
    waveCtx.beginPath();
    waveCtx.moveTo(0, mid);
    waveCtx.lineTo(w, mid);
    waveCtx.stroke();
  }

  // ---------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------
  let lastT = performance.now();
  let readoutTick = 0;
  function frame(t) {
    const dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;
    idlePhase += dt;

    if (isSpeaking) {
      targetLevel = lerp(targetLevel, SPEAKING_BASELINE, dt * 2.2);
    }
    const idleTarget = isSpeaking || isMicActive ? targetLevel : 0.05 + 0.04 * Math.sin(idlePhase * 1.1);
    level = lerp(level, idleTarget, isMicActive ? 0.35 : isSpeaking ? 0.25 : 0.1);
    activeRot += dt * (0.12 + level * 0.25);
    pushWave((Math.sin(idlePhase * 3.2) * 0.15 + level) * (0.7 + level * 0.6));

    if (R) {
      const { gl, uni } = R;
      gl.uniform2f(uni.uRes, canvas.width, canvas.height);
      gl.uniform1f(uni.uTime, t * 0.001);
      gl.uniform1f(uni.uLevel, level);
      gl.uniform1f(uni.uAccent, accentActive ? 1 : 0);
      gl.uniform3f(uni.uStage, stageCX * DPR, stageCY * DPR, stageBase * DPR);
      gl.uniform1f(uni.uDpr, DPR);
      gl.uniform1f(uni.uSpin, activeRot);
      R.draw();
    }

    drawWave();

    readoutTick += dt;
    if (readoutTick > 0.08) {
      readoutTick = 0;
      levelReadoutEl.textContent = `LVL ${String(Math.round(level * 100)).padStart(3, "0")}`;
    }

    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------
  // Speech synthesis (読み上げ) — swells the active arc per spoken word
  // ---------------------------------------------------------------------
  let isSpeaking = false;
  let lastBoundaryAt = 0;
  let fallbackPulseTimer = null;

  function setStatus(text, active, sysState) {
    statusEl.textContent = text;
    statusEl.classList.toggle("active", !!active);
    accentActive = !!active;
    if (sysLineEl && sysState) sysLineEl.textContent = sysState;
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
      setStatus("speaking", true, `SYS.11 / ${lang.toUpperCase()} / SPEAKING`);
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
      setStatus("standby", false, `SYS.11 / ${lang.toUpperCase()} / IDLE`);
      btnSpeak.classList.remove("on");
      clearInterval(fallbackPulseTimer);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------------------------------------------------------------
  // Mic input — real amplitude reacts the dial directly
  // ---------------------------------------------------------------------
  let isMicActive = false;
  let audioCtx = null, analyser = null, micStream = null, micRaf = null;
  let smoothedVol = 0;

  async function startMic() {
    if (isMicActive) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setStatus("mic denied", false, "SYS.11 / -- / ERROR");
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
    setStatus("listening", true, "SYS.11 / LIVE / LISTENING");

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
    setStatus("standby", false, "SYS.11 / JA-JP / IDLE");
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setStatus("standby", false, "SYS.11 / JA-JP / IDLE");
  }

  // ---------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------
  btnSpeak.addEventListener("click", speak);
  btnMic.addEventListener("click", () => (isMicActive ? stopMic() : startMic()));
  btnStop.addEventListener("click", stopAll);
  if (speechSynthesis.onvoiceschanged !== undefined) {
    speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
  }

  resize();
  requestAnimationFrame(frame);
})();
