import { LoaderCircle } from "lucide-react";

export default function Loading() {
  return (
    <div className="page">
      <div className="card empty-state" role="status" aria-live="polite">
        <LoaderCircle className="spin" aria-hidden="true" />
        <strong>Loading the selected workspace…</strong>
        <p className="helper" style={{ marginTop: 6 }}>Your current assumptions and run selection are unchanged.</p>
      </div>
    </div>
  );
}
