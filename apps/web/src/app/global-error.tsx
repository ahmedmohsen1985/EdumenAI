'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}): React.ReactElement {
  useEffect(() => {
    console.error('[EdumenAI] Unhandled global error:', error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#F4F5F7',
          color: '#10243d',
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          padding: '24px'
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '520px',
            backgroundColor: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '16px',
            padding: '32px',
            boxShadow: '0 1px 3px rgba(16, 36, 61, 0.08)'
          }}
        >
          <div
            style={{
              display: 'inline-block',
              borderRadius: '9999px',
              border: '1px solid rgba(183, 144, 67, 0.35)',
              backgroundColor: 'rgba(183, 144, 67, 0.12)',
              color: '#10243d',
              fontSize: '12px',
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              padding: '4px 12px',
              marginBottom: '16px'
            }}
          >
            EdumenAI
          </div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 700, color: '#10243d' }}>
            Application Error
          </h1>
          <p style={{ marginTop: '10px', fontSize: '14px', lineHeight: 1.6, color: '#475569' }}>
            We hit an unexpected issue while rendering this page. Please try reloading or return to
            the EdumenAI dashboard.
          </p>
          {error?.digest ? (
            <p
              style={{
                marginTop: '12px',
                borderRadius: '8px',
                backgroundColor: '#EBEEF2',
                padding: '8px 12px',
                fontFamily: 'monospace',
                fontSize: '12px',
                color: '#475569'
              }}
            >
              Reference: {error.digest}
            </p>
          ) : null}
          <div style={{ marginTop: '24px', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                backgroundColor: '#10243d',
                color: '#ffffff',
                border: 'none',
                borderRadius: '12px',
                padding: '10px 18px',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Reload Page
            </button>
            <a
              href="/"
              style={{
                backgroundColor: '#ffffff',
                color: '#10243d',
                border: '1px solid #cbd5e1',
                borderRadius: '12px',
                padding: '10px 18px',
                fontSize: '14px',
                fontWeight: 600,
                textDecoration: 'none'
              }}
            >
              Back to Home
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
