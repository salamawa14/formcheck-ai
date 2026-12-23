import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import Athlete3DStage from './LazyAthleteStage';
import AnalysisProgress from './AnalysisProgress';
import MobileCameraUnlockCard from './MobileCameraUnlockCard';

function deriveFaultZones(telemetry) {
  if (!telemetry) return [];
  const zones = new Set();
  const texts = [
    ...(telemetry.top_issues || []),
    ...(telemetry.plain_issues || []),
    telemetry.plain_cue || '',
    telemetry.cue || '',
    ...(telemetry.reps || []).flatMap((r) => [
      ...(r.plain_issues || []),
      ...(r.issues || []),
      r.plain_feedback || '',
    ]),
  ]
    .join(' ')
    .toLowerCase();

  if (!texts || (!telemetry.incorrect_reps && telemetry.status !== 'bad' && telemetry.status !== 'warn')) {
    return [];
  }

  if (/(knee|squat|lunge|lower|depth|parallel|valgus|caved)/.test(texts)) {
    zones.add('leftKnee');
    zones.add('rightKnee');
  }
  if (/(hip|hinge|sag|pike|pelvi|butt|waist)/.test(texts)) {
    zones.add('pelvis');
    zones.add('leftHip');
    zones.add('rightHip');
  }
  if (/(chest|back|arch|lean|spine|body still|swing|trunk|torso|upright)/.test(texts)) {
    zones.add('spine');
  }
  if (/(elbow|curl|bend your arms|lockout|straighten your arms)/.test(texts)) {
    zones.add('leftElbow');
    zones.add('rightElbow');
  }
  if (/(shoulder|overhead|press|arms all the way)/.test(texts)) {
    zones.add('leftShoulder');
    zones.add('rightShoulder');
  }

  return Array.from(zones);
}

