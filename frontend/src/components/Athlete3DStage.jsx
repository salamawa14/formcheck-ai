import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Gauge, Pause, Play, RotateCcw } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Body dimensions (meters, athletic proportions ~1.80m, facing +Z)    */
/* ------------------------------------------------------------------ */
const L_THIGH = 0.43;
const L_SHIN = 0.4;
const L_ARM = 0.29;
const L_FOREARM = 0.25;
const ANKLE_H = 0.082;
const HIP_DROP = 0.044;

const FOCUS_JOINTS_BY_EXERCISE = {
  squat: ['leftKnee', 'rightKnee', 'leftHip', 'rightHip'],
  pushup: ['leftElbow', 'rightElbow', 'leftShoulder', 'rightShoulder', 'pelvis'],
  deadlift: ['leftHip', 'rightHip', 'spine', 'leftKnee', 'rightKnee'],
  lunge: ['leftKnee', 'rightKnee', 'pelvis'],
  bicep_curl: ['leftElbow', 'rightElbow'],
  shoulder_press: ['leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow'],
};

const EXERCISE_TEMPO_SEC = {
  squat: 4.2,
  pushup: 3.8,
  deadlift: 4.6,
  lunge: 4.2,
  bicep_curl: 3.8,
  shoulder_press: 4.0,
};

const CAMERA_PRESETS = [
  { id: 'iso', label: '3/4', yaw: 0.62 },
  { id: 'side', label: 'Side', yaw: Math.PI / 2 },
  { id: 'front', label: 'Front', yaw: 0.0 },
];

/* ------------------------------------------------------------------ */
/* Natural human motion-curve & spline interpolation helpers           */
/* ------------------------------------------------------------------ */
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// Smooth cubic ease with zero-slope ends for natural organic joint transitions
const easeInOut = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

// Sample an arbitrary array of [phase 0..1, value] keyframes with smooth C1 interpolation
function sampleCurve(keys, u) {
  const t = ((u % 1) + 1) % 1;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (t <= t1) {
      const span = Math.max(t1 - t0, 1e-5);
      const local = easeInOut((t - t0) / span);
      return v0 + (v1 - v0) * local;
    }
  }
  return keys[keys.length - 1][1];
}

function getPhaseLabel(ex, u) {
  const t = ((u % 1) + 1) % 1;
  if (ex === 'bicep_curl') {
    if (t < 0.32) return 'CURL UP';
    if (t < 0.45) return 'SQUEEZE TOP';
    if (t < 0.86) return 'LOWER SLOWLY';
    return 'FULL STRETCH';
  }
  if (ex === 'shoulder_press') {
    if (t < 0.34) return 'PRESS OVERHEAD';
    if (t < 0.47) return 'LOCK OUT';
    if (t < 0.86) return 'CONTROL DOWN';
    return 'RACK & BRACE';
  }
  if (ex === 'squat') {
    if (t < 0.46) return 'SIT BACK & DOWN';
    if (t < 0.56) return 'HOLD DEPTH';
    if (t < 0.84) return 'DRIVE UP';
    return 'STAND TALL';
  }
  if (ex === 'pushup') {
    if (t < 0.46) return 'LOWER CHEST';
    if (t < 0.56) return 'HOLD LOW';
    if (t < 0.83) return 'PRESS UP';
    return 'LOCK PLANK';
  }
  if (ex === 'deadlift') {
    if (t < 0.24) return 'HINGE HIPS BACK';
    if (t < 0.49) return 'BAR ALONG SHINS';
    if (t < 0.57) return 'HOLD TENSION';
    if (t < 0.85) return 'DRIVE HIPS THROUGH';
    return 'TALL LOCKOUT';
  }
  if (ex === 'lunge') {
    if (t < 0.46) return 'DROP STRAIGHT DOWN';
    if (t < 0.56) return 'HOLD 90° / 90°';
    if (t < 0.84) return 'DRIVE UP';
    return 'BALANCE TOP';
  }
  return '';
}

/* ------------------------------------------------------------------ */
/* Sculpted Anatomical Geometry Builders                               */
/* ------------------------------------------------------------------ */
function smoothLathe(profile, segments = 44, samples = 48) {
  const pts = [...profile]
    .sort((a, b) => a[1] - b[1])
    .map(([r, y]) => new THREE.Vector3(r, y, 0));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const sampled = curve
    .getPoints(samples)
    .map((v) => new THREE.Vector2(Math.max(v.x, 0.0006), v.y));
  return new THREE.LatheGeometry(sampled, segments);
}

/**
 * Custom non-symmetric anatomical 3D torso mesh:
 * - Pronounced sculpted pectorals projecting forward (+Z) with central sternum cleft
 * - Clean step inward below lower chest into tapered athletic abs & waist
 * - Athletic V-taper lats + realistic S-curve lumbar/thoracic spine on the back (-Z)
 * - Clavicle ridge & trapezius taper at top
 */
