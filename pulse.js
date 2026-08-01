(() => {
  "use strict";

  const canvas = document.getElementById("scene");
  const ctx = canvas.getContext("2d");
  const stateEl = document.getElementById("state");
  const langEl = document.getElementById("lang-line");
  const textInput = document.getElementById("text-input");
  const btnSpeak = document.getElementById("btn-speak");
  const btnMic = document.getElementById("btn-mic");
  const btnStop = document.getElementById("btn-stop");
  const dockEl = document.querySelector(".dock");
  const sysEl = document.querySelector(".sys");

  const TAU = Math.PI * 2;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const SIGNAL = "189,255,242";
  const INK = "234,255,250";

  // ---------------------------------------------------------------------
  // Canvas / stage — a single quiet point in the empty space between the
  // status line and the input dock. Nothing else on screen competes with it.
  // ---------------------------------------------------------------------
  let W = 0, H = 0, DPR = Math.min(window.devicePixelRatio || 1, 2);
  let cx = 0, cy = 0, baseR = 0;

  function updateStage() {
    const top = sysEl.getBoundingClientRect().bottom;
    const bottom = dockEl.getBoundingClientRect().top;
    cx = W / 2;
    cy = (top + bottom) / 2;
    baseR = clamp(Math.min(W, bottom - top) * 0.07, 34, 92);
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
  // Sonar pings — a thin ring expands outward from the pulse each time a
  // word lands or the mic crosses a threshold, then fades. This is the
  // only "event" flourish in an otherwise still frame.
  // ---------------------------------------------------------------------
  let pings = [];
  function spawnPing(strength) {
    pings.push({ r: baseR * 0.6, alpha: 0.5 + strength * 0.4 });
    if (pings.length > 6) pings.shift();
  }
  let lastPingLevel = 0;

  // ---------------------------------------------------------------------
  // Core geometry — a hexagon and a counter-rotating pair of triangles
  // (a hexagram) standing in for the old plain dot. Still one color,
  // still thin hairlines, but it reads as an instrument, not a blob.
  // ---------------------------------------------------------------------
  let hexRot = 0, triARot = 0, triBRot = Math.PI / 3;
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

  // ---------------------------------------------------------------------
  // Waveform history — plotted as a single line across the full width,
  // not boxed into an instrument panel.
  // ---------------------------------------------------------------------
  const HIST = 140;
  const waveHistory = new Array(HIST).fill(0);
  function pushWave(v) {
    waveHistory.push(v);
    if (waveHistory.length > HIST) waveHistory.shift();
  }

  function draw(t, dt) {
    // Persistence fade instead of a hard clear — a faint phosphor trail.
    ctx.fillStyle = "rgba(0,1,2,0.22)";
    ctx.fillRect(0, 0, W, H);

    // slow scanline sweep, barely-there
    if (!REDUCED) {
      const sweepY = ((t * 0.00006) % 1.3 - 0.15) * H;
      const g = ctx.createLinearGradient(0, sweepY - 60, 0, sweepY + 60);
      g.addColorStop(0, "rgba(189,255,242,0)");
      g.addColorStop(0.5, `rgba(${SIGNAL},0.035)`);
      g.addColorStop(1, "rgba(189,255,242,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, sweepY - 60, W, 120);
    }

    // meridian line
    ctx.strokeStyle = `rgba(${INK},0.05)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(W, cy);
    ctx.stroke();

    // waveform across the meridian
    const hue = accentActive ? SIGNAL : INK;
    ctx.beginPath();
    waveHistory.forEach((v, i) => {
      const x = (i / (HIST - 1)) * W;
      const y = cy - v * (baseR * 2.2);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = `rgba(${hue},${0.5 + level * 0.4})`;
    ctx.lineWidth = 1.1;
    ctx.shadowColor = `rgba(${hue},0.8)`;
    ctx.shadowBlur = 6 + level * 18;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // pings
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

    // the pulse itself: soft halo behind a rotating hexagram instrument
    const r = baseR * (0.9 + level * 0.28 + (REDUCED ? 0 : Math.sin(idlePhase * 1.3) * 0.02));
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 1.9);
    halo.addColorStop(0, `rgba(${hue},${0.2 + level * 0.2})`);
    halo.addColorStop(1, "rgba(0,1,2,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.9, 0, TAU);
    ctx.fill();

    if (!REDUCED) {
      hexRot += (0.1 + level * 0.3) * dt;
      triARot += (0.18 + level * 0.45) * dt;
      triBRot -= (0.14 + level * 0.4) * dt;
    }
    const glow = `rgba(${hue},0.85)`;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 4 + level * 14;

    const hexPts = polygonPoints(r, 6, hexRot);
    strokePolygon(hexPts, `rgba(${hue},${0.32 + level * 0.3})`, 1);

    const triA = polygonPoints(r * 0.72, 3, triARot);
    const triB = polygonPoints(r * 0.72, 3, triBRot);
    strokePolygon(triA, `rgba(${INK},${0.4 + level * 0.35})`, 1);
    strokePolygon(triB, `rgba(${INK},${0.4 + level * 0.35})`, 1);

    hexPts.forEach(([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, TAU);
      ctx.fillStyle = `rgba(${hue},${0.6 + level * 0.4})`;
      ctx.fill();
    });
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.1 + level * 2.5, 0, TAU);
    ctx.fillStyle = `rgba(${INK},${0.9 + level * 0.1})`;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 10 + level * 20;
    ctx.fill();
    ctx.shadowBlur = 0;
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
    stateEl.classList.toggle("active", !!active);
    sysEl.classList.toggle("active", !!active);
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
    langEl.textContent = isJa ? "JA" : "EN";
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    const v = pickVoice(lang);
    if (v) utter.voice = v;

    utter.onstart = () => {
      isSpeaking = true;
      targetLevel = 0.3;
      setState("SPEAKING", true);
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
      targetLevel = clamp(0.5 + Math.random() * 0.35, 0, 1);
      spawnPing(0.6);
    };
    utter.onend = utter.onerror = () => {
      isSpeaking = false;
      targetLevel = 0;
      setState("IDLE", false);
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
    setState("IDLE", false);
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setState("IDLE", false);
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
