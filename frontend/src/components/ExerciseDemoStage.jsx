import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Gauge, Pause, Play, RotateCcw } from 'lucide-react';

const EXERCISE_DEMO_META = {
  squat: {
    src: '/demos/squat.mp4',
    title: 'Squat Form Demo',
    cue: 'Hips down to knee height · Chest proud · Knees out',
    focusZones: ['Knees', 'Hips', 'Core'],
  },
  pushup: {
    src: '/demos/pushup.mp4',
    title: 'Push-Up Form Demo',
    cue: 'Straight body plank · Elbows tucked ~45° · Full press',
    focusZones: ['Elbows', 'Shoulders', 'Core'],
  },
  deadlift: {
    src: '/demos/deadlift.mp4',
    title: 'Deadlift Form Demo',
    cue: 'Hinge hips back · Flat back · Bar close to shins',
    focusZones: ['Hips', 'Lower Back', 'Knees'],
  },
  lunge: {
    src: '/demos/lunge.mp4',
    title: 'Lunge Form Demo',
    cue: 'Drop straight down to 90°/90° · Tall chest · Steady knee',
    focusZones: ['Front Knee', 'Hips', 'Balance'],
  },
  bicep_curl: {
    src: '/demos/bicep_curl.mp4',
    title: 'Bicep Curl Form Demo',
    cue: 'Elbows pinned at sides · Full squeeze · Slow lower',
    focusZones: ['Elbows', 'Biceps', 'Torso'],
  },
  shoulder_press: {
    src: '/demos/shoulder_press.mp4',
    title: 'Shoulder Press Demo',
    cue: 'Press straight overhead · Brace core · Control down',
    focusZones: ['Shoulders', 'Elbows', 'Core'],
  },
};

const ZONE_LABELS = {
  leftKnee: 'Knees',
  rightKnee: 'Knees',
  leftHip: 'Hips',
  rightHip: 'Hips',
  pelvis: 'Hips & Core',
  spine: 'Back & Chest',
  neck: 'Head & Neck',
  leftShoulder: 'Shoulders',
  rightShoulder: 'Shoulders',
  leftElbow: 'Elbows',
  rightElbow: 'Elbows',
};

const POSTURE_ZONES = [
  { id: 'head', label: 'Head & Neck', y: 17, match: ['head'] },
  { id: 'shoulders', label: 'Shoulders', y: 31, match: ['uneven_shoulders'] },
  { id: 'spine', label: 'Upper Back', y: 44, match: ['rounded_shoulders', 'kyphosis', 'spine'] },
  { id: 'hips', label: 'Hips & Pelvis', y: 58, match: ['pelvic', 'hip'] },
  { id: 'knees', label: 'Knees', y: 76, match: ['knee'] },
];