function buildSculptedTorsoGeometry() {
  const rows = 46;
  const cols = 64;
  const yMin = -0.205;
  const yMax = 0.28;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iy = 0; iy <= rows; iy += 1) {
    const v = iy / rows; // 0 = waist bottom, 1 = neck base top
    const y = yMin + (yMax - yMin) * v;

    // Base V-taper width (half-width along X) and front/back depth (along Z)
    let rx;
    let rzFront;
    let rzBack;
    if (v < 0.04) {
      // Smooth closed bottom cap
      const cap = Math.sin((v / 0.04) * (Math.PI / 2));
      rx = 0.146 * cap;
      rzFront = 0.095 * cap;
      rzBack = 0.092 * cap;
    } else if (v > 0.94) {
      // Smooth top shoulder/neck dome closure
      const cap = Math.cos(((v - 0.94) / 0.06) * (Math.PI / 2));
      rx = 0.072 * cap;
      rzFront = 0.062 * cap;
      rzBack = 0.062 * cap;
    } else {
      // Normalized mid-torso t from 0 (waist) to 1 (top of shoulders)
      const t = (v - 0.04) / 0.9;
      // Athletic V-taper: narrow waist -> broad ribcage/lats -> smooth slope into traps/neck
      const waistToLat = 0.146 + 0.068 * Math.sin(Math.pow(clamp(t / 0.78, 0, 1), 1.05) * (Math.PI / 2));
      const shoulderTaper = t > 0.76 ? 1 - 0.65 * Math.pow((t - 0.76) / 0.24, 1.55) : 1;
      rx = waistToLat * shoulderTaper;

      // Distinct front depth: tapered waist/abs -> pronounced chest shelf -> clavicle slope
      const absDepth = 0.094 + 0.012 * Math.sin(clamp(t / 0.55, 0, 1) * Math.PI);
      const chestShelf = 0.036 * Math.exp(-Math.pow((t - 0.68) / 0.14, 2));
      const upperSlope = t > 0.78 ? 1 - 0.45 * Math.pow((t - 0.78) / 0.22, 1.4) : 1;
      rzFront = (absDepth + chestShelf) * upperSlope;

      // Realistic back S-curve: inward lumbar curve (t ~ 0.22) + upper thoracic/scapula fullness (t ~ 0.70)
      const lumbarDip = -0.016 * Math.exp(-Math.pow((t - 0.22) / 0.16, 2));
      const thoracicFull = 0.028 * Math.exp(-Math.pow((t - 0.70) / 0.19, 2));
      rzBack = (0.094 + lumbarDip + thoracicFull) * upperSlope;
    }

    const tMid = clamp((v - 0.04) / 0.9, 0, 1);

    for (let ix = 0; ix <= cols; ix += 1) {
      const u = ix / cols;
      const theta = u * Math.PI * 2; // 0 = +Z front sternum, PI/2 = +X right, PI = -Z spine
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      let x = rx * sinT;
      let z = (cosT >= 0 ? rzFront : rzBack) * cosT;

      // Sculpted anatomical muscle details on mid-torso
      if (v > 0.06 && v < 0.92) {
        const frontMask = Math.pow(Math.max(cosT, 0), 1.4);
        const backMask = Math.pow(Math.max(-cosT, 0), 1.4);
        const sideAbs = Math.abs(sinT);

        // 1. Twin Sculpted Pectoral Plates (proud chest with crisp lower-pec undercut & center sternum valley)
        const pecY = Math.exp(-Math.pow((tMid - 0.68) / 0.11, 2));
        const pecLowerUndercut = -0.01 * Math.exp(-Math.pow((tMid - 0.53) / 0.055, 2));
        const pecSide = Math.exp(-Math.pow((sideAbs - 0.46) / 0.34, 2));
        const sternumValley = -0.012 * Math.exp(-Math.pow(sideAbs / 0.14, 2)) * pecY;
        const pecPush = (0.022 * pecY * pecSide + pecLowerUndercut * Math.max(0, 1 - sideAbs * 0.9) + sternumValley) * frontMask;

        // 2. Sculpted Athletic Abs & Tapered Midriff (sits cleanly behind the chest shelf)
        const abRegion = Math.exp(-Math.pow((tMid - 0.28) / 0.19, 2));
        const abColumns = 0.0055 * Math.exp(-Math.pow((sideAbs - 0.22) / 0.14, 2)) * abRegion;
        const lineaAlba = -0.004 * Math.exp(-Math.pow(sideAbs / 0.08, 2)) * abRegion;
        const absSculpt = (abColumns + lineaAlba) * frontMask;

        // 3. Subtle Clavicle Ridge at upper chest
        const clavY = Math.exp(-Math.pow((tMid - 0.85) / 0.04, 2));
        const clavRidge = 0.006 * clavY * Math.exp(-Math.pow((sideAbs - 0.45) / 0.32, 2)) * frontMask;

        // 4. Sculpted Scapula / Upper-Back Blades + Central Spinal Furrow
        const scapY = Math.exp(-Math.pow((tMid - 0.72) / 0.14, 2));
        const scapSide = Math.exp(-Math.pow((sideAbs - 0.44) / 0.28, 2));
        const spineFurrow = -0.011 * Math.exp(-Math.pow(sideAbs / 0.12, 2)) * (0.4 + 0.6 * scapY);
        const backSculpt = (0.014 * scapY * scapSide + spineFurrow) * backMask;

        // 5. Lateral rib/oblique athletic V-carve
        const latFlare = 0.012 * Math.exp(-Math.pow((tMid - 0.64) / 0.16, 2)) * Math.pow(sideAbs, 2.2);

        z += pecPush + absSculpt + clavRidge - backSculpt;
        x += Math.sign(sinT) * latFlare;
      }

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = cols + 1;
  for (let iy = 0; iy < rows; iy += 1) {
    for (let ix = 0; ix < cols; ix += 1) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Seamless anatomically sculpted limb from top joint center (y = 0) down to
 * bottom joint center (y = -length) with smooth hemispherical end-caps.
 */
function sculptedLimb(length, stops, segments = 36) {
  const sorted = [...stops].sort((a, b) => a[0] - b[0]);
  const rTop = sorted[0][1];
  const rBot = sorted[sorted.length - 1][1];

  const shaftCurve = new THREE.CatmullRomCurve3(
    sorted.map(([t, r]) => new THREE.Vector3(r, -t * length, 0)),
    false,
    'centripetal'
  );
  const shaftPts = shaftCurve.getPoints(28);

  const lathePts = [];
  const capSteps = 6;
  for (let i = 0; i < capSteps; i += 1) {
    const a = (i / capSteps) * (Math.PI / 2);
    lathePts.push(
      new THREE.Vector2(Math.max(rBot * Math.sin(a), 0.0006), -length - rBot * Math.cos(a))
    );
  }
  for (let i = shaftPts.length - 1; i >= 0; i -= 1) {
    lathePts.push(new THREE.Vector2(Math.max(shaftPts[i].x, 0.0006), shaftPts[i].y));
  }
  for (let i = 1; i <= capSteps; i += 1) {
    const a = (i / capSteps) * (Math.PI / 2);
    lathePts.push(
      new THREE.Vector2(Math.max(rTop * Math.cos(a), 0.0006), rTop * Math.sin(a))
    );
  }
  return new THREE.LatheGeometry(lathePts, segments);
}

function openSleeveLathe(stops, length, segments = 36) {
  const pts = stops
    .sort((a, b) => b[0] - a[0])
    .map(([t, r]) => new THREE.Vector3(r, -t * length, 0));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const sampled = curve
    .getPoints(20)
    .map((v) => new THREE.Vector2(Math.max(v.x, 0.001), v.y));
  return new THREE.LatheGeometry(sampled, segments);
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.28, 'rgba(255,255,255,0.42)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.58)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.2)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export default function Athlete3DStage({
  mode = 'exercise', // 'exercise' | 'posture'
  exerciseId = 'squat',
  theme = 'dark',
  faultZones = [],
  postureFindings = [],
  compact = false,
}) {
  const mountRef = useRef(null);
  const phaseLabelRef = useRef(null);
  const [paused, setPaused] = useState(false);
  const [slowMo, setSlowMo] = useState(false);
  const [activePreset, setActivePreset] = useState(mode === 'posture' ? 'front' : 'iso');
  const [webglFailed, setWebglFailed] = useState(false);

  const pausedRef = useRef(false);
  const slowMoRef = useRef(false);
  const exerciseRef = useRef(exerciseId);
  const modeRef = useRef(mode);
  const faultZonesRef = useRef(faultZones);
  const postureRef = useRef(postureFindings);
  const yawRef = useRef(mode === 'posture' ? 0.26 : 0.62);
  const targetYawRef = useRef(mode === 'posture' ? 0.26 : 0.62);
  const pitchOffsetRef = useRef(0);
  const themeRef = useRef(theme);
  const applyThemeRef = useRef(null);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    slowMoRef.current = slowMo;
  }, [slowMo]);
  useEffect(() => {
    exerciseRef.current = exerciseId;
  }, [exerciseId]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    faultZonesRef.current = faultZones || [];
  }, [faultZones]);
  useEffect(() => {
    postureRef.current = postureFindings || [];
  }, [postureFindings]);
  useEffect(() => {
    themeRef.current = theme;
    if (applyThemeRef.current) applyThemeRef.current(theme === 'dark');
  }, [theme]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return undefined;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.75 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = !coarse;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    const dom = renderer.domElement;
    dom.style.touchAction = 'pan-y';
    dom.style.display = 'block';

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.68;

    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 45);

    /* ---------------- 3-Point Studio Lighting ---------------- */
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.35);
    keyLight.position.set(2.5, 4.5, 3.6);
    keyLight.castShadow = !coarse;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -1.7;
    keyLight.shadow.camera.right = 1.7;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -0.8;
    keyLight.shadow.camera.far = 12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.radius = 4;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xc6f135, 2.0);
    rimLight.position.set(-3.2, 2.5, -2.8);
    scene.add(rimLight);

    const sideFill = new THREE.DirectionalLight(0x9ec5ff, 0.85);
    sideFill.position.set(-2.6, 1.5, 2.4);
    scene.add(sideFill);

    const hemiLight = new THREE.HemisphereLight(0xf1f5ff, 0x161b24, 0.58);
    scene.add(hemiLight);

    /* ---------------- Precision Force-Plate Stage ---------------- */
    const turntable = new THREE.Group();
    scene.add(turntable);

    const podiumMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.35 });
    const podiumTrimMat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.5 });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(1.16, 1.24, 0.065, 72), podiumMat);
    podium.position.y = -0.0325;
    podium.receiveShadow = true;
    turntable.add(podium);

    const podiumInnerDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(1.0, 1.02, 0.01, 64),
      podiumTrimMat
    );
    podiumInnerDeck.position.y = 0.001;
    podiumInnerDeck.receiveShadow = true;
    turntable.add(podiumInnerDeck);

    const ringMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.2 });
    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(1.14, 0.013, 12, 96), ringMat);
    accentRing.rotation.x = Math.PI / 2;
    accentRing.position.y = 0.003;
    turntable.add(accentRing);

    const gridMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.612, 72), gridMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.007;
    turntable.add(innerRing);

    const tickGeo = new THREE.PlaneGeometry(0.008, 0.045);
    const majorTickGeo = new THREE.PlaneGeometry(0.012, 0.075);
    for (let i = 0; i < 36; i += 1) {
      const a = (i / 36) * Math.PI * 2;
      const isMajor = i % 9 === 0;
      const tick = new THREE.Mesh(isMajor ? majorTickGeo : tickGeo, gridMat);
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = -a;
      const r = isMajor ? 1.04 : 1.06;
      tick.position.set(Math.sin(a) * r, 0.007, Math.cos(a) * r);
      turntable.add(tick);
    }

    const crossA = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.004), gridMat);
    crossA.rotation.x = -Math.PI / 2;
    crossA.position.y = 0.007;
    turntable.add(crossA);
    const crossB = crossA.clone();
    crossB.rotation.z = Math.PI / 2;
    turntable.add(crossB);

    const glowTex = makeGlowTexture();
    const glowPoolMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowPool = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 3.5), glowPoolMat);
    glowPool.rotation.x = -Math.PI / 2;
    glowPool.position.y = -0.07;
    turntable.add(glowPool);

    const blobShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.62),
      new THREE.MeshBasicMaterial({
        map: makeShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      })
    );
    blobShadow.rotation.x = -Math.PI / 2;
    blobShadow.position.y = 0.008;
    turntable.add(blobShadow);

    const plumbGroup = new THREE.Group();
    const plumbMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.58 });
    const plumbBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 1.96, 8), plumbMat);
    plumbBeam.position.set(0, 0.99, 0);
    plumbGroup.add(plumbBeam);
    for (const h of [0.48, 0.95, 1.44, 1.72]) {
      const levelRing = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0028, 8, 24), plumbMat);
      levelRing.rotation.x = Math.PI / 2;
      levelRing.position.set(0, h, 0);
      plumbGroup.add(levelRing);
    }
    turntable.add(plumbGroup);

    /* ---------------- Studio Sculpted Materials ---------------- */
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.32 });
    const suitTopMat = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.24 });
    const suitShortMat = new THREE.MeshStandardMaterial({ roughness: 0.52, metalness: 0.14 });
    const accentTrimMat = new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.18 });
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0b0f17,
      roughness: 0.12,
      metalness: 0.88,
    });
    const shoeUpperMat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.12 });
    const shoeMidsoleMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.42 });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xc5d0de,
      roughness: 0.22,
      metalness: 0.92,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x161b23,
      roughness: 0.48,
      metalness: 0.32,
    });

    const castAll = (obj) =>
      obj.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });

    function mkMesh(geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      return m;
    }

    const sphereGeo = new THREE.SphereGeometry(1, 28, 20);

    /* ---------------- Precision 3D Joint Telemetry Rings ---------------- */
    const jointMarkers = {};
    function addJointMarker(key, parent, radius, orient = 'y', offset = [0, 0, 0]) {
      const group = new THREE.Group();
      group.position.set(offset[0], offset[1], offset[2]);

      const ringMaterial = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(radius, 0.0075, 10, 44),
        ringMaterial
      );
      if (orient === 'y') ring.rotation.x = Math.PI / 2;
      if (orient === 'x') ring.rotation.y = Math.PI / 2;
      group.add(ring);

      const outerMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const outerRing = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 1.22, 0.0045, 8, 44),
        outerMat
      );
      outerRing.rotation.copy(ring.rotation);
      group.add(outerRing);

      const spriteMat = new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      });
      const glow = new THREE.Sprite(spriteMat);
      glow.scale.setScalar(radius * 2.0);
      glow.renderOrder = 18;
      group.add(glow);

      parent.add(group);
      jointMarkers[key] = { group, ring, ringMaterial, outerRing, outerMat, glow, spriteMat };
    }

    /* ---------------- Sculpted Athletic Biomechanics Rig ---------------- */
    const athleteRoot = new THREE.Group();
    turntable.add(athleteRoot);

    const pelvisPivot = new THREE.Group();
    athleteRoot.add(pelvisPivot);

    // Sculpted athletic pelvis + glutes
    const pelvisGeo = smoothLathe(
      [
        [0.0, -0.14],
        [0.105, -0.12],
        [0.148, -0.065],
        [0.156, 0.0],
        [0.144, 0.068],
        [0.13, 0.118],
        [0.0, 0.132],
      ],
      44
    );
    pelvisPivot.add(mkMesh(pelvisGeo, suitShortMat, 0, -0.005, 0, 1.12, 1.0, 0.77));

    // Crisp athletic waistband accent belt
    const waistband = new THREE.Mesh(
      new THREE.TorusGeometry(0.141, 0.0115, 12, 48),
      accentTrimMat
    );
    waistband.rotation.x = Math.PI / 2;
    waistband.scale.set(1.12, 0.76, 1);
    waistband.position.set(0, 0.088, 0);
    pelvisPivot.add(waistband);

    // Flexible lumbar spine pivot + core bridge
    const spinePivot = new THREE.Group();
    spinePivot.position.set(0, 0.072, 0);
    pelvisPivot.add(spinePivot);

    const coreBridgeGeo = smoothLathe(
      [
        [0.0, -0.05],
        [0.132, -0.02],
        [0.13, 0.04],
        [0.136, 0.105],
        [0.0, 0.12],
      ],
      36
    );
    spinePivot.add(mkMesh(coreBridgeGeo, suitTopMat, 0, 0, 0, 1.1, 1, 0.71));

    const chestGroup = new THREE.Group();
    chestGroup.position.set(0, 0.195, 0);
    spinePivot.add(chestGroup);

    // Non-symmetric sculpted 3D anatomical torso (proud pectorals, lower-pec undercut, tapered abs, S-spine!)
    const sculptedTorsoGeo = buildSculptedTorsoGeometry();
    chestGroup.add(new THREE.Mesh(sculptedTorsoGeo, suitTopMat));

    // Sculpted trapezius slope connecting collarbones to neck
    for (const sx of [-1, 1]) {
      const trap = mkMesh(sphereGeo, bodyMat, sx * 0.072, 0.228, -0.012, 0.078, 0.046, 0.054);
      trap.rotation.z = sx * -0.34;
      chestGroup.add(trap);

      // Architectural under-pec + V-taper athletic seam accent following sculpted torso contour
      const pecSeam = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.022, 0.056, 0.118),
        new THREE.Vector3(sx * 0.095, 0.052, 0.112),
        new THREE.Vector3(sx * 0.165, 0.075, 0.07),
        new THREE.Vector3(sx * 0.198, 0.145, 0.024),
      ]);
      chestGroup.add(
        new THREE.Mesh(new THREE.TubeGeometry(pecSeam, 18, 0.0042, 8, false), accentTrimMat)
      );

      const latSeam = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.145, -0.155, 0.01),
        new THREE.Vector3(sx * 0.165, -0.045, 0.02),
        new THREE.Vector3(sx * 0.198, 0.08, 0.015),
      ]);
      chestGroup.add(
        new THREE.Mesh(new THREE.TubeGeometry(latSeam, 16, 0.0042, 8, false), accentTrimMat)
      );
    }

    // Sculpted athletic collar trim
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.075, 0.006, 10, 36),
      accentTrimMat
    );
    collar.rotation.x = Math.PI / 2 + 0.2;
    collar.scale.set(1.12, 0.94, 1);
    collar.position.set(0, 0.252, 0.012);
    chestGroup.add(collar);

    // Sculpted dorsal spine line on back
    const spineLine = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.15, -0.094),
      new THREE.Vector3(0, -0.04, -0.088),
      new THREE.Vector3(0, 0.12, -0.118),
      new THREE.Vector3(0, 0.225, -0.092),
    ]);
    chestGroup.add(
      new THREE.Mesh(new THREE.TubeGeometry(spineLine, 18, 0.0046, 8, false), accentTrimMat)
    );

    // Neck + Aerodynamic Studio Headform
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.274, 0.004);
    chestGroup.add(neckPivot);

    const neckGeo = smoothLathe(
      [
        [0.0, -0.015],
        [0.058, 0.0],
        [0.047, 0.042],
        [0.045, 0.09],
        [0.052, 0.11],
        [0.0, 0.118],
      ],
      28
    );
    neckPivot.add(mkMesh(neckGeo, bodyMat, 0, 0, 0, 1.0, 1.0, 0.98));

    const head = new THREE.Group();
    head.position.set(0, 0.168, 0.012);
    neckPivot.add(head);

    const headProfile = [
      [0.0, -0.108],
      [0.036, -0.098],
      [0.062, -0.064],
      [0.078, -0.018],
      [0.084, 0.025],
      [0.082, 0.068],
      [0.062, 0.098],
      [0.028, 0.112],
      [0.0, 0.116],
    ];
    head.add(mkMesh(smoothLathe(headProfile, 44, 44), bodyMat, 0, 0, 0, 0.98, 1.0, 1.13));
    head.add(mkMesh(sphereGeo, bodyMat, 0, -0.055, 0.036, 0.05, 0.046, 0.056));

    const visorBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.087, 0.084, 0.036, 40, 1, true, -Math.PI * 0.44, Math.PI * 0.88),
      visorMat
    );
    visorBand.scale.set(0.99, 1, 1.14);
    visorBand.position.set(0, 0.016, 0.008);
    head.add(visorBand);

    const visorRim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0885, 0.0885, 0.0045, 40, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
      accentTrimMat
    );
    visorRim.scale.set(0.99, 1, 1.14);
    visorRim.position.set(0, 0.034, 0.008);
    head.add(visorRim);

    addJointMarker('pelvis', pelvisPivot, 0.156, 'y', [0, 0.01, 0]);
    addJointMarker('spine', spinePivot, 0.148, 'y', [0, 0.095, 0]);
    addJointMarker('neck', neckPivot, 0.068, 'y', [0, 0.055, 0]);

    /* ---- Seamless Sculpted Arms ---- */
    const upperArmGeo = sculptedLimb(L_ARM, [
      [0.0, 0.047],
      [0.16, 0.051],
      [0.44, 0.046],
      [0.78, 0.039],
      [1.0, 0.035],
    ]);
    const forearmGeo = sculptedLimb(L_FOREARM, [
      [0.0, 0.035],
      [0.2, 0.041],
      [0.58, 0.033],
      [0.9, 0.025],
      [1.0, 0.024],
    ]);

    function buildArm(side, name) {
      const sx = side === 'left' ? -1 : 1;
      const shoulder = new THREE.Group();
      shoulder.position.set(sx * 0.202, 0.212, -0.004);
      chestGroup.add(shoulder);

      const deltoid = mkMesh(sphereGeo, bodyMat, sx * 0.004, -0.012, 0.004, 0.052, 0.064, 0.052);
      deltoid.rotation.z = sx * -0.14;
      shoulder.add(deltoid);
      shoulder.add(mkMesh(upperArmGeo, bodyMat));

      const elbow = new THREE.Group();
      elbow.position.set(0, -L_ARM, 0);
      shoulder.add(elbow);
      elbow.add(mkMesh(forearmGeo, bodyMat));

      const wristBand = new THREE.Mesh(
        new THREE.TorusGeometry(0.027, 0.004, 8, 24),
        accentTrimMat
      );
      wristBand.rotation.x = Math.PI / 2;
      wristBand.position.set(0, -L_FOREARM + 0.022, 0);
      elbow.add(wristBand);

      const hand = new THREE.Group();
      hand.position.set(0, -L_FOREARM - 0.024, 0);
      elbow.add(hand);

      hand.add(mkMesh(sphereGeo, bodyMat, 0, -0.02, 0.004, 0.028, 0.042, 0.022));
      hand.add(mkMesh(sphereGeo, bodyMat, 0, -0.052, 0.012, 0.024, 0.026, 0.02));
      hand.add(mkMesh(sphereGeo, bodyMat, sx * -0.026, -0.015, 0.016, 0.011, 0.022, 0.012));

      const dumbbell = new THREE.Group();
      const handle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0125, 0.0125, 0.145, 18),
        chromeMat
      );
      handle.rotation.z = Math.PI / 2;
      handle.position.set(0, -0.032, 0.01);
      dumbbell.add(handle);
      for (const s of [-1, 1]) {
        const hexHead = new THREE.Mesh(
          new THREE.CylinderGeometry(0.052, 0.052, 0.048, 6),
          rubberMat
        );
        hexHead.rotation.z = Math.PI / 2;
        hexHead.position.set(s * 0.088, -0.032, 0.01);
        dumbbell.add(hexHead);

        const capRing = new THREE.Mesh(
          new THREE.TorusGeometry(0.032, 0.0045, 8, 24),
          accentTrimMat
        );
        capRing.rotation.y = Math.PI / 2;
        capRing.position.set(s * 0.113, -0.032, 0.01);
        dumbbell.add(capRing);
      }
      dumbbell.visible = false;
      hand.add(dumbbell);

      addJointMarker(`${name}Shoulder`, shoulder, 0.068, 'x', [sx * 0.01, -0.005, 0]);
      addJointMarker(`${name}Elbow`, elbow, 0.052, 'y', [0, 0, 0]);
      return { shoulder, elbow, hand, dumbbell, sx };
    }

    const leftArm = buildArm('left', 'left');
    const rightArm = buildArm('right', 'right');

    /* ---- Seamless Sculpted Legs & Athletic Trainers ---- */
    const thighGeo = sculptedLimb(L_THIGH, [
      [0.0, 0.08],
      [0.24, 0.086],
      [0.58, 0.068],
      [0.88, 0.053],
      [1.0, 0.049],
    ]);
    const shinGeo = sculptedLimb(L_SHIN, [
      [0.0, 0.048],
      [0.22, 0.056],
      [0.54, 0.042],
      [0.86, 0.031],
      [1.0, 0.029],
    ]);
    const shortLegGeo = openSleeveLathe(
      [
        [0.0, 0.086],
        [0.28, 0.09],
        [0.68, 0.084],
        [1.0, 0.075],
      ],
      0.21
    );

    function buildLeg(side, name) {
      const sx = side === 'left' ? -1 : 1;
      const hip = new THREE.Group();
      hip.position.set(sx * 0.1, -HIP_DROP, 0);
      pelvisPivot.add(hip);

      hip.add(mkMesh(thighGeo, bodyMat));
      hip.add(mkMesh(shortLegGeo, suitShortMat, 0, 0.018, 0));

      const hem = new THREE.Mesh(
        new THREE.TorusGeometry(0.076, 0.004, 8, 32),
        accentTrimMat
      );
      hem.rotation.x = Math.PI / 2;
      hem.position.set(0, -0.192, 0);
      hip.add(hem);

      const knee = new THREE.Group();
      knee.position.set(0, -L_THIGH, 0);
      hip.add(knee);
      knee.add(mkMesh(shinGeo, bodyMat));

      const ankle = new THREE.Group();
      ankle.position.set(0, -L_SHIN, 0);
      knee.add(ankle);

      ankle.add(mkMesh(new THREE.CylinderGeometry(0.035, 0.038, 0.048, 22), shoeUpperMat, 0, -0.004, -0.002));
      ankle.add(mkMesh(sphereGeo, shoeUpperMat, 0, -0.036, 0.048, 0.047, 0.034, 0.118));
      ankle.add(mkMesh(sphereGeo, shoeMidsoleMat, 0, -0.06, 0.05, 0.051, 0.016, 0.128));
      ankle.add(mkMesh(sphereGeo, accentTrimMat, 0, -0.073, 0.05, 0.052, 0.008, 0.13));
      const heelClip = new THREE.Mesh(
        new THREE.TorusGeometry(0.042, 0.005, 8, 22, Math.PI),
        accentTrimMat
      );
      heelClip.rotation.x = Math.PI / 2;
      heelClip.rotation.z = Math.PI;
      heelClip.position.set(0, -0.045, -0.025);
      ankle.add(heelClip);

      addJointMarker(`${name}Hip`, hip, 0.102, 'y', [0, 0, 0]);
      addJointMarker(`${name}Knee`, knee, 0.068, 'y', [0, 0, 0]);
      return { hip, knee, ankle, sx };
    }

    const leftLeg = buildLeg('left', 'left');
    const rightLeg = buildLeg('right', 'right');

    /* ---- Pro Olympic Barbell (Deadlift) ---- */
    const barbell = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0135, 0.0135, 1.56, 20),
      chromeMat
    );
    shaft.rotation.z = Math.PI / 2;
    barbell.add(shaft);

    for (const s of [-1, 1]) {
      const collarRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.025, 0.024, 20),
        chromeMat
      );
      collarRing.rotation.z = Math.PI / 2;
      collarRing.position.x = s * 0.455;
      barbell.add(collarRing);

      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.02, 0.32, 18),
        chromeMat
      );
      sleeve.rotation.z = Math.PI / 2;
      sleeve.position.x = s * 0.62;
      barbell.add(sleeve);

      for (let i = 0; i < 2; i += 1) {
        const radius = 0.21 - i * 0.028;
        const plateX = s * (0.5 + i * 0.04);
        const plate = new THREE.Mesh(
          new THREE.CylinderGeometry(radius, radius, 0.034, 44),
          rubberMat
        );
        plate.rotation.z = Math.PI / 2;
        plate.position.x = plateX;
        barbell.add(plate);

        const hub = new THREE.Mesh(
          new THREE.CylinderGeometry(0.046, 0.046, 0.036, 24),
          chromeMat
        );
        hub.rotation.z = Math.PI / 2;
        hub.position.x = plateX;
        barbell.add(hub);

        const trim = new THREE.Mesh(
          new THREE.TorusGeometry(radius - 0.014, 0.0042, 8, 48),
          accentTrimMat
        );
        trim.rotation.y = Math.PI / 2;
        trim.position.x = plateX + s * 0.0175;
        barbell.add(trim);
      }
    }
    barbell.visible = false;
    turntable.add(barbell);

    castAll(athleteRoot);
    castAll(barbell);

    /* ---------------- Dynamic Dark / Light Studio Theme ---------------- */
    const accentColor = new THREE.Color();
    function applyTheme(isDark) {
      const accent = isDark ? 0xc6f135 : 0xff521b;
      accentColor.setHex(accent);

      podiumMat.color.setHex(isDark ? 0x171c24 : 0xd5dfe9);
      podiumTrimMat.color.setHex(isDark ? 0x10141b : 0xe8eef5);
      ringMat.color.setHex(accent);
      ringMat.emissive.setHex(accent);
      ringMat.emissiveIntensity = isDark ? 0.95 : 0.4;
      gridMat.color.setHex(isDark ? 0x6f7f94 : 0x738499);
      glowPoolMat.color.setHex(accent);
      glowPoolMat.opacity = isDark ? 0.34 : 0.22;
      plumbMat.color.setHex(accent);

      if (isDark) {
        bodyMat.color.setHex(0xa3b1c4); // Brushed titanium silver
        bodyMat.roughness = 0.33;
        bodyMat.metalness = 0.36;
        // Gunmetal-slate compression singlet lets studio lighting carve out the sculpted chest & abs!
        suitTopMat.color.setHex(0x273244);
        suitTopMat.roughness = 0.36;
        suitTopMat.metalness = 0.28;
        suitShortMat.color.setHex(0x141923);
        shoeUpperMat.color.setHex(0x1a202c);
      } else {
        bodyMat.color.setHex(0x364354); // Sculpted satin graphite slate
        bodyMat.roughness = 0.34;
        bodyMat.metalness = 0.26;
        suitTopMat.color.setHex(0xeaf0f7); // Sculpted pearl-ceramic tech top
        suitTopMat.roughness = 0.36;
        suitTopMat.metalness = 0.14;
        suitShortMat.color.setHex(0x1e293b);
        shoeUpperMat.color.setHex(0x1e293b);
      }

      accentTrimMat.color.setHex(accent);
      accentTrimMat.emissive.setHex(accent);
      accentTrimMat.emissiveIntensity = isDark ? 0.48 : 0.2;

      rimLight.color.setHex(isDark ? 0xc6f135 : 0xff9b71);
      rimLight.intensity = isDark ? 2.15 : 1.35;
      keyLight.intensity = isDark ? 2.35 : 2.55;
      sideFill.color.setHex(isDark ? 0x9ec5ff : 0xffffff);
      sideFill.intensity = isDark ? 0.85 : 0.92;
      hemiLight.color.setHex(isDark ? 0xdbe6ff : 0xffffff);
      hemiLight.groundColor.setHex(isDark ? 0x10141c : 0x9fb0c4);
      scene.environmentIntensity = isDark ? 0.68 : 0.86;
    }
    applyThemeRef.current = applyTheme;
    applyTheme(themeRef.current === 'dark');

    /* ---------------- Responsive Sizing ---------------- */
    let aspect = 1.5;
    function updateSize() {
      const w = Math.max(container.clientWidth, 160);
      const h = Math.max(container.clientHeight, 160);
      aspect = w / h;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      dom.style.width = '100%';
      dom.style.height = '100%';
    }
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

    /* ---------------- Smooth Pointer Orbit (Touch-Scroll Safe) ---------------- */
    let dragging = false;
    let prevX = 0;
    let prevY = 0;
    function onPointerDown(e) {
      dragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
      dom.style.cursor = 'grabbing';
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    function onPointerMove(e) {
      if (!dragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      targetYawRef.current += dx * 0.011;
      if (e.pointerType !== 'touch') {
        pitchOffsetRef.current = clamp(pitchOffsetRef.current + dy * 0.0035, -0.25, 0.42);
      }
      prevX = e.clientX;
      prevY = e.clientY;
    }
    function onPointerEnd() {
      dragging = false;
      dom.style.cursor = 'grab';
    }
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerEnd);
    dom.addEventListener('pointercancel', onPointerEnd);

    /* ---------------- Visibility Gating ---------------- */
    let onScreen = true;
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
    });
    io.observe(container);

    /* ---------------- Exact 3D Two-Bone Arm IK Solver (for Floor-Locked Push-Up) ---------------- */
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const vS = new THREE.Vector3();
    const vH = new THREE.Vector3();
    const vDir = new THREE.Vector3();
    const vPole = new THREE.Vector3();
    const vPerp = new THREE.Vector3();
    const vElbow = new THREE.Vector3();
    const vU1 = new THREE.Vector3();
    const vU2 = new THREE.Vector3();
    const vAxisX = new THREE.Vector3();
    const vAxisY = new THREE.Vector3();
    const vAxisZ = new THREE.Vector3();
    const mBasis = new THREE.Matrix4();
    const qWorld = new THREE.Quaternion();
    const qParentInv = new THREE.Quaternion();
    const fullBox = new THREE.Box3();
    const contactBox = new THREE.Box3();
    const tmpBox = new THREE.Box3();

    function solveArmIK(arm, handWorldTarget, poleWorldHint) {
      chestGroup.updateMatrixWorld(true);
      arm.shoulder.getWorldPosition(vS);
      vH.copy(handWorldTarget);

      const L1 = L_ARM;
      const L2 = L_FOREARM + 0.024; // distance from elbow to wrist/palm pivot
      vDir.subVectors(vH, vS);
      const rawDist = vDir.length();
      const d = clamp(rawDist, 0.14, L1 + L2 - 0.003);
      vDir.normalize();

      // Project pole hint orthogonal to shoulder->hand vector so elbows tuck at 42° naturally
      vPole.subVectors(poleWorldHint, vS);
      vPerp.copy(vPole).addScaledVector(vDir, -vPole.dot(vDir));
      if (vPerp.lengthSq() < 1e-6) vPerp.set(arm.sx * 0.5, 0.3, -0.8);
      vPerp.normalize();

      const cosAlpha = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
      const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));
      vElbow
        .copy(vS)
        .addScaledVector(vDir, L1 * cosAlpha)
        .addScaledVector(vPerp, L1 * sinAlpha);

      // Build shoulder world orientation: local -Y points along upper arm (S -> E),
      // local -Z points toward elbow bend plane so elbow.rotation.x < 0 flexes toward H!
      vU1.subVectors(vElbow, vS).normalize();
      vU2.subVectors(vH, vElbow).normalize();

      // Local -Y = vU1 -> local +Y = -vU1
      vAxisY.copy(vU1).negate();
      // Forearm bends toward +Z when elbow.rotation.x < 0 (right-hand rule: -X rotation swings -Y toward +Z)
      vAxisZ.copy(vU2).addScaledVector(vU1, -vU2.dot(vU1));
      if (vAxisZ.lengthSq() < 1e-6) {
        vAxisZ.copy(vPerp).negate();
      } else {
        vAxisZ.normalize();
      }
      vAxisX.crossVectors(vAxisY, vAxisZ).normalize();
      vAxisZ.crossVectors(vAxisX, vAxisY).normalize();

      mBasis.makeBasis(vAxisX, vAxisY, vAxisZ);
      qWorld.setFromRotationMatrix(mBasis);

      chestGroup.getWorldQuaternion(qParentInv).invert();
      arm.shoulder.quaternion.copy(qParentInv).multiply(qWorld);

      const bendCos = clamp(vU1.dot(vU2), -1, 1);
      const elbowBend = Math.acos(bendCos);
      arm.elbow.rotation.set(-elbowBend, 0, 0);

      // Keep palm flush with the horizontal floor (y = 0)
      arm.shoulder.updateMatrixWorld(true);
      arm.elbow.getWorldQuaternion(qParentInv).invert();
      // Desired world palm rotation: fingers pointing slightly forward-outward on the floor
      mBasis.makeRotationFromEuler(new THREE.Euler(-Math.PI / 2, arm.sx * -0.14, 0, 'YXZ'));
      qWorld.setFromRotationMatrix(mBasis);
      arm.hand.quaternion.copy(qParentInv).multiply(qWorld);
    }

    /* ---------------- Analytic Kinematic Posing ---------------- */
    function resetPose() {
      athleteRoot.position.set(0, 0, 0);
      athleteRoot.rotation.set(0, 0, 0);
      pelvisPivot.position.set(0, ANKLE_H + L_SHIN + L_THIGH + HIP_DROP, 0);
      pelvisPivot.rotation.set(0, 0, 0);
      spinePivot.rotation.set(0, 0, 0);
      chestGroup.rotation.set(0, 0, 0);
      chestGroup.scale.set(1, 1, 1);
      neckPivot.rotation.set(0, 0, 0);
      for (const arm of [leftArm, rightArm]) {
        arm.shoulder.position.set(arm.sx * 0.202, 0.212, -0.004);
        arm.shoulder.rotation.set(0, 0, 0);
        arm.elbow.rotation.set(0, 0, 0);
        arm.hand.rotation.set(0, 0, 0);
        arm.dumbbell.visible = false;
      }
      for (const leg of [leftLeg, rightLeg]) {
        leg.hip.position.set(leg.sx * 0.1, -HIP_DROP, 0);
        leg.hip.rotation.set(0, 0, 0);
        leg.knee.rotation.set(0, 0, 0);
        leg.ankle.rotation.set(0, 0, 0);
      }
      barbell.visible = false;
    }

    function poseLeg(leg, T, psi, omega, pelvisPitch = 0) {
      const k = Math.max(psi + T, 0);
      leg.hip.rotation.x = -T - pelvisPitch;
      leg.knee.rotation.x = k;
      leg.ankle.rotation.x = omega - (k - T);
      return k;
    }

    const hipHeight = (T, psi, ankleH = ANKLE_H) =>
      ankleH + L_SHIN * Math.cos(psi) + L_THIGH * Math.cos(T);

    function relaxArms(breath = 0) {
      leftArm.shoulder.rotation.set(0.03, 0, -0.11 - breath * 0.012);
      rightArm.shoulder.rotation.set(0.03, 0, 0.11 + breath * 0.012);
      leftArm.elbow.rotation.set(-0.14, 0, 0);
      rightArm.elbow.rotation.set(-0.14, 0, 0);
    }

    function applyExercisePose(ex, u, timeSec) {
      const breath = Math.sin(timeSec * 2.1);
      relaxArms(breath);
      let anchor = 'feet';

      if (ex === 'squat') {
        // Real human squat: hips initiate break slightly before knees, wider stance with 14° toe-out,
        // controlled descent -> brief bottom depth -> explosive drive up -> natural breath at top
        const hipBreak = sampleCurve(
          [
            [0.0, 0.0],
            [0.14, 0.28],
            [0.46, 1.0],
            [0.56, 1.0],
            [0.83, 0.0],
            [1.0, 0.0],
          ],
          u
        );
        const kneeDepth = sampleCurve(
          [
            [0.0, 0.0],
            [0.08, 0.06],
            [0.47, 1.0],
            [0.56, 1.0],
            [0.84, 0.0],
            [1.0, 0.0],
          ],
          u
        );

        leftLeg.hip.position.x = -0.122;
        rightLeg.hip.position.x = 0.122;

        const T = 0.06 + 1.48 * kneeDepth;
        const psi = 0.03 + 0.44 * kneeDepth;
        poseLeg(leftLeg, T, psi, 0);
        poseLeg(rightLeg, T, psi, 0);
        // Natural athletic external hip rotation & knee tracking over toes (no valgus!)
        leftLeg.hip.rotation.y = 0.22;
        rightLeg.hip.rotation.y = -0.22;
        leftLeg.hip.rotation.z = -0.05 - 0.09 * kneeDepth;
        rightLeg.hip.rotation.z = 0.05 + 0.09 * kneeDepth;

        pelvisPivot.position.y = hipHeight(T, psi) + HIP_DROP;
        spinePivot.rotation.x = 0.05 + 0.44 * hipBreak;
        chestGroup.rotation.x = -0.04 * hipBreak; // proud upper chest bracing
        neckPivot.rotation.x = -0.34 * hipBreak;

        // Natural counterbalance arms with relaxed athletic elbow bend (not stiff robot rods!)
        const armRaise = 0.16 + 1.18 * hipBreak;
        leftArm.shoulder.rotation.set(-armRaise, 0.14 * hipBreak, -0.16 + 0.1 * hipBreak);
        rightArm.shoulder.rotation.set(-armRaise, -0.14 * hipBreak, 0.16 - 0.1 * hipBreak);
        leftArm.elbow.rotation.set(-0.34 - 0.18 * kneeDepth, 0, 0.06 * hipBreak);
        rightArm.elbow.rotation.set(-0.34 - 0.18 * kneeDepth, 0, -0.06 * hipBreak);
        chestGroup.scale.set(1 + breath * 0.005, 1 + breath * 0.006, 1 + breath * 0.005);
      } else if (ex === 'deadlift') {
        // True 2-phase deadlift:
        // Descent: hips hinge back FIRST (0.0 -> 0.24) while shins stay vertical, THEN knees flex slightly
        // Ascent: knees push floor first -> hips snap powerfully through to tall neutral lockout
        const hipHinge = sampleCurve(
          [
            [0.0, 0.0],
            [0.24, 0.62],
            [0.48, 1.0],
            [0.57, 1.0],
            [0.84, 0.0],
            [1.0, 0.0],
          ],
          u
        );
        const kneeBend = sampleCurve(
          [
            [0.0, 0.0],
            [0.18, 0.16],
            [0.49, 1.0],
            [0.57, 1.0],
            [0.74, 0.22],
            [0.85, 0.0],
            [1.0, 0.0],
          ],
          u
        );

        leftLeg.hip.position.x = -0.105;
        rightLeg.hip.position.x = 0.105;

        const T = 0.04 + 0.78 * kneeBend + 0.1 * hipHinge;
        const psi = 0.03 + 0.21 * kneeBend; // nearly vertical shins!
        const pitch = 0.04 + 1.08 * hipHinge;
        poseLeg(leftLeg, T, psi, 0, pitch);
        poseLeg(rightLeg, T, psi, 0, pitch);
        leftLeg.hip.rotation.y = 0.1;
        rightLeg.hip.rotation.y = -0.1;

        pelvisPivot.position.y = hipHeight(T, psi) + HIP_DROP;
        pelvisPivot.rotation.x = pitch;
        spinePivot.rotation.x = 0.02; // braced flat spine!
        neckPivot.rotation.x = -(pitch * 0.42); // neutral cervical spine looking ~2m ahead

        // Arms hang straight vertically under shoulders so barbell glides tightly along thighs & shins
        const hang = -(pitch + 0.02);
        leftArm.shoulder.rotation.set(hang + 0.05, 0, -0.08);
        rightArm.shoulder.rotation.set(hang + 0.05, 0, 0.08);
        leftArm.elbow.rotation.set(-0.04, 0, 0);
        rightArm.elbow.rotation.set(-0.04, 0, 0);
        barbell.visible = true;
      } else if (ex === 'lunge') {
        // Real human split lunge: vertical straight-down drop to 90°/90°, tall torso, athletic runner guard
        const depth = sampleCurve(
          [
            [0.0, 0.0],
            [0.46, 1.0],
            [0.56, 1.0],
            [0.84, 0.0],
            [1.0, 0.0],
          ],
          u
        );

        const Tf = 0.34 + 1.14 * depth;
        const psiF = 0.04 + 0.12 * depth; // front shin stays near vertical
        poseLeg(leftLeg, Tf, psiF, 0);
        const Hh = hipHeight(Tf, psiF);

        // Rear leg drops directly beneath hips, rear heel lifted on ball of foot
        const Tb = -(0.3 + 0.22 * depth);
        const omega = 0.32 + 0.72 * depth;
        const ankleB = ANKLE_H * Math.cos(omega) + 0.12 * Math.sin(omega);
        const cosPsi = clamp((Hh - ankleB - L_THIGH * Math.cos(Tb)) / L_SHIN, -1, 1);
        const psiB = Math.acos(cosPsi);
        poseLeg(rightLeg, Tb, psiB, omega);

        pelvisPivot.position.y = Hh + HIP_DROP;
        spinePivot.rotation.x = 0.05 + 0.06 * depth; // proud, barely leaned athletic torso
        neckPivot.rotation.x = -0.05 * depth;

        // Natural runner's opposite-arm balance (right arm slightly forward to balance left front leg)
        leftArm.shoulder.rotation.set(0.18 + 0.16 * depth, 0, -0.18);
        rightArm.shoulder.rotation.set(-0.28 - 0.22 * depth, 0, 0.18);
        leftArm.elbow.rotation.set(-1.1 - 0.18 * depth, 0, 0);
        rightArm.elbow.rotation.set(-1.15 - 0.15 * depth, 0, 0);
        anchor = 'lunge';
      } else if (ex === 'bicep_curl') {
        // Real human bicep curl: brisk curl up -> brief peak squeeze -> slow controlled 2.2s eccentric lowering
        // Includes natural forearm supination + elbows pinned gently forward of ribs
        const curl = sampleCurve(
          [
            [0.0, 0.0],
            [0.32, 1.0],
            [0.45, 1.0],
            [0.86, 0.0],
            [1.0, 0.0],
          ],
          u
        );
        const supinate = sampleCurve(
          [
            [0.0, 0.0],
            [0.14, 0.65],
            [0.45, 1.0],
            [0.82, 0.0],
            [1.0, 0.0],
          ],
          u
        );

        leftLeg.hip.position.x = -0.108;
        rightLeg.hip.position.x = 0.108;
        leftLeg.hip.rotation.y = 0.12;
        rightLeg.hip.rotation.y = -0.12;
        // Soft athletic knees (never locked rigid like a statue)
        poseLeg(leftLeg, 0.06, 0.03, 0);
        poseLeg(rightLeg, 0.06, 0.03, 0);
        pelvisPivot.position.y = hipHeight(0.06, 0.03) + HIP_DROP;

        leftArm.shoulder.rotation.set(0.06 - 0.1 * curl, 0, -0.1);
        rightArm.shoulder.rotation.set(0.06 - 0.1 * curl, 0, 0.1);
        leftArm.elbow.rotation.set(-(0.12 + 2.18 * curl), -0.35 * supinate, 0);
        rightArm.elbow.rotation.set(-(0.12 + 2.18 * curl), 0.35 * supinate, 0);
        leftArm.dumbbell.visible = true;
        rightArm.dumbbell.visible = true;
        spinePivot.rotation.x = -0.02 + 0.015 * curl;
        chestGroup.scale.set(1 + breath * 0.005, 1 + breath * 0.006, 1 + breath * 0.005);
      } else if (ex === 'shoulder_press') {
        // Real human overhead dumbbell press:
        // Starts in natural 30° scapular plane (elbows slightly forward, NOT flat sideways scarecrow!)
        // Presses upward in a smooth inward arc to overhead lockout, with subtle natural head-through
        const press = sampleCurve(
          [
            [0.0, 0.0],
            [0.34, 1.0],
            [0.47, 1.0],
            [0.86, 0.0],
            [1.0, 0.0],
          ],
          u
        );

        leftLeg.hip.position.x = -0.112;
        rightLeg.hip.position.x = 0.112;
        leftLeg.hip.rotation.y = 0.14;
        rightLeg.hip.rotation.y = -0.14;
        poseLeg(leftLeg, 0.05, 0.025, 0);
        poseLeg(rightLeg, 0.05, 0.025, 0);
        pelvisPivot.position.y = hipHeight(0.05, 0.025) + HIP_DROP;

        // Scapular-plane shoulder abduction + slight forward elevation at rack transitioning straight overhead
        const abduct = 1.26 + (Math.PI - 0.14 - 1.26) * press;
        const eps = Math.PI - abduct; // keeps forearms cleanly vertical under the dumbbells
        const scapForward = -0.34 * (1 - press); // natural ~20-30° forward elbow angle at rack!
        leftArm.shoulder.rotation.set(scapForward, 0.28 * (1 - press), -abduct);
        rightArm.shoulder.rotation.set(scapForward, -0.28 * (1 - press), abduct);
        leftArm.elbow.rotation.set(0, 0, -eps);
        rightArm.elbow.rotation.set(0, 0, eps);
        leftArm.dumbbell.visible = true;
        rightArm.dumbbell.visible = true;
        spinePivot.rotation.x = -0.03 * press;
        neckPivot.rotation.x = -0.06 * (1 - press) + 0.04 * press; // subtle head-through at lockout
        anchor = 'overhead';
      } else if (ex === 'pushup') {
        // Real floor-anchored Push-Up using 3D 2-Bone Arm IK!
        // Controlled lowering -> brief hover above deck -> crisp explosive push up
        const lower = sampleCurve(
          [
            [0.0, 0.0],
            [0.46, 1.0],
            [0.56, 1.0],
            [0.83, 0.0],
            [1.0, 0.0],
          ],
          u
        );

        // Plank tilts smoothly around planted toes: top shoulder height ~0.58m -> bottom ~0.20m (deep 90° elbow bend)
        const shoulderH = 0.58 - 0.38 * lower;
        const bodySpan = 1.46;
        const phi = Math.asin(clamp(shoulderH / bodySpan, 0.08, 0.96));
        const rho = Math.PI / 2 - phi;

        // Straight braced athletic plank (subtle core tension, zero hip sag!)
        athleteRoot.rotation.x = rho;
        pelvisPivot.position.y = ANKLE_H + L_SHIN + L_THIGH + HIP_DROP;
        spinePivot.rotation.x = 0.02;
        neckPivot.rotation.x = -0.46; // gaze cleanly at floor slightly ahead of hands
        // Balls of feet planted on deck
        leftLeg.ankle.rotation.x = -0.18 + 0.14 * lower;
        rightLeg.ankle.rotation.x = -0.18 + 0.14 * lower;

        // Compute exact toe ground contact BEFORE solving IK so hands lock onto the exact same y = 0 floor!
        turntable.rotation.y = 0;
        turntable.updateMatrixWorld(true);
        athleteRoot.position.set(0, 0, 0);
        athleteRoot.updateMatrixWorld(true);

        contactBox.makeEmpty();
        [leftLeg.ankle, rightLeg.ankle].forEach((o) => contactBox.union(tmpBox.setFromObject(o)));
        const floorY = contactBox.min.y;

        // Fixed hand placement on the floor (hands NEVER slide forward/backward across reps!)
        const handZOffset = 1.13;
        leftLeg.ankle.getWorldPosition(v1);
        const fixedHandZ = v1.z + handZOffset;
        const handFloorY = floorY + 0.025;

        for (const arm of [leftArm, rightArm]) {
          const handTarget = new THREE.Vector3(arm.sx * 0.255, handFloorY, fixedHandZ);
          // Pole vector points backward (-Z) and slightly outward (sx * 0.65) -> textbook 42° tucked elbows!
          const poleHint = new THREE.Vector3(
            arm.sx * 0.68,
            handFloorY + 0.55,
            fixedHandZ - 0.72
          );
          solveArmIK(arm, handTarget, poleHint);
        }
        anchor = 'plank';
      }

      return anchor;
    }

    function applyPosturePose(timeSec) {
      const breath = Math.sin(timeSec * 1.6);
      relaxArms(breath);
      const ids = new Set((postureRef.current || []).map((f) => f.id));
      chestGroup.scale.set(1 + breath * 0.005, 1 + breath * 0.007, 1 + breath * 0.005);
      if (ids.has('forward_head_posture')) neckPivot.rotation.x = 0.36;
      if (ids.has('rounded_shoulders')) {
        spinePivot.rotation.x = 0.2;
        leftArm.shoulder.rotation.x = -0.16;
        rightArm.shoulder.rotation.x = -0.16;
      }
      if (ids.has('uneven_shoulders')) chestGroup.rotation.z = -0.12;
      if (ids.has('lateral_pelvic_tilt')) pelvisPivot.rotation.z = 0.1;
      if (ids.has('sagittal_pelvic_tilt')) {
        pelvisPivot.rotation.x = 0.14;
        spinePivot.rotation.x -= 0.1;
      }
      if (ids.has('lateral_head_tilt')) neckPivot.rotation.z = 0.17;
      if (ids.has('knee_valgus') || ids.has('knee_alignment')) {
        leftLeg.hip.rotation.z = 0.05;
        rightLeg.hip.rotation.z = -0.05;
      }
    }

    /**
     * Centers the entire athlete cleanly on the origin of `turntable` in UNROTATED local space
     * (updating `turntable.matrixWorld` first!) so orbiting 0°/90°/180°/270° NEVER shifts
     * the athlete off the circular podium!
     */
    function groundAndCenter(anchor) {
      turntable.rotation.y = 0;
      turntable.updateMatrixWorld(true);
      athleteRoot.position.set(0, 0, 0);
      athleteRoot.updateMatrixWorld(true);

      contactBox.makeEmpty();
      const contact =
        anchor === 'plank'
          ? [leftLeg.ankle, rightLeg.ankle, leftArm.hand, rightArm.hand]
          : [leftLeg.ankle, rightLeg.ankle];
      contact.forEach((o) => contactBox.union(tmpBox.setFromObject(o)));

      let cx = 0;
      let cz = 0;
      if (anchor === 'plank') {
        // Center the FULL body (toes through crown of head) dead-center over the podium origin!
        fullBox.setFromObject(athleteRoot);
        fullBox.getCenter(v1);
        cx = v1.x;
        cz = v1.z;
      } else {
        leftLeg.ankle.getWorldPosition(v1);
        rightLeg.ankle.getWorldPosition(v2);
        cx = (v1.x + v2.x) * 0.5;
        cz = (v1.z + v2.z) * 0.5;
      }

      athleteRoot.position.set(-cx, -contactBox.min.y + 0.004, -cz);
      athleteRoot.updateMatrixWorld(true);
    }

    /* ---------------- Render Loop ---------------- */
    let animId = 0;
    let clockTime = 0;
    let lastNow = performance.now();
    let lastLabel = '';
    let camInit = false;
    let camY = 1.05;
    let camTargetY = 0.9;
    let camDist = 4.35;
    let debugTime = null;

    if (import.meta.env.DEV) {
      window.__athleteDebug = {
        freeze: (t) => {
          debugTime = t;
          camInit = false;
        },
        unfreeze: () => {
          debugTime = null;
        },
        setYaw: (y) => {
          yawRef.current = y;
          targetYawRef.current = y;
        },
      };
    }

    const faultColor = new THREE.Color(0xff3b1d);
    const tmpColor = new THREE.Color();

    function animate(now) {
      animId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastNow) / 1000, 0.08);
      lastNow = now;
      if (!onScreen || document.hidden) return;
      if (!pausedRef.current) {
        clockTime += dt * (slowMoRef.current ? 0.5 : 1);
      }
      const t = debugTime != null ? debugTime : clockTime;

      const curMode = modeRef.current;
      const ex = exerciseRef.current;
      const cycleSec = EXERCISE_TEMPO_SEC[ex] || 4.2;
      const u = ((t % cycleSec) + cycleSec) % cycleSec / cycleSec;

      turntable.rotation.y = 0;
      turntable.updateMatrixWorld(true);
      resetPose();
      plumbGroup.visible = curMode === 'posture';

      let anchor = 'feet';
      if (curMode === 'posture') {
        applyPosturePose(t);
      } else {
        anchor = applyExercisePose(ex, u, t);
      }

      groundAndCenter(anchor);

      if (barbell.visible) {
        leftArm.hand.getWorldPosition(v1);
        rightArm.hand.getWorldPosition(v2);
        barbell.position.copy(v1).add(v2).multiplyScalar(0.5);
        barbell.position.y = Math.max(0.215, barbell.position.y - 0.032);
      }

      blobShadow.position.set(0, 0.008, 0);
      blobShadow.scale.set(anchor === 'plank' ? 1.85 : 1.05, 1, anchor === 'plank' ? 1.5 : 1.0);

      // Apply user turntable orbit AFTER centering is locked in local space!
      yawRef.current += (targetYawRef.current - yawRef.current) * (debugTime != null ? 1 : 0.14);
      turntable.rotation.y = yawRef.current;

      // Exact per-exercise camera framing (full head-to-toe & overhead margin at every yaw)
      let wantY = 1.06 + pitchOffsetRef.current;
      let wantT = 0.88;
      let wantD = Math.max(4.2, 4.2 / Math.max(aspect, 0.72));

      if (anchor === 'overhead') {
        wantY = 1.24 + pitchOffsetRef.current;
        wantT = 1.06;
        wantD = Math.max(4.95, 4.45 / Math.max(aspect, 0.72));
      } else if (anchor === 'plank') {
        wantY = 0.96 + pitchOffsetRef.current;
        wantT = 0.34;
        wantD = Math.max(4.45, 4.75 / Math.max(aspect, 0.72));
      }

      const lerpAlpha = !camInit || debugTime != null ? 1 : 0.1;
      camY += (wantY - camY) * lerpAlpha;
      camTargetY += (wantT - camTargetY) * lerpAlpha;
      camDist += (wantD - camDist) * lerpAlpha;
      camInit = true;
      camera.position.set(0, camY, camDist);
      camera.lookAt(0, camTargetY, 0);

      // Phase caption
      if (phaseLabelRef.current) {
        const label = curMode === 'posture' ? '' : getPhaseLabel(ex, u);
        if (label !== lastLabel) {
          phaseLabelRef.current.textContent = label;
          lastLabel = label;
        }
      }

      // Precision 3D Joint Telemetry Rings
      const activeTargets = new Set(
        curMode === 'exercise' ? FOCUS_JOINTS_BY_EXERCISE[ex] || [] : []
      );
      const faultSet = new Set(faultZonesRef.current || []);
      if (curMode === 'posture') {
        for (const f of postureRef.current || []) {
          if (f.id.includes('head')) faultSet.add('neck');
          if (f.id.includes('shoulder')) {
            faultSet.add('leftShoulder');
            faultSet.add('rightShoulder');
          }
          if (f.id.includes('pelvic')) {
            faultSet.add('pelvis');
            faultSet.add('leftHip');
            faultSet.add('rightHip');
          }
          if (f.id.includes('knee')) {
            faultSet.add('leftKnee');
            faultSet.add('rightKnee');
          }
        }
      }

      const pulse = 0.5 + 0.5 * Math.sin(now * 0.0055);
      Object.entries(jointMarkers).forEach(([key, mk]) => {
        if (faultSet.has(key)) {
          mk.ringMaterial.color.copy(faultColor);
          mk.ringMaterial.opacity = 0.85 + 0.15 * pulse;
          mk.outerMat.color.copy(faultColor);
          mk.outerMat.opacity = 0.45 * (1 - pulse * 0.5);
          mk.outerRing.scale.setScalar(1.0 + 0.14 * pulse);
          mk.spriteMat.color.copy(faultColor);
          mk.spriteMat.opacity = 0.4 + 0.18 * pulse;
          mk.group.visible = true;
        } else if (activeTargets.has(key)) {
          tmpColor.copy(accentColor);
          mk.ringMaterial.color.copy(tmpColor);
          mk.ringMaterial.opacity = 0.72 + 0.22 * pulse;
          mk.outerMat.color.copy(tmpColor);
          mk.outerMat.opacity = 0.22 + 0.12 * pulse;
          mk.outerRing.scale.setScalar(1.0 + 0.06 * pulse);
          mk.spriteMat.color.copy(tmpColor);
          mk.spriteMat.opacity = 0.22 + 0.08 * pulse;
          mk.group.visible = true;
        } else {
          mk.group.visible = false;
        }
      });

      renderer.render(scene, camera);
    }
    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      io.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerEnd);
      dom.removeEventListener('pointercancel', onPointerEnd);
      applyThemeRef.current = null;
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => {
            if (m.map) m.map.dispose();
            m.dispose();
          });
        }
      });
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (dom.parentNode) dom.parentNode.removeChild(dom);
    };
  }, []);

  function selectCameraPreset(preset) {
    setActivePreset(preset.id);
    targetYawRef.current = preset.yaw;
    pitchOffsetRef.current = 0;
  }

  function handleResetView() {
    const defaultPreset = mode === 'posture' ? CAMERA_PRESETS[2] : CAMERA_PRESETS[0];
    setActivePreset(defaultPreset.id);
    targetYawRef.current = mode === 'posture' ? 0.26 : defaultPreset.yaw;
    pitchOffsetRef.current = 0;
  }

  if (webglFailed) {
    return (
      <div className="stage-3d-fallback">
        <span>3D guide is not supported on this device</span>
      </div>
    );
  }

  return (
    <div className={`athlete-3d-box ${compact ? 'compact' : ''}`}>
      <div className="athlete-3d-badge">
        <span className="badge-dot" />
        <span>{mode === 'posture' ? '3D BODY MODEL' : '3D COACH · DRAG TO ORBIT'}</span>
      </div>

      <div className="athlete-3d-angles" role="group" aria-label="Camera angle">
        {CAMERA_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`mini-3d-btn ${activePreset === preset.id ? 'active' : ''}`}
            onClick={() => selectCameraPreset(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div ref={mountRef} className="athlete-3d-canvas" />

      {mode === 'exercise' && <div ref={phaseLabelRef} className="athlete-3d-phase" aria-live="off" />}

      <div className="athlete-3d-controls">
        {mode === 'exercise' && (
          <>
            <button
              type="button"
              className={`mini-3d-btn ${slowMo ? 'active' : ''}`}
              onClick={() => setSlowMo((s) => !s)}
              aria-label={slowMo ? 'Switch to normal speed' : 'Switch to half speed slow motion'}
              title="Toggle 0.5x Slow-Motion"
            >
              <Gauge size={13} />
              <span>{slowMo ? '0.5x' : '1x'}</span>
            </button>
            <button
              type="button"
              className="mini-3d-btn"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Play 3D demo' : 'Pause 3D demo'}
            >
              {paused ? <Play size={13} /> : <Pause size={13} />}
              <span>{paused ? 'Play' : 'Pause'}</span>
            </button>
          </>
        )}
        <button
          type="button"
          className="mini-3d-btn"
          onClick={handleResetView}
          aria-label="Reset 3D camera angle"
          title="Reset Camera"
        >
          <RotateCcw size={13} />
          <span className="hide-xs">Reset</span>
        </button>
      </div>
    </div>
  );
}
