# Implementation checklist

Check an item only after it is implemented and observed. A checked implementation item is not proof of verification; record the actual command/result or screenshot in the final handoff. Do not use this file to hide deferred critical work.

## 1. Foundation

- [x] Next.js App Router app runs with strict TypeScript and Tailwind CSS.
- [x] Accessible component foundation, design tokens, navigation, app mark, and responsive shell are present.
- [x] Synthetic-data banner and full prototype limitation are visible.
- [x] SQLite schema, migrations, repository boundary, and transaction helpers exist.
- [x] Repeatable six-product, three-scenario, and 36-month history seed exists.
- [x] `pnpm run setup` uses masked secret input, preserves existing values, and verifies `.env.local` is ignored.
- [x] `pnpm db:migrate`, `pnpm db:seed`, and `pnpm db:reset` work from a clean state.
- [x] Root contributor rules document purpose, boundaries, commands, and security/model invariants.
- [x] PRD, architecture, modeling, AI contracts, demo, assumptions/limitations, and this checklist exist.

## 2. Deterministic engine

- [x] Typed entities and input validation cover all required product/risk/scenario fields.
- [x] Continuous integrated piecewise rate response handles both inflection points.
- [x] Price mechanics, fixed margin, caps/floors, and transparent lag are implemented.
- [x] Bounded S-shaped volume response, lag, runoff/amortization, and deposit migration are implemented.
- [x] Fungible deposit migration conserves balances and is reported explicitly.
- [x] Monthly opening/average/closing balance, rate, interest, and signed NII are calculated.
- [x] Product contributions reconcile to portfolio NII.
- [x] Baseline/price/volume/interaction/scenario bridge reconciles.
- [x] Engine, scenario, assumption snapshot, and run timestamp/version are persisted.
- [x] Historical runs remain unchanged after current assumptions change.

## 3. Hypothesis Book and Capture

- [x] Assumptions support provenance, evidence, confidence, owner, status, comments, and versions.
- [x] Accept/edit/reject/unknown decisions create audit events; approved values are never overwritten.
- [x] Guided savings interview asks one focused question at a time and can resume.
- [x] Capture exposes the five-phase pricing and volume decision framework in an expanded conversation workspace.
- [x] Proposed assumptions appear beside evidence with complete human controls.
- [x] Missing fields, contradictions, confidence gaps, and follow-up questions remain visible.
- [x] TXT/MD/CSV/DOCX/PDF upload enforces server-side size, MIME, safe name, and no external fetch.
- [x] Product/driver/status/confidence/owner/source filters and evidence/history drawers work.
- [x] Rate/volume curves, decomposition, dependency/confidence, and completeness views use real state.
- [x] Product-specific pricing scope, mortgage new-production pricing, deposit volume slope, and calculation dependencies are explicit.
- [x] Scenario Copilot can challenge the selected product logic without applying or calculating assumptions.

## 4. AI services

- [x] Interview Analyst, Scenario Translator, and Calibration Reviewer have separate prompts and Zod contracts.
- [x] Mock and OpenAI providers implement the same typed boundary; mock mode is visibly identified.
- [x] Server-only configuration prevents secrets from entering client bundles, logs, storage, or database.
- [x] Untrusted text is delimited as data; claims require evidence references.
- [x] Refusal, timeout, incomplete, malformed, and second-failure paths preserve user work.
- [x] Exactly one schema-repair retry occurs for malformed model output.
- [x] AI metadata logs exclude secrets and unnecessary raw content.
- [x] No model service can calculate or overwrite engine results or apply approval decisions.
- [x] Scenario Copilot is persistent across workspaces and can select only supplied facts and fixed read-only navigation actions.
- [x] Scenario Copilot bounds history/context, rejects unknown fact IDs, and renders no model-authored quantitative prose.

## 5. Scenario Studio and Outcomes

- [x] Narrative translation shows factor cards, monthly paths, source sentences, confidence, and locks.
- [x] Material ambiguity blocks running until answered, edited, or explicitly defaulted.
- [x] Mild/central/severe variants, direct editing, comparison, drafts, and horizon controls work.
- [x] Confirmed interpretation creates a versioned path set and runs all six products.
- [x] Outcomes KPIs, waterfall, time series, heatmap, attribution, migration, tornado, and product paths use the selected run.
- [x] “Show assumptions behind this number” traces result → snapshot → assumption/evidence.
- [x] Assumption edit creates a version and rerun delta without changing the prior run.
- [x] Result narrative contains only supplied calculated values and distinguishes interpretation/limitations.
- [x] Command Center leads with three executive messages; Outcomes leads with decision, drivers, traceability, and confirmed factor movements.
- [x] Guided presentation mode provides an explicit six-step story without removing Scenario Copilot.
- [x] Deterministic optimizer compares treasury swap hedges across selected scenarios without mutating the governed book; earnings and value targets constrain the other metric.
- [x] Draft calculation inputs require explicit confirmation before hedge evaluation; fixed swap rates, runoff, maturities, and valuation limits are inspectable.

## 6. Backtest, reporting, and exports

- [x] Backtest reuses forward model functions and seeded historical observations.
- [x] Actual/predicted rate and volume, residuals, MAE, RMSE, direction, regime, and flags render.
- [x] Calibration suggestions require approval; “Ask business owner” creates a follow-up only.
- [x] Executive Brief reads one selected run and prints cleanly with methodology and version IDs.
- [x] CSV and JSON contain the same selected-run data, identifiers, units, and disclaimers.
- [x] Setup, loading, empty, error, and retry states are actionable.
- [x] Semantic structure, keyboard operation, focus, contrast, reduced motion, labels, and chart summaries meet practical WCAG AA.

