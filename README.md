# Treasury Scenario Studio

The editable [six-slide discussion draft](deliverables/Treasury%20Scenario%20Studio%20-%20discussion%20draft.pptx) explains the workflow, treasury feedback, pilot plan, and ongoing maintenance.

Treasury Scenario Studio is a local-first working prototype that turns business judgment into reviewable assumptions, explicit monthly scenario paths, and deterministic interest-rate and NII outcomes for a six-product synthetic USD portfolio.

Interest-rate and NII sensitivity, plus a synthetic hedge/EVE optimizer, are the implemented prototype scope. Liquidity and CCAR are future extensions.

> **Synthetic demonstration data — not a regulatory model or forecast.**

The product journey is **Capture → Structure → Scenario → Calculate → Validate**. A persistent, contextual **Scenario Copilot** can explain the current page and select grounded facts, while the deterministic TypeScript engine alone calculates balances, rates, interest, NII, attribution, backtest metrics, and constrained multi-scenario optimization proposals.

## Quick start

Prerequisites: Node.js 20.9 or newer and Corepack/pnpm.

```powershell
corepack pnpm install
corepack pnpm run setup
corepack pnpm db:reset
corepack pnpm dev
```

Open [http://localhost:3000](http://localhost:3000), select **Run the guided demo**, and follow the on-screen six-step presenter rail. The presentation view removes navigation chrome while keeping Scenario Copilot available:

1. `/capture` — answer or review the synthetic savings interview.
2. `/hypotheses` — inspect evidence, approve an assumption, and see version history.
3. `/scenarios` — choose Rapid easing, review its factor paths, and accept the documented ambiguity; or use the balance-sheet optimizer to compare treasury hedge strategies across scenarios. Choose earnings with an EVE-loss cap, or value with an NII floor.
4. `/outcomes` — run the deterministic scenario and inspect NII, product contribution, attribution, and reconciliation.
5. `/backtest` — review the 36-month synthetic replay and create a business-owner follow-up without applying a calibration automatically.
6. `/brief` — open the executive summary and print/export the demonstration result.

`DEMO_MODE=true` is the default and completes the entire journey, including Scenario Copilot, offline with deterministic mock AI responses. An OpenAI key is optional. To use the live provider, enter a replacement key only through the masked `pnpm run setup` prompt (or place it in `.env.local`), set `DEMO_MODE=false`, and restart the server; never use a `NEXT_PUBLIC_*` variable for a secret.

## Hosted demo from GitHub

See [the maintenance and pilot runbook](docs/MAINTENANCE.md) for ownership, release checks, feedback measures, and the path to durable storage before broader use.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ValentinMendezOW/treasury-scenario-studio)

The committed `render.yaml` deploys the full Next.js application from GitHub as a free Render web service. Authorize Render for this private repository, choose a shared `DEMO_ACCESS_PASSWORD`, and give reviewers the generated `onrender.com` URL plus that password. The branded access page creates an eight-hour signed, HTTP-only session. The hosted build uses Mock AI unless a new server-side `OPENAI_API_KEY` is configured and `DEMO_MODE` is set to `false`.

The free service sleeps after 15 idle minutes and can take about a minute to wake. Its synthetic SQLite state is shared while the instance is running and resets on every restart or redeploy, so use it as a single-presenter prototype rather than durable multi-user software.

## Command reference

The package scripts are the authoritative command surface:

```powershell
pnpm install        # install dependencies
pnpm run setup      # masked local environment setup; preserves existing values by default
pnpm db:migrate     # apply committed SQLite migrations
pnpm db:seed        # idempotently load the synthetic portfolio and scenarios
pnpm db:reset       # recreate and seed the local demonstration database
pnpm dev            # start the local development server
pnpm lint           # run ESLint
pnpm typecheck      # run strict TypeScript checks
pnpm test           # run Vitest unit and integration tests
pnpm test:e2e       # run the Playwright journeys
pnpm build          # create a production build
pnpm start          # serve the production build
pnpm verify         # lint, typecheck, unit/integration tests, and build
```

If `pnpm` is not yet on `PATH`, prefix commands with `corepack`, for example `corepack pnpm db:reset`.

## Local configuration

