import React, { useEffect, useState } from 'react';

// Shows what the server is doing while a check runs. The steps advance on a
// timer because the API returns a single response, so this only conveys
// progress; the real result still comes from the server.
export default function AnalysisProgress({ steps, title = 'Working on it…', stepMs = 2200 }) {
  const [active, setActive] = useState(0);

  useEffect(() => {
    setActive(0);
    const id = setInterval(() => {
      setActive((a) => Math.min(a + 1, steps.length - 1));
    }, stepMs);
    return () => clearInterval(id);
  }, [steps, stepMs]);

  return (
    <div className="progress-panel" role="status" aria-live="polite">
      <strong>{title}</strong>
      <div className="progress-bar"><span /></div>
      <ul className="progress-steps">
        {steps.map((label, i) => (
          <li key={label} className={i < active ? 'done' : i === active ? 'active' : ''}>
            {i < active ? '✓ ' : i === active ? '… ' : '• '}
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}
