"use client";

import { CircleAlert, RefreshCw } from "lucide-react";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="page">
      <div className="card empty-state" role="alert">
        <CircleAlert aria-hidden="true" />
        <h1 className="section-title">This workspace could not be loaded</h1>
        <p className="section-copy">Your last confirmed scenario and assumption snapshot remain unchanged. Retry the view, or check Local setup if the problem continues.</p>
        <button className="btn btn-primary" type="button" onClick={reset}><RefreshCw aria-hidden="true" />Retry workspace</button>
      </div>
    </div>
  );
}