## 7. Automated verification

- [x] Unit: piecewise continuity and crossing both inflection points.
- [x] Unit: positive/negative shocks, cap/floor, and lag.
- [x] Unit: bounded volume response and migration conservation.
- [x] Unit: asset/liability sign, NII reconciliation, and attribution reconciliation.
- [x] Unit: snapshot reproducibility.
- [x] Unit: hedge-search immutability, scenario coverage, explicit cash-flow valuation, target constraints, infeasibility, and reproducibility.
- [x] Unit: all AI schemas, evidence requirements, malformed retry, and provider parity.
- [x] Integration: assumption approval/versioning.
- [x] Integration: scenario creation/run and immutable historical run.
- [x] Integration: backtest and structured exports.
- [x] Playwright: seeded guided demo and capture-to-hypothesis journey.
- [x] Playwright: scenario-to-outcomes and assumption-edit rerun.
- [x] Playwright: backtest follow-up and setup without API key.
- [x] Playwright: guided presentation and grounded, persistent Scenario Copilot.
- [x] Playwright: feedback decision framework, product logic, Copilot challenge, and multi-scenario optimizer.
- [x] `pnpm lint` passes.
- [x] `pnpm typecheck` passes.
- [x] `pnpm test` passes with no network/live key.
- [x] `pnpm build` passes.

## 8. Browser verification and handoff

- [x] Reset/seed and complete the guided demo in a real browser.
- [x] No material console errors, broken assets, or chart resize failures.
- [x] Mock AI indicator appears without a key; no raw-key browser input exists.
- [x] Exports identify and reconcile to the selected run.
- [x] Executive Brief print preview is legible and complete.
- [x] `artifacts/screenshots/01-command-center.png`
- [x] `artifacts/screenshots/02-capture-workspace.png`
- [x] `artifacts/screenshots/03-hypothesis-book.png`
- [x] `artifacts/screenshots/04-scenario-studio.png`
- [x] `artifacts/screenshots/05-outcomes.png`
- [x] `artifacts/screenshots/06-backtest-lab.png`
- [x] `artifacts/screenshots/07-executive-brief.png`
- [x] `artifacts/screenshots/08-scenario-copilot.png`
- [x] `artifacts/screenshots/09-hypothesis-product-logic.png`
- [x] `artifacts/screenshots/10-balance-sheet-optimizer.png`
- [x] `artifacts/screenshots/11-deposit-volume-response.png`
- [x] README commands/configuration and final handoff reflect only observed results.
- [x] Domain-review items and remaining limitations are explicitly listed.

## Observed release evidence — 2026-09-30

- `corepack pnpm verify` passed: ESLint, strict TypeScript, 78/78 Vitest tests across eight files, and the optimized Next.js production build.
- A production-mode hosted-demo smoke test passed: the public health check returned 200, protected pages and APIs returned 401 without credentials, and both returned 200 with the configured shared credentials.
- A clean `corepack pnpm db:reset` followed by `corepack pnpm test:e2e` passed 11/11 Chromium journeys in 1.9 minutes, including a delayed-response regression proving interview extraction remains single-flight.
- The exact persisted 14-message interview that previously failed at Turn 16 passed through the live OpenAI provider on its first attempt in 9 seconds with grounded evidence and no repair retry.
- A guarded live Scenario Copilot probe passed through the server-only OpenAI provider with `gpt-5-mini`, grounded structured output, human review required, and no repair attempt.
- The browser-verification journey recorded no page errors, console errors, HTTP responses at or above 400, or broken images.
- Eight screenshots, including the contextual Scenario Copilot drawer, were regenerated from populated state at 1440 × 900 and visually inspected.
- Workspace and generated client-bundle scans found no live-key-shaped values.
- The final handoff reset the SQLite database to the repeatable synthetic seed.

## Observed feedback release evidence — 2026-10-02

- `corepack pnpm db:reset` followed by `corepack pnpm test:e2e` passed 13/13 Chromium journeys in 3.7 minutes.
- `corepack pnpm test` passed 114/114 Vitest tests across nine files; lint, strict TypeScript, and the optimized production build passed.
- Ten populated screenshots were regenerated at 1440 × 900; the Capture, product-logic, and optimizer screens were visually inspected.

## Observed treasury feedback evidence — 2026-10-07

- Lint, strict TypeScript, 124/124 Vitest tests across eleven files, and the optimized production build passed on the final application changes.
- A clean synthetic reset followed by the full Playwright suite passed 13/13 journeys. After the final optimizer confirmation-gate change, the two affected journeys passed 2/2, covering disabled-before-confirmation, earnings/value targets, feasibility, invalid limits, and unchanged governed state.
- Browser-test readiness now waits for persisted-state hydration; exports reconcile to the actual persisted run ID and immutable engine version.
- Eleven populated screenshots were refreshed; the product curves and treasury hedge proposal were visually inspected.
- Engine version 1.1.0 ties deposit volume to offered-rate advantage and floating-loan demand to borrower coupon changes. Fixed-mortgage existing-book prepayments remain separate from new demand.
- The maintenance plan documents ownership, quality/cost review, release/rollback, and the current Free-hosting reset limitation. No paid storage upgrade or production approval is claimed.
