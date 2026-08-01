import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

(() => {
  "use strict";

  const canvas = document.getElementById("gl3d");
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
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const CY = new THREE.Color(0x6ee7f9);
  const GOLD = new THREE.Color(0xe7c383);

  // ---------------------------------------------------------------------
  // Renderer / scene / camera
  // ---------------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x020306, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x020306, 0.045);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 0, 7.6);

  const rig = new THREE.Group();
  rig.position.y = -0.65;
  scene.add(rig);
  const lookTarget = new THREE.Vector3(0, -0.65, 0);
  camera.lookAt(lookTarget);

  // ---------------------------------------------------------------------
  // Core — plasma icosahedron, shaded per-pixel (fresnel + domain-warped
  // fbm), the same "made of light" language as the other prototypes but
  // now on real 3D geometry so the rim light responds to true normals.
  // ---------------------------------------------------------------------
  const NOISE_GLSL = `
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
      for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = m * p; a *= 0.5; }
      return v;
    }
  `;

  const coreMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uAccent: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPosition = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      uniform float uLevel;
      uniform float uAccent;
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      varying vec2 vUv;
      ${NOISE_GLSL}
      const vec3 CY = vec3(0.43, 0.91, 0.98);
      const vec3 VI = vec3(0.55, 0.45, 0.95);
      const vec3 GOLD = vec3(0.95, 0.78, 0.42);
      const vec3 DB = vec3(0.03, 0.04, 0.10);
      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(vViewPosition);
        float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.6);

        vec2 p = vUv * 3.0;
        float t = uTime * (0.15 + uLevel * 0.55);
        vec2 w = vec2(fbm(p * 1.6 + vec2(0.0, t * 0.6)), fbm(p * 1.6 - vec2(t * 0.5, 0.0)));
        float f1 = fbm(p * 2.2 + 2.0 * w + vec2(t * 0.3, -t * 0.2));
        float f2 = fbm(p * 3.6 - 1.4 * w);

        vec3 col = mix(DB, VI, smoothstep(0.25, 0.8, f1));
        col = mix(col, CY, smoothstep(0.45, 0.95, f2) * 0.85);
        col += mix(GOLD, vec3(1.0), 0.5) * (0.06 + 0.32 * uLevel) * smoothstep(0.4, 0.98, f1 + uLevel * 0.3);
        col *= 0.48 + 0.4 * uLevel;
        col += mix(CY, GOLD, uAccent) * fresnel * (0.28 + 0.3 * uLevel);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 7), coreMat);
  rig.add(core);

  // Halo sprite behind the core so it reads as a light source, not just
  // a lit object — bloom alone looks thin without a soft base glow.
  const haloTex = (() => {
    const s = 128;
    const c = document.createElement("canvas");
    c.width = c.height = s;
    const cx = c.getContext("2d");
    const g = cx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, "rgba(255,255,255,0.9)");
    g.addColorStop(0.4, "rgba(140,220,255,0.35)");
    g.addColorStop(1, "rgba(140,220,255,0)");
    cx.fillStyle = g;
    cx.fillRect(0, 0, s, s);
    return new THREE.CanvasTexture(c);
  })();
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0x9fd8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.set(4.4, 4.4, 1);
  rig.add(halo);

  // ---------------------------------------------------------------------
  // Rings — three independently tilted torus bands, arc-reactor style.
  // ---------------------------------------------------------------------
  const ringDefs = [
    { r: 1.65, tube: 0.011, tilt: [1.15, 0.2, 0.0], speed: 0.18, color: CY },
    { r: 2.05, tube: 0.008, tilt: [-0.6, 1.0, 0.3], speed: -0.13, color: CY },
    { r: 2.5, tube: 0.006, tilt: [0.35, -0.9, 0.8], speed: 0.09, color: GOLD },
  ];
  const rings = ringDefs.map((def) => {
    const geo = new THREE.TorusGeometry(def.r, def.tube, 12, 180);
    const mat = new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, toneMapped: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.set(def.tilt[0], def.tilt[1], def.tilt[2]);
    mesh.userData.speed = def.speed;
    mesh.userData.baseScale = 1;
    rig.add(mesh);
    return mesh;
  });

  // Faceted targeting cage — slow independent tumble.
  const cage = new THREE.Mesh(
    new THREE.IcosahedronGeometry(3.7, 1),
    new THREE.MeshBasicMaterial({ color: 0x7fe0d0, wireframe: true, transparent: true, opacity: 0.10, toneMapped: false })
  );
  rig.add(cage);

  // ---------------------------------------------------------------------
  // Particle shell — voice energy pushes size/brightness/turbulence.
  // ---------------------------------------------------------------------
  const dotTex = (() => {
    const s = 32;
    const c = document.createElement("canvas");
    c.width = c.height = s;
    const cx = c.getContext("2d");
    const g = cx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    cx.fillStyle = g;
    cx.fillRect(0, 0, s, s);
    return new THREE.CanvasTexture(c);
  })();

  const PCOUNT = 2200;
  const pPos = new Float32Array(PCOUNT * 3);
  const pSeed = new Float32Array(PCOUNT);
  const pColor = new Float32Array(PCOUNT * 3);
  for (let i = 0; i < PCOUNT; i++) {
    const rr = 3.0 + Math.random() * 1.5;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    pPos[i * 3] = rr * Math.sin(ph) * Math.cos(th);
    pPos[i * 3 + 1] = rr * Math.sin(ph) * Math.sin(th);
    pPos[i * 3 + 2] = rr * Math.cos(ph);
    pSeed[i] = Math.random();
    const c = Math.random() < 0.75 ? CY : GOLD;
    pColor[i * 3] = c.r; pColor[i * 3 + 1] = c.g; pColor[i * 3 + 2] = c.b;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute("color", new THREE.BufferAttribute(pColor, 3));
  const pMat = new THREE.PointsMaterial({
    size: 0.028, sizeAttenuation: true, map: dotTex, transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, opacity: 0.75,
  });
  const particles = new THREE.Points(pGeo, pMat);
  rig.add(particles);

  // ---------------------------------------------------------------------
  // Post-processing — bloom is what sells the reactor glow.
  // ---------------------------------------------------------------------
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.85, 0.5, 0.42);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloom.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();

  // ---------------------------------------------------------------------
  // Pointer parallax
  // ---------------------------------------------------------------------
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, lastAt: -1e9 };
  window.addEventListener("pointermove", (e) => {
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
    pointer.lastAt = performance.now();
  });
  function updateParallax(t) {
    if (REDUCED) { pointer.x = 0; pointer.y = 0; return; }
    if (t - pointer.lastAt > 4000) {
      pointer.tx = Math.sin(t * 0.00013) * 0.5;
      pointer.ty = Math.cos(t * 0.0001) * 0.3;
    }
    pointer.x = lerp(pointer.x, pointer.tx, 0.04);
    pointer.y = lerp(pointer.y, pointer.ty, 0.04);
  }

  // ---------------------------------------------------------------------
  // Voice-reactive level state (identical contract to the other prototypes)
  // ---------------------------------------------------------------------
  let level = 0, targetLevel = 0, idlePhase = 0, accentActive = false;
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
    const d = Math.min(window.devicePixelRatio || 1, 2);
    if (waveCanvas.width !== w * d || waveCanvas.height !== h * d) {
      waveCanvas.width = w * d;
      waveCanvas.height = h * d;
      waveCtx.setTransform(d, 0, 0, d, 0, 0);
    }
    waveCtx.clearRect(0, 0, w, h);
    const hue = accentActive ? "231,195,131" : "110,231,249";
    const mid = h / 2;
    waveCtx.beginPath();
    waveHistory.forEach((v, i) => {
      const x = (i / (waveHistory.length - 1)) * w;
      const y = mid - v * (h * 0.42);
      i === 0 ? waveCtx.moveTo(x, y) : waveCtx.lineTo(x, y);
    });
    waveCtx.strokeStyle = `rgba(${hue},0.85)`;
    waveCtx.lineWidth = 1.2;
    waveCtx.shadowColor = `rgba(${hue},0.7)`;
    waveCtx.shadowBlur = 5;
    waveCtx.stroke();
    waveCtx.strokeStyle = "rgba(220,232,238,0.08)";
    waveCtx.lineWidth = 1;
    waveCtx.shadowBlur = 0;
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
    updateParallax(t);

    if (isSpeaking) targetLevel = lerp(targetLevel, SPEAKING_BASELINE, dt * 2.2);
    const idleTarget = isSpeaking || isMicActive ? targetLevel : 0.05 + 0.04 * Math.sin(idlePhase * 1.1);
    level = lerp(level, idleTarget, isMicActive ? 0.35 : isSpeaking ? 0.25 : 0.1);
    pushWave((Math.sin(idlePhase * 3.2) * 0.15 + level) * (0.7 + level * 0.6));

    coreMat.uniforms.uTime.value = t * 0.001;
    coreMat.uniforms.uLevel.value = level;
    coreMat.uniforms.uAccent.value = accentActive ? 1 : 0;

    const coreScale = 1 + level * 0.12 + (REDUCED ? 0 : Math.sin(idlePhase * 1.7) * 0.01);
    core.scale.setScalar(coreScale);
    halo.material.opacity = 0.2 + level * 0.26;
    halo.scale.setScalar(2.6 + level * 0.9);

    rings.forEach((m, i) => {
      const spin = REDUCED ? 0 : (m.userData.speed * (0.4 + level * 1.6)) * dt;
      m.rotateZ(spin);
      const s = 1 + level * (0.05 + i * 0.02);
      m.scale.setScalar(s);
      m.material.opacity = 0.55 + level * 0.45;
    });
    cage.rotation.y += (REDUCED ? 0 : 0.03) * dt * 10;
    cage.rotation.x += (REDUCED ? 0 : 0.011) * dt * 10;
    cage.material.opacity = 0.06 + level * 0.12;

    particles.rotation.y += (REDUCED ? 0 : 0.006) * dt * 10;
    pMat.size = 0.024 + level * 0.028;
    pMat.opacity = 0.55 + level * 0.4;

    rig.rotation.y = lerp(rig.rotation.y, pointer.x * 0.4 + idlePhase * 0.01, 1);
    rig.rotation.x = lerp(rig.rotation.x, -pointer.y * 0.22, 1);

    camera.position.z = 7.6 - level * 0.5;
    camera.position.y = 0.15 + pointer.y * -0.15;
    camera.lookAt(lookTarget);

    bloom.strength = 0.45 + level * 0.85 + (accentActive ? 0.08 : 0);

    composer.render();
    drawWave();

    readoutTick += dt;
    if (readoutTick > 0.08) {
      readoutTick = 0;
      levelReadoutEl.textContent = `LVL ${String(Math.round(level * 100)).padStart(3, "0")}`;
    }

    requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------
  // Speech synthesis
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
      targetLevel = 0.32;
      setStatus("speaking", true, `SYS.09 / ${lang.toUpperCase()} / SPEAKING`);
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
      setStatus("standby", false, `SYS.09 / ${lang.toUpperCase()} / IDLE`);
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
      setStatus("mic denied", false, "SYS.09 / -- / ERROR");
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
    setStatus("listening", true, "SYS.09 / LIVE / LISTENING");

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
    setStatus("standby", false, "SYS.09 / JA-JP / IDLE");
  }

  function stopAll() {
    speechSynthesis.cancel();
    isSpeaking = false;
    clearInterval(fallbackPulseTimer);
    btnSpeak.classList.remove("on");
    stopMic();
    targetLevel = 0;
    setStatus("standby", false, "SYS.09 / JA-JP / IDLE");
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
  autosize();

  if (speechSynthesis.onvoiceschanged !== undefined) {
    speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
  }

  requestAnimationFrame(frame);
})();
