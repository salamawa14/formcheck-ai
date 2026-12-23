import React from 'react';
import { Download, Dumbbell, ScanLine } from 'lucide-react';
import { downloadPdfReport } from '../api';

export default function HistoryView({ historyData, loading, onRefresh }) {
  const workouts = historyData?.workouts || [];
  const postures = historyData?.posture_scans || [];

  const totalRepsAllTime = workouts.reduce((sum, w) => sum + (w.total_reps || 0), 0);
  const avgFormScore = workouts.length
    ? Math.round(workouts.reduce((s, w) => s + (w.form_score || 0), 0) / workouts.length)
    : null;

  return (
    <div>
      <div className="section-header">
        <div>
          <h1>Workout &amp; Posture Log</h1>
          <p className="section-sub">
            Every set and posture check you finish is saved here with 1-click Scientific PDF reports.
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

      <div className="workspace-split">
        {/* Saved Exercise Sets */}
        <div className="surface-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', marginBottom: '0.95rem' }}>
            <Dumbbell size={19} style={{ color: 'var(--brand-primary)' }} />
            <h2 style={{ fontSize: '1.16rem', textTransform: 'uppercase' }}>Workout Sets</h2>
          </div>

          {workouts.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              No workout sets saved yet. Record or upload a set in the Workout Coach tab.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {workouts.map((w) => (
                <div
                  key={w.id}
                  style={{
                    backgroundColor: 'var(--well-bg)',
                    boxShadow: 'var(--well-shadow)',
                    borderRadius: 14,
                    padding: '0.9rem 1.05rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <strong>{w.exercise_name}</strong>
                      <span className={`status-tag ${w.form_score >= 78 ? 'good' : w.form_score >= 55 ? 'warn' : 'bad'}`}>
                        {w.form_score}% Form
                      </span>
                    </div>
                    <div style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', marginTop: '0.22rem' }}>
                      {w.correct_reps} Good / {w.incorrect_reps} Fix · {new Date(w.created_at).toLocaleString()}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    title="Download Scientific PDF Report"
                    onClick={() => downloadPdfReport('workout', w.id)}
                  >
                    <Download size={15} /> Scientific PDF
                  </button>
                </div>
              ))}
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
              {postures.map((p) => (
                <div
                  key={p.id}
                  style={{
                    backgroundColor: 'var(--well-bg)',
                    boxShadow: 'var(--well-shadow)',
                    borderRadius: 14,
                    padding: '0.9rem 1.05rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <strong>Posture Score: {p.posture_score}/100</strong>
                      <span className={`status-tag ${p.posture_score >= 80 ? 'good' : 'warn'}`}>
                        {p.grade}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', marginTop: '0.22rem' }}>
                      {new Date(p.created_at).toLocaleString()}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    title="Download Scientific PDF Report"
                    onClick={() => downloadPdfReport('posture', p.id)}
                  >
                    <Download size={15} /> Scientific PDF
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
