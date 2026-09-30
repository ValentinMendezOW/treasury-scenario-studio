# Architecture

## Decision summary

Use a local-first modular monolith: Next.js App Router, strict TypeScript, React, Tailwind CSS, accessible primitives, server-side application services, SQLite persistence, and pure deterministic financial functions. A server-only AI provider boundary selects deterministic mock responses or the official OpenAI SDK. This is the smallest architecture that preserves auditability and allows later database/provider replacement.

```text
Browser
  └─ Next.js pages + small client interaction islands
       └─ route handlers / server actions (authz-ready, validation, throttling)
            ├─ application services (workflow + transactions + audit)
            │    ├─ repositories ── SQLite
            │    └─ deterministic engine ── versioned snapshots/results
            ├─ AI services ── Provider ── MockAI | OpenAI (server only)
            └─ document parsers ── bounded untrusted text
```

AI services can propose structured inputs. They cannot call the engine, write approved assumptions, or mutate run results. Application services mediate all state transitions.

## Runtime components

| Component | Responsibility | Must not do |
|---|---|---|
| App Router pages/layouts | Navigation, server-rendered views, loading/error states | Contain financial formulas or secrets |
| Client components | Forms, dialogs, local editing, chart interaction | Query SQLite or import server-only AI code |
| Route handlers/server actions | Parse/validate requests, invoke use cases, return typed responses | Trust browser IDs/values without validation |
| Application services | Approval, versioning, scenario confirmation, run orchestration, exports, audit | Embed UI or provider-specific code |
| Deterministic engine | Rates, lag, volumes, migration, NII, attribution, backtests | Access database, network, clock, randomness, or LLM |
| Repository layer | Transactions, fixed-scale persistence, immutable snapshots | Leak ORM records through the whole app |
| AI services | Prompting, Zod schemas, evidence rules, one repair retry | Calculate or overwrite financial outcomes |
| Document ingestion | Validate and extract bounded text | OCR, execute content, fetch embedded URLs |

## Suggested repository shape

```text
src/app/             routes, layouts, handlers, print view
src/components/      accessible UI and data-driven charts
src/lib/
  application/       use cases and transaction orchestration
  domain.ts          entities, enums, units, invariants
  engine/            pure financial and backtest functions
  ai/                server-only contracts, prompts, providers
  documents/         MIME/size checks and parsers
  exports/           selected-run CSV and JSON serializers
src/db/              schema, repositories, and snapshots
drizzle/             generated SQLite migrations
scripts/             setup and database lifecycle commands
data/ or db/seed/     synthetic portfolio, scenarios, history
tests/               unit and integration tests
e2e/                 Playwright journeys
artifacts/screenshots browser-verification evidence
```

Colocate route-specific view code when that is simpler; preserve the dependency boundaries rather than the exact folder names.

## Core data model

The persistence model covers:

- Portfolio: `Product`, `RiskFactor`, `RateSensitivity`, `VolumeSensitivity`.
- Governance: versioned `ProductAssumption`, evidence/provenance, and `AuditEvent`.
- Capture: `Document`, `DocumentChunk`, `Interview`, `InterviewMessage`.
- Scenario: versioned `Scenario` and confirmed monthly `ScenarioFactorPath`.
- Calculation: immutable `ScenarioRun`, assumption snapshot, and monthly `ScenarioResult`.
- Validation: `Backtest`, metrics, proposed calibration, and business follow-up.

SQLite is accessed behind repositories so a hosted SQL database can replace it later. Store money and rates at declared fixed scales (for example, integer cents and decimal strings/scaled integers); convert to display percentages/basis points only at input/output boundaries.

## State and audit flow

1. Capture writes interview turns and untrusted document text.
2. AI extraction writes proposals with evidence; it never writes approval.
3. A human decision creates a new assumption version and audit event in one transaction. Prior versions remain unchanged.
4. Scenario translation writes a draft interpretation. Confirmed paths preserve narrative sentence, confidence, and user confirmation.
5. Run orchestration resolves an explicit assumption snapshot, scenario version, engine version, and timestamp before calculation.
6. The pure engine returns monthly results and reconciliations. Results and snapshot identity commit together.
7. Outcomes, comparisons, exports, and executive brief read one selected run; they do not recompute from current assumptions.
8. A backtest uses the same engine behavior. “Apply with approval” persists a reviewer work item and changes no parameter; a later named Hypothesis Book approval creates the new version.

This makes the lineage inspectable:

```text
evidence → assumption version → assumption snapshot → confirmed factor path
         → engine version → run/result → chart/export/brief
```

For the implemented prototype, the engine-active governed set is intentionally narrow: middle beta, repricing lag, rate floor, and volume elasticity. The server resolves these four values from persisted current assumption versions and records exact confirmation metadata for any draft. Browser-supplied calculation overrides are rejected. Other behavioral values are fixed synthetic model configuration, and interview-derived reference-rate/price-setter records are informational until a future engine adapter explicitly consumes them.

## AI provider selection

- `DEMO_MODE=true` always selects `MockAIProvider`.
- Otherwise, a valid server-side `OPENAI_API_KEY` selects `OpenAIProvider`.
- Missing configuration falls back visibly to mock mode; it never exposes a browser key field.
- Both providers return the same Zod-validated contracts. Automated tests inject mock fixtures only.

Each AI service has a separate prompt, schema, and metadata log. One malformed response receives one repair attempt; a second failure returns a recoverable error without discarding user input.

## Server and security boundaries

- Parse every mutation and environment variable server-side. Use origin-aware same-site mutations and framework CSRF protections.
- Bound AI and upload payloads; allow only configured MIME types; normalize filenames; render extracted text as text, not HTML.
- Never log authorization headers, prompts containing secrets, raw keys, or `.env.local` values.
- Do not allow arbitrary model tools, code execution, schema changes, filesystem paths, or external URL fetches.
- Apply a simple local per-session/IP throttle and timeout to AI routes. Return retryable, non-secret error messages.
- Use transactions for approvals, version supersession, snapshots, run persistence, and migration transfers.

## Rendering and accessibility

Prefer server components for initial data and client components only for forms/charts. Chart series come from the same typed selected-run response as KPIs and exports. Every chart has a text summary or table equivalent, and risk information is never hover-only. Print the Executive Brief with CSS rather than a PDF library.

## Failure behavior

| Failure | User-visible behavior |
|---|---|
| Database unavailable | Setup status explains the failure; mutations are disabled safely. |
| Missing key | Visible Mock AI indicator; full deterministic demo remains available. |
| Model timeout/malformed output | Preserve draft; retry once for schema repair; then offer retry/manual editing. |
| Unsupported/oversized upload | Reject before parsing with allowed types and size limit. |
| Engine invariant/reconciliation failure | Do not publish the run; record a sanitized failure and preserve inputs. |
| Export failure | Keep the selected run and provide a retry; never substitute another run. |

## Replaceability seams

Provider and repository boundaries are deliberate. Do not add factories or distributed infrastructure beyond them. Postgres, authentication, object storage, job queues, and observability are production decisions, not prototype prerequisites.
