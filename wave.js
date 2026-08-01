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
  // Scene shader — the organic "torn shell" evaluated exactly per-pixel:
  // two harmonic-wobble contours bound a grainy band, a fluted collar
  // and bright ring sit inside, and the core is a lit, faceted sphere.
  // The wobble time uWobT is integrated in JS so speech smoothly
  // accelerates the churn without phase jumps.
  // ---------------------------------------------------------------------
  const FRAG = `
const vec3 MOSS = vec3(0.180, 0.420, 0.365);
const vec3 TEA  = vec3(0.369, 0.839, 0.741);
const vec3 MINT = vec3(0.780, 1.000, 0.914);
const float TAU = 6.28318530718;
uniform float uWobT;

float wob(float a, float seed) {
  return 0.55 * sin(a * 3.0 + uWobT * 0.65 + seed)
       + 0.28 * sin(a * 7.0 - uWobT * 1.05 + seed * 1.3)
       + 0.17 * sin(a * 13.0 + uWobT * 1.55 + seed * 2.1);
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = frag / uRes;

  vec2 cc = uRes * 0.5;
  float rr = length(frag - cc) / max(uRes.x, uRes.y);
  vec3 col = mix(vec3(0.031, 0.071, 0.059), vec3(0.008, 0.020, 0.016), smoothstep(0.0, 0.75, rr));
  col += vec3(0.86, 0.96, 0.93) * star2(frag, 120.0 * uDpr, 5.0, uTime) * 0.25;

  vec2 p = (frag - uStage.xy) / uStage.z;
  float S = uStage.z;
  float rad = length(p);
  float ang = atan(p.y, p.x);

  // torn shell: band between two wobbling contours
  float ampO = 0.050 + uLevel * 0.09;
  float ampI = 0.045 + uLevel * 0.09;
  float Ro = 0.40 * (1.0 + wob(ang, 1.7) * ampO);
  float Ri = 0.33 * (1.0 + wob(ang, 4.2) * ampI);
  float e = 1.5 / S;
  float band = smoothstep(Ri - e, Ri + e, rad) * (1.0 - smoothstep(Ro - e, Ro + e, rad));
  col += MOSS * band * (0.10 + uLevel * 0.16);

  // grain sparkle inside the band
  float g = hash(floor(p * 140.0));
  float twg = 0.5 + 0.5 * sin(uTime * 2.0 * (0.5 + g) + g * 40.0);
  col += mix(TEA, MINT, uAccent) * band * step(0.982, g) * twg * (0.25 + uLevel * 0.35);

  // contour edge light
  float dOut = abs(rad - Ro) * S;
  float wOut = 1.1 * uDpr;
  col += TEA * (exp(-dOut * dOut / (wOut * wOut * 2.0)) * (0.28 + uLevel * 0.35)
              + exp(-dOut / ((4.0 + uLevel * 20.0) * uDpr)) * 0.20);
  float dIn = abs(rad - Ri) * S;
  float wIn = 1.0 * uDpr;
  col += MOSS * 1.6 * exp(-dIn * dIn / (wIn * wIn * 2.0)) * (0.35 + uLevel * 0.30);

  // fluted collar
  float Rro = 0.30 * (1.0 + uLevel * 0.05);
  float Rri = 0.235 * (1.0 + uLevel * 0.03);
  float ridx = floor(ang * 64.0 / TAU + 0.5);
  float shade = 0.5 + 0.5 * hash(vec2(ridx, 3.7));
  float daR = (fract(ang * 64.0 / TAU + 0.5) - 0.5) * TAU / 64.0;
  float rpx = abs(daR) * rad * S;
  float rwR = smoothstep(Rri - e, Rri + e, rad) * (1.0 - smoothstep(Rro - e, Rro + e, rad));
  col += mix(TEA, MINT, uAccent) * smoothstep(1.4 * uDpr, 0.5 * uDpr, rpx) * rwR * (0.12 + uLevel * 0.25) * shade;

  // crisp bright ring
  float Rb = 0.215 * (1.0 + uLevel * 0.06);
  float db = abs(rad - Rb) * S;
  vec3 bh = mix(TEA, MINT, uAccent);
  float bw = (1.6 + uLevel * 1.4) * uDpr;
  col += bh * (exp(-db * db / (bw * bw * 2.0)) * (0.7 + uLevel * 0.3)
             + exp(-db / ((10.0 + uLevel * 30.0) * uDpr)) * 0.35);

  // core sphere: lit, faceted
  float Rs = 0.155 * (1.0 + uLevel * 0.08);
  col += bh * exp(-max(rad - Rs, 0.0) / 0.09) * (0.20 + uLevel * 0.25) * step(Rs, rad);
  if (rad < Rs * 1.01) {
    vec2 ps = p / Rs;
    float z = sqrt(max(0.0, 1.0 - dot(ps, ps)));
    vec3 n = vec3(ps, z);
    vec3 L = normalize(vec3(-0.45, -0.50, 0.74));
    float dif = clamp(dot(n, L), 0.0, 1.0);
    vec3 sc = mix(MOSS * 0.8, TEA, dif);
    sc = mix(sc, MINT, pow(dif, 3.0) * 0.85);

    // triangular geodesic wire, foreshortened toward the limb
    vec2 puv = rot2(ps / (0.35 + 0.65 * z), uTime * 0.10) * 3.2;
    float f1 = abs(fract(puv.x) - 0.5) * 2.0;
    float f2 = abs(fract(dot(puv, vec2(0.5, 0.8660254))) - 0.5) * 2.0;
    float f3 = abs(fract(dot(puv, vec2(-0.5, 0.8660254))) - 0.5) * 2.0;
    float wire = smoothstep(0.86, 1.0, max(f1, max(f2, f3)));
    sc *= 1.0 - 0.40 * wire * (0.3 + 0.7 * z);

    sc *= 0.9 + uLevel * 0.5;
    float spec = pow(clamp(dot(reflect(vec3(0.0, 0.0, -1.0), n), L), 0.0, 1.0), 50.0);
    sc += vec3(1.0) * spec * 0.5;
    col = mix(col, sc, smoothstep(Rs * 1.01, Rs * 0.985, rad));
  }

  vec2 vc = uv - 0.5;
  col *= 1.0 - 0.30 * dot(vc, vc) * 2.0;
  col += (hash(frag) - 0.5) * 0.006;
  gl_FragColor = vec4(col, 1.0);
}
`;

  const R = window.GLKit.mount(canvas, FRAG, ["uWobT"]);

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
  let wobT = 0;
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
    const hue = accentActive ? "199,255,233" : "94,214,189";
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

    waveCtx.strokeStyle = "rgba(220,245,238,0.08)";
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
    wobT += dt * (0.5 + level * 0.9);
    pushWave((Math.sin(idlePhase * 3.2) * 0.15 + level) * (0.7 + level * 0.6));

    if (R) {
      const { gl, uni } = R;
      gl.uniform2f(uni.uRes, canvas.width, canvas.height);
      gl.uniform1f(uni.uTime, t * 0.001);
      gl.uniform1f(uni.uLevel, level);
      gl.uniform1f(uni.uAccent, accentActive ? 1 : 0);
      gl.uniform3f(uni.uStage, stageCX * DPR, stageCY * DPR, stageBase * DPR);
      gl.uniform1f(uni.uDpr, DPR);
      gl.uniform1f(uni.uWobT, wobT);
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
  // Speech synthesis (読み上げ) — swells the wave shell per spoken word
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
      setStatus("speaking", true, `SYS.07 / ${lang.toUpperCase()} / SPEAKING`);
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
      setStatus("standby", false, `SYS.07 / ${lang.toUpperCase()} / IDLE`);
      btnSpeak.classList.remove("on");
      clearInterval(fallbackPulseTimer);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------------------------------------------------------------
  // Mic input — real amplitude reacts the shell directly
  // ---------------------------------------------------------------------
  let isMicActive = false;
  let audioCtx = null, analyser = null, micStream = null, micRaf = null;
  let smoothedVol = 0;

  async function startMic() {
    if (isMicActive) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setStatus("mic denied", false, "SYS.07 / -- / ERROR");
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
    setStatus("listening", true, "SYS.07 / LIVE / LISTENING");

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
    setStatus("standby", false, "SYS.07 / JA-JP / IDLE");
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setStatus("standby", false, "SYS.07 / JA-JP / IDLE");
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
