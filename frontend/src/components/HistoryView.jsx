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
          <h1>Training &amp; Alignment History</h1>
          <p className="section-sub">
            Saved sets and posture scans tied to your athlete profile, with 1-click PDF reports.
          </p>
        </div>
        <button id="refresh-history-btn" type="button" className="btn btn-secondary" onClick={onRefresh} disabled={loading}>
          {loading ? 'Refreshing...' : 'Refresh Log'}
        </button>
      </div>

      <div className="kpi-row" style={{ marginBottom: '1.35rem' }}>
        <div className="kpi-tile">
          <div className="kpi-label">Logged Exercise Sets</div>
          <div className="kpi-value">{workouts.length}</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Total Analyzed Reps</div>
          <div className="kpi-value text-good">{totalRepsAllTime}</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Average Form Score</div>
          <div className="kpi-value">{avgFormScore != null ? `${avgFormScore}%` : '—'}</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Posture Scans</div>
          <div className="kpi-value">{postures.length}</div>
        </div>
      </div>

      <div className="workspace-split">
        {/* Saved Exercise Sets */}
        <div className="surface-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.9rem' }}>
            <Dumbbell size={18} style={{ color: 'var(--accent-primary)' }} />
            <h2 style={{ fontSize: '1.15rem' }}>Exercise Form Sessions</h2>
          </div>

          {workouts.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              No workout sets logged yet. Run a Video Upload or Live Camera set in the Exercise Analyzer tab.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {workouts.map((w) => (
                <div
                  key={w.id}
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 12,
                    padding: '0.9rem 1rem',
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
                      <span className="status-tag good">{w.form_score}% Form</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                      {w.correct_reps} Clean / {w.incorrect_reps} Fix · Mode: {w.source_mode.toUpperCase()} ·{' '}
                      {new Date(w.created_at).toLocaleString()}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => downloadPdfReport('workout', w.id)}
                  >
                    <Download size={15} /> PDF
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Saved Posture Scans */}
        <div className="surface-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.9rem' }}>
            <ScanLine size={18} style={{ color: 'var(--accent-primary)' }} />
            <h2 style={{ fontSize: '1.15rem' }}>Posture Check History</h2>
          </div>

          {postures.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              No posture scans recorded yet. Run a Front + Side check in the Posture Check tab.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              {postures.map((p) => (
                <div
                  key={p.id}
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 12,
                    padding: '0.9rem 1rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <strong>Alignment Score: {p.posture_score}/100</strong>
                      <span className={`status-tag ${p.posture_score >= 80 ? 'good' : 'warn'}`}>
                        {p.grade}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                      {new Date(p.created_at).toLocaleString()}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => downloadPdfReport('posture', p.id)}
                  >
                    <Download size={15} /> PDF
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
