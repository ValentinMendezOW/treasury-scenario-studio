# Product requirements

## Product

**Treasury Scenario Studio**

*From business judgment to auditable scenario outcomes*

Treasury Scenario Studio is a browser-based prototype for bank Treasury and balance-sheet risk teams. It captures expert judgment and external evidence, structures that input into a governed Hypothesis Book, translates executive narratives into explicit scenario paths, and runs those paths through a deterministic interest-rate and NII engine.

It is not “a chatbot for Treasury.” Conversation is one capture surface in a traceable workflow:

**Capture → Structure → Scenario → Calculate → Validate**

## Users and jobs

| User | Primary job |
|---|---|
| Treasury executive | Explore a scenario quickly and understand portfolio impact, drivers, and limitations. |
| Product/business owner | Explain rate and volume behavior; review what the system inferred; resolve gaps. |
| Treasury analyst | Govern assumptions, edit factor paths, run comparisons, and export reproducible results. |
| Model/risk reviewer | Inspect evidence, versions, formulas, backtests, approvals, and audit history. |

## Value hypotheses

The demo should make three hypotheses credible without claiming measured benefits:

1. Reduce manual analyst effort from a five-analyst process to a smaller review-focused team.
2. Shorten scenario turnaround by reusing structured assumptions and automated calculations.
3. Broaden scenario coverage while preserving the link from source judgment to parameter to result.

Actual FTE, cycle-time, and coverage gains require measurement in a client environment.

## Scope

### In scope

- Local-first, single-user prototype with no required external infrastructure.
- Twelve monthly periods of interest-rate and NII sensitivity.
- Six synthetic USD products: non-interest-bearing demand deposits, interest-bearing savings, term deposits, fixed-rate mortgages, floating-rate HELOCs, and floating-rate C&I loans.
- Three seeded scenarios: Rapid easing, Higher for longer, and Competitive deposit pressure.
- At least 36 months of synthetic history for backtesting.
- Mock AI by default; optional server-side OpenAI provider.
- Capture, Hypothesis Book, Scenario Studio, Outcomes, Backtest Lab, and printable Executive Brief.
- Reviewable assumptions, evidence, confidence, approval, versioning, and audit events.
- CSV and JSON result exports.

### Future extensions

Liquidity and CCAR may appear as clearly labeled next steps. Production authentication, multi-user workflow, real bank data, hosted deployment, regulatory validation, and OCR are not required.

## Required user journey

1. The command center shows workflow, readiness, current baseline, and recent exceptions.
2. The user opens Retail interest-bearing savings and resumes a focused guided interview.
3. Interview or uploaded evidence produces proposed—not approved—structured assumptions.
4. The user accepts some proposals, edits one, and leaves one unknown; the Hypothesis Book updates with a visible gap.
5. The user enters a 150 bp easing narrative with persistent deposit competition and rising mortgage prepayments.
6. The Scenario Translator returns traceable factor paths, material ambiguities, and mild/central/severe variants.
7. The user confirms the central interpretation; only then does the deterministic engine run all six products.
8. Outcomes show portfolio NII, balance and rate changes, product contributions, factor exposure, attribution, migrations, sensitivities, assumptions, and audit evidence.
9. Editing the savings middle beta creates a new assumption version and rerun; the prior run remains reproducible and the delta is visible.
10. The user compares central and severe variants, reviews a historical backtest, declines automatic calibration, and creates a business-owner follow-up.
11. The selected run can be printed as an executive brief and exported to CSV and JSON.

## Functional requirements

### Command center

- Interactive four-stage pipeline, portfolio readiness, review counts, latest run, baseline/scenario NII, leading contributors, and backtest exceptions.
- A “Run the guided demo” action and clear setup/provider status.

### Capture

- One focused question at a time with progress, resume state, quick responses, and optional TXT/MD/CSV/DOCX/PDF evidence.
- Side-by-side proposals with evidence, confidence, accept/edit/reject/unknown actions, comments, and missing information.
- Server-side size/MIME validation and recoverable parse failures; no OCR or URL retrieval.

### Hypothesis Book

- Filter by product, driver, status, confidence, owner, and source.
- Expandable evidence, history, approval workflow, and expert-versus-estimated comparison.
- Rate/volume curves, component decomposition, dependency and confidence views, and completeness score.
- No bulk approval of material risk parameters.

### Scenario Studio

- Narrative input and editable monthly factor paths with source sentence, confidence, and confirmation state.
- Material ambiguity workflow: accept explicit defaults, answer questions, or edit paths.
- Mild, central, and severe variants; saved drafts; direct editor; comparison; horizon control.
- Block calculation until material ambiguities are resolved or defaults explicitly accepted.

### Outcomes

- Deterministic KPIs and charts generated from the selected immutable run.
- Waterfall, monthly NII, factor heatmap, price/volume/interaction bridge, deposit migration, tornado sensitivity, and product paths.
- “Show assumptions behind this number,” source/audit drawer, comparison, rerun, and exports.
- Any AI narrative is generated after results and may reference only supplied result values.

### Backtest Lab

- Actual/predicted rates and balances, residuals, MAE, RMSE, directional accuracy, regime performance, and flagged inflection points.
- Calibration suggestions never apply automatically; the Backtest Lab queues a persisted approval work item, and a subsequent named Hypothesis Book approval creates the new assumption version.
- “Ask business owner” records a follow-up rather than changing a parameter.

### Executive brief

- Print-optimized selected-run report with narrative, confirmed paths, impact, drivers, sensitivities, confidence/gaps, backtest notes, methodology, versions, and disclaimers.

## Cross-cutting requirements

- All financial calculations are deterministic, independently testable, reconciled, and versioned.
- Every material assumption has status, confidence, provenance, owner, effective date, and version.
- Mock mode supports the complete journey without a key, network, or live model call.
- Secrets remain server-side; model and document inputs are bounded and untrusted.
- Practical WCAG AA, tablet responsiveness, print quality, and a polished 1440×900 demonstration layout.
- Every screen and export clearly labels synthetic data and prototype limitations.

## Acceptance outcomes

The prototype is acceptable when a fresh developer can install, migrate, seed/reset, and run it; the full journey and exports work without an API key; historical runs survive assumption edits; main charts reconcile to engine results; Backtest Lab uses the same functions as forward runs; and lint, typecheck, unit/integration tests, Playwright journeys, and production build have been run successfully and recorded.
