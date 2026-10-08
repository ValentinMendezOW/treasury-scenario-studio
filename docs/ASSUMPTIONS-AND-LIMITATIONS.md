# Assumptions and limitations

## Working assumptions

| Area | Prototype assumption |
|---|---|
| Repository | Greenfield, local-first application using pnpm. |
| Runtime | Next.js App Router, strict TypeScript, React, Tailwind CSS, and SQLite. |
| Deployment | Local prototype and protected Render demonstration; current free hosting resets synthetic state on restart or redeploy. |
| Users | Trusted demonstration reviewers with shared access; no enterprise identity or entitlement model. |
| Branding | Neutral original product mark and supplied palette; no bank logo or client assets. |
| Data | Entirely synthetic USD portfolio with six representative products and at least 36 months of fictional history. |
| Forecast | Twelve monthly periods; simplified `1/12` accrual. |
| AI | `DEMO_MODE=true` by default; deterministic mock responses when no server-side key is configured. |
| Model | Environment-configurable; no model name is assumed in business logic. |
| Evidence | TXT, Markdown, CSV, DOCX, and text-based PDF within configured size/MIME limits; no OCR. |
| Financial scope | Interest-rate and NII sensitivity with a synthetic hedge/EVE overlay. Liquidity and CCAR are future extensions. |
| Behavior | Piecewise rate pass-through, smoothed lag, bounded S-shaped volume response, and simplified migration/runoff. |
| Pricing scope | Whole-book, new-and-renewal, or new-production-only application is disclosed by product; mortgage existing-book coupons remain separate from the displayed new-production offer curve. |
| Governance | Human confirmation is required for material assumptions, ambiguity defaults, and calibration changes. |

### Engine-active assumption boundary

Four current, versioned product assumptions are consumed by the calculation engine: **Middle beta, Repricing lag, Rate floor, and Volume elasticity**. Run creation resolves those values from the persisted governed book; it accepts no browser-supplied numeric override. Unknown or rejected engine-active values block calculation, while each draft must be confirmed by exact product, assumption type, and version and is recorded in the immutable snapshot.

Reference-rate and price-setter proposals captured from interviews are informational product metadata in this prototype. They can be reviewed and versioned for traceability, but are labeled non-engine-active and do not change a run. Inflection points, low/high beta bands, caps, volume bounds/lags, migration shares, runoff, prepayment, and amortization remain fixed synthetic model configuration. They require domain review and migration into the governed register before a broader model claim is appropriate.

## Model limitations

- This is an illustrative behavioral engine, not a validated ALM, regulatory, pricing, capital, liquidity, or forecasting model.
- Product definitions aggregate heterogeneous accounts; they do not model customer-level optionality, cohorts, vintages, segments, currencies, or legal entities.
- Monthly `1/12` accrual omits calendars, day-count conventions, compounding, settlement, taxes, fees, credit loss, hedge accounting, and detailed FTP treatment.
- Rate curves use a small set of synthetic factors rather than full tenor/basis/option-adjusted term structures.
- Lag is a transparent smoothing rule, not necessarily contractual repricing or empirically estimated decay.
- Volume response and migration are bounded illustrative relationships. Non-fungible amortization, runoff, and prepayment are simplified.
- Deposit migration conservation covers modeled transfers only; organic growth, runoff, and unmodeled destinations may change total balances.
- Attribution is an arithmetic price/volume/interaction bridge. It is not causal inference.
- Backtests use synthetic observations and do not demonstrate predictive performance on real portfolios.
- Sensitivity rankings depend on selected perturbations and do not represent a probability distribution or stress-test severity calibration.
- Only the four parameters named above are editable through the governed calculation path; the remaining fixed synthetic configuration is visible for review but is not yet fully parameter-governed.
- The optimizer compares synthetic swap changes in three maturity buckets against seeded central paths. EVE uses flat endpoint curves, behavioral maturity proxies, and disclosed synthetic Tier 1 capital. It does not represent full ALM valuation, a regulatory framework, executable quotes, hedge accounting, collateral, or transaction costs, and it never applies a recommendation.
- Deposit own-price responses assume a competitor offer held constant. Floating lending demand decreases with the actual borrower-rate change. Existing mortgage prepayment/retention remains separate from new lending demand; no new-production flow has been silently added.

## AI limitations

- Model output may misinterpret evidence, omit context, or express unjustified confidence even when its JSON shape is valid.
- Evidence references prove traceability to supplied text, not that the source is correct or sufficient.
- Prompt-injection controls reduce risk but do not make arbitrary documents trusted. Uploads remain bounded untrusted data.
- Mock responses demonstrate workflow parity, not live-model quality.
- AI never supplies authoritative assumptions, resolves material ambiguity without confirmation, calculates financial results, or applies calibration automatically.
- Executive narratives are limited to the calculated values supplied to them; users must still review wording and limitations.

## Technology and operating limitations

- SQLite and local file storage suit a single-machine demo, not concurrent production workloads, high availability, disaster recovery, or enterprise retention.
- Production concerns are intentionally absent: identity and access management, segregation of duties, encryption/key management policy, centralized audit retention, monitoring, model-risk controls, data lineage integration, and change/release governance.
- Local request throttling is not a distributed abuse-control system.
- Document extraction quality varies by source formatting. Scanned/image-only PDFs are unsupported.
- Browser print-to-PDF may vary slightly by browser and printer settings.
- The prototype does not promise deployment portability until a target environment and controls are selected.

## Claim limitations

The proposed value proposition—reducing a process staffed by five analysts, increasing speed, and broadening coverage—is a hypothesis demonstrated through workflow design. The prototype does not quantify realized FTE reduction, cost savings, turnaround improvement, model accuracy, or control effectiveness. Those claims require baseline measurement, time-and-motion evidence, user testing, and client validation.

## Required domain review before broader use

- Product balances, reference factors, base rates, price-setting rules, and asset/liability signs.
- Inflection points, regional betas, floors/caps, repricing and volume lags.
- Competitor-rate definition, elasticity scale/direction, migration eligibility/shares, runoff, prepayment, and amortization.
- Day-count and NII conventions, baseline definition, attribution method, rounding tolerance, and FTP interpretation.
- Scenario path construction, severity, factor bounds, ambiguity materiality, and confidence thresholds.
- Backtest windows, missing-data handling, regimes, metrics, and calibration governance.
- Approval roles, evidence standards, retention, audit, security, and model-risk classification.
- Swap instruments and maturities, discount/forward curves, behavioral cash flows, EVE denominator and risk limits, investment portfolio exposure, transaction costs, collateral, and hedge accounting.

## Mandatory disclosure

Every screen, print view, CSV, and JSON export must state:

> Synthetic demonstration data — not a regulatory model or forecast.

The application must also visibly state:

> Prototype for demonstration purposes. Uses synthetic data and illustrative behavioral relationships. Not approved for regulatory, pricing, capital, liquidity, or risk-management decisions.
