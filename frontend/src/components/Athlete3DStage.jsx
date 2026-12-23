import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Pause, Play, RotateCcw } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Body dimensions (meters, athlete ~1.78m tall, facing +Z)            */
/* ------------------------------------------------------------------ */
const L_THIGH = 0.43;
const L_SHIN = 0.4;
const L_ARM = 0.29;
const L_FOREARM = 0.26;
const ANKLE_H = 0.08;
const HIP_DROP = 0.045;

const FOCUS_JOINTS_BY_EXERCISE = {
  squat: ['leftKnee', 'rightKnee', 'leftHip', 'rightHip'],
  pushup: ['leftElbow', 'rightElbow', 'leftShoulder', 'rightShoulder', 'pelvis'],
  deadlift: ['leftHip', 'rightHip', 'spine', 'leftKnee', 'rightKnee'],
  lunge: ['leftKnee', 'rightKnee', 'pelvis'],
  bicep_curl: ['leftElbow', 'rightElbow'],
  shoulder_press: ['leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow'],
};

const PHASE_LABELS = {
  squat: ['SIT BACK & DOWN', 'HOLD', 'STAND UP'],
  pushup: ['LOWER', 'HOLD', 'PUSH UP'],
  deadlift: ['HINGE BACK', 'HOLD', 'STAND TALL'],
  lunge: ['STEP DOWN', 'HOLD', 'DRIVE UP'],
  bicep_curl: ['CURL UP', 'SQUEEZE', 'LOWER SLOWLY'],
  shoulder_press: ['PRESS UP', 'LOCK OUT', 'LOWER SLOWLY'],
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const smooth = (x) => {
  const t = Math.min(Math.max(x, 0), 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

// One repetition: lower/exert -> hold -> return -> rest
const REP_SECONDS = 4.4;
function repState(time) {
  const x = ((time % REP_SECONDS) + REP_SECONDS) % REP_SECONDS;
  if (x < 1.8) return { p: smooth(x / 1.8), seg: 0 };
  if (x < 2.2) return { p: 1, seg: 1 };
  if (x < 3.8) return { p: 1 - smooth((x - 2.2) / 1.6), seg: 2 };
  return { p: 0, seg: 2 };
}

function smoothLathe(profile, segments = 40, samples = 44) {
  const pts = [...profile].sort((a, b) => a[1] - b[1]).map(([r, y]) => new THREE.Vector3(r, y, 0));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const sampled = curve.getPoints(samples).map((v) => new THREE.Vector2(Math.max(v.x, 0.0006), v.y));
  return new THREE.LatheGeometry(sampled, segments);
}

// Limb profile from top (y=0) hanging down to y=-length
function limbGeometry(length, stops) {
  const prof = [[0.0, 0.014]];
  stops.forEach(([t, r]) => prof.push([r, -t * length]));
  prof.push([0.0, -length - 0.016]);
  return smoothLathe(prof, 32, 36);
}

function glowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.18)');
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
  const [webglFailed, setWebglFailed] = useState(false);

  const pausedRef = useRef(false);
  const exerciseRef = useRef(exerciseId);
  const modeRef = useRef(mode);
  const faultZonesRef = useRef(faultZones);
  const postureRef = useRef(postureFindings);
  const yawRef = useRef(mode === 'posture' ? 0.3 : 0.62);
  const themeRef = useRef(theme);
  const applyThemeRef = useRef(null);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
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
        antialias: !coarse,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return undefined;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.75 : 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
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
    scene.environmentIntensity = 0.55;

    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);

    /* ---------------- Lights ---------------- */
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(2.4, 4.4, 3.4);
    keyLight.castShadow = !coarse;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -1.6;
    keyLight.shadow.camera.right = 1.6;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -1;
    keyLight.shadow.camera.far = 12;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.radius = 4;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 1.4);
    rimLight.position.set(-3, 2.4, -3.2);
    scene.add(rimLight);

    const fillLight = new THREE.HemisphereLight(0xffffff, 0x222a35, 0.45);
    scene.add(fillLight);

    /* ---------------- Staging ---------------- */
    const turntable = new THREE.Group();
    scene.add(turntable);

    const podiumMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.2 });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.2, 0.08, 72), podiumMat);
    podium.position.y = -0.04;
    podium.receiveShadow = true;
    turntable.add(podium);

    const ringMat = new THREE.MeshStandardMaterial({ roughness: 0.3 });
    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(1.09, 0.016, 12, 96), ringMat);
    accentRing.rotation.x = Math.PI / 2;
    accentRing.position.y = 0.002;
    turntable.add(accentRing);

    const gridMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.28 });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.64, 0.655, 72), gridMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.003;
    turntable.add(innerRing);
    const crossA = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.006), gridMat);
    crossA.rotation.x = -Math.PI / 2;
    crossA.position.y = 0.003;
    turntable.add(crossA);
    const crossB = crossA.clone();
    crossB.rotation.z = Math.PI / 2;
    turntable.add(crossB);

    const glowPoolMat = new THREE.MeshBasicMaterial({
      map: glowTexture(),
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowPool = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), glowPoolMat);
    glowPool.rotation.x = -Math.PI / 2;
    glowPool.position.y = -0.085;
    turntable.add(glowPool);

    const blobShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.0, 0.62),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.9 })
    );
    blobShadow.rotation.x = -Math.PI / 2;
    blobShadow.position.y = 0.004;
    turntable.add(blobShadow);

    const plumbMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55 });
    const plumbLaser = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 2.0, 8), plumbMat);
    plumbLaser.position.set(0, 1.0, 0);
    turntable.add(plumbLaser);

    /* ---------------- Materials ---------------- */
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xdcb79c, roughness: 0.62, metalness: 0.0 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x2b211c, roughness: 0.8 });
    const shirtMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
    const shortsMat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf1f3f5, roughness: 0.5 });
    const soleMat = new THREE.MeshStandardMaterial({ roughness: 0.6 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x9aa4b2, roughness: 0.28, metalness: 0.85 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x1a1f27, roughness: 0.45, metalness: 0.5 });
    const plateAccentMat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 });

    const castAll = (obj) =>
      obj.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });

    function mesh(geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      return m;
    }
    const sphereGeo = new THREE.SphereGeometry(1, 28, 20);

    /* ---------------- Athlete rig ---------------- */
    const athleteRoot = new THREE.Group();
    turntable.add(athleteRoot);

    const pelvisPivot = new THREE.Group();
    athleteRoot.add(pelvisPivot);

    // Hips + shorts
    const hipGeo = smoothLathe(
      [
        [0.0, -0.14],
        [0.1, -0.125],
        [0.145, -0.07],
        [0.155, 0.0],
        [0.14, 0.07],
        [0.125, 0.12],
        [0.0, 0.135],
      ],
      40
    );
    const hips = mesh(hipGeo, skinMat, 0, 0, 0, 1.12, 1, 0.74);
    pelvisPivot.add(hips);
    const shortsTop = mesh(hipGeo, shortsMat, 0, -0.012, 0, 1.135, 1.0, 0.755);
    pelvisPivot.add(shortsTop);

    // Spine + chest
    const spinePivot = new THREE.Group();
    spinePivot.position.set(0, 0.07, 0);
    pelvisPivot.add(spinePivot);

    const chestGroup = new THREE.Group();
    chestGroup.position.set(0, 0.2, 0);
    spinePivot.add(chestGroup);

    const torsoProfile = [
      [0.0, -0.215],
      [0.115, -0.2],
      [0.125, -0.12],
      [0.148, -0.02],
      [0.17, 0.07],
      [0.178, 0.15],
      [0.158, 0.225],
      [0.095, 0.275],
      [0.048, 0.3],
      [0.0, 0.305],
    ];
    const torsoGeo = smoothLathe(torsoProfile, 44);
    chestGroup.add(mesh(torsoGeo, skinMat, 0, 0, 0, 1.2, 1, 0.68));

    const shirtGeo = smoothLathe(
      [
        [0.0, -0.17],
        [0.125, -0.16],
        [0.136, -0.12],
        [0.158, -0.02],
        [0.18, 0.07],
        [0.188, 0.15],
        [0.17, 0.215],
        [0.14, 0.245],
        [0.1, 0.262],
        [0.0, 0.265],
      ],
      44
    );
    chestGroup.add(mesh(shirtGeo, shirtMat, 0, 0, 0, 1.2, 1, 0.68));

    // Neck + head
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.285, 0.005);
    chestGroup.add(neckPivot);
    neckPivot.add(mesh(new THREE.CylinderGeometry(0.044, 0.05, 0.1, 20), skinMat, 0, 0.04, 0));
    const head = new THREE.Group();
    head.position.set(0, 0.155, 0.012);
    neckPivot.add(head);
    head.add(mesh(sphereGeo, skinMat, 0, 0, 0, 0.088, 0.108, 0.1));
    head.add(mesh(sphereGeo, skinMat, 0, -0.058, 0.026, 0.058, 0.05, 0.062)); // jaw
    head.add(mesh(sphereGeo, skinMat, 0, -0.008, 0.099, 0.014, 0.02, 0.016)); // nose
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.43),
      hairMat
    );
    hair.scale.set(0.093, 0.113, 0.104);
    hair.position.set(0, 0.004, -0.014);
    hair.rotation.x = -0.28;
    head.add(hair);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x1b1f27, roughness: 0.3 });
    for (const s of [-1, 1]) {
      head.add(mesh(sphereGeo, eyeMat, s * 0.032, 0.012, 0.088, 0.008, 0.01, 0.006));
    }

    /* ---- Glow markers (joint highlights) ---- */
    const haloTex = glowTexture();
    const halos = {};
    function addHalo(key, parent, x = 0, y = 0, z = 0) {
      const mat = new THREE.SpriteMaterial({
        map: haloTex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      });
      const s = new THREE.Sprite(mat);
      s.position.set(x, y, z);
      s.renderOrder = 20;
      s.scale.setScalar(0.2);
      parent.add(s);
      halos[key] = s;
    }
    addHalo('pelvis', pelvisPivot, 0, 0, 0.06);
    addHalo('spine', spinePivot, 0, 0.1, 0.07);
    addHalo('neck', neckPivot, 0, 0.05, 0.03);

    /* ---- Arms ---- */
    const armGeo = limbGeometry(L_ARM, [
      [0.02, 0.05],
      [0.25, 0.055],
      [0.5, 0.05],
      [0.9, 0.039],
      [1.0, 0.036],
    ]);
    const forearmGeo = limbGeometry(L_FOREARM, [
      [0.02, 0.037],
      [0.22, 0.044],
      [0.6, 0.034],
      [1.0, 0.026],
    ]);

    function buildArm(side, name) {
      const sx = side === 'left' ? -1 : 1;
      const shoulder = new THREE.Group();
      shoulder.position.set(sx * 0.21, 0.235, 0);
      chestGroup.add(shoulder);

      shoulder.add(mesh(sphereGeo, skinMat, 0, 0, 0, 0.058, 0.058, 0.058));
      shoulder.add(mesh(sphereGeo, shirtMat, sx * 0.004, -0.015, 0, 0.066, 0.074, 0.064)); // deltoid + sleeve cap
      shoulder.add(mesh(armGeo, skinMat));
      const sleeve = mesh(limbGeometry(0.11, [[0.02, 0.058], [0.5, 0.06], [1.0, 0.057]]), shirtMat, 0, -0.005, 0);
      shoulder.add(sleeve);

      const elbow = new THREE.Group();
      elbow.position.set(0, -L_ARM, 0);
      shoulder.add(elbow);
      elbow.add(mesh(sphereGeo, skinMat, 0, 0, 0, 0.037, 0.037, 0.037));
      elbow.add(mesh(forearmGeo, skinMat));

      const hand = new THREE.Group();
      hand.position.set(0, -L_FOREARM - 0.03, 0);
      elbow.add(hand);
      hand.add(mesh(sphereGeo, skinMat, 0, -0.02, 0, 0.034, 0.05, 0.036));
      hand.add(mesh(sphereGeo, skinMat, sx * -0.03, -0.01, 0.02, 0.014, 0.026, 0.014)); // thumb

      // Dumbbell held in the hand (axis along Z so it stays level in every pose)
      const dumbbell = new THREE.Group();
      dumbbell.add(mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.15, 16), metalMat, 0, -0.02, 0).rotateX(Math.PI / 2));
      for (const s of [-1, 1]) {
        const head = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.05, 6), plateMat);
        head.rotation.x = Math.PI / 2;
        head.position.set(0, -0.02, s * 0.09);
        dumbbell.add(head);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.054, 18), plateAccentMat);
        cap.rotation.x = Math.PI / 2;
        cap.position.set(0, -0.02, s * 0.09);
        dumbbell.add(cap);
      }
      dumbbell.visible = false;
      hand.add(dumbbell);

      addHalo(`${name}Shoulder`, shoulder, 0, 0, 0.02);
      addHalo(`${name}Elbow`, elbow, 0, 0, 0.03);
      return { shoulder, elbow, hand, dumbbell };
    }

    const leftArm = buildArm('left', 'left');
    const rightArm = buildArm('right', 'right');

    /* ---- Legs ---- */
    const thighGeo = limbGeometry(L_THIGH, [
      [0.02, 0.082],
      [0.25, 0.088],
      [0.6, 0.07],
      [0.92, 0.054],
      [1.0, 0.05],
    ]);
    const shinGeo = limbGeometry(L_SHIN, [
      [0.02, 0.05],
      [0.2, 0.056],
      [0.55, 0.043],
      [0.9, 0.031],
      [1.0, 0.03],
    ]);
    const thighShortsGeo = limbGeometry(0.2, [[0.02, 0.092], [0.5, 0.092], [1.0, 0.088]]);

    function buildLeg(side, name) {
      const sx = side === 'left' ? -1 : 1;
      const hip = new THREE.Group();
      hip.position.set(sx * 0.095, -HIP_DROP, 0);
      pelvisPivot.add(hip);
      hip.add(mesh(sphereGeo, skinMat, 0, 0, 0, 0.078, 0.078, 0.078));
      hip.add(mesh(thighGeo, skinMat));
      hip.add(mesh(thighShortsGeo, shortsMat, 0, 0.004, 0));

      const knee = new THREE.Group();
      knee.position.set(0, -L_THIGH, 0);
      hip.add(knee);
      knee.add(mesh(sphereGeo, skinMat, 0, 0, 0, 0.05, 0.052, 0.052));
      knee.add(mesh(shinGeo, skinMat));

      const ankle = new THREE.Group();
      ankle.position.set(0, -L_SHIN, 0);
      knee.add(ankle);
      // Sock + trainer
      ankle.add(mesh(new THREE.CylinderGeometry(0.036, 0.034, 0.05, 18), shoeMat, 0, 0.0, 0));
      ankle.add(mesh(sphereGeo, shoeMat, 0, -0.04, 0.05, 0.05, 0.036, 0.124));
      ankle.add(mesh(sphereGeo, soleMat, 0, -0.068, 0.05, 0.056, 0.014, 0.136));
      ankle.add(mesh(sphereGeo, soleMat, 0, -0.03, 0.12, 0.034, 0.018, 0.035)); // toe cap accent

      addHalo(`${name}Hip`, hip, 0, 0, 0.04);
      addHalo(`${name}Knee`, knee, 0, 0, 0.05);
      return { hip, knee, ankle };
    }

    const leftLeg = buildLeg('left', 'left');
    const rightLeg = buildLeg('right', 'right');

    // Barbell (used for deadlift)
    const barbell = new THREE.Group();
    barbell.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.5, 20), metalMat).rotateZ(Math.PI / 2));
    for (const s of [-1, 1]) {
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 18), metalMat);
      sleeve.rotation.z = Math.PI / 2;
      sleeve.position.x = s * 0.6;
      barbell.add(sleeve);
      for (let i = 0; i < 2; i += 1) {
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.205 - i * 0.03, 0.205 - i * 0.03, 0.032, 40), plateMat);
        plate.rotation.z = Math.PI / 2;
        plate.position.x = s * (0.52 + i * 0.036);
        barbell.add(plate);
        const face = new THREE.Mesh(new THREE.TorusGeometry(0.19 - i * 0.03, 0.004, 8, 48), plateAccentMat);
        face.rotation.y = Math.PI / 2;
        face.position.x = s * (0.52 + i * 0.036 + 0.017);
        barbell.add(face);
      }
    }
    barbell.visible = false;
    turntable.add(barbell);

    castAll(athleteRoot);
    castAll(barbell);

    /* ---------------- Theme ---------------- */
    const accentColor = new THREE.Color();
    function applyTheme(isDark) {
      const accent = isDark ? 0xc6f135 : 0xff5a1f;
      accentColor.setHex(accent);
      podiumMat.color.setHex(isDark ? 0x1a1f27 : 0xdfe5ec);
      ringMat.color.setHex(accent);
      ringMat.emissive.setHex(accent);
      ringMat.emissiveIntensity = isDark ? 0.9 : 0.35;
      gridMat.color.setHex(isDark ? 0x6b7686 : 0x8696a8);
      glowPoolMat.color.setHex(accent);
      glowPoolMat.opacity = isDark ? 0.34 : 0.22;
      plumbMat.color.setHex(accent);
      shirtMat.color.setHex(isDark ? 0xc6f135 : 0xff5a1f);
      shortsMat.color.setHex(isDark ? 0x151a21 : 0x1e293b);
      soleMat.color.setHex(accent);
      plateAccentMat.color.setHex(accent);
      rimLight.color.setHex(isDark ? 0xc6f135 : 0xffb48f);
      rimLight.intensity = isDark ? 1.6 : 1.1;
      keyLight.intensity = isDark ? 2.1 : 2.4;
      fillLight.color.setHex(isDark ? 0xdbe4ff : 0xffffff);
      scene.environmentIntensity = isDark ? 0.5 : 0.8;
    }
    applyThemeRef.current = applyTheme;
    applyTheme(themeRef.current === 'dark');

    /* ---------------- Sizing ---------------- */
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

    /* ---------------- Pointer orbit ---------------- */
    let dragging = false;
    let prevX = 0;
    function onPointerDown(e) {
      dragging = true;
      prevX = e.clientX;
      dom.style.cursor = 'grabbing';
      try {
        dom.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    function onPointerMove(e) {
      if (!dragging) return;
      yawRef.current += (e.clientX - prevX) * 0.012;
      prevX = e.clientX;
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

    /* ---------------- Visibility gating ---------------- */
    let onScreen = true;
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
    });
    io.observe(container);

    /* ---------------- Pose helpers ---------------- */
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
        arm.dumbbell.visible = false;
      }
      for (const leg of [leftLeg, rightLeg]) {
        leg.hip.rotation.set(0, 0, 0);
        leg.knee.rotation.set(0, 0, 0);
        leg.ankle.rotation.set(0, 0, 0);
      }
      barbell.visible = false;
    }

    // T = thigh angle forward (rad), psi = shin tilt (positive: knee ahead of ankle), omega = foot toe-down pitch
    function poseLeg(leg, T, psi, omega, pelvisPitch = 0) {
      const k = Math.max(psi + T, 0);
      leg.hip.rotation.x = -T - pelvisPitch;
      leg.knee.rotation.x = k;
      leg.ankle.rotation.x = omega - (k - T);
      return k;
    }
    const hipHeight = (T, psi, ankleH = ANKLE_H) => ankleH + L_SHIN * Math.cos(psi) + L_THIGH * Math.cos(T);

    function relaxArms(p = 0) {
      leftArm.shoulder.rotation.z = -0.1;
      rightArm.shoulder.rotation.z = 0.1;
      leftArm.elbow.rotation.x = -0.14 - p * 0.0;
      rightArm.elbow.rotation.x = -0.14 - p * 0.0;
    }

    function applyExercisePose(ex, p) {
      relaxArms();
      let anchor = 'feet';

      if (ex === 'squat') {
        const T = 0.08 + 1.44 * p;
        const psi = 0.04 + 0.44 * p;
        poseLeg(leftLeg, T, psi, 0);
        poseLeg(rightLeg, T, psi, 0);
        leftLeg.hip.rotation.z = -0.05 * p;
        rightLeg.hip.rotation.z = 0.05 * p;
        pelvisPivot.position.y = hipHeight(T, psi) + HIP_DROP;
        spinePivot.rotation.x = 0.04 + 0.5 * p;
        neckPivot.rotation.x = -0.4 * p;
        const raise = 0.1 + 1.38 * p;
        leftArm.shoulder.rotation.x = -raise;
        rightArm.shoulder.rotation.x = -raise;
        leftArm.shoulder.rotation.z = -0.1 + 0.06 * p;
        rightArm.shoulder.rotation.z = 0.1 - 0.06 * p;
        leftArm.elbow.rotation.x = -0.1;
        rightArm.elbow.rotation.x = -0.1;
      } else if (ex === 'deadlift') {
        const T = 0.04 + 0.88 * p;
        const psi = 0.04 + 0.24 * p;
        const pitch = 0.08 + 1.1 * p;
        poseLeg(leftLeg, T, psi, 0, pitch);
        poseLeg(rightLeg, T, psi, 0, pitch);
        pelvisPivot.position.y = hipHeight(T, psi) + HIP_DROP;
        pelvisPivot.rotation.x = pitch;
        spinePivot.rotation.x = 0.04;
        neckPivot.rotation.x = -(pitch + 0.04) * 0.55;
        const hang = -(pitch + 0.04);
        leftArm.shoulder.rotation.x = hang + 0.02;
        rightArm.shoulder.rotation.x = hang + 0.02;
        leftArm.shoulder.rotation.z = -0.04;
        rightArm.shoulder.rotation.z = 0.04;
        leftArm.elbow.rotation.x = -0.03;
        rightArm.elbow.rotation.x = -0.03;
        barbell.visible = true;
      } else if (ex === 'lunge') {
        const Tf = 0.32 + 1.12 * p;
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
        leftArm.shoulder.rotation.set(-0.25, 0, -0.32);
        rightArm.shoulder.rotation.set(-0.25, 0, 0.32);
        leftArm.elbow.rotation.x = -1.25;
        rightArm.elbow.rotation.x = -1.25;
        anchor = 'lunge';
      } else if (ex === 'bicep_curl') {
        const flex = 0.1 + 2.2 * p;
        leftArm.shoulder.rotation.x = 0.06;
        rightArm.shoulder.rotation.x = 0.06;
        leftArm.shoulder.rotation.z = -0.06;
        rightArm.shoulder.rotation.z = 0.06;
        leftArm.elbow.rotation.x = -flex;
        rightArm.elbow.rotation.x = -flex;
        leftArm.dumbbell.visible = true;
        rightArm.dumbbell.visible = true;
        spinePivot.rotation.x = -0.02;
      } else if (ex === 'shoulder_press') {
        const a = 1.32 + (Math.PI - 0.16 - 1.32) * p; // shoulder abduction
        const eps = Math.PI - a; // keeps the forearm vertical through the whole press
        leftArm.shoulder.rotation.set(-0.22 * (1 - p), 0, -a);
        rightArm.shoulder.rotation.set(-0.22 * (1 - p), 0, a);
        leftArm.elbow.rotation.set(0, 0, -eps);
        rightArm.elbow.rotation.set(0, 0, eps);
        leftArm.dumbbell.visible = true;
        rightArm.dumbbell.visible = true;
        spinePivot.rotation.x = -0.05 * p;
        neckPivot.rotation.x = 0.02;
      } else if (ex === 'pushup') {
        const H = 0.64 - 0.34 * p; // shoulder height above the floor
        const bodyLen = 1.5;
        const phi = Math.asin(Math.min(H / bodyLen, 0.99));
        const rho = Math.PI / 2 - phi;
        athleteRoot.rotation.x = rho;
        pelvisPivot.position.y = ANKLE_H + L_SHIN + L_THIGH + HIP_DROP;
        // two-link arm solved so hands stay planted under the shoulders
        const L1 = L_ARM;
        const L2 = L_FOREARM + 0.06;
        const d = Math.min(Math.max(H, 0.2), L1 + L2 - 0.001);
        const cosE = (d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2);
        const e = Math.acos(Math.min(Math.max(cosE, -1), 1));
        const cosB = (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d);
        const beta = Math.acos(Math.min(Math.max(cosB, -1), 1));
        for (const arm of [leftArm, rightArm]) {
          arm.shoulder.rotation.x = -rho + beta;
          arm.elbow.rotation.x = -e;
        }
        leftArm.shoulder.rotation.z = -0.2;
        rightArm.shoulder.rotation.z = 0.2;
        neckPivot.rotation.x = -0.45;
        anchor = 'plank';
      }

      return anchor;
    }

    function applyPosturePose(timeSec) {
      relaxArms();
      const ids = new Set((postureRef.current || []).map((f) => f.id));
      const breathe = Math.sin(timeSec * 1.6) * 0.004;
      chestGroup.scale.set(1 + breathe, 1 + breathe * 1.5, 1 + breathe);
      if (ids.has('forward_head_posture')) {
        neckPivot.rotation.x = 0.36;
      }
      if (ids.has('rounded_shoulders')) {
        spinePivot.rotation.x = 0.2;
        leftArm.shoulder.rotation.x = -0.16;
        rightArm.shoulder.rotation.x = -0.16;
      }
      if (ids.has('uneven_shoulders')) {
        chestGroup.rotation.z = -0.12;
      }
      if (ids.has('lateral_pelvic_tilt')) {
        pelvisPivot.rotation.z = 0.1;
      }
      if (ids.has('sagittal_pelvic_tilt')) {
        pelvisPivot.rotation.x = 0.14;
        spinePivot.rotation.x -= 0.1;
      }
      if (ids.has('lateral_head_tilt')) {
        neckPivot.rotation.z = 0.17;
      }
      if (ids.has('knee_valgus') || ids.has('knee_alignment')) {
        leftLeg.hip.rotation.z = 0.05;
        rightLeg.hip.rotation.z = -0.05;
      }
    }

    function groundAndCenter(anchor) {
      athleteRoot.updateMatrixWorld(true);
      box.makeEmpty();
      const contact = anchor === 'plank' ? [leftLeg.ankle, rightLeg.ankle, leftArm.hand, rightArm.hand] : [leftLeg.ankle, rightLeg.ankle];
      contact.forEach((o) => box.union(tmpBox.setFromObject(o)));
      let cx = 0;
      let cz = 0;
      if (anchor === 'plank') {
        box.getCenter(v1);
        cx = 0;
        cz = v1.z;
      } else if (anchor === 'lunge') {
        leftLeg.ankle.getWorldPosition(v1);
        rightLeg.ankle.getWorldPosition(v2);
        cz = (v1.z + v2.z) / 2;
      } else {
        leftLeg.ankle.getWorldPosition(v1);
        rightLeg.ankle.getWorldPosition(v2);
        cz = (v1.z + v2.z) / 2;
      }
      athleteRoot.position.set(-cx, -box.min.y, -cz);
      athleteRoot.updateMatrixWorld(true);
      return { cz };
    }

    /* ---------------- Render loop ---------------- */
    let animId = 0;
    let clockTime = 0;
    let lastNow = performance.now();
    let lastSeg = -1;
    let lastLabel = '';
    let camY = 1.0;
    let camTargetY = 0.9;
    let camDist = 4.6;
    let debugTime = null;
    if (import.meta.env.DEV) {
      window.__athleteDebug = {
        freeze: (t) => {
          debugTime = t;
        },
        unfreeze: () => {
          debugTime = null;
        },
        setYaw: (y) => {
          yawRef.current = y;
        },
      };
    }

    const faultColor = new THREE.Color(0xff3b1d);
    const targetColor = new THREE.Color();
    const tmpColor = new THREE.Color();

    function animate(now) {
      animId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastNow) / 1000, 0.08);
      lastNow = now;
      if (!onScreen || document.hidden) return;
      if (!pausedRef.current) clockTime += dt;
      const t = debugTime != null ? debugTime : clockTime;

      const curMode = modeRef.current;
      const ex = exerciseRef.current;

      turntable.rotation.y = 0;
      resetPose();
      chestGroup.scale.set(1, 1, 1);
      plumbLaser.visible = curMode === 'posture';

      let anchor = 'feet';
      let seg = 0;
      if (curMode === 'posture') {
        applyPosturePose(t);
      } else {
        const st = repState(t);
        seg = st.seg;
        anchor = applyExercisePose(ex, st.p);
      }

      const { cz } = groundAndCenter(anchor);

      // Barbell follows the hands
      if (barbell.visible) {
        leftArm.hand.getWorldPosition(v1);
        rightArm.hand.getWorldPosition(v2);
        barbell.position.copy(v1).add(v2).multiplyScalar(0.5);
        barbell.position.y -= 0.02;
      }

      blobShadow.position.x = 0;
      blobShadow.position.z = 0;
      blobShadow.scale.set(anchor === 'plank' ? 1.9 : 1.05, 1, anchor === 'plank' ? 1.5 : 1.0);
      if (anchor === 'plank') blobShadow.position.z = 0;
      void cz;

      turntable.rotation.y = yawRef.current;

      // Camera framing (smoothly adapts to horizontal push-up pose and narrow screens)
      const wantY = anchor === 'plank' ? 0.75 : 1.08;
      const wantT = anchor === 'plank' ? 0.4 : 0.86;
      const wantD = (anchor === 'plank' ? 4.4 : 3.95) * Math.max(1, 1.3 / aspect);
      camY += (wantY - camY) * 0.08;
      camTargetY += (wantT - camTargetY) * 0.08;
      camDist += (wantD - camDist) * 0.08;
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
        lastSeg = seg;
      }

      // Joint markers
      const activeTargets = new Set(curMode === 'exercise' ? FOCUS_JOINTS_BY_EXERCISE[ex] || [] : []);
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
      targetColor.copy(accentColor);
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
      Object.entries(halos).forEach(([key, sprite]) => {
        if (faultSet.has(key)) {
          sprite.material.color.copy(faultColor);
          sprite.material.opacity = 0.75 + 0.25 * pulse;
          sprite.scale.setScalar(0.26 + 0.06 * pulse);
        } else if (activeTargets.has(key)) {
          sprite.material.color.copy(tmpColor.copy(targetColor));
          sprite.material.opacity = 0.5 + 0.2 * pulse;
          sprite.scale.setScalar(0.2 + 0.03 * pulse);
        } else {
          sprite.material.opacity = 0;
        }
      });

      renderer.render(scene, camera);
    }
    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      void lastSeg;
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
        <span>{mode === 'posture' ? '3D BODY MODEL' : '3D FORM DEMO · DRAG TO ROTATE'}</span>
      </div>

      <div ref={mountRef} className="athlete-3d-canvas" />

      {mode === 'exercise' && <div ref={phaseLabelRef} className="athlete-3d-phase" aria-live="off" />}

      <div className="athlete-3d-controls">
        {mode === 'exercise' && (
          <button
            type="button"
            className="mini-3d-btn"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play 3D demo' : 'Pause 3D demo'}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            <span>{paused ? 'Play' : 'Pause'}</span>
          </button>
        )}
        <button
          type="button"
          className="mini-3d-btn"
          onClick={() => {
            yawRef.current = mode === 'posture' ? 0.3 : 0.62;
          }}
          aria-label="Reset 3D camera angle"
        >
          <RotateCcw size={13} />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );
}
