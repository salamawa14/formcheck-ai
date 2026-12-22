import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  FileVideo,
  MessageSquare,
  Play,
  Send,
  Square,
  Upload,
} from 'lucide-react';
import { apiRequest, downloadPdfReport, mediaUrl } from '../api';

function AngleTimelineChart({ timeline, primaryLabel }) {
  if (!timeline || timeline.length < 3) return null;
  const values = timeline.map((pt) => pt.primary);
  const minVal = Math.min(...values, 40);
  const maxVal = Math.max(...values, 180);
  const span = Math.max(maxVal - minVal, 10);

  const width = 560;
  const height = 115;
  const pad = 14;

  const points = timeline
    .map((pt, idx) => {
      const x = pad + (idx / Math.max(timeline.length - 1, 1)) * (width - pad * 2);
      const y = height - pad - ((pt.primary - minVal) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.85rem' }}>
        <span>{primaryLabel} Trajectory (RTMPose)</span>
        <span>
          Range: {Math.round(minVal)}° – {Math.round(maxVal)}°
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="angle-chart-svg" preserveAspectRatio="none">
        <line x1={pad} y1={height / 2} x2={width - pad} y2={height / 2} stroke="rgba(148,163,184,0.2)" strokeDasharray="4 4" />
        <polyline fill="none" stroke="var(--accent-primary)" strokeWidth="2.6" points={points} />
      </svg>
    </div>
  );
}

export default function ExerciseAnalyzerView({ exercises, onSessionSaved }) {
  const [selectedId, setSelectedId] = useState('squat');
  const [inputMode, setInputMode] = useState('video'); // video | live
  const [videoFile, setVideoFile] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  // Live Camera state
  const [liveActive, setLiveActive] = useState(false);
  const [liveSnapshot, setLiveSnapshot] = useState(null);
  const [liveAnnotatedSrc, setLiveAnnotatedSrc] = useState('');
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const sessionIdRef = useRef('');
  const loopActiveRef = useRef(false);
  const startTimeRef = useRef(0);

  // Coach Q&A state
  const [question, setQuestion] = useState('');
  const [askingCoach, setAskingCoach] = useState(false);
  const [coachAnswers, setCoachAnswers] = useState([]);

  const selectedExercise = exercises.find((ex) => ex.id === selectedId) || exercises[0];

  useEffect(() => {
    return () => {
      stopCameraHardware();
    };
  }, []);

  function stopCameraHardware() {
    loopActiveRef.current = false;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }

  function handleSelectExercise(id) {
    if (liveActive) return;
    setSelectedId(id);
    setError('');
  }

  async function handleVideoAnalyze(e) {
    e.preventDefault();
    if (!videoFile) {
      setError('Select a workout video file first.');
      return;
    }
    setError('');
    setAnalyzing(true);
    setCoachAnswers([]);
    try {
      const formData = new FormData();
      formData.append('exercise_id', selectedId);
      formData.append('video', videoFile);
      const data = await apiRequest('/api/exercises/analyze-video', {
        method: 'POST',
        body: formData,
        isForm: true,
      });
      setResult(data);
      if (onSessionSaved) onSessionSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  }

  async function startLiveTrainer() {
    setError('');
    setResult(null);
    setCoachAnswers([]);
    setLiveAnnotatedSrc('');
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const httpsUrl = `https://${window.location.hostname}:3443`;
      setError(`Mobile browsers require HTTPS for live streaming. Open ${httpsUrl} on your Wi-Fi (zero lag) or use Video Upload -> Record with Camera.`);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const startResp = await apiRequest('/api/exercises/live/start', {
        method: 'POST',
        body: { exercise_id: selectedId },
      });
      sessionIdRef.current = startResp.session_id;
      startTimeRef.current = performance.now() / 1000;
      loopActiveRef.current = true;
      setLiveActive(true);
      pumpLiveFrame();
    } catch (err) {
      stopCameraHardware();
      setError(err.message || 'Camera permission denied or unavailable.');
    }
  }

  async function pumpLiveFrame() {
    if (!loopActiveRef.current || !videoRef.current || !canvasRef.current) return;
    const vid = videoRef.current;
    if (vid.readyState >= 2 && vid.videoWidth > 0) {
      const canvas = canvasRef.current;
      const targetW = 460;
      const scale = targetW / vid.videoWidth;
      canvas.width = targetW;
      canvas.height = Math.round(vid.videoHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
      const frameB64 = canvas.toDataURL('image/jpeg', 0.66);
      const elapsed = performance.now() / 1000 - startTimeRef.current;

      try {
        const snap = await apiRequest('/api/exercises/live/frame', {
          method: 'POST',
          body: {
            session_id: sessionIdRef.current,
            frame_base64: frameB64,
            timestamp: elapsed,
          },
        });
        setLiveSnapshot(snap);
        if (snap.annotated_frame_base64) {
          setLiveAnnotatedSrc(snap.annotated_frame_base64);
        }
      } catch {
        // Ignore transient frame errors while active
      }
    }

    if (loopActiveRef.current) {
      setTimeout(pumpLiveFrame, 70);
    }
  }

  async function finishLiveTrainer() {
    loopActiveRef.current = false;
    stopCameraHardware();
    setLiveActive(false);
    if (!sessionIdRef.current) return;

    setAnalyzing(true);
    try {
      const finalData = await apiRequest('/api/exercises/live/finish', {
        method: 'POST',
        body: { session_id: sessionIdRef.current },
      });
      sessionIdRef.current = '';
      setResult(finalData);
      setLiveSnapshot(null);
      if (onSessionSaved) onSessionSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleAskCoach(e) {
    e.preventDefault();
    if (!question.trim() || !result?.record_id) return;
    const q = question.trim();
    setQuestion('');
    setAskingCoach(true);
    try {
      const resp = await apiRequest('/api/coach/ask', {
        method: 'POST',
        body: {
          question: q,
          record_type: 'workout',
          record_id: result.record_id,
        },
      });
      setCoachAnswers((prev) => [...prev, { q, a: resp.answer, source: resp.source }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setAskingCoach(false);
    }
  }

  const activeTelemetry = liveActive ? liveSnapshot : result;

  return (
    <div>
      <div className="section-header">
        <div>
          <h1>AI Exercise Form Analyzer</h1>
          <p className="section-sub">
            Select one of the 6 supported lifts below — powered by RTMPose ONNX joint tracking &amp; Gemini Coaching.
          </p>
        </div>

        <div className="mode-switch">
          <button
            id="mode-video-upload"
            type="button"
            className={`mode-btn ${inputMode === 'video' ? 'active' : ''}`}
            disabled={liveActive}
            onClick={() => setInputMode('video')}
          >
            <FileVideo size={16} /> Video Upload
          </button>
          <button
            id="mode-live-camera"
            type="button"
            className={`mode-btn ${inputMode === 'live' ? 'active' : ''}`}
            onClick={() => setInputMode('live')}
          >
            <Camera size={16} /> Live Camera
          </button>
        </div>
      </div>

      {/* 6 Exercise Cards */}
      <div className="exercise-grid">
        {exercises.map((ex) => (
          <button
            key={ex.id}
            id={`exercise-select-${ex.id}`}
            type="button"
            className={`exercise-card ${selectedId === ex.id ? 'selected' : ''}`}
            onClick={() => handleSelectExercise(ex.id)}
          >
            <span className="exercise-cat">{ex.category}</span>
            <span className="exercise-name">{ex.name}</span>
            <span className="exercise-metrics-tag">
              Tracks: {ex.primary_metric_label} &amp; {ex.secondary_metric_label}
            </span>
          </button>
        ))}
      </div>

      <div className="workspace-split">
        {/* Left: Video / Live Camera Stage */}
        <div className="surface-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ fontSize: '1.15rem' }}>{selectedExercise?.name}</h2>
              <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                Camera Setup: {selectedExercise?.camera_guide}
              </span>
            </div>

            {inputMode === 'live' && (
              <div>
                {!liveActive ? (
                  <button id="start-live-btn" type="button" className="btn btn-primary" onClick={startLiveTrainer}>
                    <Play size={16} /> Start Live Session
                  </button>
                ) : (
                  <button id="finish-live-btn" type="button" className="btn btn-danger" onClick={finishLiveTrainer}>
                    <Square size={16} /> Finish &amp; Save Set
                  </button>
                )}
              </div>
            )}
          </div>

          {inputMode === 'video' ? (
            <form onSubmit={handleVideoAnalyze}>
              <div className="media-stage">
                {result?.annotated_video_url ? (
                  <video
                    key={result.annotated_video_url}
                    src={mediaUrl(result.annotated_video_url)}
                    controls
                    autoPlay
                    playsInline
                  />
                ) : (
                  <div className="upload-dropzone">
                    <Upload size={34} style={{ color: 'var(--accent-primary)', marginBottom: '0.6rem' }} />
                    <h3>Record or Upload Workout Clip</h3>
                    <p style={{ fontSize: '0.86rem', maxWidth: 420, margin: '0 auto 1.1rem' }}>
                      Film a quick set with your phone camera or pick a saved video — RTMPose draws live joint angles and counts reps.
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                      <label htmlFor="native-record-video-input" className="btn btn-primary" style={{ cursor: 'pointer' }}>
                        <Camera size={16} /> Record with Camera
                      </label>
                      <input
                        id="native-record-video-input"
                        type="file"
                        accept="video/*"
                        capture="environment"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          setVideoFile(e.target.files?.[0] || null);
                          setResult(null);
                        }}
                      />
                      <label htmlFor="workout-video-input" className="btn btn-secondary" style={{ cursor: 'pointer' }}>
                        <Upload size={16} /> Choose Video File
                      </label>
                      <input
                        id="workout-video-input"
                        type="file"
                        accept="video/*"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          setVideoFile(e.target.files?.[0] || null);
                          setResult(null);
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem', gap: '0.75rem', flexWrap: 'wrap' }}>
                {result?.annotated_video_url ? (
                  <button
                    id="analyze-another-video-btn"
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setResult(null);
                      setVideoFile(null);
                    }}
                  >
                    Upload Another Set
                  </button>
                ) : (
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                    {videoFile ? `Ready: ${videoFile.name}` : 'Full body visible from head to ankles'}
                  </span>
                )}

                <button
                  id="run-video-analysis-btn"
                  type="submit"
                  className="btn btn-primary"
                  disabled={analyzing || !videoFile}
                >
                  {analyzing ? 'Analyzing with RTMPose...' : 'Analyze Exercise Form'}
                </button>
              </div>
            </form>
          ) : (
            <div>
              <div className="media-stage">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  style={{ display: liveActive && !liveAnnotatedSrc ? 'block' : 'none' }}
                />
                <canvas ref={canvasRef} style={{ display: 'none' }} />
                {liveActive && liveAnnotatedSrc ? (
                  <img src={liveAnnotatedSrc} alt="Live RTMPose Overlay" />
                ) : !liveActive ? (
                  <div className="upload-dropzone">
                    <Camera size={34} style={{ color: 'var(--accent-primary)', marginBottom: '0.5rem' }} />
                    <h3>Live Camera Form Coach</h3>
                    <p style={{ fontSize: '0.86rem', maxWidth: 420, margin: '0 auto 0.9rem' }}>
                      Press &ldquo;Start Live Session&rdquo; to stream frames over your local Wi-Fi through RTMPose for real-time rep counting.
                    </p>
                    {typeof window !== 'undefined' && !window.isSecureContext && (
                      <a
                        href={`https://${window.location.hostname}:3443`}
                        className="btn btn-primary"
                        style={{ textDecoration: 'none' }}
                      >
                        Switch to Local Wi-Fi HTTPS ({`https://${window.location.hostname}:3443`})
                      </a>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}

          {result?.timeline && (
            <AngleTimelineChart
              timeline={result.timeline}
              primaryLabel={selectedExercise?.primary_metric_label || 'Joint Angle'}
            />
          )}
        </div>

        {/* Right: Real-Time Telemetry, Rep Breakdown & Gemini Coach */}
        <div className="surface-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem' }}>
            <h2 style={{ fontSize: '1.15rem' }}>Biomechanics Telemetry</h2>
            {result?.record_id && (
              <button
                id="export-workout-pdf-btn"
                type="button"
                className="btn btn-secondary"
                onClick={() => downloadPdfReport('workout', result.record_id)}
              >
                <Download size={15} /> PDF Report
              </button>
            )}
          </div>

          <div className="kpi-row">
            <div className="kpi-tile">
              <div className="kpi-label">Correct Reps</div>
              <div className="kpi-value text-good">{activeTelemetry?.correct_reps ?? 0}</div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Incorrect</div>
              <div className="kpi-value text-bad">{activeTelemetry?.incorrect_reps ?? 0}</div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Form Score</div>
              <div className="kpi-value">{activeTelemetry ? `${activeTelemetry.form_score}%` : '—'}</div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">{selectedExercise?.primary_metric_label || 'Angle'}</div>
              <div className="kpi-value">
                {activeTelemetry?.primary_angle != null ? `${activeTelemetry.primary_angle}°` : '—'}
              </div>
            </div>
          </div>

          {activeTelemetry?.cue && (
            <div className={`cue-banner ${activeTelemetry.status || 'good'}`}>
              <span>{activeTelemetry.cue}</span>
              {activeTelemetry.secondary_metric != null && (
                <span style={{ fontSize: '0.8rem', opacity: 0.9 }}>
                  {selectedExercise?.secondary_metric_label}: {activeTelemetry.secondary_metric}°
                </span>
              )}
            </div>
          )}

          {/* Target Biomechanical Checkpoints */}
          <div style={{ marginBottom: '1rem' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
              Target Biomechanical Checkpoints
            </div>
            <ul className="checkpoint-list">
              {selectedExercise?.key_checkpoints?.map((cp, idx) => (
                <li key={idx}>
                  <CheckCircle2 size={16} style={{ color: 'var(--accent-primary)', flexShrink: 0, marginTop: 2 }} />
                  <span>{cp}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Per-Rep Table */}
          {activeTelemetry?.reps?.length > 0 && (
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                Rep-by-Rep Breakdown
              </div>
              <div className="rep-table-wrap">
                <table className="rep-table">
                  <thead>
                    <tr>
                      <th>Rep</th>
                      <th>Status</th>
                      <th>Angle Range</th>
                      <th>Coaching Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeTelemetry.reps.map((r) => (
                      <tr key={r.rep_number}>
                        <td className="sport-num">#{r.rep_number}</td>
                        <td>
                          <span className={`status-tag ${r.correct ? 'good' : 'bad'}`}>
                            {r.correct ? 'Clean' : 'Fix'}
                          </span>
                        </td>
                        <td>
                          {r.min_primary_angle}° – {r.max_primary_angle}°
                        </td>
                        <td>{r.issues?.length ? r.issues[0] : 'Clean tempo & alignment'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Gemini AI Coach Summary & Q&A */}
          {result?.ai_coaching && (
            <div className="coach-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                <strong style={{ fontSize: '0.92rem' }}>AI Biomechanics Coach</strong>
                <span className="status-tag good">
                  {result.ai_coaching.source === 'gemini' ? 'Gemini AI' : 'RTMPose Coach'}
                </span>
              </div>
              <div className="coach-text">{result.ai_coaching.text}</div>

              {coachAnswers.map((item, i) => (
                <div
                  key={i}
                  style={{
                    marginTop: '0.75rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid var(--border-subtle)',
                    fontSize: '0.87rem',
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--accent-primary)', marginBottom: '0.25rem' }}>
                    Q: {item.q}
                  </div>
                  <div className="coach-text">{item.a}</div>
                </div>
              ))}

              <form onSubmit={handleAskCoach} className="coach-ask-row">
                <input
                  id="ask-workout-coach-input"
                  className="input-field"
                  type="text"
                  placeholder="Ask Coach about your reps or mobility fixes..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
                <button
                  id="ask-workout-coach-btn"
                  type="submit"
                  className="btn btn-primary btn-icon"
                  disabled={askingCoach}
                  title="Send question to AI Coach"
                >
                  {askingCoach ? <MessageSquare size={16} /> : <Send size={16} />}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
