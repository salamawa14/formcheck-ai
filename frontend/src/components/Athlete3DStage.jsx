import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Gauge, Pause, Play, RotateCcw } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Body dimensions (meters, athlete ~1.80m tall, facing +Z)            */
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

const PHASE_LABELS = {
  squat: ['SIT BACK & DOWN', 'HOLD DEPTH', 'DRIVE UP'],
  pushup: ['LOWER CHEST', 'HOLD LOW', 'PRESS UP'],
  deadlift: ['HINGE BACK', 'HOLD TENSION', 'LOCK OUT'],
  lunge: ['DROP REAR KNEE', 'HOLD BALANCE', 'DRIVE UP'],
  bicep_curl: ['CURL UP', 'SQUEEZE TOP', 'LOWER SLOWLY'],
  shoulder_press: ['PRESS OVERHEAD', 'LOCK OUT', 'CONTROL DOWN'],
};

const CAMERA_PRESETS = [
  { id: 'iso', label: '3/4', yaw: 0.62 },
  { id: 'side', label: 'Side', yaw: Math.PI / 2 },
  { id: 'front', label: 'Front', yaw: 0.0 },
];

/* ------------------------------------------------------------------ */
/* Geometry & texture helpers                                          */
/* ------------------------------------------------------------------ */
const smooth = (x) => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

// One full rep cycle: eccentric -> bottom hold -> concentric -> top reset
const REP_SECONDS = 4.4;
function repState(time) {
  const x = ((time % REP_SECONDS) + REP_SECONDS) % REP_SECONDS;
  if (x < 1.8) return { p: smooth(x / 1.8), seg: 0 };
  if (x < 2.25) return { p: 1, seg: 1 };
  if (x < 3.85) return { p: 1 - smooth((x - 2.25) / 1.6), seg: 2 };
  return { p: 0, seg: 2 };
}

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
 * Seamless anatomically sculpted limb from top joint center (y = 0) down to
 * bottom joint center (y = -length). Smooth hemispherical caps at both ends
 * prevent any mannequin crease seams when joints flex deeply.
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
  // Bottom hemispherical cap (from bottom pole up to y = -length)
  const capSteps = 6;
  for (let i = 0; i < capSteps; i += 1) {
    const a = (i / capSteps) * (Math.PI / 2);
    lathePts.push(
      new THREE.Vector2(Math.max(rBot * Math.sin(a), 0.0006), -length - rBot * Math.cos(a))
    );
  }
  // Shaft from bottom (y = -length) up to top (y = 0)
  for (let i = shaftPts.length - 1; i >= 0; i -= 1) {
    lathePts.push(new THREE.Vector2(Math.max(shaftPts[i].x, 0.0006), shaftPts[i].y));
  }
  // Top hemispherical cap (from y = 0 up to top pole)
  for (let i = 1; i <= capSteps; i += 1) {
    const a = (i / capSteps) * (Math.PI / 2);
    lathePts.push(
      new THREE.Vector2(Math.max(rTop * Math.cos(a), 0.0006), rTop * Math.sin(a))
    );
  }
  return new THREE.LatheGeometry(lathePts, segments);
}