`pnpm run setup` writes only `.env.local`, verifies that the file is Git-ignored, masks credential input, and keeps every existing value unless replacement is explicitly confirmed. (`pnpm setup` without `run` is pnpm's own environment command.) Available settings are documented in `.env.example`:

- `OPENAI_API_KEY` — optional, server-side only.
- `OPENAI_MODEL` — optional model override.
- `DATABASE_URL` — local SQLite URL; default `file:./data/treasury-scenario.db`.
- `DEMO_MODE` — `true` for deterministic offline behavior.
- `NEXT_PUBLIC_APP_NAME` and `NEXT_PUBLIC_DEMO_BANNER` — non-secret app-shell name and top-banner settings; the footer disclosure remains visible.
- `MAX_UPLOAD_MB` — server-side upload limit.
- `DEPLOYMENT_DATABASE_URL` — reserved for a future hosted adapter; unused by this local prototype.

No real bank, customer, counterparty, or employee data belongs in this prototype.

## Persistence and auditability

The committed migration is under `drizzle/`. `pnpm db:reset` removes only the configured `.db`/`.sqlite` file and its SQLite sidecars, then migrates and reloads deterministic synthetic seeds.

Rates use fixed-scale integer micro-units at the database boundary (`0.0425` becomes `42500`); money uses integer cents. Each run persists:

- the scenario and scenario version;
- an immutable JSON assumption snapshot and snapshot version;
- the deterministic engine version;
- all product-month results; and
- an audit event identifying the actor and action.

Approving or editing an assumption creates a new row and supersedes the prior row. Historical run snapshots do not change when the current assumption book changes.

The prototype's governed, engine-active product parameters are **Middle beta, Repricing lag, Rate floor, and Volume elasticity**. Every run reads those values only from exact persisted assumption versions; unknown/rejected values block calculation, and draft versions require an explicit run confirmation. Other seeded behavioral settings (such as inflection points, regional beta bands, caps, migration shares, and runoff rules) remain fixed synthetic model configuration pending domain review. Interview proposals such as reference rate and price setter are stored as informational metadata and are visibly labeled as not consumed by the current engine.

The local API surface is:

- `GET /api/health` — database, demo-provider, and engine status without exposing secrets.
- `GET /api/state` — hydrated synthetic application state.
- `GET|POST|PATCH|DELETE /api/assumptions` — list, create, version/approve, or reject assumptions.
- `POST /api/interviews` — persist guided interview messages; resume state is read through `/api/state`.
- `POST /api/scenarios` — save a reviewable scenario draft and confirmed monthly paths.
- `GET|POST /api/runs` — retrieve runs or atomically create a confirmed scenario and deterministic run.
- `POST /api/follow-ups` — create calibration-approval and business-owner work items; current state is read through `/api/state`.
- `GET /api/ai/status` and `POST /api/ai/interview|scenario|calibration|narrative|document|copilot` — provider status and typed AI/document services; calculations and mutations remain outside this boundary.
- `GET /api/exports?type=hypotheses|run|audit|backtests&format=json|csv` — labeled JSON/CSV exports (`runId` is required for run exports). Run JSON retains the full selected-run artifact; run CSV emits formula-safe metadata, the complete immutable snapshot, confirmed paths, governed assumptions and draft confirmations, product and portfolio results, migrations, and attribution with explicit units.

Mutation endpoints validate `Origin` against `Host`, bound JSON request sizes, validate payloads with Zod, and write audit events in the same SQLite transaction as the governed change.

## Project layout

- `src/lib/engine/` — pure deterministic financial calculations.
- `src/lib/ai/` — server-only AI contracts, providers, validation, and mock fixtures.
- `src/db/` and `drizzle/` — SQLite schema, connection, and migrations.
- `src/app/` — App Router screens and validated server endpoints.
- `src/components/` — accessible presentation and charts; no financial formulas.
- `src/lib/seeds.ts` — synthetic products, scenarios, assumptions, and 36-month history.
- `tests/` and `e2e/` — unit/integration and Playwright verification.
- `docs/` — product, architecture, model, AI-contract, demo, and limitations documentation.

See `docs/MODELING.md` for formulas and sign conventions, `docs/DEMO-SCRIPT.md` for the narrated flow, and `docs/ASSUMPTIONS-AND-LIMITATIONS.md` before presenting results.
