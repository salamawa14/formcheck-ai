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
        marginTop: '1rem',
        backgroundColor: 'var(--well-bg)',
        boxShadow: 'var(--well-shadow)',
        border: '1px solid var(--module-border)',
        borderRadius: 16,
        padding: '1.05rem 1.15rem',
        fontSize: '0.86rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem' }}>
        <ShieldCheck size={18} style={{ color: 'var(--warn-color)', flexShrink: 0 }} />
        <strong style={{ fontSize: '0.94rem' }}>Enable Live Phone Camera on Wi-Fi (One-Time Step)</strong>
      </div>

      <p style={{ margin: '0 0 0.75rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        Phone browsers block live camera streaming on local Wi-Fi links until you trust this address once:
      </p>

      <div
        style={{
          backgroundColor: 'var(--module-bg)',
          border: '1px solid var(--module-border)',
          borderRadius: 12,
          padding: '0.8rem 0.9rem',
          marginBottom: '0.65rem',
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '0.35rem', color: 'var(--brand-primary)' }}>
          Option 1 — Android Chrome (Fastest · 15 Seconds)
        </div>
        <ol style={{ margin: 0, paddingLeft: '1.15rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          <li>
            Copy and open <code>{chromeFlagUrl}</code> in a new Chrome tab.
          </li>
          <li>
            Paste <code>{httpOrigin}</code> in the box, switch to <strong>Enabled</strong>, and tap <strong>Relaunch</strong>.
          </li>
          <li>
            Open <a href={httpOrigin} style={{ color: 'var(--brand-primary)', fontWeight: 700 }}>{httpOrigin}</a> and tap <strong>Allow</strong> for Camera.
          </li>
        </ol>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.65rem' }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.79rem', padding: '0.45rem 0.8rem' }}
            onClick={() => copyText('flag', chromeFlagUrl)}
          >
            {copiedItem === 'flag' ? <Check size={14} /> : <Copy size={14} />}
            {copiedItem === 'flag' ? 'Copied Link' : '1. Copy Chrome Flag'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: '0.79rem', padding: '0.45rem 0.8rem' }}
            onClick={() => copyText('origin', httpOrigin)}
          >
            {copiedItem === 'origin' ? <Check size={14} /> : <Copy size={14} />}
            {copiedItem === 'origin' ? 'Copied Address' : `2. Copy ${httpOrigin}`}
          </button>
        </div>
      </div>

      <div
        style={{
          backgroundColor: 'var(--module-bg)',
          border: '1px solid var(--module-border)',
          borderRadius: 12,
          padding: '0.8rem 0.9rem',
          marginBottom: onUseNativeCamera ? '0.75rem' : 0,
        }}
      >
        <div style={{ fontWeight: 700, marginBottom: '0.3rem' }}>
          Option 2 — Trust Local Certificate (Android &amp; iPhone HTTPS)
        </div>
        <p style={{ margin: '0 0 0.55rem', color: 'var(--text-secondary)' }}>
          Install our local certificate to open{' '}
          <a href={httpsOrigin} style={{ color: 'var(--brand-primary)', fontWeight: 700 }}>{httpsOrigin}</a> directly:
        </p>
        <a
          href="/formcheck-ca.crt"
          className="btn btn-secondary"
          style={{ fontSize: '0.79rem', padding: '0.45rem 0.85rem', textDecoration: 'none' }}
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
          <Camera size={16} /> Or Record Right Now with Phone Camera App
        </button>
      )}
    </div>
  );
}
