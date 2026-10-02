"use client";

import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Check, ChevronDown, CircleAlert, FileText, MessageCircleQuestion, Paperclip,
  RotateCcw, Send, Sparkles, UploadCloud, X,
} from "lucide-react";
import { CardHeader, ConfidenceRing, PageHeader, StatusChip } from "@/components/primitives";
import { isEngineActiveAssumptionField, useStudio } from "@/components/studio-provider";
import { formatPercent, formatRate } from "@/lib/format";
import { products } from "@/lib/seeds";

const quickReplies = [
  ["Yes — administered rate", "Only above certain rate levels", "Unknown; needs analysis"],
  ["Yes — relative pricing drives balances", "Weak sensitivity", "Unknown; needs analysis"],
  ["Policy rate / overnight", "3-month SOFR", "Competitor deposit index"],
  ["Administered", "Floating", "Fixed"],
  ["Bank-set", "Market-set", "Contract-set"],
  ["Full client rate", "FTP + margin", "FTP only"],
  ["0.10% floor; no explicit cap", "Implicit floor only", "Unknown"],
  ["Absolute rate level", "Shock size and direction", "Both"],
  ["Use documented lower and upper thresholds", "Estimate from history", "Unknown"],
  ["Use documented regional betas", "Estimate from history", "Unknown"],
  ["Immediate", "One month", "Two months"],
  ["Offered rate versus competitors", "Contractual runoff", "Broader customer behavior"],
  ["Migrate to savings", "Migrate to term deposits", "No migration"],
  ["Recent easing episode", "Attach historical evidence", "No validated episode"],
  ["Expert judgment", "Empirically estimated", "Blended judgment and evidence"],
  ["High confidence", "Medium confidence", "Low confidence"],
  ["Deposit Pricing", "Treasury", "ALCO or delegated committee"],
];

const interviewPhases = [
  { label: "Sensitivity screen", detail: "Price and volume", lastQuestion: 2 },
  { label: "Pricing mechanics", detail: "Reference, setter, component", lastQuestion: 8 },
  { label: "Response curve", detail: "Inflections, beta, lag", lastQuestion: 11 },
  { label: "Volume behavior", detail: "Elasticity and migration", lastQuestion: 13 },
  { label: "Evidence and owner", detail: "Basis, confidence, approval", lastQuestion: 17 },
];

const answerSchema = z.object({ answer: z.string().trim().min(1, "Enter a response").max(2_000, "Keep the response below 2,000 characters") });
type AnswerForm = z.infer<typeof answerSchema>;

