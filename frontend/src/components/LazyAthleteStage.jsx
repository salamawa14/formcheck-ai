import React, { lazy, Suspense } from 'react';

// Three.js is large, so the 3D stage is loaded on demand. The rest of the app
// (login, forms, buttons) shows up immediately while the athlete streams in.
const Athlete3DStage = lazy(() => import('./Athlete3DStage'));

export default function LazyAthleteStage(props) {
  return (
    <Suspense
      fallback={
        <div className="athlete-3d-box stage-skeleton" role="status" aria-label="Loading 3D coach">
          <span>Loading your 3D coach…</span>
        </div>
      }
    >
      <Athlete3DStage {...props} />
    </Suspense>
  );
}
