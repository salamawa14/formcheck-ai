import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Download, Send, Timer, Upload, X } from 'lucide-react';
import { apiRequest, downloadPdfReport, mediaUrl } from '../api';
import { canUseWebRtcCamera, isLikelyMobileDevice, requestCameraStream } from '../camera';
import Athlete3DStage from './LazyAthleteStage';
import AnalysisProgress from './AnalysisProgress';
import MobileCameraUnlockCard from './MobileCameraUnlockCard';

const VIEW_SLOTS = [
  {
    key: 'front',
    title: '01 · Front Photo',
    badge: 'Required',
    hint: 'Stand naturally facing the camera with your whole body visible from head to feet.',
  },
  {
    key: 'side',
    title: '02 · Side Photo',
    badge: 'Required',
    hint: 'Turn sideways so your ear, shoulder, hip, knee, and ankle show clearly.',
  },
  {
    key: 'back',
    title: '03 · Back Photo',
    badge: 'Optional (+Accuracy)',
    hint: 'Optional photo from behind to double-check shoulder and hip balance.',
  },
];

export default function PostureCheckView({ theme = 'dark', onSessionSaved }) {
  const [files, setFiles] = useState({ front: null, side: null, back: null });
  const [previews, setPreviews] = useState({ front: '', side: '', back: '' });
  const [timerSec, setTimerSec] = useState(3);
  const [activeCamSlot, setActiveCamSlot] = useState('');
  const [countdown, setCountdown] = useState(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showMobileUnlockGuide, setShowMobileUnlockGuide] = useState(false);
  const [result, setResult] = useState(null);

  // Coach Q&A
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answers, setAnswers] = useState([]);

  const videoRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    return () => stopCam();
  }, []);

  function stopCam() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setActiveCamSlot('');
    setCountdown(0);
  }

  function handleFilePicked(slotKey, file) {
    if (!file) return;
    setFiles((prev) => ({ ...prev, [slotKey]: file }));
    setPreviews((prev) => ({ ...prev, [slotKey]: URL.createObjectURL(file) }));
    setResult(null);
    setError('');
    setShowMobileUnlockGuide(false);
  }

  function clearSlot(slotKey) {
    setFiles((prev) => ({ ...prev, [slotKey]: null }));
    setPreviews((prev) => ({ ...prev, [slotKey]: '' }));
  }

  async function openSlotCamera(slotKey) {
    stopCam();
    setError('');
    setShowMobileUnlockGuide(false);
    const nativeCamInput = document.getElementById(`native-cam-posture-${slotKey}`);

    if (!canUseWebRtcCamera()) {
      if (isLikelyMobileDevice() && nativeCamInput) {
        nativeCamInput.click();
        return;
      }
      setShowMobileUnlockGuide(true);
      setError('In-browser timer camera requires localhost or HTTPS.');
      return;
    }
    try {
      const stream = await requestCameraStream({
        facingMode: isLikelyMobileDevice() ? 'environment' : 'user',
        idealWidth: 960,
        idealHeight: 1280,
      });
      streamRef.current = stream;
      setActiveCamSlot(slotKey);
      setTimeout(async () => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      }, 60);
    } catch (err) {
      if (isLikelyMobileDevice() && nativeCamInput) {
        nativeCamInput.click();
      }
      if (err.code === 'PERMISSION_DENIED' || err.code === 'INSECURE_ORIGIN') {
        setShowMobileUnlockGuide(true);
      }
      setError(err.message || 'Unable to access camera.');
    }
  }

  function triggerCapture(slotKey) {
    if (timerSec <= 0) {
      snapCurrentVideoFrame(slotKey);
      return;
    }
    let rem = timerSec;
    setCountdown(rem);
    const interval = setInterval(() => {
      rem -= 1;
      if (rem <= 0) {
        clearInterval(interval);
        setCountdown(0);
        snapCurrentVideoFrame(slotKey);
      } else {
        setCountdown(rem);
      }
    }, 1000);
  }

  function snapCurrentVideoFrame(slotKey) {
    if (!videoRef.current) return;
    const vid = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = vid.videoWidth || 720;
    canvas.height = vid.videoHeight || 960;
    canvas.getContext('2d').drawImage(vid, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (blob) {
          const capturedFile = new File([blob], `${slotKey}_capture.jpg`, { type: 'image/jpeg' });
          handleFilePicked(slotKey, capturedFile);
        }
        stopCam();
      },
      'image/jpeg',
      0.92
    );
  }

  async function handleRunPostureCheck() {
    if (!files.front || !files.side) {
      setError('Please add both a Front Photo and a Side Photo first.');
      return;
    }
    setError('');
    setLoading(true);
    setAnswers([]);
    try {
      const formData = new FormData();
      formData.append('front_image', files.front);
      formData.append('side_image', files.side);
      if (files.back) {
        formData.append('back_image', files.back);
      }
      const data = await apiRequest('/api/posture/analyze', {
        method: 'POST',
        body: formData,
        isForm: true,
      });
      setResult(data);
      if (onSessionSaved) onSessionSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleAskPostureCoach(e) {
    e.preventDefault();
    if (!question.trim() || !result?.record_id) return;
    const q = question.trim();
    setQuestion('');
    setAsking(true);
    try {
      const resp = await apiRequest('/api/coach/ask', {
        method: 'POST',
        body: {
          question: q,
          record_type: 'posture',
          record_id: result.record_id,
        },
      });
      setAnswers((prev) => [...prev, { q, a: resp.answer }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <h1>3D Body Posture Check</h1>
          <p className="section-sub">
            Take 2 quick photos (Front + Side) and an optional Back photo — no annoying phone-tilt sensors, just simple stretches to help you stand taller.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
          <Timer size={16} style={{ color: 'var(--text-muted)' }} />
          <span style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-secondary)' }}>Photo Timer:</span>
          <div className="mode-switch">
            {[0, 3, 5].map((sec) => (
              <button
                key={sec}
                id={`timer-btn-${sec}`}
                type="button"
                className={`mode-btn ${timerSec === sec ? 'active' : ''}`}
                onClick={() => setTimerSec(sec)}
              >
                {sec === 0 ? 'Instant' : `${sec}s`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3 Tactile Photo Slots */}
      <div className="posture-slots">
        {VIEW_SLOTS.map((slot) => {
          const annotatedUrl = result?.views?.[slot.key]?.annotated_url;
          const displayImg = annotatedUrl ? mediaUrl(annotatedUrl) : previews[slot.key];
          const isCamHere = activeCamSlot === slot.key;

          return (
            <div key={slot.key} className="slot-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 style={{ fontSize: '1.02rem', textTransform: 'uppercase' }}>{slot.title}</h3>
                <span className={`status-tag ${slot.key === 'back' ? 'warn' : 'good'}`}>{slot.badge}</span>
              </div>
              <span style={{ fontSize: '0.83rem', color: 'var(--text-secondary)' }}>{slot.hint}</span>

              <div className="slot-preview">
                {isCamHere ? (
                  <>
                    <video ref={videoRef} muted playsInline />
                    {countdown > 0 && <div className="countdown-overlay">{countdown}</div>}
                  </>
                ) : displayImg ? (
                  <img src={displayImg} alt={`${slot.title} preview`} />
                ) : (
                  <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-muted)', padding: '1rem', textAlign: 'center' }}>
                    Add photo via Camera or Upload
                  </span>
                )}
              </div>

              {isCamHere ? (
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    id={`snap-${slot.key}-btn`}
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    onClick={() => triggerCapture(slot.key)}
                  >
                    <Camera size={15} /> {timerSec > 0 ? `Take Photo (${timerSec}s)` : 'Take Photo'}
                  </button>
                  <button type="button" className="btn btn-secondary btn-icon" onClick={stopCam}>
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    id={`open-cam-${slot.key}`}
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() => openSlotCamera(slot.key)}
                  >
                    <Camera size={15} /> Camera
                  </button>
                  <label
                    htmlFor={`file-posture-${slot.key}`}
                    className="btn btn-secondary"
                    style={{ flex: 1, cursor: 'pointer' }}
                  >
                    <Upload size={15} /> Upload
                  </label>
                  <input
                    id={`native-cam-posture-${slot.key}`}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: 'none' }}
                    onChange={(e) => handleFilePicked(slot.key, e.target.files?.[0])}
                  />
                  <input
                    id={`file-posture-${slot.key}`}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => handleFilePicked(slot.key, e.target.files?.[0])}
                  />
                  {files[slot.key] && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-icon"
                      title="Remove photo"
                      onClick={() => clearSlot(slot.key)}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1.5rem' }}>
        <button
          id="run-posture-scan-btn"
          type="button"
          className="btn btn-primary"
          style={{ padding: '0.84rem 2.2rem', fontSize: '1rem' }}
          disabled={loading || !files.front || !files.side}
          onClick={handleRunPostureCheck}
        >
          {loading ? 'Checking Your Posture...' : 'Check My Posture'}
        </button>
      </div>

      {loading && (
        <AnalysisProgress
          title="Checking your posture"
          steps={['Finding your body in each photo', 'Measuring your alignment', 'Comparing both sides', 'Writing your tips']}
          stepMs={2000}
        />
      )}

      {error && (
        <div className="error-banner" style={{ marginBottom: '0.9rem' }}>
          {error}
        </div>
      )}
      {showMobileUnlockGuide && (
        <div style={{ marginBottom: '1.25rem' }}>
          <MobileCameraUnlockCard />
        </div>
      )}

      {/* 3D Posture Mirroring & Plain-English Stretch Plan */}
      {result && (
        <div className="workspace-split">
          {/* Left: 3D Alignment Model + Simple Findings */}
          <div className="surface-card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '0.95rem',
                flexWrap: 'wrap',
                gap: '0.7rem',
              }}
            >
              <div>
                <h2 style={{ fontSize: '1.3rem', textTransform: 'uppercase' }}>
                  Posture Score: <span className="text-good">{result.posture_score}/100</span>
                </h2>
                <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  {result.grade}
                </span>
              </div>
              {result.record_id && (
                <button
                  id="export-posture-pdf-btn"
                  type="button"
                  className="btn btn-secondary"
                  title="Download clinical postural angles & muscle targets in PDF"
                  onClick={() => downloadPdfReport('posture', result.record_id)}
                >
                  <Download size={15} /> Scientific PDF Report
                </button>
              )}
            </div>

            {/* Interactive 3D Posture Mirroring Stage */}
            <Athlete3DStage
              mode="posture"
              theme={theme}
              postureFindings={result.findings || []}
              compact
            />

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: '0.78rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                color: 'var(--text-muted)',
                marginBottom: '0.6rem',
              }}
            >
              <span>What We Noticed</span>
              <span style={{ fontWeight: 600, textTransform: 'none' }}>
                Clinical degrees saved in Scientific PDF
              </span>
            </div>

            {result.findings.length === 0 ? (
              <div className="cue-banner good" style={{ marginBottom: 0 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                  <CheckCircle2 size={18} /> Your head, shoulders, and hips look nicely balanced!
                </span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                {result.findings.map((f) => (
                  <div
                    key={f.id}
                    style={{
                      backgroundColor: 'var(--well-bg)',
                      boxShadow: 'var(--well-shadow)',
                      borderRadius: 14,
                      padding: '0.9rem 1.05rem',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                      }}
                    >
                      <strong style={{ fontSize: '0.96rem' }}>{f.plain_title || f.title}</strong>
                      <span className={`status-tag ${f.severity === 'mild' ? 'warn' : 'bad'}`}>
                        {f.severity === 'mild' ? 'Slight Tilt' : 'Needs Focus'}
                      </span>
                    </div>
                    <p style={{ margin: '0.35rem 0 0', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                      {f.plain_explanation || f.explanation}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Daily Stretches & Friendly Coach */}
          <div className="surface-card">
            <h2 style={{ fontSize: '1.2rem', textTransform: 'uppercase', marginBottom: '0.85rem' }}>
              Daily Stretches to Fix It
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {result.corrective_exercises.map((ex, i) => (
                <div
                  key={i}
                  style={{
                    backgroundColor: 'var(--well-bg)',
                    boxShadow: 'var(--well-shadow)',
                    borderRadius: 14,
                    padding: '0.95rem 1.05rem',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      gap: '0.5rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ fontSize: '0.96rem' }}>
                      {i + 1}. {ex.name}
                    </strong>
                    <span className="status-tag good">{ex.dosage}</span>
                  </div>
                  <div
                    style={{
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      color: 'var(--brand-primary)',
                      marginTop: '0.22rem',
                    }}
                  >
                    Helps with: {ex.addresses}
                  </div>
                  <p style={{ margin: '0.38rem 0 0', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                    {ex.instructions}
                  </p>
                </div>
              ))}
            </div>

            {result.ai_coaching && (
              <div className="coach-box">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '0.45rem',
                  }}
                >
                  <strong style={{ fontSize: '0.94rem' }}>Personal Posture Coach</strong>
                  <span className="status-tag good">
                    {result.ai_coaching.source === 'gemini' ? 'Gemini Coach' : 'Smart Coach'}
                  </span>
                </div>
                <div className="coach-text">{result.ai_coaching.text}</div>

                {answers.map((item, idx) => (
                  <div
                    key={idx}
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

                <form onSubmit={handleAskPostureCoach} className="coach-ask-row">
                  <input
                    id="ask-posture-coach-input"
                    className="input-field"
                    type="text"
                    placeholder="Ask about desk habits, stretches, or workouts..."
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                  />
                  <button
                    id="ask-posture-coach-btn"
                    type="submit"
                    className="btn btn-primary btn-icon"
                    disabled={asking}
                  >
                    <Send size={16} />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