export default function ExerciseAnalyzerView({ exercises, theme = 'dark', onSessionSaved }) {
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

  // In-App Webcam / Camera Video Recorder state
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
  const detectedFaultZones = useMemo(() => deriveFaultZones(activeTelemetry), [activeTelemetry]);
  const activeCueText = activeTelemetry?.plain_cue || activeTelemetry?.cue || '';

  return (
    <div>
      <div className="section-header">
        <div>
          <h1>3D Workout Form Coach</h1>
          <p className="section-sub">
            Pick an exercise below, record or upload your set, and get clear instant tips you can apply on your next rep.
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

      {/* 6 Numbered 3D Hardware Keycaps */}
      <div className="exercise-grid">
        {exercises.map((ex, idx) => (
          <button
            key={ex.id}
            id={`exercise-select-${ex.id}`}
            type="button"
            className={`exercise-card ${selectedId === ex.id ? 'selected' : ''}`}
            onClick={() => handleSelectExercise(ex.id)}
          >
            <span className="exercise-index">{String(idx + 1).padStart(2, '0')}</span>
            <span className="exercise-name">{ex.name}</span>
            <span className="exercise-cat">{ex.category}</span>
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
              <h2 style={{ fontSize: '1.22rem', textTransform: 'uppercase' }}>{selectedExercise?.name}</h2>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                Best Camera Angle: {selectedExercise?.camera_guide}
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
                          <button type="button" className="btn btn-secondary" onClick={flipCameraLens}>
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
                              color: '#ff4d1c',
                              fontWeight: 700,
                              padding: '0.35rem 0.75rem',
                              background: 'rgba(255, 77, 28, 0.16)',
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
                    <Upload size={36} style={{ color: 'var(--brand-primary)', marginBottom: '0.6rem' }} />
                    <h3>Upload or Record Your Set</h3>
                    <p style={{ fontSize: '0.88rem', maxWidth: 420, margin: '0 auto 1.15rem' }}>
                      Pick a video from your device or record right here with your laptop or phone camera.
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                      <label htmlFor="workout-video-input" className="btn btn-primary" style={{ cursor: 'pointer' }}>
                        <Upload size={16} /> Choose Video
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
                    {result?.annotated_video_url ? 'Check Another Set' : 'Change Video'}
                  </button>
                ) : (
                  <span style={{ fontSize: '0.83rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                    Tip: Keep your full body in frame from head to feet
                  </span>
                )}

                {videoFile && !result?.annotated_video_url && (
                  <span style={{ fontSize: '0.83rem', color: 'var(--good-color)', fontWeight: 700 }}>
                    Ready: {videoFile.name}
                  </span>
                )}

                <button
                  id="run-video-analysis-btn"
                  type="submit"
                  className="btn btn-primary"
                  disabled={analyzing || !videoFile || recorderOpen}
                >
                  {analyzing ? 'Checking Your Reps...' : 'Check My Form'}
                </button>
                {analyzing && (
                  <AnalysisProgress
                    title="Checking your workout"
                    steps={['Finding your body in the video', 'Counting your reps', 'Grading your form', 'Writing your tips']}
                  />
                )}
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
                  <img src={liveAnnotatedSrc} alt="Live Form Coach Overlay" />
                ) : !liveActive ? (
                  <div className="upload-dropzone">
                    <Camera size={36} style={{ color: 'var(--brand-primary)', marginBottom: '0.5rem' }} />
                    <h3>Live Camera Coach</h3>
                    <p style={{ fontSize: '0.88rem', maxWidth: 410, margin: '0 auto 0.9rem' }}>
                      Step back so your whole body fits in frame, then press &ldquo;Start Live Session&rdquo; for real-time rep counting and simple voice-ready tips.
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
        </div>

        {/* Right: Interactive 3D Athlete Guide + Simple Everyday Scoreboard & Coaching */}
        <div className="surface-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '0.85rem',
              gap: '0.6rem',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h2 style={{ fontSize: '1.18rem', textTransform: 'uppercase' }}>3D Form &amp; Rep Coach</h2>
              <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                {detectedFaultZones.length > 0
                  ? 'Red glowing joints show what to fix on your next set'
                  : 'Highlighted joints show what to control during this exercise'}
              </span>
            </div>

            {result?.record_id && (
              <button
                id="export-workout-pdf-btn"
                type="button"
                className="btn btn-secondary"
                title="Download full biomechanical angles & 4-pillar scientific analysis"
                onClick={() => downloadPdfReport('workout', result.record_id)}
              >
                <Download size={15} /> Scientific PDF Report
              </button>
            )}
          </div>

          {/* Interactive 3D WebGL Athlete Mannequin */}
          <Athlete3DStage
            mode="exercise"
            exerciseId={selectedId}
            theme={theme}
            faultZones={detectedFaultZones}
            compact={Boolean(result || liveActive || recorderOpen || videoPreviewUrl)}
          />

          {/* 3 Clean Scoreboard KPI Tiles */}
          <div className="kpi-row">
            <div className="kpi-tile">
              <div className="kpi-label">Good Reps</div>
              <div className="kpi-value text-good">{activeTelemetry?.correct_reps ?? 0}</div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Needs Fix</div>
              <div className="kpi-value text-bad">{activeTelemetry?.incorrect_reps ?? 0}</div>
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Form Score</div>
              <div className="kpi-value">{activeTelemetry ? `${activeTelemetry.form_score}%` : '—'}</div>
            </div>
          </div>

          {activeCueText && (
            <div className={`cue-banner ${activeTelemetry?.status || 'good'}`}>
              <span>{activeCueText}</span>
            </div>
          )}

          {/* Everyday Rep-by-Rep Cards (No scientific degree columns on screen) */}
          {activeTelemetry?.reps?.length > 0 ? (
            <div style={{ marginBottom: '1rem' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-muted)',
                }}
              >
                <span>Your Reps</span>
                {result?.record_id && (
                  <span style={{ fontWeight: 600, textTransform: 'none' }}>
                    Exact joint angles saved in Scientific PDF
                  </span>
                )}
              </div>
              <div className="rep-feed">
                {activeTelemetry.reps.map((r) => {
                  const note =
                    r.plain_feedback ||
                    (r.plain_issues && r.plain_issues[0]) ||
                    (r.correct ? 'Great rep — smooth and controlled!' : 'Focus on full range and steady posture');
                  return (
                    <div key={r.rep_number} className="rep-item">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                        <span className="sport-num" style={{ fontWeight: 700, fontSize: '1rem' }}>
                          #{r.rep_number}
                        </span>
                        <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>{note}</span>
                      </div>
                      <span
                        className={`status-tag ${
                          r.correct ? 'good' : (r.rep_score ?? 0) >= 62 ? 'warn' : 'bad'
                        }`}
                      >
                        {r.correct ? `Good · ${r.rep_score ?? 100}%` : `Fix · ${r.rep_score ?? 0}%`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{ marginBottom: '0.4rem' }}>
              <div
                style={{
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-muted)',
                }}
              >
                How to Do It Right
              </div>
              <ul className="checkpoint-list">
                {selectedExercise?.key_checkpoints?.map((cp, idx) => (
                  <li key={idx}>
                    <CheckCircle2 size={16} style={{ color: 'var(--good-color)', flexShrink: 0 }} />
                    <span>{cp}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Friendly Personal Trainer Summary & Q&A */}
          {result?.ai_coaching && (
            <div className="coach-box">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '0.45rem',
                }}
              >
                <strong style={{ fontSize: '0.94rem' }}>Personal Trainer Tips</strong>
                <span className="status-tag good">
                  {result.ai_coaching.source === 'gemini' ? 'Gemini Coach' : 'Smart Coach'}
                </span>
              </div>
              <div className="coach-text">{result.ai_coaching.text}</div>

              {coachAnswers.map((item, i) => (
                <div
                  key={i}
                  style={{
                    marginTop: '0.75rem',
                    paddingTop: '0.75rem',
                    borderTop: '1px solid var(--module-border)',
                    fontSize: '0.88rem',
                  }}
                >
                  <div style={{ fontWeight: 700, color: 'var(--brand-primary)', marginBottom: '0.22rem' }}>
                    You: {item.q}
                  </div>
                  <div className="coach-text">{item.a}</div>
                </div>
              ))}

              <form onSubmit={handleAskCoach} className="coach-ask-row">
                <input
                  id="ask-workout-coach-input"
                  className="input-field"
                  type="text"
                  placeholder="Ask your coach how to improve this exercise..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
                <button
                  id="ask-workout-coach-btn"
                  type="submit"
                  className="btn btn-primary btn-icon"
                  disabled={askingCoach}
                  title="Ask Coach"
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