export default function CapturePage() {
  const {
    selectedProductId, setSelectedProductId, assumptions, updateAssumption,
    activeInterviewId, interviewMessages, evidenceDocuments, attachInterviewDocument, interviewStep, interviewComplete, answerInterview, resetInterview, notify,
    aiMode, aiBusy, aiError, interviewAnalysis, reviewInterviewProposal, persistenceStatus,
    retryInterviewSave, interviewSavePending,
  } = useStudio();
  const { register, handleSubmit, reset, formState: { errors } } = useForm<AnswerForm>({ resolver: zodResolver(answerSchema), defaultValues: { answer: "" } });
  const [editId, setEditId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [uploadStatus, setUploadStatus] = useState<{ kind: "idle" | "loading" | "success" | "error"; message: string }>({ kind: "idle", message: "" });
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedProduct = products.find((product) => product.id === selectedProductId) ?? products[1];
  const captured = assumptions.filter((item) => item.productId === selectedProduct.id);
  const governedActionsLocked = persistenceStatus === "saving" || persistenceStatus === "error" || aiBusy === "interview";
  const interviewInputLocked = governedActionsLocked || interviewComplete;
  const evidencedAssumptions = captured.filter((item) => item.evidence.trim() && item.status !== "unknown" && item.status !== "rejected").length;
  const currentPhase = interviewPhases.findIndex((phase) => interviewStep < phase.lastQuestion);
  const resumeState = persistenceStatus === "saving" ? "Saving…" : persistenceStatus === "error" ? "Save failed" : persistenceStatus === "saved" ? "Saved just now" : "Loaded from local store";
  const transcriptState = persistenceStatus === "saving" ? "transcript saving" : persistenceStatus === "error" ? "transcript has an unsaved turn" : "transcript stored locally";

  function send(value: string) {
    if (!value.trim()) return;
    answerInterview(value);
    reset();
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploadStatus({ kind: "loading", message: `Parsing ${file.name}…` });
    const body = new FormData();
    body.append("file", file);
    try {
      const response = await fetch("/api/ai/document", { method: "POST", body });
      const payload = await response.json() as { ok?: boolean; document?: { id: string; fileName: string; characterCount: number; text: string; uploadedAt: string }; message?: string; error?: { message?: string } };
      if (!response.ok || !payload.document) throw new Error(payload.message ?? payload.error?.message ?? "The document could not be parsed.");
      attachInterviewDocument({
        id: payload.document.id,
        fileName: payload.document.fileName,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        processingStatus: "parsed",
        uploadedAt: payload.document.uploadedAt,
        text: payload.document.text,
      });
      setUploadStatus({ kind: "success", message: `${payload.document.fileName} · ${payload.document.characterCount.toLocaleString()} characters extracted as untrusted evidence.` });
      notify("Document parsed safely and attached to the next structured extraction.");
    } catch (error) {
      setUploadStatus({ kind: "error", message: error instanceof Error ? error.message : "Upload failed." });
    }
  }

  function beginEdit(id: string, value: number) {
    setEditId(id);
    setEditValue(String(value));
  }

  async function saveEdit() {
    const value = Number(editValue);
    if (!editId || !Number.isFinite(value)) return;
    if (await updateAssumption(editId, { value, status: "draft", reviewComment: "Edited during guided interview" })) setEditId(null);
  }

  return (
    <div className="page" data-testid="capture-workspace">
      <PageHeader
        eyebrow="01 · Capture"
        title="Guided business interview"
        subtitle="The Product Interview Analyst classifies each response before progressing and anchors every proposed assumption to an interview turn or document excerpt."
        actions={<><select className="select" aria-label="Select product" value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} disabled={governedActionsLocked} style={{ minWidth: 250 }}>{products.map((product) => <option value={product.id} key={product.id}>{product.shortName}</option>)}</select><button className="btn btn-ghost" onClick={resetInterview} disabled={governedActionsLocked}><RotateCcw aria-hidden="true" />Restart</button></>}
      />

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <div className="card card-pad span-3" style={{ display: "grid", gridTemplateColumns: "1fr 170px", gap: 20, alignItems: "center" }}>
          <div><div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 7 }}><strong>{interviewComplete ? "Interview complete" : `Question ${Math.min(interviewStep + 1, 17)} of 17`}</strong><span>{Math.round(Math.min(interviewStep, 17) / 17 * 100)}%</span></div><div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(interviewStep, 17) / 17 * 100}%` }} /></div></div>
          <div style={{ borderLeft: "1px solid var(--line)", paddingLeft: 20 }}><div className="kpi-label">Resume state</div><div style={{ fontSize: 11, fontWeight: 750, color: persistenceStatus === "error" ? "var(--danger)" : "var(--teal)", marginTop: 4 }}>{interviewComplete && persistenceStatus !== "error" ? "Ready for review" : resumeState}</div></div>
        </div>
        <div className="card card-pad"><div className="kpi-label">Evidence coverage</div><div style={{ marginTop: 9, display: "flex", gap: 7, alignItems: "center" }}><Sparkles size={16} color="var(--cyan)" /><strong style={{ fontSize: 19 }}>{evidencedAssumptions}</strong><span style={{ fontSize: 11, color: "var(--subtle)" }}>active assumptions with excerpts</span></div></div>
      </div>

      <div className="split-pane">
        <section className="card chat" aria-label="Guided interview conversation">
          <CardHeader title={`${selectedProduct.shortName} · Product owner interview`} caption={`${aiMode === "openai" ? "OpenAI turn routing" : "Deterministic safety mode"} · response classified before progression · ${transcriptState}`} action={<StatusChip status={interviewComplete ? "approved" : "draft"} />} />
          <ol className="interview-guide" aria-label="Interview decision framework">
            {interviewPhases.map((phase, index) => <li className={interviewComplete || index < currentPhase ? "complete" : index === currentPhase ? "active" : ""} key={phase.label} aria-current={!interviewComplete && index === currentPhase ? "step" : undefined}><span>{interviewComplete || index < currentPhase ? <Check size={12} /> : index + 1}</span><div><strong>{phase.label}</strong><small>{phase.detail}</small></div></li>)}
          </ol>
          <div className="chat-messages" aria-live="polite">
            {interviewMessages.map((message) => <div className={`message ${message.role}`} key={message.id}><div className="message-avatar">{message.role === "assistant" ? "AI" : "ER"}</div><div><div className="message-bubble">{message.content}</div>{message.evidenceRef && <div className="helper" style={{ marginTop: 4 }}>{message.evidenceRef}</div>}</div></div>)}
          </div>
          {!interviewComplete && <div className="quick-replies" aria-label="Suggested responses">{(quickReplies[interviewStep] ?? ["Use best available estimate", "Mark unknown", "Needs product-owner confirmation"]).map((reply) => <button className="quick-reply" key={reply} disabled={governedActionsLocked} onClick={() => send(reply)}>{reply}</button>)}</div>}
          <form className="chat-compose" onSubmit={handleSubmit(({ answer: value }) => send(value))}>
            <input className="input" aria-label="Interview response" aria-invalid={!!errors.answer} disabled={interviewInputLocked} {...register("answer")} placeholder={interviewComplete ? "Interview complete — review the captured assumptions" : "Answer the current question…"} />
            <button className="btn btn-primary icon-btn" type="submit" aria-label="Send response" disabled={interviewInputLocked}><Send aria-hidden="true" /></button>
          </form>
          {errors.answer && <div className="helper" role="alert" style={{ color: "var(--danger)", padding: "0 14px 8px" }}>{errors.answer.message}</div>}
          <button className="upload-drop" onClick={() => fileInput.current?.click()}><UploadCloud aria-hidden="true" size={14} />Attach supporting TXT, Markdown, CSV, DOCX, or PDF · maximum 10 MB</button>
          <input ref={fileInput} type="file" hidden accept=".txt,.md,.csv,.docx,.pdf" onChange={(event) => upload(event.target.files?.[0])} />
          {uploadStatus.kind !== "idle" && <div className={`callout ${uploadStatus.kind === "error" ? "warn" : uploadStatus.kind === "success" ? "success" : ""}`} style={{ margin: "0 13px 13px" }} role="status">{uploadStatus.message}</div>}
          {aiBusy === "interview" && <div className="callout" style={{ margin: "0 13px 13px" }} role="status">Classifying the response and validating evidence against the structured interview contract…</div>}
          {aiError && <div className="callout warn" style={{ margin: "0 13px 13px" }} role="alert">{aiError}</div>}
          {persistenceStatus === "error" && <div className="callout warn" style={{ margin: "0 13px 13px" }} role="alert">The last local save failed. The unsaved turn remains visible. {interviewSavePending ? <button className="mini-btn" style={{ marginLeft: 6 }} onClick={retryInterviewSave}>Retry save</button> : "Refresh to reload the governed record before continuing."}</div>}
        </section>

        <aside className="stack sticky-panel" aria-label="Assumptions captured">
          <div className="card">
            <CardHeader title="Assumptions captured" caption="Structured proposals update beside the conversation; no value is applied silently." action={<span className="chip chip-mock">{aiMode === "openai" ? "OpenAI structured extraction" : "Deterministic structured extraction"}</span>} />
            <div className="card-body">
              {!!interviewAnalysis?.identifiedAssumptions.length && <div className="callout" style={{ marginBottom: 10 }}><strong>{interviewAnalysis.identifiedAssumptions.length} grounded AI proposal(s) awaiting review</strong><br />Each proposal below cites the exact supplied turn or document excerpt.</div>}
              {interviewAnalysis?.identifiedAssumptions.map((proposal, index) => <div className="assumption-card" key={`${proposal.field}-${proposal.sourceReference}`} data-testid={`ai-proposal-${index}`}>
                <div className="assumption-top"><div><div className="assumption-name">{proposal.field}</div><div className="assumption-value">{String(proposal.proposedValue)} {proposal.unit}</div></div><ConfidenceRing value={proposal.confidence} /></div>
                <div className="assumption-meta"><span>{proposal.sourceType} · {proposal.sourceReference}</span><span className="chip chip-follow-up">Human approval required</span><span className={`chip ${isEngineActiveAssumptionField(proposal.field) ? "chip-live" : "chip-mock"}`}>{isEngineActiveAssumptionField(proposal.field) ? "Engine-active" : "Informational · not consumed by engine"}</span><span>“{proposal.sourceExcerpt}”</span><span>{formatPercent(proposal.confidence)}</span></div>
                <p className="helper" style={{ margin: "7px 0" }}>{proposal.rationale}</p>
                <div className="assumption-actions"><button className="mini-btn accept" disabled={governedActionsLocked} onClick={() => reviewInterviewProposal(index, "approved")}><Check size={10} />Accept into book</button><button className="mini-btn reject" disabled={governedActionsLocked} onClick={() => reviewInterviewProposal(index, "rejected")}><X size={10} />Reject</button><button className="mini-btn" disabled={governedActionsLocked} onClick={() => reviewInterviewProposal(index, "unknown")}>Mark unknown</button></div>
              </div>)}
              {captured.map((item) => <div className="assumption-card" key={item.id} data-testid={`assumption-${item.id}`}>
                <div className="assumption-top"><div><div className="assumption-name">{item.field}</div>{editId === item.id ? <div style={{ display: "flex", gap: 5, marginTop: 6 }}><input autoFocus className="input" style={{ width: 100 }} value={editValue} onChange={(event) => setEditValue(event.target.value)} aria-label={`Edit ${item.field}`} /><button className="mini-btn accept" disabled={governedActionsLocked} onClick={() => { void saveEdit(); }}>Save</button></div> : <div className="assumption-value">{item.textValue ?? (item.unit === "%" ? formatRate(item.value) : `${item.value}${item.unit === "x" ? "×" : ` ${item.unit}`}`)}</div>}</div><ConfidenceRing value={item.confidence} /></div>
                <div className="assumption-meta"><span>{item.sourceType} · {item.source}</span><StatusChip status={item.status} /><span className={`chip ${item.material ? "chip-live" : "chip-mock"}`}>{item.material ? "Engine-active" : "Informational · not consumed by engine"}</span><span>{item.evidence}</span><span>{formatPercent(item.confidence)}</span></div>
                {item.reviewComment && <div className="callout" style={{ marginTop: 8, padding: "8px 10px", fontSize: 10.5 }}>{item.reviewComment}</div>}
                <div className="assumption-actions"><button className="mini-btn accept" disabled={governedActionsLocked} onClick={() => { void updateAssumption(item.id, { status: "approved" }); }}><Check size={10} /> Accept</button>{!item.textValue && <button className="mini-btn" disabled={governedActionsLocked} onClick={() => beginEdit(item.id, item.value)}>Edit</button>}<button className="mini-btn reject" disabled={governedActionsLocked} onClick={() => { void updateAssumption(item.id, { status: "rejected" }); }}><X size={10} /> Reject</button><button className="mini-btn" disabled={governedActionsLocked} onClick={() => { void updateAssumption(item.id, { status: "unknown", reviewComment: "Business owner could not confirm" }); }}>Unknown</button></div>
              </div>)}
            </div>
          </div>
          <div className="card">
            <CardHeader title="Missing information" caption="Material gaps are routed, never guessed." />
            <div className="card-body"><div className="callout warn"><CircleAlert aria-hidden="true" size={13} style={{ verticalAlign: "middle", marginRight: 6 }} /><strong>{interviewAnalysis?.missingRequiredFields[0] ?? "Volume elasticity evidence"}</strong><br />{interviewAnalysis?.recommendedFollowUps[0] ?? "Separate migration from organic balance response in the 2024 easing episode."}</div><div className="audit-item"><MessageCircleQuestion size={13} color="var(--amber)" /><div><div className="audit-title">Approval authority</div><div className="audit-copy">{interviewAnalysis?.recommendedFollowUps[1] ?? "Confirm whether Treasury or Deposit Pricing owns final approval."}</div></div></div><div className="audit-item"><Check size={13} color="var(--green)" /><div><div className="audit-title">{interviewAnalysis?.contradictions.length ? `${interviewAnalysis.contradictions.length} contradiction(s) require review` : "No active contradictions"}</div><div className="audit-copy">{interviewAnalysis?.contradictions[0]?.description ?? "The validated extraction found no mutually inconsistent interview answers."}</div></div></div></div>
          </div>
        </aside>
      </div>

      <details className="card" style={{ marginTop: 16 }}>
        <summary className="card-head" style={{ cursor: "pointer" }}><div><h2 className="card-title">Evidence and transcript drawer</h2><p className="card-caption">Inspect source documents, relevant excerpts, and the immutable interview trace.</p></div><ChevronDown size={15} /></summary>
        <div className="card-body grid grid-3">{evidenceDocuments.map((document) => <div className="callout" key={document.id} data-testid={`evidence-${document.id}`}><FileText size={13} /> <strong>{document.fileName}</strong><br />{document.processingStatus} · {document.size.toLocaleString()} bytes · {document.uploadedAt.slice(0, 10)}</div>)}<div className="callout"><Paperclip size={13} /> <strong>HIST-SAV-01.csv</strong><br />36 monthly observations · rate and balance behavior</div><div className="callout"><MessageCircleQuestion size={13} /> <strong>{activeInterviewId}</strong><br />{interviewMessages.length} timestamped turns · {captured.length} linked assumptions</div></div>
      </details>
    </div>
  );
}