export default function ExerciseDemoStage({
  mode = 'exercise', // 'exercise' | 'posture'
  exerciseId = 'squat',
  faultZones = [],
  postureFindings = [],
  compact = false,
}) {
  const videoRef = useRef(null);
  const frameRef = useRef(null);
  const [paused, setPaused] = useState(false);
  const [slowMo, setSlowMo] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 30, active: false });

  const demo = EXERCISE_DEMO_META[exerciseId] || EXERCISE_DEMO_META.squat;

  const uniqueFaultLabels = useMemo(() => {
    const out = new Set();
    (faultZones || []).forEach((z) => {
      if (ZONE_LABELS[z]) out.add(ZONE_LABELS[z]);
    });
    return Array.from(out);
  }, [faultZones]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = slowMo ? 0.5 : 1.0;
  }, [slowMo, exerciseId]);

  useEffect(() => {
    setPaused(false);
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = 0;
    vid.playbackRate = slowMo ? 0.5 : 1.0;
    const p = vid.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }, [exerciseId]);

  function handleTogglePlay() {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().catch(() => {});
      setPaused(false);
    } else {
      vid.pause();
      setPaused(true);
    }
  }

  function handleReplay() {
    const vid = videoRef.current;
    if (!vid) return;
    vid.currentTime = 0;
    vid.play().catch(() => {});
    setPaused(false);
  }

  // Interactive 3D perspective tilt on desktop pointer hover (disabled on touch)
  function handlePointerMove(e) {
    if (e.pointerType === 'touch' || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const ry = (nx - 0.5) * 9;
    const rx = (0.5 - ny) * 7;
    setTilt({
      rx,
      ry,
      gx: Math.round(nx * 100),
      gy: Math.round(ny * 100),
      active: true,
    });
  }

  function handlePointerLeave() {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 30, active: false });
  }

  const card3DStyle = {
    transform: tilt.active
      ? `perspective(1100px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) translateZ(4px)`
      : 'perspective(1100px) rotateX(0deg) rotateY(0deg) translateZ(0px)',
  };

  if (mode === 'posture') {
    const findingIds = (postureFindings || []).map((f) => String(f.id || '').toLowerCase());
    const flaggedZoneCount = POSTURE_ZONES.filter((z) =>
      z.match.some((kw) => findingIds.some((fid) => fid.includes(kw)))
    ).length;
    return (
      <div
        ref={frameRef}
        className={`demo-3d-chassis posture-blueprint-chassis ${compact ? 'compact' : ''}`}
        style={card3DStyle}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        <div
          className="demo-3d-sheen"
          style={{
            background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.12), transparent 55%)`,
          }}
        />
        <div className="demo-3d-topbar">
          <div className="athlete-3d-badge static-badge">
            <span className="badge-dot" />
            <span>POSTURE ALIGNMENT MAP</span>
          </div>
          <span className={`status-tag ${flaggedZoneCount === 0 ? 'good' : 'warn'}`}>
            {flaggedZoneCount === 0 ? 'Balanced' : `${flaggedZoneCount} Area${flaggedZoneCount > 1 ? 's' : ''} Flagged`}
          </span>
        </div>

        <div className="posture-map-grid">
          {/* Anatomical Plumb-Line Silhouette */}
          <div className="posture-silhouette-well">
            <svg viewBox="0 0 180 260" className="posture-silhouette-svg" role="img" aria-label="Posture alignment diagram">
              {/* Vertical Plumb Reference Line */}
              <line
                x1="90"
                y1="14"
                x2="90"
                y2="246"
                stroke="var(--brand-primary)"
                strokeWidth="1.6"
                strokeDasharray="4 4"
                opacity="0.7"
              />
              {/* Clean athletic body silhouette */}
              <g fill="var(--text-muted)" opacity="0.26">
                <circle cx="90" cy="34" r="17" />
                <rect x="82" y="50" width="16" height="14" rx="6" />
                <path d="M56 72 C56 64 124 64 124 72 L117 140 C116 148 64 148 63 140 Z" />
                <rect x="43" y="72" width="14" height="68" rx="7" />
                <rect x="123" y="72" width="14" height="68" rx="7" />
                <rect x="65" y="144" width="21" height="94" rx="10" />
                <rect x="94" y="144" width="21" height="94" rx="10" />
              </g>
              {/* Dynamic Alignment Nodes */}
              {POSTURE_ZONES.map((z) => {
                const flagged = z.match.some((kw) => findingIds.some((fid) => fid.includes(kw)));
                const cy = (z.y / 100) * 260;
                const color = flagged ? 'var(--bad-color)' : 'var(--good-color)';
                return (
                  <g key={z.id}>
                    <line x1="50" y1={cy} x2="130" y2={cy} stroke={color} strokeWidth="1.2" opacity="0.45" />
                    <circle cx="90" cy={cy} r={flagged ? 9 : 6} fill={color} opacity={flagged ? 0.25 : 0.2} />
                    <circle cx="90" cy={cy} r={flagged ? 5 : 3.6} fill={color} />
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Interactive Body Zone Checklist */}
          <div className="posture-zone-list">
            {POSTURE_ZONES.map((z) => {
              const matchedFinding = (postureFindings || []).find((f) =>
                z.match.some((kw) => String(f.id || '').toLowerCase().includes(kw))
              );
              return (
                <div
                  key={z.id}
                  className={`posture-zone-pill ${matchedFinding ? 'flagged' : 'ok'}`}
                >
                  {matchedFinding ? (
                    <AlertTriangle size={15} style={{ color: 'var(--bad-color)', flexShrink: 0 }} />
                  ) : (
                    <CheckCircle2 size={15} style={{ color: 'var(--good-color)', flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div className="posture-zone-name">{z.label}</div>
                    <div className="posture-zone-status">
                      {matchedFinding ? matchedFinding.plain_title || matchedFinding.title : 'Aligned'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={frameRef}
      className={`demo-3d-chassis ${compact ? 'compact' : ''}`}
      style={card3DStyle}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div
        className="demo-3d-sheen"
        style={{
          background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.14), transparent 55%)`,
        }}
      />

      {/* Recessed 3D Monitor Screen showing the REAL human exercise video */}
      <div className="demo-3d-screen">
        <video
          ref={videoRef}
          key={demo.src}
          src={demo.src}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className="demo-3d-video"
          aria-label={demo.title}
        />

        <div className="athlete-3d-badge">
          <span className="badge-dot" />
          <span>REAL FORM DEMO{slowMo ? ' · 0.5x' : ''}</span>
        </div>

        {/* Live Focus / Detected Fault Pills */}
        <div className="demo-zone-badges">
          {uniqueFaultLabels.length > 0 ? (
            uniqueFaultLabels.slice(0, 3).map((lbl) => (
              <span key={lbl} className="demo-zone-chip fault">
                <AlertTriangle size={11} /> Fix: {lbl}
              </span>
            ))
          ) : (
            demo.focusZones.map((lbl) => (
              <span key={lbl} className="demo-zone-chip">
                {lbl}
              </span>
            ))
          )}
        </div>

        <div className="athlete-3d-controls">
          <button
            type="button"
            className={`mini-3d-btn ${slowMo ? 'active' : ''}`}
            onClick={() => setSlowMo((s) => !s)}
            aria-label={slowMo ? 'Normal speed' : 'Half speed slow motion'}
            title="Toggle 0.5x Slow-Motion"
          >
            <Gauge size={13} />
            <span>{slowMo ? '0.5x' : '1x'}</span>
          </button>
          <button
            type="button"
            className="mini-3d-btn"
            onClick={handleTogglePlay}
            aria-label={paused ? 'Play demo video' : 'Pause demo video'}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            <span>{paused ? 'Play' : 'Pause'}</span>
          </button>
          <button
            type="button"
            className="mini-3d-btn"
            onClick={handleReplay}
            aria-label="Replay demo video"
            title="Replay from start"
          >
            <RotateCcw size={13} />
            <span className="hide-xs">Replay</span>
          </button>
        </div>
      </div>

      <div className="demo-3d-chin">
        <span className="demo-3d-cue">{demo.cue}</span>
      </div>
    </div>
  );
}
