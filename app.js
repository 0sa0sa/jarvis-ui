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
  // Scene shader — concentric instrument rings, all light computed
  // per-pixel: gaussian ring cores with exponential bloom, a rotating
  // tick bezel, radial beams, and the diamond core reticle.
  // ---------------------------------------------------------------------
  const FRAG = `
const vec3 TEAL = vec3(0.498, 0.878, 0.816);
const vec3 INDI = vec3(0.490, 0.537, 0.910);
const vec3 VIOL = vec3(0.612, 0.498, 0.878);
const vec3 ICE  = vec3(0.863, 0.910, 0.933);
const float TAU = 6.28318530718;

vec3 ringSeg(vec2 p, float S, float R, float rotA, float s0, float s1,
             vec3 hue, float wCss, float aBase, float grow) {
  float Rr = R * (1.0 + uLevel * 0.16 * grow);
  float mid = rotA + (s0 + s1) * 0.5 * TAU;
  float hf = (s1 - s0) * 0.5 * TAU;
  float d = arcDist(p, Rr, mid, hf) * S;
  float wpx = wCss * (1.0 + uLevel * 1.1) * uDpr;
  float bloom = (3.0 + uLevel * 36.0) * uDpr;
  float al = clamp(aBase + uLevel * 0.3, 0.0, 1.0);
  return hue * (exp(-d * d / (wpx * wpx * 2.0)) * al + exp(-d / bloom) * al * 0.35);
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = frag / uRes;

  // deep navy environment with a faint nebula veil
  vec2 cc = uRes * 0.5;
  float rr = length(frag - cc) / max(uRes.x, uRes.y);
  vec3 col = mix(vec3(0.040, 0.071, 0.125), vec3(0.008, 0.016, 0.039), smoothstep(0.0, 0.75, rr));
  float nv = fbm(uv * 3.0 + vec2(uTime * 0.006, -uTime * 0.004));
  col += vec3(0.10, 0.16, 0.30) * nv * nv * 0.06;
  col += vec3(0.75, 0.91, 1.0) * star2(frag, 110.0 * uDpr, 7.0, uTime) * 0.35;
  col += vec3(0.75, 0.91, 1.0) * star2(frag, 60.0 * uDpr, 3.0, uTime * 1.3) * 0.22;

  vec2 p = (frag - uStage.xy) / uStage.z;
  float S = uStage.z;
  float rad = length(p);
  float ang = atan(p.y, p.x);

  // slow radial light beams
  float beams = 0.0;
  for (int i = 0; i < 5; i++) {
    float ba = float(i) * 1.2566370614 + uTime * 0.04;
    float da = abs(atan(sin(ang - ba), cos(ang - ba)));
    beams += smoothstep(0.22, 0.0, da);
  }
  col += TEAL * beams * exp(-rad * 2.4) * (0.035 + uLevel * 0.05);

  // rotating tick bezel
  float tickR = 0.30 * (1.0 + uLevel * 0.16);
  float a2 = ang - uTime * 0.01;
  float da72 = (fract(a2 * 72.0 / TAU + 0.5) - 0.5) * TAU / 72.0;
  float cpx = abs(da72) * rad * S;
  float da12 = (fract(a2 * 12.0 / TAU + 0.5) - 0.5) * TAU / 12.0;
  float isMaj = step(abs(da12), 0.0218);
  float len = mix(4.0, 9.0, isMaj) * uDpr;
  float lw = mix(0.7, 1.1, isMaj) * uDpr;
  float rWin = smoothstep(-1.0, 0.5, (rad - tickR) * S) * smoothstep(len + 1.0, len - 0.5, (rad - tickR) * S);
  col += ICE * smoothstep(lw, lw * 0.35, cpx) * rWin * mix(0.10, 0.22, isMaj);

  // concentric rings: thin guides alternating with segmented arcs,
  // graduated teal (inner) -> indigo -> violet (outer)
  col += ringSeg(p, S, 0.145, uTime * 0.04, 0.0, 1.0, TEAL, 1.0, 0.22, 1.00);
  float r1 = -uTime * 0.07;
  col += ringSeg(p, S, 0.195, r1, 0.05, 0.40, TEAL, 2.2, 0.60, 1.12);
  col += ringSeg(p, S, 0.195, r1, 0.55, 0.95, TEAL, 2.2, 0.60, 1.12);
  col += ringSeg(p, S, 0.245, uTime * 0.05, 0.0, 1.0, INDI, 0.75, 0.16, 1.24);
  col += ringSeg(p, S, 0.30, -uTime * 0.035, 0.10, 0.85, INDI, 1.6, 0.40, 1.36);
  col += ringSeg(p, S, 0.355, uTime * 0.025, 0.0, 1.0, VIOL, 0.75, 0.14, 1.48);
  float r5 = -uTime * 0.018;
  col += ringSeg(p, S, 0.40, r5, 0.00, 0.30, VIOL, 1.4, 0.30, 1.60);
  col += ringSeg(p, S, 0.40, r5, 0.45, 0.60, VIOL, 1.4, 0.30, 1.60);
  col += ringSeg(p, S, 0.40, r5, 0.70, 1.00, VIOL, 1.4, 0.30, 1.60);

  // diamond core reticle
  float cr = 0.075 * (0.5 + uLevel * 0.35);
  float dsz = cr * 0.55;
  vec2 pr = rot2(p, -(0.785398163 + sin(uTime * 0.6) * 0.05));
  float dd = abs(abs(pr.x) + abs(pr.y) - dsz) * S;
  float dw = 1.2 * uDpr;
  float dglow = (10.0 + uLevel * 20.0) * uDpr;
  float dal = 0.75 + uLevel * 0.25;
  col += TEAL * (exp(-dd * dd / (dw * dw * 2.0)) * dal + exp(-dd / dglow) * dal * 0.30);

  float a4 = atan(pr.y, pr.x);
  float da4 = (fract(a4 * 4.0 / TAU + 0.5) - 0.5) * TAU / 4.0;
  float cpx4 = abs(da4) * rad * S;
  float rw4 = smoothstep(dsz * 1.10, dsz * 1.15, rad) * smoothstep(dsz * 1.55, dsz * 1.50, rad);
  col += TEAL * 0.35 * smoothstep(0.9 * uDpr, 0.3 * uDpr, cpx4) * rw4;

  float dotd = rad * S;
  float dotR = max(dsz * 0.22 * S, 1.0);
  col += vec3(0.90, 0.98, 1.0) * exp(-dotd * dotd / (dotR * dotR)) * (0.85 + uLevel * 0.15);

  col += mix(TEAL, INDI, 0.35) * exp(-rad / (0.075 * 2.2)) * (0.10 + uLevel * 0.12);

  // vignette + dither
  vec2 vc = uv - 0.5;
  col *= 1.0 - 0.30 * dot(vc, vc) * 2.0;
  col += (hash(frag) - 0.5) * 0.006;
  gl_FragColor = vec4(col, 1.0);
}
`;

  const R = window.GLKit.mount(canvas, FRAG, []);

  // ---------------------------------------------------------------------
  // Canvas sizing / stage (rings live between masthead and console)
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
  let accentActive = false;
  const SPEAKING_BASELINE = 0.12;

  // ---------------------------------------------------------------------
  // Oscilloscope readout (bottom instrument strip)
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
    const hue = accentActive ? "231,195,131" : "127,224,208";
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

    waveCtx.strokeStyle = "rgba(220,232,238,0.08)";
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
    pushWave((Math.sin(idlePhase * 3.2) * 0.15 + level) * (0.7 + level * 0.6));

    if (R) {
      const { gl, uni } = R;
      gl.uniform2f(uni.uRes, canvas.width, canvas.height);
      gl.uniform1f(uni.uTime, t * 0.001);
      gl.uniform1f(uni.uLevel, level);
      gl.uniform1f(uni.uAccent, accentActive ? 1 : 0);
      gl.uniform3f(uni.uStage, stageCX * DPR, stageCY * DPR, stageBase * DPR);
      gl.uniform1f(uni.uDpr, DPR);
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
  // Speech synthesis (読み上げ) — pulses the rings per spoken word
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
      setStatus("speaking", true, `SYS.04 / ${lang.toUpperCase()} / SPEAKING`);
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
      setStatus("standby", false, `SYS.04 / ${lang.toUpperCase()} / IDLE`);
      btnSpeak.classList.remove("on");
      clearInterval(fallbackPulseTimer);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------------------------------------------------------------
  // Mic input — real amplitude reacts the rings directly
  // ---------------------------------------------------------------------
  let isMicActive = false;
  let audioCtx = null, analyser = null, micStream = null, micRaf = null;
  let smoothedVol = 0;

  async function startMic() {
    if (isMicActive) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setStatus("mic denied", false, "SYS.04 / -- / ERROR");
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
    setStatus("listening", true, "SYS.04 / LIVE / LISTENING");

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
    setStatus("standby", false, "SYS.04 / JA-JP / IDLE");
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setStatus("standby", false, "SYS.04 / JA-JP / IDLE");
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
