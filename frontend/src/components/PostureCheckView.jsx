import React, { useEffect, useRef, useState } from 'react';
import { Camera, Download, Send, Timer, Upload, X } from 'lucide-react';
import { apiRequest, downloadPdfReport, mediaUrl } from '../api';
import { canUseWebRtcCamera, isLikelyMobileDevice, requestCameraStream } from '../camera';
import MobileCameraUnlockCard from './MobileCameraUnlockCard';

const VIEW_SLOTS = [
  {
    key: 'front',
    title: '1. Front View',
    badge: 'Required',
    hint: 'Stand facing the camera naturally, head to ankles visible.',
  },
  {
    key: 'side',
    title: '2. Side View',
    badge: 'Required',
    hint: 'Turn 90° sideways so ear, shoulder, hip, knee, and ankle show clearly.',
  },
  {
    key: 'back',
    title: '3. Back View',
    badge: 'Optional (+Accuracy)',
    hint: 'Optional posterior photo to cross-verify shoulder & pelvic symmetry.',
  },
];

export default function PostureCheckView({ onSessionSaved }) {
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
      setError('In-browser self-timer camera requires HTTPS or Chrome secure-origin flag.');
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
      setError('Both Front View and Side View photos are required.');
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
          <h1>Body Posture Check</h1>
          <p className="section-sub">
            Supporting static alignment check — capture 2 photos (Front + Side) and an optional 3rd Back photo with no phone-tilt restrictions.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <Timer size={16} style={{ color: 'var(--text-muted)' }} />
          <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>Self-Timer:</span>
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

      {/* 3 Photo Slots */}
      <div className="posture-slots">
        {VIEW_SLOTS.map((slot) => {
          const annotatedUrl = result?.views?.[slot.key]?.annotated_url;
          const displayImg = annotatedUrl ? mediaUrl(annotatedUrl) : previews[slot.key];
          const isCamHere = activeCamSlot === slot.key;

          return (
            <div key={slot.key} className="slot-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '0.98rem' }}>{slot.title}</strong>
                <span className={`status-tag ${slot.key === 'back' ? 'warn' : 'good'}`}>{slot.badge}</span>
              </div>
              <span style={{ fontSize: '0.81rem', color: 'var(--text-secondary)' }}>{slot.hint}</span>

              <div className="slot-preview">
                {isCamHere ? (
                  <>
                    <video ref={videoRef} muted playsInline />
                    {countdown > 0 && <div className="countdown-overlay">{countdown}</div>}
                  </>
                ) : displayImg ? (
                  <img src={displayImg} alt={`${slot.title} preview`} />
                ) : (
                  <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)', padding: '1rem', textAlign: 'center' }}>
                    No photo selected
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
                    <Camera size={15} /> {timerSec > 0 ? `Snap (${timerSec}s)` : 'Snap Now'}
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

      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1.4rem' }}>
        <button
          id="run-posture-scan-btn"
          type="button"
          className="btn btn-primary"
          style={{ padding: '0.78rem 2rem', fontSize: '0.98rem' }}
          disabled={loading || !files.front || !files.side}
          onClick={handleRunPostureCheck}
        >
          {loading ? 'Analyzing Multi-View Alignment...' : 'Run RTMPose Posture Assessment'}
        </button>
      </div>

      {error && <div className="error-banner" style={{ marginBottom: '0.8rem' }}>{error}</div>}
      {showMobileUnlockGuide && (
        <div style={{ marginBottom: '1.25rem' }}>
          <MobileCameraUnlockCard />
        </div>
      )}

      {/* Posture Results & Corrective Exercise Plan */}
      {result && (
        <div className="workspace-split">
          <div className="surface-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.7rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem' }}>
                  Posture Score: <span className="text-good">{result.posture_score}/100</span>
                </h2>
                <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>{result.grade}</span>
              </div>
              {result.record_id && (
                <button
                  id="export-posture-pdf-btn"
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => downloadPdfReport('posture', result.record_id)}
                >
                  <Download size={15} /> Export PDF
                </button>
              )}
            </div>

            <div style={{ fontSize: '0.8rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: '0.55rem' }}>
              Detected Imbalances
            </div>

            {result.findings.length === 0 ? (
              <div className="cue-banner good">
                All measured angles sit within balanced athletic thresholds!
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '1rem' }}>
                {result.findings.map((f) => (
                  <div
                    key={f.id}
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 12,
                      padding: '0.85rem 1rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <strong>{f.title}</strong>
                      <span className={`status-tag ${f.severity === 'mild' ? 'warn' : 'bad'}`}>
                        {f.measured} · {f.severity}
                      </span>
                    </div>
                    <p style={{ margin: '0.35rem 0 0', fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                      {f.explanation}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="rep-table-wrap">
              <table className="rep-table">
                <thead>
                  <tr>
                    <th>Measured Landmark Angle</th>
                    <th>Value</th>
                    <th>Target</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {result.metrics.map((m) => (
                    <tr key={m.key}>
                      <td>{m.label}</td>
                      <td className="sport-num">
                        {m.value} {m.unit}
                      </td>
                      <td>{m.normal_range}</td>
                      <td>
                        <span
                          className={`status-tag ${
                            m.severity === 'normal' ? 'good' : m.severity === 'mild' ? 'warn' : 'bad'
                          }`}
                        >
                          {m.severity}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="surface-card">
            <h2 style={{ fontSize: '1.18rem', marginBottom: '0.8rem' }}>Recommended Corrective Exercises</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {result.corrective_exercises.map((ex, i) => (
                <div
                  key={i}
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 12,
                    padding: '0.9rem 1rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong>
                      {i + 1}. {ex.name}
                    </strong>
                    <span className="status-tag good">{ex.dosage}</span>
                  </div>
                  <div style={{ fontSize: '0.77rem', color: 'var(--accent-primary)', marginTop: '0.18rem' }}>
                    Fixes: {ex.addresses}
                  </div>
                  <p style={{ margin: '0.38rem 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    {ex.instructions}
                  </p>
                </div>
              ))}
            </div>

            {result.ai_coaching && (
              <div className="coach-box">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                  <strong style={{ fontSize: '0.92rem' }}>AI Posture &amp; Mobility Coach</strong>
                  <span className="status-tag good">
                    {result.ai_coaching.source === 'gemini' ? 'Gemini Multimodal' : 'RTMPose Specialist'}
                  </span>
                </div>
                <div className="coach-text">{result.ai_coaching.text}</div>

                {answers.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      marginTop: '0.75rem',
                      paddingTop: '0.75rem',
                      borderTop: '1px solid var(--border-subtle)',
                      fontSize: '0.87rem',
                    }}
                  >
                    <div style={{ fontWeight: 600, color: 'var(--accent-primary)', marginBottom: '0.2rem' }}>
                      Q: {item.q}
                    </div>
                    <div className="coach-text">{item.a}</div>
                  </div>
                ))}

                <form onSubmit={handleAskPostureCoach} className="coach-ask-row">
                  <input
                    id="ask-posture-coach-input"
                    className="input-field"
                    type="text"
                    placeholder="Ask how this affects your squat, bench, or daily routine..."
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                  />
                  <button id="ask-posture-coach-btn" type="submit" className="btn btn-primary btn-icon" disabled={asking}>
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
