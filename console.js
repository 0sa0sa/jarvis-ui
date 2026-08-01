(() => {
  "use strict";

  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");
  const stateEl = document.getElementById("state");
  const statusEl = document.querySelector(".sys-status");
  const textInput = document.getElementById("text-input");
  const btnSpeak = document.getElementById("btn-speak");
  const btnMic = document.getElementById("btn-mic");
  const btnStop = document.getElementById("btn-stop");
  const dockEl = document.querySelector(".dock");
  const topbarEl = document.querySelector(".topbar");
  const clockTimeEl = document.getElementById("clock-time");
  const clockDateEl = document.getElementById("clock-date");
  const meterEls = Array.from(document.querySelectorAll(".meter i"));
  const tmFreq = document.getElementById("tm-freq");
  const tmAmp = document.getElementById("tm-amp");
  const tmLat = document.getElementById("tm-lat");
  const tmLon = document.getElementById("tm-lon");
  const bootLinesEl = document.getElementById("boot-lines");
  const bootEl = document.getElementById("boot");
  const coreReadout = document.getElementById("core-readout");

  const TAU = Math.PI * 2;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const SIGNAL = "189,255,242";
  const INK = "234,255,250";

  // ---------------------------------------------------------------------
  // Boot sequence — typed diagnostic lines, purely cosmetic, ~1.5s.
  // ---------------------------------------------------------------------
  const BOOT_LINES = [
    "> INITIALIZING VOICE CORE",
    "> CALIBRATING SIGNAL PATH",
    "> SYNCHRONIZING SPEECH ENGINE (JA-JP / EN-US)",
    "> ALL SYSTEMS NOMINAL",
  ];
  BOOT_LINES.forEach((line, i) => {
    const div = document.createElement("div");
    div.className = "ln" + (i === BOOT_LINES.length - 1 ? " ok" : "");
    div.textContent = line;
    div.style.animationDelay = `${0.15 + i * 0.28}s`;
    bootLinesEl.appendChild(div);
  });
  setTimeout(() => bootEl.remove(), 2300);

  // ---------------------------------------------------------------------
  // Clock
  // ---------------------------------------------------------------------
  function tickClock() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    clockTimeEl.textContent = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    clockDateEl.textContent = `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
  }
  tickClock();
  setInterval(tickClock, 1000);

  // ---------------------------------------------------------------------
  // Canvas / stage
  // ---------------------------------------------------------------------
  let W = 0, H = 0, DPR = Math.min(window.devicePixelRatio || 1, 2);
  let cx = 0, cy = 0, baseR = 0;

  function updateStage() {
    const top = topbarEl.getBoundingClientRect().bottom;
    const bottom = dockEl.getBoundingClientRect().top;
    cx = W / 2;
    cy = (top + bottom) / 2;
    baseR = clamp(Math.min(W, bottom - top) * 0.075, 36, 96);
    coreReadout.style.left = cx + "px";
    coreReadout.style.top = cy + baseR * 1.9 + 18 + "px";
  }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    updateStage();
  }
  window.addEventListener("resize", resize);

  // ---------------------------------------------------------------------
  // Voice-reactive level state
  // ---------------------------------------------------------------------
  let level = 0, targetLevel = 0, idlePhase = 0, accentActive = false;
  const SPEAKING_BASELINE = 0.1;

  // ---------------------------------------------------------------------
  // Sonar pings
  // ---------------------------------------------------------------------
  let pings = [];
  function spawnPing(strength) {
    pings.push({ r: baseR * 0.65, alpha: 0.5 + strength * 0.4 });
    if (pings.length > 6) pings.shift();
  }
  let lastPingLevel = 0;

  // ---------------------------------------------------------------------
  // Waveform history
  // ---------------------------------------------------------------------
  const HIST = 160;
  const waveHistory = new Array(HIST).fill(0);
  function pushWave(v) {
    waveHistory.push(v);
    if (waveHistory.length > HIST) waveHistory.shift();
  }

  // ---------------------------------------------------------------------
  // Core geometry — orbit ring + compass ticks + hexagram, an instrument
  // built from concentric layers rather than a single shape.
  // ---------------------------------------------------------------------
  let hexRot = 0, triARot = 0, triBRot = Math.PI / 3, orbitRot = 0;

  function polygonPoints(radius, sides, rotation) {
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i / sides) * TAU;
      pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
    }
    return pts;
  }
  function strokePolygon(pts, style, width) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function drawCompassTicks(radius) {
    const count = 36;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + orbitRot * 0.4;
      const major = i % 3 === 0;
      const len = major ? 6 : 3;
      const x0 = cx + Math.cos(a) * radius, y0 = cy + Math.sin(a) * radius;
      const x1 = cx + Math.cos(a) * (radius + len), y1 = cy + Math.sin(a) * (radius + len);
      ctx.strokeStyle = `rgba(${INK},${major ? 0.16 : 0.07})`;
      ctx.lineWidth = major ? 1 : 0.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  function drawOrbitDots(radius, rotation, count) {
    for (let i = 0; i < count; i++) {
      const a = rotation + (i / count) * TAU;
      const x = cx + Math.cos(a) * radius, y = cy + Math.sin(a) * radius;
      ctx.beginPath();
      ctx.arc(x, y, 0.9, 0, TAU);
      ctx.fillStyle = `rgba(${INK},0.35)`;
      ctx.fill();
    }
  }

  function draw(t, dt) {
    ctx.fillStyle = "rgba(3,4,7,0.2)";
    ctx.fillRect(0, 0, W, H);

    if (!REDUCED) {
      const sweepY = ((t * 0.00006) % 1.3 - 0.15) * H;
      const g = ctx.createLinearGradient(0, sweepY - 60, 0, sweepY + 60);
      g.addColorStop(0, "rgba(189,255,242,0)");
      g.addColorStop(0.5, `rgba(${SIGNAL},0.03)`);
      g.addColorStop(1, "rgba(189,255,242,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, sweepY - 60, W, 120);
    }

    ctx.strokeStyle = `rgba(${INK},0.045)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(W, cy);
    ctx.stroke();

    const hue = accentActive ? SIGNAL : INK;
    ctx.beginPath();
    waveHistory.forEach((v, i) => {
      const x = (i / (HIST - 1)) * W;
      const y = cy - v * (baseR * 2.4);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = `rgba(${hue},${0.45 + level * 0.4})`;
    ctx.lineWidth = 1.1;
    ctx.shadowColor = `rgba(${hue},0.8)`;
    ctx.shadowBlur = 6 + level * 16;
    ctx.stroke();
    ctx.shadowBlur = 0;

    for (let i = pings.length - 1; i >= 0; i--) {
      const p = pings[i];
      p.r += (REDUCED ? 0 : 90) * (1 / 60);
      p.alpha *= 0.965;
      if (p.alpha < 0.02) { pings.splice(i, 1); continue; }
      ctx.beginPath();
      ctx.arc(cx, cy, p.r, 0, TAU);
      ctx.strokeStyle = `rgba(${SIGNAL},${p.alpha})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const r = baseR * (0.62 + level * 0.2 + (REDUCED ? 0 : Math.sin(idlePhase * 1.3) * 0.015));

    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 2.6);
    halo.addColorStop(0, `rgba(${hue},${0.18 + level * 0.18})`);
    halo.addColorStop(1, "rgba(3,4,7,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 2.6, 0, TAU);
    ctx.fill();

    if (!REDUCED) {
      orbitRot += (0.04 + level * 0.1) * dt;
      hexRot += (0.1 + level * 0.3) * dt;
      triARot += (0.18 + level * 0.45) * dt;
      triBRot -= (0.14 + level * 0.4) * dt;
    }

    drawCompassTicks(r * 2.15);

    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.85, 0, TAU);
    ctx.strokeStyle = `rgba(${INK},0.06)`;
    ctx.setLineDash([1, 5]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    drawOrbitDots(r * 1.85, -orbitRot, 3);

    const glow = `rgba(${hue},0.85)`;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 4 + level * 14;

    const hexPts = polygonPoints(r, 6, hexRot);
    strokePolygon(hexPts, `rgba(${hue},${0.3 + level * 0.3})`, 1);

    const triA = polygonPoints(r * 0.72, 3, triARot);
    const triB = polygonPoints(r * 0.72, 3, triBRot);
    strokePolygon(triA, `rgba(${INK},${0.38 + level * 0.32})`, 1);
    strokePolygon(triB, `rgba(${INK},${0.38 + level * 0.32})`, 1);

    hexPts.forEach(([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, TAU);
      ctx.fillStyle = `rgba(${hue},${0.55 + level * 0.4})`;
      ctx.fill();
    });
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.09 + level * 2.4, 0, TAU);
    ctx.fillStyle = `rgba(${INK},${0.9 + level * 0.1})`;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 10 + level * 18;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // ---------------------------------------------------------------------
  // Side meters + telemetry — cosmetic instrumentation reacting to level
  // ---------------------------------------------------------------------
  const meterPhase = meterEls.map(() => Math.random() * TAU);
  function updateMeters(t) {
    meterEls.forEach((el, i) => {
      const n = 0.5 + 0.5 * Math.sin(t * 0.0016 * (1 + i * 0.3) + meterPhase[i]);
      const h = clamp(10 + n * 28 + level * 55, 6, 100);
      el.style.height = h + "%";
    });
  }

  let telemetryTick = 0;
  function updateTelemetry(dt) {
    telemetryTick += dt;
    if (telemetryTick < 0.1) return;
    telemetryTick = 0;
    coreReadout.textContent = `AMP ${level.toFixed(3)}`;
    const jitter = (n) => n + (Math.random() - 0.5) * level * 0.002;
    tmFreq.textContent = `${(180 + level * 340).toFixed(1)} Hz`;
    tmAmp.textContent = level.toFixed(4);
    tmLat.textContent = `${jitter(35.6812).toFixed(4)}°N`;
    tmLon.textContent = `${jitter(139.7671).toFixed(4)}°E`;
  }

  // ---------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------
  let lastT = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;
    idlePhase += dt;

    if (isSpeaking) targetLevel = lerp(targetLevel, SPEAKING_BASELINE, dt * 2.2);
    const idleTarget = isSpeaking || isMicActive ? targetLevel : 0.04 + 0.03 * Math.sin(idlePhase * 1.05);
    level = lerp(level, idleTarget, isMicActive ? 0.35 : isSpeaking ? 0.25 : 0.08);
    pushWave((Math.sin(idlePhase * 3.4) * 0.1 + level) * (0.7 + level * 0.6));

    if (level - lastPingLevel > 0.28) spawnPing(level);
    lastPingLevel = lerp(lastPingLevel, level, 0.2);

    draw(t, dt);
    updateMeters(t);
    updateTelemetry(dt);
    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------
  // Speech synthesis
  // ---------------------------------------------------------------------
  let isSpeaking = false;
  let lastBoundaryAt = 0;
  let fallbackPulseTimer = null;

  function setState(text, active) {
    stateEl.textContent = text;
    statusEl.classList.toggle("active", !!active);
    accentActive = !!active;
  }

  function pickVoice(lang) {
    const voices = speechSynthesis.getVoices();
    return voices.find((v) => v.lang === lang) || voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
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
      targetLevel = 0.3;
      setState("SPEAKING", true);
      btnSpeak.classList.add("on");
      spawnPing(0.7);
      clearInterval(fallbackPulseTimer);
      fallbackPulseTimer = setInterval(() => {
        if (performance.now() - lastBoundaryAt > 420) {
          targetLevel = clamp(targetLevel + 0.35, 0, 1);
        }
      }, 260);
    };
    utter.onboundary = () => {
      lastBoundaryAt = performance.now();
      targetLevel = clamp(0.5 + Math.random() * 0.35, 0, 1);
      spawnPing(0.6);
    };
    utter.onend = utter.onerror = () => {
      isSpeaking = false;
      targetLevel = 0;
      setState("STANDBY", false);
      btnSpeak.classList.remove("on");
      clearInterval(fallbackPulseTimer);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------------------------------------------------------------
  // Mic input
  // ---------------------------------------------------------------------
  let isMicActive = false;
  let audioCtx = null, analyser = null, micStream = null, micRaf = null;
  let smoothedVol = 0;

  async function startMic() {
    if (isMicActive) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setState("MIC DENIED", false);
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
    setState("LISTENING", true);
    spawnPing(0.7);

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
    if (micStream) micStream.getTracks().forEach((tr) => tr.stop());
    if (audioCtx) audioCtx.close();
    micStream = null; audioCtx = null; analyser = null;
    targetLevel = 0;
    btnMic.classList.remove("on");
    setState("STANDBY", false);
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setState("STANDBY", false);
  }

  // ---------------------------------------------------------------------
  // Wiring
  // ---------------------------------------------------------------------
  btnSpeak.addEventListener("click", speak);
  btnMic.addEventListener("click", () => (isMicActive ? stopMic() : startMic()));
  btnStop.addEventListener("click", stopAll);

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
