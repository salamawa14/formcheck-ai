import React, { useEffect, useState } from 'react';
import {
  Activity,
  Dumbbell,
  History,
  KeyRound,
  LogOut,
  Moon,
  ScanLine,
  Sun,
  X,
} from 'lucide-react';
import {
  apiRequest,
  getStoredGeminiKey,
  getStoredToken,
  setStoredGeminiKey,
  setStoredToken,
} from './api';
import AuthGate from './components/AuthGate';
import ExerciseAnalyzerView from './components/ExerciseAnalyzerView';
import HistoryView from './components/HistoryView';
import PostureCheckView from './components/PostureCheckView';

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('formcheck_theme') || 'dark');
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState('exercise'); // exercise | posture | history

  const [exercises, setExercises] = useState([]);
  const [historyData, setHistoryData] = useState({ workouts: [], posture_scans: [] });
  const [historyLoading, setHistoryLoading] = useState(false);

  // Server-synced Gemini API Key state
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [geminiDraft, setGeminiDraft] = useState('');
  const [serverGeminiActive, setServerGeminiActive] = useState(false);
  const [serverMaskedKey, setServerMaskedKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('formcheck_theme', theme);
  }, [theme]);

  useEffect(() => {
    bootstrapSession();
  }, []);

  async function syncGeminiStatus(canMigrateBrowserKey = false) {
    try {
      const health = await apiRequest('/api/health');
      const localBrowserKey = getStoredGeminiKey();

      // Auto-migrate any key previously saved in laptop localStorage to the shared server DB
      if (canMigrateBrowserKey && localBrowserKey && health.gemini_source !== 'server_db') {
        const saved = await apiRequest('/api/settings/gemini', {
          method: 'POST',
          body: { api_key: localBrowserKey },
        });
        setStoredGeminiKey('');
        setServerGeminiActive(Boolean(saved.configured));
        setServerMaskedKey(saved.masked_key || '');
        return;
      }

      setServerGeminiActive(Boolean(health.gemini_configured));
      setServerMaskedKey(health.gemini_masked_key || '');
    } catch {
      // ignore
    }
  }

  async function bootstrapSession() {
    setBooting(true);
    try {
      const [health, exData] = await Promise.all([
        apiRequest('/api/health'),
        apiRequest('/api/exercises'),
      ]);
      setServerGeminiActive(Boolean(health.gemini_configured));
      setServerMaskedKey(health.gemini_masked_key || '');
      setExercises(exData.exercises || []);

      if (getStoredToken()) {
        const me = await apiRequest('/api/auth/me');
        setUser(me.user);
        await Promise.all([refreshHistory(), syncGeminiStatus(true)]);
      }
    } catch {
      setStoredToken('');
      setUser(null);
    } finally {
      setBooting(false);
    }
  }

  async function refreshHistory() {
    if (!getStoredToken()) return;
    setHistoryLoading(true);
    try {
      const data = await apiRequest('/api/history');
      setHistoryData(data);
    } catch {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  }

  function handleToggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  async function handleAuthenticated(loggedInUser) {
    setUser(loggedInUser);
    await Promise.all([refreshHistory(), syncGeminiStatus(true)]);
  }

  function handleLogout() {
    setStoredToken('');
    setUser(null);
    setHistoryData({ workouts: [], posture_scans: [] });
  }

  async function handleSaveGeminiKey(e) {
    e.preventDefault();
    if (!geminiDraft.trim()) return;
    setSavingKey(true);
    try {
      const saved = await apiRequest('/api/settings/gemini', {
        method: 'POST',
        body: { api_key: geminiDraft.trim() },
      });
      setStoredGeminiKey('');
      setGeminiDraft('');
      setServerGeminiActive(Boolean(saved.configured));
      setServerMaskedKey(saved.masked_key || '');
      setShowKeyModal(false);
    } catch {
      // Fallback to browser storage if offline
      setStoredGeminiKey(geminiDraft.trim());
      setShowKeyModal(false);
    } finally {
      setSavingKey(false);
    }
  }

  async function handleClearGeminiKey() {
    setSavingKey(true);
    try {
      const cleared = await apiRequest('/api/settings/gemini', {
        method: 'POST',
        body: { api_key: '' },
      });
      setStoredGeminiKey('');
      setGeminiDraft('');
      setServerGeminiActive(Boolean(cleared.configured));
      setServerMaskedKey(cleared.masked_key || '');
      setShowKeyModal(false);
    } catch {
      setStoredGeminiKey('');
      setShowKeyModal(false);
    } finally {
      setSavingKey(false);
    }
  }

  if (booting) {
    return (
      <div className="auth-wrapper">
        <div style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Loading FormCheck AI Engine...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthenticated={handleAuthenticated} theme={theme} onToggleTheme={handleToggleTheme} />;
  }

  const geminiConnected = serverGeminiActive || Boolean(getStoredGeminiKey());

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">
              <Activity size={20} />
            </div>
            <div>
              <span className="brand-title">FormCheck AI</span>
              <span className="brand-sub">RTMPose ONNX · {user.full_name}</span>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Primary sections">
            <button
              id="nav-exercise-analyzer"
              type="button"
              className={`nav-tab ${activeTab === 'exercise' ? 'active' : ''}`}
              onClick={() => setActiveTab('exercise')}
            >
              <Dumbbell size={16} /> Exercise Analyzer
            </button>
            <button
              id="nav-posture-check"
              type="button"
              className={`nav-tab ${activeTab === 'posture' ? 'active' : ''}`}
              onClick={() => setActiveTab('posture')}
            >
              <ScanLine size={16} /> Posture Check
            </button>
            <button
              id="nav-history"
              type="button"
              className={`nav-tab ${activeTab === 'history' ? 'active' : ''}`}
              onClick={() => {
                setActiveTab('history');
                refreshHistory();
              }}
            >
              <History size={16} /> History
            </button>
          </nav>

          <div className="topbar-actions">
            <button
              id="gemini-settings-btn"
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowKeyModal(true)}
              title="Configure Shared Gemini API Key"
            >
              <KeyRound size={15} style={{ color: geminiConnected ? 'var(--accent-primary)' : 'var(--accent-amber)' }} />
              <span style={{ fontSize: '0.82rem' }}>{geminiConnected ? 'Gemini Ready' : 'Set Gemini Key'}</span>
            </button>

            <button
              id="theme-toggle-btn"
              type="button"
              className="btn btn-secondary btn-icon"
              onClick={handleToggleTheme}
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            <button
              id="logout-btn"
              type="button"
              className="btn btn-secondary btn-icon"
              onClick={handleLogout}
              title="Sign Out"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {activeTab === 'exercise' && (
          <ExerciseAnalyzerView exercises={exercises} onSessionSaved={refreshHistory} />
        )}
        {activeTab === 'posture' && <PostureCheckView onSessionSaved={refreshHistory} />}
        {activeTab === 'history' && (
          <HistoryView historyData={historyData} loading={historyLoading} onRefresh={refreshHistory} />
        )}
      </main>

      {showKeyModal && (
        <div className="modal-backdrop" onClick={() => setShowKeyModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.8rem' }}>
              <h3 style={{ fontSize: '1.15rem' }}>Shared Gemini Multimodal AI Key</h3>
              <button type="button" className="btn btn-secondary btn-icon" onClick={() => setShowKeyModal(false)}>
                <X size={16} />
              </button>
            </div>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', margin: '0 0 0.85rem' }}>
              Saved directly on your local FormCheck server — set it once on your laptop or phone and it stays active across <strong>all your devices</strong> automatically.
            </p>
            {serverGeminiActive && serverMaskedKey && (
              <div className="cue-banner good" style={{ marginBottom: '0.85rem', padding: '0.6rem 0.85rem', fontSize: '0.83rem' }}>
                <span>Active Key on Server: {serverMaskedKey}</span>
                <span>Synced</span>
              </div>
            )}
            <form onSubmit={handleSaveGeminiKey} className="form-stack" style={{ marginTop: 0 }}>
              <input
                id="gemini-key-input"
                className="input-field"
                type="password"
                placeholder={serverGeminiActive ? 'Paste new key to replace existing key...' : 'AIzaSy...'}
                value={geminiDraft}
                onChange={(e) => setGeminiDraft(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                {serverGeminiActive && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={savingKey}
                    onClick={handleClearGeminiKey}
                  >
                    Remove Key
                  </button>
                )}
                <button
                  id="save-gemini-key-btn"
                  type="submit"
                  className="btn btn-primary"
                  disabled={savingKey || !geminiDraft.trim()}
                >
                  {savingKey ? 'Syncing...' : 'Save Across Devices'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
