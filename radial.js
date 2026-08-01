import * as THREE from "./vendor/three.module.js";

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

  const TAU = Math.PI * 2;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------------------------------------------------------------------
  // Renderer / scene — the instrument dial rebuilt as true 3D geometry,
  // viewed at an angle, with a god-ray radial blur post pass (weight /
  // decay / samples / exposure, after the three.js example) whose
  // strength is driven by the voice level.
  // ---------------------------------------------------------------------
  const DPR = Math.min(window.devicePixelRatio || 1, 1.75);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(DPR);
  renderer.setClearColor(0x02040a, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x02040a, 0.008);

  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
  camera.position.set(0, 7, 46);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xdfeaff, 0x1a2340, 0.7));
  const coreLight = new THREE.PointLight(0xbfe8ff, 900, 0, 2);
  scene.add(coreLight);

  // The dial lies flat like a planetary ring system; the orbiting
  // camera always looks down on it obliquely, so it never degenerates
  // to an edge-on line.
  const dial = new THREE.Group();
  dial.rotation.x = -Math.PI / 2;
  scene.add(dial);

  const TEAL = new THREE.Color(0x7fe0d0);
  const INDIGO = new THREE.Color(0x7d89e8);
  const VIOLET = new THREE.Color(0x9c7fe0);

  // Rings: [radius, tube, colour, segments [s0,s1][], spin speed]
  // The instrument's six rings as continuous neon toruses — thin full
  // guides alternating with thick segmented arcs, self-lit so they read
  // as light and feed the god-ray pass directly.
  // Each ring floats at its own height (z in dial space = world height):
  // the system steps down from the inner rings to the outer ones like a
  // shallow layered mechanism instead of a single flat plane.
  const ringDefs = [
    { r: 7.5, z: 2.4, tube: 0.09, col: TEAL, segs: null, speed: 0.10, alpha: 0.5 },
    { r: 10.0, z: 1.6, tube: 0.22, col: TEAL, segs: [[0.05, 0.40], [0.55, 0.95]], speed: -0.18, alpha: 1.0 },
    { r: 12.6, z: 0.8, tube: 0.07, col: INDIGO, segs: null, speed: 0.13, alpha: 0.4 },
    { r: 15.4, z: 0.0, tube: 0.17, col: INDIGO, segs: [[0.10, 0.85]], speed: -0.09, alpha: 0.85 },
    { r: 18.2, z: -0.8, tube: 0.07, col: VIOLET, segs: null, speed: 0.06, alpha: 0.35 },
    { r: 20.6, z: -1.6, tube: 0.15, col: VIOLET, segs: [[0.0, 0.30], [0.45, 0.60], [0.70, 1.0]], speed: -0.045, alpha: 0.75 },
  ];

  const spinners = [];
  const ringMats = [];
  for (const def of ringDefs) {
    const holder = new THREE.Group();
    holder.position.z = def.z;
    dial.add(holder);
    spinners.push({ obj: holder, speed: def.speed });
    const mat = new THREE.MeshBasicMaterial({
      color: def.col.clone(),
      transparent: true,
      opacity: def.alpha,
    });
    ringMats.push({ mat, base: def.col.clone(), alpha: def.alpha });
    const segs = def.segs || [[0, 1]];
    for (const [s0, s1] of segs) {
      const geo = new THREE.TorusGeometry(def.r, def.tube, 10, 120, (s1 - s0) * TAU);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.z = s0 * TAU;
      holder.add(mesh);
    }
  }

  // Tick bezel — 72 instanced slats standing in the dial plane
  {
    const tickGeo = new THREE.BoxGeometry(0.10, 0.9, 0.10);
    const tickMat = new THREE.MeshBasicMaterial({ color: 0xdce8ee, transparent: true, opacity: 0.35 });
    const ticks = new THREE.InstancedMesh(tickGeo, tickMat, 72);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const eul = new THREE.Euler();
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * TAU;
      const major = i % 6 === 0;
      const r = 16.6;
      eul.set(0, 0, a);
      q.setFromEuler(eul);
      m.compose(
        new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0),
        q,
        new THREE.Vector3(1, major ? 1.6 : 0.8, 1)
      );
      ticks.setMatrixAt(i, m);
    }
    const holder = new THREE.Group();
    holder.add(ticks);
    holder.position.z = -0.4;
    dial.add(holder);
    spinners.push({ obj: holder, speed: 0.02 });
  }

  // Diamond core — the light emitter the god rays radiate from
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.6, 0),
    new THREE.MeshBasicMaterial({ color: 0xeaf6ff })
  );
  scene.add(core);
  const coreShell = new THREE.Mesh(
    new THREE.OctahedronGeometry(2.3, 0),
    new THREE.MeshBasicMaterial({ color: 0x7fe0d0, wireframe: true, transparent: true, opacity: 0.6 })
  );
  scene.add(coreShell);

  // Hemispherical dome — latitude arcs riding a sphere above the dial
  // (with a fainter mirror below), so the arc structure has real volume
  // instead of living in one plane. Same segmented-arc language.
  const DOME_R = 13.5;
  const domeDefs = [
    { phi: 22, col: TEAL, alpha: 0.42, speed: 0.20, segs: [[0.05, 0.45], [0.55, 0.95]] },
    { phi: 44, col: INDIGO, alpha: 0.38, speed: -0.14, segs: [[0.15, 0.75]] },
    { phi: 66, col: VIOLET, alpha: 0.34, speed: 0.10, segs: [[0.0, 0.60]] },
    { phi: -22, col: INDIGO, alpha: 0.20, speed: -0.12, segs: [[0.10, 0.50]] },
    { phi: -44, col: VIOLET, alpha: 0.16, speed: 0.08, segs: [[0.30, 0.80]] },
  ];
  for (const def of domeDefs) {
    const phi = (def.phi * Math.PI) / 180;
    const holder = new THREE.Group();
    holder.position.z = DOME_R * Math.sin(phi);
    dial.add(holder);
    spinners.push({ obj: holder, speed: def.speed });
    const mat = new THREE.MeshBasicMaterial({
      color: def.col.clone(), transparent: true, opacity: def.alpha,
    });
    ringMats.push({ mat, base: def.col.clone(), alpha: def.alpha });
    const latR = DOME_R * Math.cos(phi);
    for (const [s0, s1] of def.segs) {
      const geo = new THREE.TorusGeometry(latR, 0.06, 8, 90, (s1 - s0) * TAU);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.z = s0 * TAU;
      holder.add(mesh);
    }
  }

  // Meridian arches — armillary half-rings spanning over the core,
  // slowly precessing around the vertical axis
  const armilla = new THREE.Group();
  scene.add(armilla);
  const meridians = [];
  for (const [phase, speed, alpha] of [[0, 0.06, 0.32], [Math.PI / 2, -0.045, 0.26]]) {
    const holder = new THREE.Group();
    holder.rotation.y = phase;
    armilla.add(holder);
    meridians.push({ obj: holder, speed });
    const col = new THREE.Color(0xbfe0dc);
    const mat = new THREE.MeshBasicMaterial({ color: col.clone(), transparent: true, opacity: alpha });
    ringMats.push({ mat, base: col.clone(), alpha });
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(DOME_R, 0.055, 8, 90, Math.PI), mat);
    holder.add(mesh);
  }

  // Starfield
  {
    const N = 700;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(rand(90, 220));
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({
      color: 0xbfd6ff, size: 0.8, sizeAttenuation: true, transparent: true, opacity: 0.7,
    })));
  }

  // ---------------------------------------------------------------------
  // God-ray radial blur post pass (Kenny Mitchell style, as in the
  // three.js example: weight, decay, sample count, exposure)
  // ---------------------------------------------------------------------
  const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: rt.texture },
      uCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uWeight: { value: 0.45 },
      uDecay: { value: 0.94 },
      uExposure: { value: 1.4 },
      uThresh: { value: 0.30 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tDiffuse;
      uniform vec2 uCenter;
      uniform float uWeight;
      uniform float uDecay;
      uniform float uExposure;
      uniform float uThresh;
      const int COUNT = 40;
      void main() {
        vec2 delta = (vUv - uCenter) / float(COUNT);
        // per-pixel jitter of the sample start turns discrete ghost
        // rings into smooth shafts; bright-pass threshold keeps dim
        // geometry crisp so only hot sources ray out
        float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        vec2 s = vUv - delta * n;
        float illum = uWeight;
        vec3 acc = vec3(0.0);
        for (int i = 0; i < COUNT; i++) {
          s -= delta;
          acc += max(texture2D(tDiffuse, s).rgb - vec3(uThresh), vec3(0.0)) * illum;
          illum *= uDecay;
        }
        vec3 base = texture2D(tDiffuse, vUv).rgb;
        vec3 col = base + acc * (uExposure / float(COUNT));
        // gentle tone map so speech flares bloom instead of clipping
        col = col / (1.0 + col * 0.35);
        // dither kills 8-bit banding in the dark radial falloff
        col += (n - 0.5) * 0.008;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));

  // ---------------------------------------------------------------------
  // Sizing
  // ---------------------------------------------------------------------
  let W = 0, H = 0;
  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    renderer.setSize(W, H, false);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    rt.setSize(Math.round(W * DPR), Math.round(H * DPR));
  }
  window.addEventListener("resize", resize);

  // ---------------------------------------------------------------------
  // Pointer parallax — orbits the camera a few degrees
  // ---------------------------------------------------------------------
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, lastAt: -1e9 };
  window.addEventListener("pointermove", (e) => {
    pointer.tx = (e.clientX / W) * 2 - 1;
    pointer.ty = (e.clientY / H) * 2 - 1;
    pointer.lastAt = performance.now();
  });

  // ---------------------------------------------------------------------
  // Audio-reactive level state
  // ---------------------------------------------------------------------
  let level = 0;
  let targetLevel = 0;
  let idlePhase = 0;
  let accentActive = false;
  let orbitTheta = 0;
  const SPEAKING_BASELINE = 0.12;

  // ---------------------------------------------------------------------
  // Camera tuner — user-adjustable orbit parameters, persisted so the
  // preferred framing survives reloads. Angles are stored in radians;
  // the sliders speak degrees.
  // ---------------------------------------------------------------------
  const DEG = Math.PI / 180;
  // Defaults baked from the user's tuned values (15.5°/s, 44°, 8°, 52)
  const CAM_DEFAULTS = { speed: 0.2705, elev: 0.7679, sway: 0.1396, dist: 52 };
  const cam = { ...CAM_DEFAULTS };
  try {
    Object.assign(cam, JSON.parse(localStorage.getItem("radialCamTuner") || "{}"));
  } catch (e) { /* corrupted storage — fall back to defaults */ }

  const tuner = {
    speed: { input: document.getElementById("tn-speed"), out: document.getElementById("tv-speed"),
             toSlider: v => v / DEG, fromSlider: v => v * DEG, fmt: v => `${(v / DEG).toFixed(1)}°/s` },
    elev:  { input: document.getElementById("tn-elev"), out: document.getElementById("tv-elev"),
             toSlider: v => v / DEG, fromSlider: v => v * DEG, fmt: v => `${Math.round(v / DEG)}°` },
    sway:  { input: document.getElementById("tn-sway"), out: document.getElementById("tv-sway"),
             toSlider: v => v / DEG, fromSlider: v => v * DEG, fmt: v => `${Math.round(v / DEG)}°` },
    dist:  { input: document.getElementById("tn-dist"), out: document.getElementById("tv-dist"),
             toSlider: v => v, fromSlider: v => v, fmt: v => `${Math.round(v)}` },
  };

  function syncTuner() {
    for (const [key, t] of Object.entries(tuner)) {
      if (!t.input) continue;
      t.input.value = t.toSlider(cam[key]);
      t.out.textContent = t.fmt(cam[key]);
    }
  }

  for (const [key, t] of Object.entries(tuner)) {
    if (!t.input) continue;
    t.input.addEventListener("input", () => {
      cam[key] = t.fromSlider(parseFloat(t.input.value));
      t.out.textContent = t.fmt(cam[key]);
      localStorage.setItem("radialCamTuner", JSON.stringify(cam));
    });
  }

  const resetBtn = document.getElementById("tn-reset");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      Object.assign(cam, CAM_DEFAULTS);
      localStorage.removeItem("radialCamTuner");
      syncTuner();
    });
  }
  syncTuner();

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
  const projected = new THREE.Vector3();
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

    // camera orbits the core continuously; the pointer nudges the view,
    // and the orbit quickens slightly while the voice is active
    if (!REDUCED) {
      pointer.x = lerp(pointer.x, pointer.tx, 0.04);
      pointer.y = lerp(pointer.y, pointer.ty, 0.04);
      orbitTheta += dt * cam.speed * (1 + level * 1.4);
    }
    const az = orbitTheta + pointer.x * 0.35;
    const elev = cam.elev + Math.sin(t * 0.00007) * cam.sway - pointer.y * 0.10;
    const camR = cam.dist;
    camera.position.set(
      Math.sin(az) * Math.cos(elev) * camR,
      Math.sin(elev) * camR,
      Math.cos(az) * Math.cos(elev) * camR
    );
    camera.lookAt(0, 0, 0);

    // animate the dial
    const swell = 1 + level * 0.10;
    dial.scale.setScalar(swell);
    armilla.scale.setScalar(swell);
    for (const s of spinners) s.obj.rotation.z += s.speed * dt * (1 + level * 0.8);
    for (const mer of meridians) mer.obj.rotation.y += mer.speed * dt * (1 + level * 0.8);
    for (const rm of ringMats) {
      rm.mat.color.copy(rm.base).multiplyScalar(0.8 + level * 1.6);
      rm.mat.opacity = clamp(rm.alpha + level * 0.25, 0, 1);
    }
    core.scale.setScalar(1 + level * 0.5);
    core.rotation.y += dt * 0.5;
    core.rotation.x += dt * 0.23;
    coreShell.scale.setScalar(1 + level * 0.65);
    coreShell.rotation.y -= dt * 0.3;
    coreShell.rotation.z += dt * 0.17;
    coreLight.intensity = 700 + level * 2600;

    // god rays flare with the voice
    postMat.uniforms.uWeight.value = 0.40 + level * 0.5;
    postMat.uniforms.uExposure.value = 1.3 + level * 3.6;
    postMat.uniforms.uThresh.value = 0.32 - level * 0.14;
    projected.set(0, 0, 0).project(camera);
    postMat.uniforms.uCenter.value.set((projected.x + 1) / 2, (projected.y + 1) / 2);

    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);

    drawWave();

    readoutTick += dt;
    if (readoutTick > 0.08) {
      readoutTick = 0;
      levelReadoutEl.textContent = `LVL ${String(Math.round(level * 100)).padStart(3, "0")}`;
    }

    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------
  // Speech synthesis (読み上げ) — god rays surge per spoken word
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
      setStatus("speaking", true, `SYS.3D / ${lang.toUpperCase()} / SPEAKING`);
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
      setStatus("standby", false, `SYS.3D / ${lang.toUpperCase()} / IDLE`);
      btnSpeak.classList.remove("on");
      clearInterval(fallbackPulseTimer);
    };

    speechSynthesis.speak(utter);
  }

  // ---------------------------------------------------------------------
  // Mic input — live amplitude drives the dial directly
  // ---------------------------------------------------------------------
  let isMicActive = false;
  let audioCtx = null, analyser = null, micStream = null, micRaf = null;
  let smoothedVol = 0;

  async function startMic() {
    if (isMicActive) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setStatus("mic denied", false, "SYS.3D / -- / ERROR");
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
    setStatus("listening", true, "SYS.3D / LIVE / LISTENING");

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
    setStatus("standby", false, "SYS.3D / JA-JP / IDLE");
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setStatus("standby", false, "SYS.3D / JA-JP / IDLE");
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
