import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Dumbbell,
  Eye,
  ScanLine,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequest, downloadPdfReport, mediaUrl } from '../api';

function FormTrendChart({ workouts }) {
  const points = useMemo(() => {
    // Oldest -> newest (last 12 sets)
    const ordered = [...workouts].slice(0, 12).reverse();
    return ordered.map((w, idx) => ({
      id: w.id,
      idx,
      score: Math.max(0, Math.min(100, Number(w.form_score) || 0)),
      label: w.exercise_name,
      date: new Date(w.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    }));
  }, [workouts]);

  if (points.length < 2) return null;

  const W = 640;
  const H = 170;
  const padX = 34;
  const padY = 22;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;

  const coords = points.map((pt, i) => {
    const x = padX + (innerW * i) / Math.max(points.length - 1, 1);
    const y = padY + innerH * (1 - pt.score / 100);
    return { ...pt, x, y };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(H - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(H - padY).toFixed(1)} Z`;

  const latest = points[points.length - 1].score;
  const first = points[0].score;
  const delta = latest - first;

  return (
    <div className="surface-card progress-chart-card">
      <div className="progress-chart-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
          <TrendingUp size={19} style={{ color: 'var(--brand-primary)' }} />
          <div>
            <h2 style={{ fontSize: '1.08rem', textTransform: 'uppercase' }}>Form Score Trend</h2>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Last {points.length} saved workout sets
            </span>
          </div>
        </div>
        <span className={`status-tag ${delta >= 0 ? 'good' : 'warn'}`}>
          {delta >= 0 ? `+${delta}%` : `${delta}%`} vs start
        </span>
      </div>

      <div className="progress-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="progress-chart-svg" role="img" aria-label="Form score progress chart">
          <defs>
            <linearGradient id="fcTrendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--brand-primary)" stopOpacity="0.34" />
              <stop offset="100%" stopColor="var(--brand-primary)" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {[0, 50, 100].map((val) => {
            const y = padY + innerH * (1 - val / 100);
            return (
              <g key={val}>
                <line
                  x1={padX}
                  y1={y}
                  x2={W - padX}
                  y2={y}
                  stroke="var(--module-border)"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <text x={6} y={y + 4} fontSize="10" fill="var(--text-muted)" fontWeight="700">
                  {val}%
                </text>
              </g>
            );
          })}

          <path d={areaPath} fill="url(#fcTrendFill)" />
          <path d={linePath} fill="none" stroke="var(--brand-primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

          {coords.map((c) => (
            <g key={c.id}>
              <circle cx={c.x} cy={c.y} r="5" fill="var(--module-bg)" stroke="var(--brand-primary)" strokeWidth="2.8" />
              <title>{`${c.label} (${c.date}): ${c.score}%`}</title>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export default function HistoryView({ historyData, loading, onRefresh }) {
  const [deletingKey, setDeletingKey] = useState('');
  const [selectedSession, setSelectedSession] = useState(null); // { type: 'workout'|'posture', item }
  const [actionError, setActionError] = useState('');

  const workouts = historyData?.workouts || [];
  const postures = historyData?.posture_scans || [];

  const totalRepsAllTime = workouts.reduce((sum, w) => sum + (w.total_reps || 0), 0);
  const avgFormScore = workouts.length
    ? Math.round(workouts.reduce((s, w) => s + (w.form_score || 0), 0) / workouts.length)
    : null;

  async function handleDelete(type, id) {
    const key = `${type}-${id}`;
    setDeletingKey(key);
    setActionError('');
    try {
      await apiRequest(`/api/history/${type}/${id}`, { method: 'DELETE' });
      if (selectedSession && selectedSession.type === type && selectedSession.item.id === id) {
        setSelectedSession(null);
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setActionError(err.message || 'Could not delete saved session.');
    } finally {
      setDeletingKey('');
    }
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <h1>Workout &amp; Posture Log</h1>
          <p className="section-sub">
            Review past sessions, track your progress curve, clean up old test runs, or download Scientific PDF reports.
          </p>
        </div>
        <button
          id="refresh-history-btn"
          type="button"
          className="btn btn-secondary"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh Log'}
        </button>
      </div>

      {actionError && (
        <div className="error-banner" style={{ marginBottom: '1rem' }}>
          {actionError}
        </div>
      )}

      <div className="kpi-row" style={{ marginBottom: '1.4rem' }}>
        <div className="kpi-tile">
          <div className="kpi-label">Saved Sets</div>
          <div className="kpi-value">{workouts.length}</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Total Reps Checked</div>
          <div className="kpi-value text-good">{totalRepsAllTime}</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Average Form Score</div>
          <div className="kpi-value">{avgFormScore != null ? `${avgFormScore}%` : '—'}</div>
        </div>
      </div>

      <FormTrendChart workouts={workouts} />

      <div className="workspace-split">
        {/* Saved Exercise Sets */}
        <div className="surface-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginBottom: '0.95rem' }}>
            <Dumbbell size={19} style={{ color: 'var(--brand-primary)' }} />
            <h2 style={{ fontSize: '1.16rem', textTransform: 'uppercase' }}>Workout Sets ({workouts.length})</h2>
          </div>

          {workouts.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              No workout sets saved yet. Record or upload a set in the Workout Coach tab.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {workouts.map((w) => {
                const delKey = `workout-${w.id}`;
                return (
                  <div key={w.id} className="history-item">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong>{w.exercise_name}</strong>
                        <span className={`status-tag ${w.form_score >= 78 ? 'good' : w.form_score >= 55 ? 'warn' : 'bad'}`}>
                          {w.form_score}% Form
                        </span>
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.22rem' }}>
                        {w.correct_reps} Good / {w.incorrect_reps} Fix · {new Date(w.created_at).toLocaleString()}
                      </div>
                    </div>

                    <div className="history-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '0.48rem 0.78rem', fontSize: '0.8rem' }}
                        onClick={() => setSelectedSession({ type: 'workout', item: w })}
                        title="View rep feedback & coach notes"
                      >
                        <Eye size={14} /> Details
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '0.48rem 0.78rem', fontSize: '0.8rem' }}
                        title="Download Scientific PDF Report"
                        onClick={() => downloadPdfReport('workout', w.id)}
                      >
                        <Download size={14} /> PDF
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-icon btn-danger-ghost"
                        title="Delete workout set"
                        aria-label={`Delete ${w.exercise_name} session`}
                        disabled={deletingKey === delKey}
                        onClick={() => handleDelete('workout', w.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Saved Posture Scans */}
        <div className="surface-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginBottom: '0.95rem' }}>
            <ScanLine size={19} style={{ color: 'var(--brand-primary)' }} />
            <h2 style={{ fontSize: '1.16rem', textTransform: 'uppercase' }}>Posture Checks ({postures.length})</h2>
          </div>

          {postures.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              No posture checks saved yet. Take Front + Side photos in the Posture Check tab.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {postures.map((p) => {
                const delKey = `posture-${p.id}`;
                return (
                  <div key={p.id} className="history-item">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <strong>Posture Score: {p.posture_score}/100</strong>
                        <span className={`status-tag ${p.posture_score >= 80 ? 'good' : 'warn'}`}>
                          {p.grade}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.22rem' }}>
                        {new Date(p.created_at).toLocaleString()}
                      </div>
                    </div>

                    <div className="history-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '0.48rem 0.78rem', fontSize: '0.8rem' }}
                        onClick={() => setSelectedSession({ type: 'posture', item: p })}
                        title="View posture findings & stretches"
                      >
                        <Eye size={14} /> Details
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '0.48rem 0.78rem', fontSize: '0.8rem' }}
                        title="Download Scientific PDF Report"
                        onClick={() => downloadPdfReport('posture', p.id)}
                      >
                        <Download size={14} /> PDF
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-icon btn-danger-ghost"
                        title="Delete posture check"
                        aria-label="Delete posture check"
                        disabled={deletingKey === delKey}
                        onClick={() => handleDelete('posture', p.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Saved Session Detail Drawer / Modal */}
      {selectedSession && (
        <div className="modal-backdrop" onClick={() => setSelectedSession(null)}>
          <div className="modal-card detail-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '0.85rem' }}>
              <div>
                <h3 style={{ fontSize: '1.18rem', textTransform: 'uppercase' }}>
                  {selectedSession.type === 'workout'
                    ? selectedSession.item.exercise_name
                    : `Posture Check (${selectedSession.item.posture_score}/100)`}
                </h3>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                  {new Date(selectedSession.item.created_at).toLocaleString()}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={() => setSelectedSession(null)}
                aria-label="Close session details"
              >
                <X size={16} />
              </button>
            </div>

            {selectedSession.type === 'workout' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div className="kpi-row" style={{ marginBottom: 0 }}>
                  <div className="kpi-tile">
                    <div className="kpi-label">Good Reps</div>
                    <div className="kpi-value text-good">{selectedSession.item.correct_reps}</div>
                  </div>
                  <div className="kpi-tile">
                    <div className="kpi-label">Needs Fix</div>
                    <div className="kpi-value text-bad">{selectedSession.item.incorrect_reps}</div>
                  </div>
                  <div className="kpi-tile">
                    <div className="kpi-label">Form Score</div>
                    <div className="kpi-value">{selectedSession.item.form_score}%</div>
                  </div>
                </div>

                {selectedSession.item.details?.annotated_video_url && (
                  <div className="media-stage" style={{ marginTop: 0, minHeight: 180 }}>
                    <video
                      src={mediaUrl(selectedSession.item.details.annotated_video_url)}
                      controls
                      playsInline
                    />
                  </div>
                )}

                {selectedSession.item.details?.reps?.length > 0 && (
                  <div>
                    <div className="kpi-label" style={{ marginBottom: '0.4rem' }}>Rep Breakdown</div>
                    <div className="rep-feed" style={{ maxHeight: 200 }}>
                      {selectedSession.item.details.reps.map((r) => (
                        <div key={r.rep_number} className="rep-item">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            <span className="sport-num" style={{ fontWeight: 700 }}>#{r.rep_number}</span>
                            <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                              {r.plain_feedback || (r.plain_issues && r.plain_issues[0]) || (r.correct ? 'Clean controlled rep!' : 'Focus on full range & posture')}
                            </span>
                          </div>
                          <span className={`status-tag ${r.correct ? 'good' : (r.rep_score ?? 0) >= 62 ? 'warn' : 'bad'}`}>
                            {r.correct ? `Good · ${r.rep_score ?? 100}%` : `Fix · ${r.rep_score ?? 0}%`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedSession.item.details?.ai_coaching?.text && (
                  <div className="coach-box" style={{ marginTop: 0 }}>
                    <strong style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.9rem' }}>
                      Personal Trainer Notes
                    </strong>
                    <div className="coach-text">{selectedSession.item.details.ai_coaching.text}</div>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                {selectedSession.item.details?.views && (
                  <div className="detail-photo-grid">
                    {['front', 'side', 'back'].map((vk) => {
                      const v = selectedSession.item.details.views[vk];
                      if (!v?.annotated_url) return null;
                      return (
                        <div key={vk} className="detail-photo-tile">
                          <span className="kpi-label">{vk}</span>
                          <img src={mediaUrl(v.annotated_url)} alt={`${vk} posture`} />
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedSession.item.details?.findings?.length === 0 ? (
                  <div className="cue-banner good" style={{ marginBottom: 0 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                      <CheckCircle2 size={17} /> Balanced alignment across head, shoulders, and hips!
                    </span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <div className="kpi-label">What We Noticed</div>
                    {(selectedSession.item.details?.findings || []).map((f) => (
                      <div key={f.id} className="rep-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.25rem' }}>
                        <strong>{f.plain_title || f.title}</strong>
                        <span style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                          {f.plain_explanation || f.explanation}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedSession.item.details?.corrective_exercises?.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <div className="kpi-label">Daily Stretches to Fix It</div>
                    {selectedSession.item.details.corrective_exercises.map((ex, i) => (
                      <div key={i} className="rep-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.2rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                          <strong>{i + 1}. {ex.name}</strong>
                          <span className="status-tag good">{ex.dosage}</span>
                        </div>
                        <span style={{ fontSize: '0.83rem', color: 'var(--text-secondary)' }}>{ex.instructions}</span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedSession.item.details?.ai_coaching?.text && (
                  <div className="coach-box" style={{ marginTop: 0 }}>
                    <strong style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.9rem' }}>
                      Posture Coach Notes
                    </strong>
                    <div className="coach-text">{selectedSession.item.details.ai_coaching.text}</div>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', marginTop: '1.1rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => downloadPdfReport(selectedSession.type, selectedSession.item.id)}
              >
                <Download size={15} /> Download Scientific PDF
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setSelectedSession(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
