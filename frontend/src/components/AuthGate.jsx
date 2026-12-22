import React, { useState } from 'react';
import { Activity, Sun, Moon, Zap } from 'lucide-react';
import { apiRequest, setStoredToken } from '../api';

export default function AuthGate({ onAuthenticated, theme, onToggleTheme }) {
  const [mode, setMode] = useState('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fitnessGoal, setFitnessGoal] = useState('Strength & Clean Form');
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
      <div className="auth-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="brand">
            <div className="brand-mark">
              <Activity size={20} />
            </div>
            <div>
              <div className="brand-title">FormCheck AI</div>
              <span className="brand-sub">RTMPose Biomechanics &amp; Form Coach</span>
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

        <div style={{ marginTop: '1.35rem' }}>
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
        </div>

        <form onSubmit={handleSubmit} className="form-stack">
          {mode === 'register' && (
            <div>
              <label className="form-label" htmlFor="athlete-name">
                Athlete Name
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
              Email Address
            </label>
            <input
              id="athlete-email"
              className="input-field"
              type="email"
              required
              placeholder="athlete@example.com"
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
              placeholder="Minimum 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {mode === 'register' && (
            <div>
              <label className="form-label" htmlFor="athlete-goal">
                Primary Training Focus
              </label>
              <select
                id="athlete-goal"
                className="input-field"
                value={fitnessGoal}
                onChange={(e) => setFitnessGoal(e.target.value)}
              >
                <option value="Strength & Clean Form">Strength &amp; Clean Form</option>
                <option value="Hypertrophy & Range of Motion">Hypertrophy &amp; Range of Motion</option>
                <option value="Injury Prevention & Mobility">Injury Prevention &amp; Mobility</option>
                <option value="Athletic Conditioning">Athletic Conditioning</option>
              </select>
            </div>
          )}

          <button id="auth-submit-btn" type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Authenticating...' : mode === 'register' ? 'Create Athlete Account' : 'Sign In'}
          </button>
        </form>

        <div style={{ margin: '1rem 0 0.75rem', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
          or test immediately with saved local history
        </div>

        <button
          id="quick-demo-login-btn"
          type="button"
          className="btn btn-secondary"
          style={{ width: '100%' }}
          disabled={loading}
          onClick={handleQuickDemo}
        >
          <Zap size={16} /> Instant Demo Athlete Access
        </button>

        {error && <div className="error-banner">{error}</div>}
      </div>
    </div>
  );
}
