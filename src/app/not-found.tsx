import Link from "next/link";
import { ArrowLeft, MapPinOff } from "lucide-react";

export default function NotFound() {
  return (
    <div className="page">
      <div className="card empty-state">
        <MapPinOff aria-hidden="true" />
        <h1 className="section-title">Workspace not found</h1>
        <p className="section-copy">The requested demonstration route does not exist.</p>
        <Link className="btn btn-primary" href="/"><ArrowLeft aria-hidden="true" />Return to command center</Link>
      </div>
    </div>
  );
}
