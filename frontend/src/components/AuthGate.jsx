import React, { useState } from 'react';
import { Activity, CheckCircle2, Moon, Sun, Zap } from 'lucide-react';
import { apiRequest, setStoredToken } from '../api';
import ExerciseDemoStage from './ExerciseDemoStage';

const PREVIEW_LIFTS = [
  { id: 'squat', label: 'Squat' },
  { id: 'pushup', label: 'Push-Up' },
  { id: 'deadlift', label: 'Deadlift' },
  { id: 'lunge', label: 'Lunge' },
  { id: 'bicep_curl', label: 'Curl' },
  { id: 'shoulder_press', label: 'Press' },
];

export default function AuthGate({ onAuthenticated, theme, onToggleTheme }) {
  const [mode, setMode] = useState('login');
  const [previewLift, setPreviewLift] = useState('squat');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fitnessGoal, setFitnessGoal] = useState('Clean Workout Form');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? { full_name: fullName, email, password, fitness_goal: fitnessGoal }
          : { email, password };
      const data = await apiRequest(endpoint, { method: 'POST', body: payload });
      setStoredToken(data.access_token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleQuickDemo() {
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/api/auth/demo', { method: 'POST' });
      setStoredToken(data.access_token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-wrapper">
      <div className="auth-split">
        {/* Left: 3D Tactile Showcase with Real Human Exercise Demos */}
        <div className="auth-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div className="brand">
                <div className="brand-mark">
                  <Activity size={21} />
                </div>
                <div>
                  <div className="brand-title">FormCheck 3D</div>
                  <span className="brand-sub">Personal Workout &amp; Posture Coach</span>
                </div>
              </div>
              <button
                id="auth-theme-toggle"
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={onToggleTheme}
                title="Switch Dark / Light Theme"
              >
                {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </button>
            </div>

            <h1 style={{ fontSize: '1.62rem', textTransform: 'uppercase', lineHeight: 1.2, marginBottom: '0.45rem' }}>
              Fix Your Reps in Plain English.
            </h1>
            <p style={{ margin: '0 0 1rem', fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
              Watch real form demos below, record or upload your set, and get clear tips anyone can follow — plus full scientific PDF reports when you want the numbers.
            </p>

            <ExerciseDemoStage mode="exercise" exerciseId={previewLift} compact />

            <div className="preview-lift-grid" role="group" aria-label="Preview exercise">
              {PREVIEW_LIFTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`mode-btn ${previewLift === item.id ? 'active' : ''}`}
                  onClick={() => setPreviewLift(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <ul className="checkpoint-list" style={{ marginTop: '1rem' }}>
            <li>
              <CheckCircle2 size={16} style={{ color: 'var(--good-color)', flexShrink: 0 }} />
              <span>6 gym exercises + 3-photo body posture check</span>
            </li>
            <li>
              <CheckCircle2 size={16} style={{ color: 'var(--good-color)', flexShrink: 0 }} />
              <span>Simple coaching on screen · Scientific angles in PDF</span>
            </li>
          </ul>
        </div>

        {/* Right: Tactile 3D Sign-In / Instant Start Console */}
        <div className="auth-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div style={{ marginBottom: '1.15rem' }}>
              <h2 style={{ fontSize: '1.38rem', textTransform: 'uppercase', marginBottom: '0.25rem' }}>
                {mode === 'register' ? 'Create Your Profile' : 'Start Training'}
              </h2>
              <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                Jump straight in with 1 click, or sign in to keep your workout history and PDF reports synced.
              </p>
            </div>

            <button
              id="quick-demo-login-btn"
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', padding: '0.88rem 1.2rem', fontSize: '0.98rem' }}
              disabled={loading}
              onClick={handleQuickDemo}
            >
              <Zap size={18} /> Start Instant Workout (1-Click)
            </button>

            <div
              style={{
                margin: '1.15rem 0 0.95rem',
                textAlign: 'center',
                fontSize: '0.78rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--text-muted)',
              }}
            >
              Or use your personal account
            </div>

          <div className="mode-switch" style={{ width: '100%' }}>
            <button
              id="tab-sign-in"
              type="button"
              className={`mode-btn ${mode === 'login' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setMode('login')}
            >
              Sign In
            </button>
            <button
              id="tab-create-account"
              type="button"
              className={`mode-btn ${mode === 'register' ? 'active' : ''}`}
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => setMode('register')}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="form-stack">
            {mode === 'register' && (
              <div>
                <label className="form-label" htmlFor="athlete-name">
                  Your Name
                </label>
                <input
                  id="athlete-name"
                  className="input-field"
                  type="text"
                  required
                  placeholder="Alex Rivera"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
            )}

            <div>
              <label className="form-label" htmlFor="athlete-email">
                Email
              </label>
              <input
                id="athlete-email"
                className="input-field"
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <label className="form-label" htmlFor="athlete-password">
                Password
              </label>
              <input
                id="athlete-password"
                className="input-field"
                type="password"
                required
                minLength={6}
                placeholder="At least 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {mode === 'register' && (
              <div>
                <label className="form-label" htmlFor="athlete-goal">
                  Main Goal
                </label>
                <select
                  id="athlete-goal"
                  className="input-field"
                  value={fitnessGoal}
                  onChange={(e) => setFitnessGoal(e.target.value)}
                >
                  <option value="Clean Workout Form">Clean Workout Form</option>
                  <option value="Build Strength Safely">Build Strength Safely</option>
                  <option value="Better Daily Posture">Better Daily Posture</option>
                  <option value="Home Fitness & Mobility">Home Fitness &amp; Mobility</option>
                </select>
              </div>
            )}

            <button id="auth-submit-btn" type="submit" className="btn btn-secondary" disabled={loading}>
              {loading ? 'Please wait...' : mode === 'register' ? 'Create My Account' : 'Sign In'}
            </button>
          </form>

          {error && <div className="error-banner">{error}</div>}
          </div>

          <div className="auth-pillars">
            <div className="auth-pillar">
              <strong>6 Lifts</strong>
              <span>Strict Rep Grading</span>
            </div>
            <div className="auth-pillar">
              <strong>Real Video</strong>
              <span>0.5x Slow-Mo Demos</span>
            </div>
            <div className="auth-pillar">
              <strong>PDF Lab</strong>
              <span>Clinical Angles</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