/**
 * Open-ended compression sleeve/short wrap that hugs a limb without pinching.
 */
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
    scene.environmentIntensity = 0.65;

    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 45);

    /* ---------------- 3-Point Studio Lighting ---------------- */
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.3);
    keyLight.position.set(2.6, 4.6, 3.6);
    keyLight.castShadow = !coarse;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -1.6;
    keyLight.shadow.camera.right = 1.6;
    keyLight.shadow.camera.top = 2.4;
    keyLight.shadow.camera.bottom = -0.8;
    keyLight.shadow.camera.far = 12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.radius = 4;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xc6f135, 1.9);
    rimLight.position.set(-3.2, 2.6, -2.8);
    scene.add(rimLight);

    const sideFill = new THREE.DirectionalLight(0x9ec5ff, 0.75);
    sideFill.position.set(-2.5, 1.6, 2.2);
    scene.add(sideFill);

    const hemiLight = new THREE.HemisphereLight(0xf1f5ff, 0x161b24, 0.55);
    scene.add(hemiLight);

    /* ---------------- Precision Force-Plate Stage ---------------- */
    const turntable = new THREE.Group();
    scene.add(turntable);

    const podiumMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.35 });
    const podiumTrimMat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.5 });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.16, 0.065, 72), podiumMat);
    podium.position.y = -0.0325;
    podium.receiveShadow = true;
    turntable.add(podium);

    const podiumInnerDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.92, 0.94, 0.01, 64),
      podiumTrimMat
    );
    podiumInnerDeck.position.y = 0.001;
    podiumInnerDeck.receiveShadow = true;
    turntable.add(podiumInnerDeck);

    const ringMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.2 });
    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.013, 12, 96), ringMat);
    accentRing.rotation.x = Math.PI / 2;
    accentRing.position.y = 0.003;
    turntable.add(accentRing);

    const gridMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.572, 72), gridMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.007;
    turntable.add(innerRing);

    // Subtle biomechanics force-plate degree ticks around outer perimeter
    const tickGeo = new THREE.PlaneGeometry(0.008, 0.045);
    const majorTickGeo = new THREE.PlaneGeometry(0.012, 0.075);
    for (let i = 0; i < 36; i += 1) {
      const a = (i / 36) * Math.PI * 2;
      const isMajor = i % 9 === 0;
      const tick = new THREE.Mesh(isMajor ? majorTickGeo : tickGeo, gridMat);
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = -a;
      const r = isMajor ? 0.965 : 0.985;
      tick.position.set(Math.sin(a) * r, 0.007, Math.cos(a) * r);
      turntable.add(tick);
    }

    const crossA = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 0.004), gridMat);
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
    const glowPool = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 3.3), glowPoolMat);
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

    // Posture alignment vertical plumb-line laser with anatomical level markers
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
    // Sculpted athletic mannequin finish (satin titanium in dark mode, satin graphite in light mode)
    const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.34, metalness: 0.22 });
    const suitTopMat = new THREE.MeshStandardMaterial({ roughness: 0.54, metalness: 0.12 });
    const suitShortMat = new THREE.MeshStandardMaterial({ roughness: 0.58, metalness: 0.1 });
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
        new THREE.TorusGeometry(radius * 1.24, 0.0045, 8, 44),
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
      glow.scale.setScalar(radius * 2.1);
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

    // Sculpted pelvis + seamless compression shorts upper
    const pelvisGeo = smoothLathe(
      [
        [0.0, -0.14],
        [0.105, -0.12],
        [0.146, -0.065],
        [0.156, 0.0],
        [0.144, 0.068],
        [0.128, 0.118],
        [0.0, 0.132],
      ],
      44
    );
    pelvisPivot.add(mkMesh(pelvisGeo, suitShortMat, 0, -0.005, 0, 1.12, 1.0, 0.76));

    // Crisp athletic waistband accent trim uniting top & shorts (eliminates any waist seam)
    const waistband = new THREE.Mesh(
      new THREE.TorusGeometry(0.141, 0.012, 12, 48),
      accentTrimMat
    );
    waistband.rotation.x = Math.PI / 2;
    waistband.scale.set(1.13, 0.76, 1);
    waistband.position.set(0, 0.088, 0);
    pelvisPivot.add(waistband);

    // Spine + flexible core connector (prevents ANY gap during deep deadlift/squat flexion)
    const spinePivot = new THREE.Group();
    spinePivot.position.set(0, 0.07, 0);
    pelvisPivot.add(spinePivot);

    const coreBridgeGeo = smoothLathe(
      [
        [0.0, -0.05],
        [0.132, -0.02],
        [0.13, 0.04],
        [0.136, 0.1],
        [0.0, 0.12],
      ],
      36
    );
    spinePivot.add(mkMesh(coreBridgeGeo, suitTopMat, 0, 0, 0, 1.12, 1, 0.73));

    const chestGroup = new THREE.Group();
    chestGroup.position.set(0, 0.195, 0);
    spinePivot.add(chestGroup);

    // Sculpted V-tapered athletic upper torso (base compression singlet)
    const torsoGeo = smoothLathe(
      [
        [0.0, -0.215],
        [0.124, -0.19],
        [0.134, -0.115],
        [0.156, -0.02],
        [0.178, 0.075],
        [0.184, 0.15],
        [0.162, 0.218],
        [0.105, 0.258],
        [0.055, 0.28],
        [0.0, 0.285],
      ],
      48
    );
    chestGroup.add(mkMesh(torsoGeo, suitTopMat, 0, 0, 0, 1.17, 1, 0.67));

    // Subtle anatomical pectoral & upper back sculptural contour plates
    for (const sx of [-1, 1]) {
      const pec = mkMesh(sphereGeo, suitTopMat, sx * 0.072, 0.128, 0.072, 0.076, 0.052, 0.046);
      pec.rotation.y = sx * -0.22;
      chestGroup.add(pec);

      // Subtle dorsal scapula / trap fullness on back
      const trap = mkMesh(sphereGeo, bodyMat, sx * 0.068, 0.222, -0.012, 0.074, 0.048, 0.052);
      trap.rotation.z = sx * -0.35;
      chestGroup.add(trap);

      // Sleek lateral athletic accent stripe along torso ribs
      const stripeCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 0.146, -0.165, 0.015),
        new THREE.Vector3(sx * 0.166, -0.05, 0.022),
        new THREE.Vector3(sx * 0.198, 0.09, 0.018),
        new THREE.Vector3(sx * 0.188, 0.175, 0.01),
      ]);
      chestGroup.add(
        new THREE.Mesh(new THREE.TubeGeometry(stripeCurve, 20, 0.0055, 8, false), accentTrimMat)
      );
    }

    // Collar trim ring around base of neck
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.076, 0.0065, 10, 36),
      accentTrimMat
    );
    collar.rotation.x = Math.PI / 2 + 0.16;
    collar.scale.set(1.12, 0.94, 1);
    collar.position.set(0, 0.255, 0.012);
    chestGroup.add(collar);

    // Sculpted spine center accent line on upper back
    const spineLine = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.15, -0.095),
      new THREE.Vector3(0, 0.0, -0.112),
      new THREE.Vector3(0, 0.14, -0.12),
      new THREE.Vector3(0, 0.225, -0.092),
    ]);
    chestGroup.add(
      new THREE.Mesh(new THREE.TubeGeometry(spineLine, 18, 0.005, 8, false), accentTrimMat)
    );

    // Sculpted Neck + Aerodynamic Studio Headform (zero uncanny features!)
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.275, 0.004);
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

    // Museum-grade anatomical cranial silhouette (chin -> jaw -> temples -> crown)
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
    const craniumGeo = smoothLathe(headProfile, 44, 44);
    head.add(mkMesh(craniumGeo, bodyMat, 0, 0, 0, 0.98, 1.0, 1.13));

    // Subtle sculpted jaw/chin forward contour
    head.add(mkMesh(sphereGeo, bodyMat, 0, -0.055, 0.036, 0.05, 0.046, 0.056));

    // Sleek wrap-around matte obsidian biomechanics visor (high-craft sports-tech look)
    const visorBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.087, 0.084, 0.036, 40, 1, true, -Math.PI * 0.44, Math.PI * 0.88),
      visorMat
    );
    visorBand.scale.set(0.99, 1, 1.14);
    visorBand.position.set(0, 0.016, 0.008);
    head.add(visorBand);

    // Razor-thin glowing accent brow edge on visor
    const visorRim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0885, 0.0885, 0.0045, 40, 1, true, -Math.PI * 0.42, Math.PI * 0.84),
      accentTrimMat
    );
    visorRim.scale.set(0.99, 1, 1.14);
    visorRim.position.set(0, 0.034, 0.008);
    head.add(visorRim);

    // Tracked torso/neck joint markers
    addJointMarker('pelvis', pelvisPivot, 0.156, 'y', [0, 0.01, 0]);
    addJointMarker('spine', spinePivot, 0.148, 'y', [0, 0.095, 0]);
    addJointMarker('neck', neckPivot, 0.068, 'y', [0, 0.055, 0]);

    /* ---- Seamless Sculpted Arms ---- */
    const upperArmGeo = sculptedLimb(L_ARM, [
      [0.0, 0.047],
      [0.14, 0.05],
      [0.42, 0.045],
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
      shoulder.position.set(sx * 0.194, 0.214, -0.004);
      chestGroup.add(shoulder);

      // Proportional sculpted deltoid cap (sleek, blended into collarbone & bicep)
      const deltoid = mkMesh(sphereGeo, bodyMat, sx * 0.006, -0.014, 0.002, 0.052, 0.064, 0.051);
      deltoid.rotation.z = sx * -0.14;
      shoulder.add(deltoid);
      shoulder.add(mkMesh(upperArmGeo, bodyMat));

      // Subtle elbow compression band accent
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

      // Sculpted athletic palm & gripping fingers
      hand.add(mkMesh(sphereGeo, bodyMat, 0, -0.02, 0.004, 0.028, 0.042, 0.022));
      hand.add(mkMesh(sphereGeo, bodyMat, 0, -0.052, 0.012, 0.024, 0.026, 0.02));
      hand.add(mkMesh(sphereGeo, bodyMat, sx * -0.026, -0.015, 0.016, 0.011, 0.022, 0.012));

      // Precision Hex Dumbbell (handle along X so bicep curl & shoulder press hold naturally)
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
      return { shoulder, elbow, hand, dumbbell };
    }

    const leftArm = buildArm('left', 'left');
    const rightArm = buildArm('right', 'right');

    /* ---- Seamless Sculpted Legs & Athletic Trainers ---- */
    const thighGeo = sculptedLimb(L_THIGH, [
      [0.0, 0.08],
      [0.24, 0.085],
      [0.58, 0.068],
      [0.88, 0.053],
      [1.0, 0.049],
    ]);
    const shinGeo = sculptedLimb(L_SHIN, [
      [0.0, 0.048],
      [0.22, 0.055],
      [0.54, 0.042],
      [0.86, 0.031],
      [1.0, 0.029],
    ]);
    const shortLegGeo = openSleeveLathe(
      [
        [0.0, 0.086],
        [0.28, 0.089],
        [0.68, 0.084],
        [1.0, 0.075],
      ],
      0.21
    );

    function buildLeg(side, name) {
      const sx = side === 'left' ? -1 : 1;
      const hip = new THREE.Group();
      hip.position.set(sx * 0.098, -HIP_DROP, 0);
      pelvisPivot.add(hip);

      hip.add(mkMesh(thighGeo, bodyMat));
      hip.add(mkMesh(shortLegGeo, suitShortMat, 0, 0.018, 0));

      // Subtle compression short hem trim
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

      // Sculpted Athletic Lifting Trainer (collar + upper + white midsole + accent heel clip + sole)
      ankle.add(mkMesh(new THREE.CylinderGeometry(0.035, 0.038, 0.048, 22), shoeUpperMat, 0, -0.004, -0.002));
      ankle.add(mkMesh(sphereGeo, shoeUpperMat, 0, -0.036, 0.048, 0.047, 0.034, 0.118));
      ankle.add(mkMesh(sphereGeo, shoeMidsoleMat, 0, -0.06, 0.05, 0.051, 0.016, 0.128));
      ankle.add(mkMesh(sphereGeo, accentTrimMat, 0, -0.073, 0.05, 0.052, 0.008, 0.13));
      // Sculpted heel stabilizer clip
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
      return { hip, knee, ankle };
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

      // Force plate
      podiumMat.color.setHex(isDark ? 0x171c24 : 0xd5dfe9);
      podiumTrimMat.color.setHex(isDark ? 0x10141b : 0xe8eef5);
      ringMat.color.setHex(accent);
      ringMat.emissive.setHex(accent);
      ringMat.emissiveIntensity = isDark ? 0.95 : 0.4;
      gridMat.color.setHex(isDark ? 0x6f7f94 : 0x738499);
      glowPoolMat.color.setHex(accent);
      glowPoolMat.opacity = isDark ? 0.34 : 0.22;
      plumbMat.color.setHex(accent);

      // Sculpted Athlete Materials — high contrast & rich 3D shading in BOTH themes
      if (isDark) {
        bodyMat.color.setHex(0x9aa8ba); // Brushed studio titanium silver with crisp 3D shading
        bodyMat.roughness = 0.34;
        bodyMat.metalness = 0.36;
        suitTopMat.color.setHex(0x141922); // Deep matte obsidian compression top
        suitShortMat.color.setHex(0x10141c);
        shoeUpperMat.color.setHex(0x181e28);
      } else {
        bodyMat.color.setHex(0x364354); // Sculpted satin graphite slate
        bodyMat.roughness = 0.35;
        bodyMat.metalness = 0.24;
        suitTopMat.color.setHex(0xf1f5f9); // Crisp ceramic white tech top
        suitShortMat.color.setHex(0x1e293b);
        shoeUpperMat.color.setHex(0x1e293b);
      }

      accentTrimMat.color.setHex(accent);
      accentTrimMat.emissive.setHex(accent);
      accentTrimMat.emissiveIntensity = isDark ? 0.45 : 0.18;

      rimLight.color.setHex(isDark ? 0xc6f135 : 0xff9b71);
      rimLight.intensity = isDark ? 2.1 : 1.35;
      keyLight.intensity = isDark ? 2.25 : 2.55;
      sideFill.color.setHex(isDark ? 0x9ec5ff : 0xffffff);
      sideFill.intensity = isDark ? 0.75 : 0.9;
      hemiLight.color.setHex(isDark ? 0xdbe6ff : 0xffffff);
      hemiLight.groundColor.setHex(isDark ? 0x10141c : 0x9fb0c4);
      scene.environmentIntensity = isDark ? 0.62 : 0.85;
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
        pitchOffsetRef.current = Math.min(
          Math.max(pitchOffsetRef.current + dy * 0.0035, -0.25),
          0.42
        );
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

    /* ---------------- Analytic Kinematic Posing ---------------- */
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const box = new THREE.Box3();
    const tmpBox = new THREE.Box3();

    function resetPose() {
      athleteRoot.position.set(0, 0, 0);
      athleteRoot.rotation.set(0, 0, 0);
      pelvisPivot.position.set(0, ANKLE_H + L_SHIN + L_THIGH + HIP_DROP, 0);
      pelvisPivot.rotation.set(0, 0, 0);
      spinePivot.rotation.set(0, 0, 0);
      chestGroup.rotation.set(0, 0, 0);
      neckPivot.rotation.set(0, 0, 0);
      for (const arm of [leftArm, rightArm]) {
        arm.shoulder.rotation.set(0, 0, 0);
        arm.elbow.rotation.set(0, 0, 0);
        arm.hand.rotation.set(0, 0, 0);
        arm.dumbbell.visible = false;
      }
      for (const leg of [leftLeg, rightLeg]) {
        leg.hip.rotation.set(0, 0, 0);
        leg.knee.rotation.set(0, 0, 0);
        leg.ankle.rotation.set(0, 0, 0);
      }
      barbell.visible = false;
    }

    // T = thigh angle forward (rad), psi = shin forward lean, omega = foot toe-down pitch
    function poseLeg(leg, T, psi, omega, pelvisPitch = 0) {
      const k = Math.max(psi + T, 0);
      leg.hip.rotation.x = -T - pelvisPitch;
      leg.knee.rotation.x = k;
      leg.ankle.rotation.x = omega - (k - T);
      return k;
    }
    const hipHeight = (T, psi, ankleH = ANKLE_H) =>
      ankleH + L_SHIN * Math.cos(psi) + L_THIGH * Math.cos(T);

    function relaxArms() {
      leftArm.shoulder.rotation.z = -0.11;
      rightArm.shoulder.rotation.z = 0.11;
      leftArm.elbow.rotation.x = -0.14;
      rightArm.elbow.rotation.x = -0.14;
    }

    function applyExercisePose(ex, p) {
      relaxArms();
      let anchor = 'feet';

      if (ex === 'squat') {
        const T = 0.08 + 1.46 * p;
        const psi = 0.04 + 0.44 * p;
        poseLeg(leftLeg, T, psi, 0);
        poseLeg(rightLeg, T, psi, 0);
        leftLeg.hip.rotation.z = -0.06 - 0.05 * p;
        rightLeg.hip.rotation.z = 0.06 + 0.05 * p;
        pelvisPivot.position.y = hipHeight(T, psi) + HIP_DROP;
        spinePivot.rotation.x = 0.04 + 0.46 * p;
        neckPivot.rotation.x = -0.36 * p;
        const raise = 0.12 + 1.32 * p;
        leftArm.shoulder.rotation.x = -raise;
        rightArm.shoulder.rotation.x = -raise;
        leftArm.shoulder.rotation.z = -0.12 + 0.08 * p;
        rightArm.shoulder.rotation.z = 0.12 - 0.08 * p;
        leftArm.elbow.rotation.x = -0.16;
        rightArm.elbow.rotation.x = -0.16;
      } else if (ex === 'deadlift') {
        const T = 0.04 + 0.86 * p;
        const psi = 0.04 + 0.24 * p;
        const pitch = 0.06 + 1.08 * p;
        poseLeg(leftLeg, T, psi, 0, pitch);
        poseLeg(rightLeg, T, psi, 0, pitch);
        leftLeg.hip.rotation.z = -0.04;
        rightLeg.hip.rotation.z = 0.04;
        pelvisPivot.position.y = hipHeight(T, psi) + HIP_DROP;
        pelvisPivot.rotation.x = pitch;
        spinePivot.rotation.x = 0.04;
        neckPivot.rotation.x = -(pitch + 0.04) * 0.52;
        const hang = -(pitch + 0.04);
        leftArm.shoulder.rotation.x = hang + 0.02;
        rightArm.shoulder.rotation.x = hang + 0.02;
        leftArm.shoulder.rotation.z = -0.05;
        rightArm.shoulder.rotation.z = 0.05;
        leftArm.elbow.rotation.x = -0.04;
        rightArm.elbow.rotation.x = -0.04;
        barbell.visible = true;
      } else if (ex === 'lunge') {
        const Tf = 0.34 + 1.12 * p;
        const psiF = 0.05 + 0.1 * p;
        poseLeg(leftLeg, Tf, psiF, 0);
        const Hh = hipHeight(Tf, psiF);
        const Tb = -(0.26 + 0.36 * p);
        const omega = 0.95 * p;
        const ankleB = ANKLE_H * Math.cos(omega) + 0.12 * Math.sin(omega);
        const cosPsi = Math.min(Math.max((Hh - ankleB - L_THIGH * Math.cos(Tb)) / L_SHIN, -1), 1);
        const psiB = Math.acos(cosPsi);
        poseLeg(rightLeg, Tb, psiB, omega);
        pelvisPivot.position.y = Hh + HIP_DROP;
        spinePivot.rotation.x = 0.03;
        leftArm.shoulder.rotation.set(-0.22, 0, -0.28);
        rightArm.shoulder.rotation.set(-0.22, 0, 0.28);
        leftArm.elbow.rotation.x = -1.2;
        rightArm.elbow.rotation.x = -1.2;
        anchor = 'lunge';
      } else if (ex === 'bicep_curl') {
        const flex = 0.12 + 2.18 * p;
        leftLeg.hip.rotation.z = -0.04;
        rightLeg.hip.rotation.z = 0.04;
        leftArm.shoulder.rotation.x = 0.05;
        rightArm.shoulder.rotation.x = 0.05;
        leftArm.shoulder.rotation.z = -0.08;
        rightArm.shoulder.rotation.z = 0.08;
        leftArm.elbow.rotation.x = -flex;
        rightArm.elbow.rotation.x = -flex;
        leftArm.dumbbell.visible = true;
        rightArm.dumbbell.visible = true;
        spinePivot.rotation.x = -0.02;
      } else if (ex === 'shoulder_press') {
        const a = 1.34 + (Math.PI - 0.18 - 1.34) * p;
        const eps = Math.PI - a; // keeps forearms vertical throughout the press
        leftLeg.hip.rotation.z = -0.045;
        rightLeg.hip.rotation.z = 0.045;
        leftArm.shoulder.rotation.set(-0.18 * (1 - p), 0, -a);
        rightArm.shoulder.rotation.set(-0.18 * (1 - p), 0, a);
        leftArm.elbow.rotation.set(0, 0, -eps);
        rightArm.elbow.rotation.set(0, 0, eps);
        leftArm.dumbbell.visible = true;
        rightArm.dumbbell.visible = true;
        spinePivot.rotation.x = -0.04 * p;
        neckPivot.rotation.x = 0.02;
        anchor = 'overhead';
      } else if (ex === 'pushup') {
        const H = 0.62 - 0.32 * p;
        const bodyLen = 1.5;
        const phi = Math.asin(Math.min(H / bodyLen, 0.99));
        const rho = Math.PI / 2 - phi;
        athleteRoot.rotation.x = rho;
        pelvisPivot.position.y = ANKLE_H + L_SHIN + L_THIGH + HIP_DROP;
        const L1 = L_ARM;
        const L2 = L_FOREARM + 0.055;
        const d = Math.min(Math.max(H, 0.21), L1 + L2 - 0.001);
        const cosE = (d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2);
        const e = Math.acos(Math.min(Math.max(cosE, -1), 1));
        const cosB = (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d);
        const beta = Math.acos(Math.min(Math.max(cosB, -1), 1));
        for (const arm of [leftArm, rightArm]) {
          arm.shoulder.rotation.x = -rho + beta;
          arm.elbow.rotation.x = -e;
          arm.hand.rotation.x = -Math.PI * 0.42; // palms flat toward floor
        }
        leftArm.shoulder.rotation.z = -0.22;
        rightArm.shoulder.rotation.z = 0.22;
        neckPivot.rotation.x = -0.42;
        anchor = 'plank';
      }

      return anchor;
    }

    function applyPosturePose(timeSec) {
      relaxArms();
      const ids = new Set((postureRef.current || []).map((f) => f.id));
      const breathe = Math.sin(timeSec * 1.6) * 0.004;
      chestGroup.scale.set(1 + breathe, 1 + breathe * 1.4, 1 + breathe);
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

    function groundAndCenter(anchor) {
      athleteRoot.updateMatrixWorld(true);
      box.makeEmpty();
      const contact =
        anchor === 'plank'
          ? [leftLeg.ankle, rightLeg.ankle, leftArm.hand, rightArm.hand]
          : [leftLeg.ankle, rightLeg.ankle];
      contact.forEach((o) => box.union(tmpBox.setFromObject(o)));
      let cz = 0;
      if (anchor === 'plank') {
        box.getCenter(v1);
        cz = v1.z;
      } else {
        leftLeg.ankle.getWorldPosition(v1);
        rightLeg.ankle.getWorldPosition(v2);
        cz = (v1.z + v2.z) / 2;
      }
      athleteRoot.position.set(0, -box.min.y, -cz);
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

      turntable.rotation.y = 0;
      resetPose();
      chestGroup.scale.set(1, 1, 1);
      plumbGroup.visible = curMode === 'posture';

      let anchor = 'feet';
      let seg = 0;
      if (curMode === 'posture') {
        applyPosturePose(t);
      } else {
        const st = repState(t);
        seg = st.seg;
        anchor = applyExercisePose(ex, st.p);
      }

      groundAndCenter(anchor);

      if (barbell.visible) {
        leftArm.hand.getWorldPosition(v1);
        rightArm.hand.getWorldPosition(v2);
        barbell.position.copy(v1).add(v2).multiplyScalar(0.5);
        barbell.position.y -= 0.032;
      }

      blobShadow.position.set(0, 0.008, 0);
      blobShadow.scale.set(anchor === 'plank' ? 1.85 : 1.05, 1, anchor === 'plank' ? 1.4 : 1.0);

      // Smooth yaw interpolation for preset buttons + drag
      yawRef.current += (targetYawRef.current - yawRef.current) * (debugTime != null ? 1 : 0.14);
      turntable.rotation.y = yawRef.current;

      // Exact auto-framing per movement class (never crops head or overhead lockout)
      let wantY = 1.06 + pitchOffsetRef.current;
      let wantT = 0.88;
      let wantD = Math.max(4.15, 4.15 / Math.max(aspect, 0.72));

      if (anchor === 'overhead') {
        wantY = 1.24 + pitchOffsetRef.current;
        wantT = 1.06;
        wantD = Math.max(4.9, 4.4 / Math.max(aspect, 0.72));
      } else if (anchor === 'plank') {
        wantY = 0.92 + pitchOffsetRef.current;
        wantT = 0.34;
        wantD = Math.max(4.2, 4.55 / Math.max(aspect, 0.72));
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
        const label =
          curMode === 'posture' ? '' : (PHASE_LABELS[ex] || PHASE_LABELS.squat)[seg] || '';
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

      {/* Quick camera angle presets (3/4, Side, Front) */}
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
