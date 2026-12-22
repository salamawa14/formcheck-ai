import React, { useState } from 'react';
import { Camera, Check, Copy, ShieldCheck } from 'lucide-react';

export default function MobileCameraUnlockCard({ onUseNativeCamera }) {
  const [copiedItem, setCopiedItem] = useState('');

  const host = typeof window !== 'undefined' ? window.location.hostname : '192.168.31.13';
  const httpOrigin = `http://${host}:3000`;
  const httpsOrigin = `https://${host}:3443`;
  const chromeFlagUrl = 'chrome://flags/#unsafely-treat-insecure-origin-as-secure';

  async function copyText(label, value) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const ta = document.createElement('textarea');
        ta.value = value;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setCopiedItem(label);
      setTimeout(() => setCopiedItem(''), 2200);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      style={{
        marginTop: '0.9rem',
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-strong)',
        borderRadius: 13,
        padding: '1rem 1.1rem',
        fontSize: '0.86rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem' }}>
        <ShieldCheck size={18} style={{ color: 'var(--accent-amber)', flexShrink: 0 }} />
        <strong style={{ fontSize: '0.94rem' }}>Unlock Live Camera on Phone Browser (One-Time Setup)</strong>
      </div>

      <p style={{ margin: '0 0 0.75rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        Mobile browsers block live WebRTC camera streaming on local Wi-Fi IPs until you trust the local address once:
      </p>

      <div
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 10,
          padding: '0.75rem 0.85rem',
          marginBottom: '0.65rem',
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--accent-primary)' }}>
          Option 1 — Android Chrome (Fastest · 15 Seconds · Zero Lag)
        </div>
        <ol style={{ margin: 0, paddingLeft: '1.15rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          <li>
            Copy and open <code>{chromeFlagUrl}</code> in a new Chrome tab.
          </li>
          <li>
            Paste <code>{httpOrigin}</code> in the box, switch to <strong>Enabled</strong>, and tap <strong>Relaunch</strong>.
          </li>
          <li>
            Open <a href={httpOrigin} style={{ color: 'var(--accent-primary)', fontWeight: 600 }}>{httpOrigin}</a> and tap <strong>Allow</strong> when Chrome asks for Camera!
          </li>
        </ol>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.79rem', padding: '0.42rem 0.75rem' }}
            onClick={() => copyText('flag', chromeFlagUrl)}
          >
            {copiedItem === 'flag' ? <Check size={14} /> : <Copy size={14} />}
            {copiedItem === 'flag' ? 'Copied Flag URL' : '1. Copy Chrome Flag URL'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.79rem', padding: '0.42rem 0.75rem' }}
            onClick={() => copyText('origin', httpOrigin)}
          >
            {copiedItem === 'origin' ? <Check size={14} /> : <Copy size={14} />}
            {copiedItem === 'origin' ? 'Copied Address' : `2. Copy ${httpOrigin}`}
          </button>
        </div>
      </div>

      <div
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 10,
          padding: '0.75rem 0.85rem',
          marginBottom: onUseNativeCamera ? '0.75rem' : 0,
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '0.3rem' }}>
          Option 2 — Trust Local CA Certificate (Android &amp; iPhone HTTPS)
        </div>
        <p style={{ margin: '0 0 0.5rem', color: 'var(--text-secondary)' }}>
          Also check browser address-bar lock icon &rarr; <strong>Permissions &rarr; Camera &rarr; Allow</strong> (and Phone Settings &rarr; Apps &rarr; Chrome &rarr; Permissions &rarr; Camera), or install our local CA certificate for{' '}
          <a href={httpsOrigin} style={{ color: 'var(--accent-primary)' }}>{httpsOrigin}</a>:
        </p>
        <a
          href="/formcheck-ca.crt"
          className="btn btn-secondary"
          style={{ fontSize: '0.79rem', padding: '0.42rem 0.8rem', textDecoration: 'none' }}
        >
          Download formcheck-ca.crt
        </a>
      </div>

      {onUseNativeCamera && (
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%' }}
          onClick={onUseNativeCamera}
        >
          <Camera size={16} /> Or Record Immediately with Native Phone Camera App
        </button>
      )}
    </div>
  );
}
