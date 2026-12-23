const RAW_BASE = import.meta.env.VITE_API_BASE_URL || '';
export const API_BASE = RAW_BASE.replace(/\/$/, '');

export function mediaUrl(path) {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:')) {
    return path;
  }
  return `${API_BASE}${path.startsWith('/') ? '' : '/'}${path}`;
}

export function buildWebSocketUrl(path) {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE && (API_BASE.startsWith('http://') || API_BASE.startsWith('https://'))) {
    const wsBase = API_BASE.replace(/^http/, 'ws');
    return `${wsBase}${normalized}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${normalized}`;
}

export function getStoredToken() {
  return localStorage.getItem('formcheck_token') || '';
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem('formcheck_token', token);
  } else {
    localStorage.removeItem('formcheck_token');
  }
}

export function getStoredGeminiKey() {
  return localStorage.getItem('formcheck_gemini_key') || '';
}

export function setStoredGeminiKey(key) {
  if (key && key.trim()) {
    localStorage.setItem('formcheck_gemini_key', key.trim());
  } else {
    localStorage.removeItem('formcheck_gemini_key');
  }
}

export async function apiRequest(path, { method = 'GET', body = null, isForm = false } = {}) {
  const headers = {};
  const token = getStoredToken();
  const geminiKey = getStoredGeminiKey();

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (geminiKey) {
    headers['X-Gemini-Key'] = geminiKey;
  }
  if (body && !isForm) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });

  if (!response.ok) {
    let errText = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (data.detail) {
        errText = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(errText);
  }

  return response.json();
}

export async function downloadPdfReport(recordType, recordId) {
  const token = getStoredToken();
  const response = await fetch(`${API_BASE}/api/reports/${recordType}/${recordId}/pdf`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    throw new Error('Failed to generate PDF report');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `FormCheck_${recordType}_report_${recordId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
