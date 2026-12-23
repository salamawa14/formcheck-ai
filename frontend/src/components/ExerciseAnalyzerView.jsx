import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  CircleDot,
  Download,
  FileVideo,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, downloadPdfReport, mediaUrl } from '../api';
import {
  canUseWebRtcCamera,
  isLikelyMobileDevice,
  pickRecorderMimeType,
  requestCameraStream,
} from '../camera';
import MobileCameraUnlockCard from './MobileCameraUnlockCard';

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
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '0.78rem',
          color: 'var(--text-muted)',
          marginTop: '0.85rem',
        }}
      >
        <span>{primaryLabel} Trajectory (RTMPose)</span>
        <span>
          Range: {Math.round(minVal)}° – {Math.round(maxVal)}°
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="angle-chart-svg" preserveAspectRatio="none">
        <line
          x1={pad}
          y1={height / 2}
          x2={width - pad}
          y2={height / 2}
          stroke="rgba(148,163,184,0.2)"
          strokeDasharray="4 4"
        />
        <polyline fill="none" stroke="var(--accent-primary)" strokeWidth="2.6" points={points} />
      </svg>
    </div>
  );
}

export default function ExerciseAnalyzerView({ exercises, onSessionSaved }) {
  const [selectedId, setSelectedId] = useState('squat');
  const [inputMode, setInputMode] = useState('video'); // video | live
  const [facingMode, setFacingMode] = useState(() =>
    isLikelyMobileDevice() ? 'environment' : 'user'
  );

  const [videoFile, setVideoFile] = useState(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState('');
  const [showMobileUnlockGuide, setShowMobileUnlockGuide] = useState(false);
  const [result, setResult] = useState(null);

  // In-App Webcam / Camera Video Recorder state (for "Record with Camera" button)
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderVideoRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const recordTimerRef = useRef(null);

  // Live Real-Time Stream state
  const [liveActive, setLiveActive] = useState(false);
  const [liveSnapshot, setLiveSnapshot] = useState(null);
  const [liveAnnotatedSrc, setLiveAnnotatedSrc] = useState('');
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const sessionIdRef = useRef('');
  const loopActiveRef = useRef(false);
  const startTimeRef = useRef(0);
  const nativeMobileVideoInputRef = useRef(null);

  // Coach Q&A state
  const [question, setQuestion] = useState('');
  const [askingCoach, setAskingCoach] = useState(false);
  const [coachAnswers, setCoachAnswers] = useState([]);

  const selectedExercise = exercises.find((ex) => ex.id === selectedId) || exercises[0];

  useEffect(() => {
    return () => {
      stopAllCameraStreams();
    };
  }, []);

  function stopAllCameraStreams() {
    loopActiveRef.current = false;
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsRecordingClip(false);
  }

  function assignPickedVideo(file) {
    if (!file) return;
    if (videoPreviewUrl) {
      URL.revokeObjectURL(videoPreviewUrl);
    }
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setResult(null);
    setError('');
  }

  function clearSelectedVideo() {
    if (videoPreviewUrl) {
      URL.revokeObjectURL(videoPreviewUrl);
    }
    setVideoFile(null);
    setVideoPreviewUrl('');
    setResult(null);
  }

  function handleSelectExercise(id) {
    if (liveActive || isRecordingClip) return;
    setSelectedId(id);
    setError('');
  }

  // ------------------- In-App Video Recorder ("Record with Camera") -------------------

  async function handleOpenVideoRecorder(overrideFacing) {
    const targetFacing = typeof overrideFacing === 'string' ? overrideFacing : facingMode;
    setError('');
    setShowMobileUnlockGuide(false);

    // On mobile plain HTTP where WebRTC is unavailable, invoke phone OS native camera recorder
    if (!canUseWebRtcCamera() || typeof MediaRecorder === 'undefined') {
      if (isLikelyMobileDevice() && nativeMobileVideoInputRef.current) {
        nativeMobileVideoInputRef.current.click();
        return;
      }
      setShowMobileUnlockGuide(true);
      setError('Browser camera access requires localhost or HTTPS.');
      return;
    }

    stopAllCameraStreams();
    clearSelectedVideo();

    try {
      const stream = await requestCameraStream({
        facingMode: targetFacing,
        idealWidth: 960,
        idealHeight: 720,
      });
      streamRef.current = stream;
      setRecorderOpen(true);
      setRecordSeconds(0);
      setTimeout(async () => {
        if (recorderVideoRef.current) {
          recorderVideoRef.current.srcObject = stream;
          await recorderVideoRef.current.play();
        }
      }, 60);
    } catch (err) {
      stopAllCameraStreams();
      setRecorderOpen(false);
      if (isLikelyMobileDevice() && (err.code === 'PERMISSION_DENIED' || err.code === 'INSECURE_ORIGIN')) {
        setShowMobileUnlockGuide(true);
      }
      setError(err.message || 'Unable to open camera for video recording.');
    }
  }

  function startClipRecording() {
    if (!streamRef.current) return;
    recordedChunksRef.current = [];
    const mimeType = pickRecorderMimeType();
    const options = mimeType ? { mimeType } : undefined;

    try {
      const recorder = new MediaRecorder(streamRef.current, options);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          recordedChunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'video/webm';
        const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(recordedChunksRef.current, { type: finalMime });
        if (blob.size > 0) {
          const file = new File([blob], `${selectedId}_recorded_set.${ext}`, { type: finalMime });
          assignPickedVideo(file);
        }
        stopAllCameraStreams();
        setRecorderOpen(false);
      };

      recorder.start(250);
      setIsRecordingClip(true);
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setError(err.message || 'Video recording could not be started.');
    }
  }

  function stopClipRecording() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopAllCameraStreams();
      setRecorderOpen(false);
    }
  }

  function cancelRecorder() {
    recordedChunksRef.current = [];
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    stopAllCameraStreams();
    setRecorderOpen(false);
  }

  async function flipCameraLens() {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    if (recorderOpen && !isRecordingClip) {
      await handleOpenVideoRecorder(nextFacing);
    }
  }

  // ------------------- Video Analysis Upload -------------------

  async function handleVideoAnalyze(e) {
    e.preventDefault();
    if (!videoFile) {
      setError('Record or choose a workout video clip first.');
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

  // ------------------- Real-Time Live Camera Mode -------------------

  async function startLiveTrainer() {
    setError('');
    setShowMobileUnlockGuide(false);
    setResult(null);
    setCoachAnswers([]);
    setLiveAnnotatedSrc('');
    stopAllCameraStreams();
    setRecorderOpen(false);

    try {
      const stream = await requestCameraStream({
        facingMode,
        idealWidth: 640,
        idealHeight: 480,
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
      stopAllCameraStreams();
      if (err.code === 'PERMISSION_DENIED' || err.code === 'INSECURE_ORIGIN') {
        setShowMobileUnlockGuide(true);
      }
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
    stopAllCameraStreams();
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
            onClick={() => {
              setInputMode('video');
              setError('');
            }}
          >
            <FileVideo size={16} /> Video / Record Clip
          </button>
          <button
            id="mode-live-camera"
            type="button"
            className={`mode-btn ${inputMode === 'live' ? 'active' : ''}`}
            disabled={isRecordingClip}
            onClick={() => {
              cancelRecorder();
              setInputMode('live');
              setError('');
            }}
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

      {/* Hidden native phone OS video recorder fallback */}
      <input
        ref={nativeMobileVideoInputRef}
        id="native-record-video-input"
        type="file"
        accept="video/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={(e) => {
          const picked = e.target.files?.[0] || null;
          if (picked) {
            setInputMode('video');
            setShowMobileUnlockGuide(false);
            assignPickedVideo(picked);
          }
        }}
      />

      <div className="workspace-split">
        {/* Left: Video / In-App Recorder / Live Camera Stage */}
        <div className="surface-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h2 style={{ fontSize: '1.15rem' }}>{selectedExercise?.name}</h2>
              <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                Camera Setup: {selectedExercise?.camera_guide}
              </span>
            </div>

            {inputMode === 'live' && (
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                {!liveActive && (
                  <button
                    id="flip-live-lens-btn"
                    type="button"
                    className="btn btn-secondary"
                    onClick={flipCameraLens}
                    title="Switch Front / Rear Camera"
                  >
                    <RefreshCw size={15} /> {facingMode === 'environment' ? 'Rear Cam' : 'Front Cam'}
                  </button>
                )}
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
                ) : recorderOpen ? (
                  <div style={{ width: '100%', position: 'relative' }}>
                    <video ref={recorderVideoRef} muted playsInline style={{ width: '100%', maxHeight: 480 }} />
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        gap: '0.6rem',
                        padding: '0.85rem',
                        backgroundColor: 'rgba(10, 15, 22, 0.88)',
                        flexWrap: 'wrap',
                      }}
                    >
                      {!isRecordingClip ? (
                        <>
                          <button
                            id="start-clip-rec-btn"
                            type="button"
                            className="btn btn-danger"
                            onClick={startClipRecording}
                          >
                            <CircleDot size={16} /> Start Recording
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={flipCameraLens}
                          >
                            <RefreshCw size={15} /> Switch Camera
                          </button>
                          <button type="button" className="btn btn-secondary btn-icon" onClick={cancelRecorder}>
                            <X size={16} />
                          </button>
                        </>
                      ) : (
                        <>
                          <span
                            className="sport-num"
                            style={{
                              color: '#ef4444',
                              fontWeight: 700,
                              padding: '0.35rem 0.75rem',
                              background: 'rgba(239,68,68,0.16)',
                              borderRadius: 8,
                            }}
                          >
                            ● REC {String(Math.floor(recordSeconds / 60)).padStart(2, '0')}:
                            {String(recordSeconds % 60).padStart(2, '0')}
                          </span>
                          <button
                            id="stop-clip-rec-btn"
                            type="button"
                            className="btn btn-primary"
                            onClick={stopClipRecording}
                          >
                            <Square size={15} /> Stop &amp; Use Clip
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : videoPreviewUrl ? (
                  <video key={videoPreviewUrl} src={videoPreviewUrl} controls playsInline />
                ) : (
                  <div className="upload-dropzone">
                    <Upload size={34} style={{ color: 'var(--accent-primary)', marginBottom: '0.6rem' }} />
                    <h3>Upload or Record Workout Clip</h3>
                    <p style={{ fontSize: '0.86rem', maxWidth: 430, margin: '0 auto 1.15rem' }}>
                      Upload a saved workout video or record a live clip directly from your laptop webcam or phone camera.
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                      <label htmlFor="workout-video-input" className="btn btn-primary" style={{ cursor: 'pointer' }}>
                        <Upload size={16} /> Choose Video File
                      </label>
                      <input
                        id="workout-video-input"
                        type="file"
                        accept="video/*"
                        style={{ display: 'none' }}
                        onChange={(e) => assignPickedVideo(e.target.files?.[0] || null)}
                      />

                      <button
                        id="open-webcam-recorder-btn"
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleOpenVideoRecorder()}
                      >
                        <Camera size={16} /> Record with Camera
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: '1rem',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                }}
              >
                {result?.annotated_video_url || videoFile ? (
                  <button
                    id="analyze-another-video-btn"
                    type="button"
                    className="btn btn-secondary"
                    onClick={clearSelectedVideo}
                  >
                    {result?.annotated_video_url ? 'Analyze Another Set' : 'Change Clip'}
                  </button>
                ) : (
                  <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                    Full body visible from head to ankles
                  </span>
                )}

                {videoFile && !result?.annotated_video_url && (
                  <span style={{ fontSize: '0.82rem', color: 'var(--accent-primary)', fontWeight: 600 }}>
                    Clip ready: {videoFile.name}
                  </span>
                )}

                <button
                  id="run-video-analysis-btn"
                  type="submit"
                  className="btn btn-primary"
                  disabled={analyzing || !videoFile || recorderOpen}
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
                      Press &ldquo;Start Live Session&rdquo; to stream frames over local Wi-Fi through RTMPose for real-time rep counting and form cues.
                    </p>
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}

          {showMobileUnlockGuide && (
            <MobileCameraUnlockCard
              onUseNativeCamera={() => {
                if (nativeMobileVideoInputRef.current) {
                  nativeMobileVideoInputRef.current.click();
                }
              }}
            />
          )}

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
                          <span
                            className={`status-tag ${
                              r.correct ? 'good' : (r.rep_score ?? 0) >= 62 ? 'warn' : 'bad'
                            }`}
                          >
                            {r.rep_score != null ? `${r.rep_score}%` : r.correct ? 'Clean' : 'Fix'}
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
