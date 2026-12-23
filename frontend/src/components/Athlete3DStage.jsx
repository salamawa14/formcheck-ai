import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Pause, Play, RotateCcw } from 'lucide-react';

const FOCUS_JOINTS_BY_EXERCISE = {
  squat: ['leftKnee', 'rightKnee', 'leftHip', 'rightHip'],
  pushup: ['leftElbow', 'rightElbow', 'leftShoulder', 'rightShoulder', 'pelvis'],
  deadlift: ['leftHip', 'rightHip', 'spine', 'leftKnee', 'rightKnee'],
  lunge: ['leftKnee', 'rightKnee', 'pelvis'],
  bicep_curl: ['leftElbow', 'rightElbow'],
  shoulder_press: ['leftShoulder', 'rightShoulder', 'leftElbow', 'rightElbow'],
};

export default function Athlete3DStage({
  mode = 'exercise', // 'exercise' | 'posture'
  exerciseId = 'squat',
  theme = 'dark',
  faultZones = [],
  postureFindings = [],
  compact = false,
}) {
  const mountRef = useRef(null);
  const [paused, setPaused] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  const pausedRef = useRef(false);
  const exerciseRef = useRef(exerciseId);
  const modeRef = useRef(mode);
  const faultZonesRef = useRef(faultZones);
  const postureRef = useRef(postureFindings);
  const yawRef = useRef(mode === 'posture' ? 0.35 : 0.68);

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
    const container = mountRef.current;
    if (!container) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      setWebglFailed(true);
      return undefined;
    }

    const isDark = theme === 'dark';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 50);
    camera.position.set(0, 1.32, 3.85);
    camera.lookAt(0, 0.96, 0);

    // 3-Point Studio Lighting
    const hemi = new THREE.HemisphereLight(
      isDark ? 0xdbeafe : 0xffffff,
      isDark ? 0x111318 : 0xcbd5e1,
      isDark ? 0.95 : 1.15
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, isDark ? 1.85 : 1.55);
    keyLight.position.set(2.6, 4.2, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(isDark ? 0xc6f135 : 0xff5a1f, isDark ? 1.15 : 0.7);
    rimLight.position.set(-2.8, 2.5, -2.6);
    scene.add(rimLight);

    // Root Turntable Group (rotated by mouse/touch drag)
    const turntable = new THREE.Group();
    scene.add(turntable);

    // 3D Sculpted Gym Podium
    const podiumMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x1b2028 : 0xdce3ea,
      roughness: 0.42,
      metalness: 0.25,
    });
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.18, 0.1, 48), podiumMat);
    podium.position.y = -0.05;
    podium.receiveShadow = true;
    turntable.add(podium);

    const accentHex = isDark ? 0xc6f135 : 0xff5a1f;
    const ringMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: isDark ? 0.55 : 0.28,
      roughness: 0.25,
    });
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(1.09, 0.018, 16, 64), ringMat);
    glowRing.rotation.x = Math.PI / 2;
    glowRing.position.y = 0.005;
    turntable.add(glowRing);

    const innerRingMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x3b4454 : 0x94a3b8,
      transparent: true,
      opacity: 0.45,
    });
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.007, 10, 48), innerRingMat);
    innerRing.rotation.x = Math.PI / 2;
    innerRing.position.y = 0.006;
    turntable.add(innerRing);

    // Vertical Plumb Laser (visible in posture mode)
    const plumbMat = new THREE.MeshBasicMaterial({
      color: accentHex,
      transparent: true,
      opacity: 0.55,
    });
    const plumbLaser = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 2.05, 10), plumbMat);
    plumbLaser.position.set(0, 1.02, 0);
    turntable.add(plumbLaser);

    // Materials for Sculpted Athlete Rig
    const limbMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x2c3440 : 0x334155,
      roughness: 0.34,
      metalness: 0.38,
    });
    const armorMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x475569 : 0x1e293b,
      roughness: 0.28,
      metalness: 0.45,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.65,
      roughness: 0.2,
    });

    const jointMeshes = {};
    function makeJointNode(key, radius = 0.062) {
      const mat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x64748b : 0x94a3b8,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        roughness: 0.25,
        metalness: 0.4,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 20), mat);
      mesh.castShadow = true;
      jointMeshes[key] = mesh;
      return mesh;
    }

    function makeLimbSegment(topR, botR, length, mat = limbMat) {
      const geo = new THREE.CylinderGeometry(topR, botR, length, 18);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    }

    // Build Hierarchical Articulated Athlete Rig
    const athleteRoot = new THREE.Group();
    turntable.add(athleteRoot);

    const pelvisPivot = new THREE.Group();
    pelvisPivot.position.set(0, 0.96, 0);
    athleteRoot.add(pelvisPivot);

    const pelvisMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.125, 0.13, 10, 18), armorMat);
    pelvisMesh.rotation.z = Math.PI / 2;
    pelvisMesh.castShadow = true;
    pelvisPivot.add(pelvisMesh);
    const pelvisNode = makeJointNode('pelvis', 0.055);
    pelvisNode.position.set(0, 0, 0.11);
    pelvisPivot.add(pelvisNode);

    // Spine & Chest
    const spinePivot = new THREE.Group();
    spinePivot.position.set(0, 0.07, 0);
    pelvisPivot.add(spinePivot);

    const spineNode = makeJointNode('spine', 0.056);
    spineNode.position.set(0, 0.12, 0);
    spinePivot.add(spineNode);

    const abdomen = makeLimbSegment(0.135, 0.115, 0.22, limbMat);
    abdomen.position.set(0, 0.12, 0);
    spinePivot.add(abdomen);

    const chestGroup = new THREE.Group();
    chestGroup.position.set(0, 0.24, 0);
    spinePivot.add(chestGroup);

    const chestMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.155, 0.18, 12, 20), armorMat);
    chestMesh.rotation.z = Math.PI / 2;
    chestMesh.scale.set(1.0, 1.0, 0.76);
    chestMesh.position.set(0, 0.12, 0);
    chestMesh.castShadow = true;
    chestGroup.add(chestMesh);

    // Neck & Head
    const neckPivot = new THREE.Group();
    neckPivot.position.set(0, 0.27, 0);
    chestGroup.add(neckPivot);

    const neckNode = makeJointNode('neck', 0.046);
    neckNode.position.set(0, 0.04, 0);
    neckPivot.add(neckNode);

    const headMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.07, 12, 20), armorMat);
    headMesh.position.set(0, 0.17, 0);
    headMesh.castShadow = true;
    neckPivot.add(headMesh);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.036, 0.08), visorMat);
    visor.position.set(0, 0.18, 0.082);
    neckPivot.add(visor);

    // Arms Builder
    function buildArm(sideSign, sideName) {
      const shoulderPivot = new THREE.Group();
      shoulderPivot.position.set(sideSign * 0.235, 0.21, 0);
      chestGroup.add(shoulderPivot);

      const shNode = makeJointNode(`${sideName}Shoulder`, 0.062);
      shoulderPivot.add(shNode);

      const upperArm = makeLimbSegment(0.054, 0.046, 0.28, limbMat);
      upperArm.position.set(0, -0.15, 0);
      shoulderPivot.add(upperArm);

      const elbowPivot = new THREE.Group();
      elbowPivot.position.set(0, -0.29, 0);
      shoulderPivot.add(elbowPivot);

      const elNode = makeJointNode(`${sideName}Elbow`, 0.054);
      elbowPivot.add(elNode);

      const forearm = makeLimbSegment(0.045, 0.036, 0.26, armorMat);
      forearm.position.set(0, -0.14, 0);
      elbowPivot.add(forearm);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.044, 14, 14), visorMat);
      hand.position.set(0, -0.28, 0);
      elbowPivot.add(hand);

      return { shoulderPivot, elbowPivot, hand };
    }

    const leftArm = buildArm(-1, 'left');
    const rightArm = buildArm(1, 'right');

    // Barbell / Dumbbell Prop attached between hands when relevant
    const barMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0xe2e8f0 : 0x0f172a,
      metalness: 0.75,
      roughness: 0.22,
    });
    const barbellGroup = new THREE.Group();
    const barShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.96, 14), barMat);
    barShaft.rotation.z = Math.PI / 2;
    barbellGroup.add(barShaft);
    for (const s of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.032, 24), armorMat);
      plate.rotation.z = Math.PI / 2;
      plate.position.x = s * 0.41;
      barbellGroup.add(plate);
    }
    athleteRoot.add(barbellGroup);

    // Legs Builder
    function buildLeg(sideSign, sideName) {
      const hipPivot = new THREE.Group();
      hipPivot.position.set(sideSign * 0.115, -0.03, 0);
      pelvisPivot.add(hipPivot);

      const hipNode = makeJointNode(`${sideName}Hip`, 0.062);
      hipPivot.add(hipNode);

      const thigh = makeLimbSegment(0.074, 0.058, 0.42, limbMat);
      thigh.position.set(0, -0.22, 0);
      hipPivot.add(thigh);

      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.44, 0);
      hipPivot.add(kneePivot);

      const kneeNode = makeJointNode(`${sideName}Knee`, 0.058);
      kneePivot.add(kneeNode);

      const shin = makeLimbSegment(0.056, 0.042, 0.42, armorMat);
      shin.position.set(0, -0.22, 0);
      kneePivot.add(shin);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.055, 0.21), armorMat);
      foot.position.set(0, -0.445, 0.048);
      foot.castShadow = true;
      kneePivot.add(foot);

      return { hipPivot, kneePivot, foot };
    }

    const leftLeg = buildLeg(-1, 'left');
    const rightLeg = buildLeg(1, 'right');

    // Resize Observer
    function updateSize() {
      if (!container) return;
      const w = Math.max(container.clientWidth, 240);
      const h = Math.max(container.clientHeight, 240);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);

    // Pointer Drag Orbit Interaction
    let dragging = false;
    let prevX = 0;
    const dom = renderer.domElement;
    dom.style.cursor = 'grab';

    function onPointerDown(e) {
      dragging = true;
      prevX = e.clientX;
      dom.style.cursor = 'grabbing';
    }
    function onPointerMove(e) {
      if (!dragging) return;
      const dx = e.clientX - prevX;
      prevX = e.clientX;
      yawRef.current += dx * 0.011;
    }
    function onPointerUp() {
      dragging = false;
      dom.style.cursor = 'grab';
    }

    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    function resetNeutralPose() {
      athleteRoot.position.set(0, 0, 0);
      athleteRoot.rotation.set(0, 0, 0);
      pelvisPivot.position.set(0, 0.93, 0);
      pelvisPivot.rotation.set(0, 0, 0);
      spinePivot.rotation.set(0, 0, 0);
      chestGroup.rotation.set(0, 0, 0);
      neckPivot.rotation.set(0, 0, 0);

      for (const arm of [leftArm, rightArm]) {
        arm.shoulderPivot.rotation.set(0, 0, 0);
        arm.elbowPivot.rotation.set(0, 0, 0);
      }
      for (const leg of [leftLeg, rightLeg]) {
        leg.hipPivot.rotation.set(0, 0, 0);
        leg.kneePivot.rotation.set(0, 0, 0);
      }
      barbellGroup.visible = false;
    }

    let animId = 0;
    let clockTime = 0;
    let lastNow = performance.now();

    function animate(now) {
      animId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastNow) / 1000, 0.08);
      lastNow = now;
      if (!pausedRef.current) {
        clockTime += dt;
      }

      turntable.rotation.y = yawRef.current;
      resetNeutralPose();

      const curMode = modeRef.current;
      const ex = exerciseRef.current;
      plumbLaser.visible = curMode === 'posture';

      // Smooth 0..1..0 repetition wave
      const phase = 0.5 - 0.5 * Math.cos(clockTime * 2.25);

      if (curMode === 'posture') {
        // Mirror detected posture imbalances on the 3D mannequin
        const ids = new Set((postureRef.current || []).map((f) => f.id));
        leftArm.shoulderPivot.rotation.z = -0.1;
        rightArm.shoulderPivot.rotation.z = 0.1;
        leftArm.elbowPivot.rotation.x = -0.14;
        rightArm.elbowPivot.rotation.x = -0.14;

        if (ids.has('forward_head_posture')) {
          neckPivot.rotation.x = 0.34;
        }
        if (ids.has('rounded_shoulders')) {
          spinePivot.rotation.x = 0.22;
          leftArm.shoulderPivot.rotation.x = -0.18;
          rightArm.shoulderPivot.rotation.x = -0.18;
        }
        if (ids.has('uneven_shoulders')) {
          chestGroup.rotation.z = -0.14;
        }
        if (ids.has('lateral_pelvic_tilt')) {
          pelvisPivot.rotation.z = 0.12;
        }
        if (ids.has('sagittal_pelvic_tilt')) {
          pelvisPivot.rotation.x = 0.16;
          spinePivot.rotation.x -= 0.12;
        }
        if (ids.has('lateral_head_tilt')) {
          neckPivot.rotation.z = 0.18;
        }
      } else if (ex === 'squat') {
        const kneeBend = phase * 1.48;
        const hipBend = phase * 1.32;
        const torsoCounter = phase * 0.44;
        pelvisPivot.position.y = 0.93 - phase * 0.36;
        pelvisPivot.position.z = -phase * 0.18;
        spinePivot.rotation.x = torsoCounter;
        neckPivot.rotation.x = -torsoCounter * 0.65;

        leftLeg.hipPivot.rotation.x = -hipBend;
        rightLeg.hipPivot.rotation.x = -hipBend;
        leftLeg.hipPivot.rotation.z = -0.08 * phase;
        rightLeg.hipPivot.rotation.z = 0.08 * phase;
        leftLeg.kneePivot.rotation.x = kneeBend;
        rightLeg.kneePivot.rotation.x = kneeBend;

        // Arms reach forward for balance
        leftArm.shoulderPivot.rotation.x = -0.25 - phase * 1.15;
        rightArm.shoulderPivot.rotation.x = -0.25 - phase * 1.15;
        leftArm.elbowPivot.rotation.x = -0.25;
        rightArm.elbowPivot.rotation.x = -0.25;
      } else if (ex === 'pushup') {
        // Horizontal plank over podium
        const drop = phase * 0.23;
        athleteRoot.position.set(0, 0.46 - drop, 0.08);
        athleteRoot.rotation.x = Math.PI / 2.22 + drop * 0.18;
        neckPivot.rotation.x = -0.45;

        const elbowFlex = phase * 1.42;
        leftArm.shoulderPivot.rotation.x = -1.28 + phase * 0.52;
        rightArm.shoulderPivot.rotation.x = -1.28 + phase * 0.52;
        leftArm.shoulderPivot.rotation.z = -0.25;
        rightArm.shoulderPivot.rotation.z = 0.25;
        leftArm.elbowPivot.rotation.x = -elbowFlex;
        rightArm.elbowPivot.rotation.x = -elbowFlex;
      } else if (ex === 'deadlift') {
        const hinge = phase * 1.24;
        const slightKnee = phase * 0.42;
        pelvisPivot.position.y = 0.93 - phase * 0.14;
        pelvisPivot.position.z = -phase * 0.22;
        spinePivot.rotation.x = hinge;
        neckPivot.rotation.x = -hinge * 0.5;

        leftLeg.hipPivot.rotation.x = -slightKnee * 1.15;
        rightLeg.hipPivot.rotation.x = -slightKnee * 1.15;
        leftLeg.kneePivot.rotation.x = slightKnee;
        rightLeg.kneePivot.rotation.x = slightKnee;

        // Arms hang straight vertically holding barbell
        leftArm.shoulderPivot.rotation.x = -hinge * 0.88;
        rightArm.shoulderPivot.rotation.x = -hinge * 0.88;

        barbellGroup.visible = true;
        barbellGroup.position.set(0, 0.66 - phase * 0.34, 0.17);
      } else if (ex === 'lunge') {
        const drop = phase * 0.31;
        pelvisPivot.position.y = 0.93 - drop;
        // Left leg forward, right leg back
        leftLeg.hipPivot.rotation.x = -0.52 - phase * 0.78;
        leftLeg.kneePivot.rotation.x = 0.35 + phase * 1.05;
        rightLeg.hipPivot.rotation.x = 0.46 + phase * 0.35;
        rightLeg.kneePivot.rotation.x = 0.32 + phase * 1.02;

        leftArm.shoulderPivot.rotation.z = -0.14;
        rightArm.shoulderPivot.rotation.z = 0.14;
        leftArm.elbowPivot.rotation.x = -0.9;
        rightArm.elbowPivot.rotation.x = -0.9;
      } else if (ex === 'bicep_curl') {
        const curlFlex = 0.18 + phase * 2.05;
        leftArm.shoulderPivot.rotation.z = -0.09;
        rightArm.shoulderPivot.rotation.z = 0.09;
        leftArm.elbowPivot.rotation.x = -curlFlex;
        rightArm.elbowPivot.rotation.x = -curlFlex;

        barbellGroup.visible = true;
        const barY = 0.68 + Math.sin(curlFlex * 0.65) * 0.42;
        const barZ = 0.14 + Math.sin(curlFlex) * 0.22;
        barbellGroup.position.set(0, barY, barZ);
      } else if (ex === 'shoulder_press') {
        // Rack to full overhead lockout
        const shRaise = -1.35 - phase * 1.65;
        const elBend = -1.85 * (1.0 - phase);
        leftArm.shoulderPivot.rotation.x = shRaise;
        rightArm.shoulderPivot.rotation.x = shRaise;
        leftArm.shoulderPivot.rotation.z = -0.22 * (1.0 - phase * 0.7);
        rightArm.shoulderPivot.rotation.z = 0.22 * (1.0 - phase * 0.7);
        leftArm.elbowPivot.rotation.x = elBend;
        rightArm.elbowPivot.rotation.x = elBend;

        barbellGroup.visible = true;
        barbellGroup.position.set(0, 1.44 + phase * 0.56, 0.12 * (1.0 - phase));
      }

      // Update Glowing 3D Joint Colors (Target joints = Volt/Accent, Fault joints = Blaze Red/Orange)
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

      const faultColor = 0xff3b1d;
      const targetColor = isDark ? 0xc6f135 : 0x16a34a;
      const neutralColor = isDark ? 0x64748b : 0x94a3b8;

      Object.entries(jointMeshes).forEach(([key, mesh]) => {
        if (faultSet.has(key)) {
          mesh.material.color.setHex(faultColor);
          mesh.material.emissive.setHex(faultColor);
          mesh.material.emissiveIntensity = 0.85;
          mesh.scale.setScalar(1.26);
        } else if (activeTargets.has(key)) {
          mesh.material.color.setHex(targetColor);
          mesh.material.emissive.setHex(targetColor);
          mesh.material.emissiveIntensity = 0.65;
          mesh.scale.setScalar(1.16);
        } else {
          mesh.material.color.setHex(neutralColor);
          mesh.material.emissive.setHex(0x000000);
          mesh.material.emissiveIntensity = 0.0;
          mesh.scale.setScalar(1.0);
        }
      });

      renderer.render(scene, camera);
    }

    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.dispose();
    };
  }, [theme]);

  if (webglFailed) {
    return (
      <div className="stage-3d-fallback">
        <span>3D Motion Guide Active</span>
      </div>
    );
  }

  return (
    <div className={`athlete-3d-box ${compact ? 'compact' : ''}`}>
      <div className="athlete-3d-badge">
        <span className="badge-dot" />
        <span>{mode === 'posture' ? '3D BODY ALIGNMENT MODEL' : '3D FORM DEMO · DRAG 360°'}</span>
      </div>

      <div ref={mountRef} className="athlete-3d-canvas" />

      <div className="athlete-3d-controls">
        {mode === 'exercise' && (
          <button
            type="button"
            className="mini-3d-btn"
            onClick={() => setPaused((p) => !p)}
            title={paused ? 'Play 3D Demo' : 'Pause 3D Demo'}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            <span>{paused ? 'Play' : 'Pause'}</span>
          </button>
        )}
        <button
          type="button"
          className="mini-3d-btn"
          onClick={() => {
            yawRef.current = mode === 'posture' ? 0.35 : 0.68;
          }}
          title="Reset 3D Camera Angle"
        >
          <RotateCcw size={13} />
          <span>Reset Angle</span>
        </button>
      </div>
    </div>
  );
}
