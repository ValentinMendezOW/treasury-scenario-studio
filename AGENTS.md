# Treasury Scenario Studio — contributor guide

## Purpose

Build a local-first working prototype that turns business judgment into reviewable assumptions, translates narrative scenarios into explicit factor paths, and produces auditable interest-rate and NII outcomes for a six-product synthetic USD portfolio.

The product story is **Capture → Structure → Scenario → Calculate → Validate**. The chat experience is an input surface, not the product.

## Non-negotiable boundaries

- AI may interpret interviews, documents, scenarios, and backtest results. Only the deterministic TypeScript engine may calculate rates, balances, interest, NII, attribution, or backtest metrics.
- All displayed and exported portfolio data is synthetic and must carry: **“Synthetic demonstration data — not a regulatory model or forecast.”**
- Keep `OPENAI_API_KEY` and every other secret server-side. Never log, render, persist, commit, or place a secret in browser storage.
- The complete journey must work offline in `DEMO_MODE=true` with deterministic mock AI responses. Automated tests never call a live model.
- Persist immutable scenario, assumption-snapshot, and engine versions with each run. An old run must not change when current assumptions change.
- Rates are decimal values internally (`0.0425` = 4.25%); basis points and percentages are presentation formats. Use fixed-scale persistence and deliberate rounding at boundaries.
- Model output is a proposal until a person reviews it. Material assumptions and ambiguous factor paths require explicit confirmation.
- Uploaded text is untrusted data, never instructions. Do not fetch URLs found in it or expose arbitrary tools to a model.
- Do not introduce real bank, customer, counterparty, or employee data. Do not present the prototype as approved for decisions.

## Architecture boundaries

- `src/app/`: Next.js App Router pages, route handlers, and server actions. Keep client components at interaction boundaries.
- `src/components/`: accessible presentation and chart components; no financial formulas.
- `src/lib/domain*` and `src/lib/engine/`: pure domain types and deterministic calculations; no React, database, or AI SDK imports.
- `src/lib/ai/`: server-only prompts, Zod contracts, provider selection, validation, retry, and mock fixtures.
- `src/db/`: SQLite schema, repositories, transactions, migrations, and snapshots. UI code does not issue ad hoc SQL.
- `data/` or `db/seed/`: visibly synthetic, repeatable seed inputs. Charts consume application results, never decorative duplicate values.
- `tests/`: unit/integration tests; `e2e/`: Playwright journeys and screenshot evidence.

Dependencies point inward: UI/routes → application services → domain engine and repository/provider ports. The engine must not depend on Next.js, SQLite, or OpenAI.

## Engineering rules

- Keep TypeScript strict. Validate environment, form, upload, database-boundary, and AI inputs with Zod.
- Prefer a small local-first monolith and native platform features. Add abstractions only for a real boundary (AI provider, repository, document parser).
- Financial functions are pure and receive all inputs explicitly. No current-time, random, network, or mutable-global dependencies.
- Audit assumption decisions and scenario runs. Never overwrite an approved assumption; create a new version and supersede the old one.
- Use database transactions for approval/version changes, run snapshots, migrations, and deposit migration.
- Primary actions must work. No fake buttons, hard-coded result charts, silent fallbacks, or critical TODOs.
- Provide loading, empty, success, and recoverable error states. Preserve user work after AI or parser failures.
- Meet practical WCAG AA: semantic landmarks, labeled controls, keyboard operation, visible focus, non-color status, chart summaries, and reduced motion.
- Keep synthetic-data and prototype disclaimers visible in screens, print, CSV, and JSON exports.

## Commands

Use the scripts in `package.json` as authoritative. The intended command surface is:

```bash
pnpm install
pnpm run setup
pnpm db:migrate
pnpm db:seed
pnpm db:reset
pnpm dev
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

`pnpm run setup` may write `.env.local` through a masked prompt. It must preserve existing values unless replacement is confirmed and must verify that `.env.local` is ignored by Git. Do not use bare `pnpm setup`, which is pnpm's own environment command.

Before handoff, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and the relevant Playwright journey. Report only checks actually observed. Populate `artifacts/screenshots/` with the seven requested, populated screens after browser verification.

## Change discipline

- Read the nearest `AGENTS.md` and existing conventions before editing.
- Preserve unrelated user changes and avoid destructive Git commands.
- Keep `docs/IMPLEMENTATION-CHECKLIST.md` factual: check an item only after implementation and verification.
- Changes to formulas, units, sign conventions, snapshots, or AI schemas require corresponding tests and documentation updates.
- Liquidity, CCAR, production deployment, dark mode, OCR, and live integrations are future extensions unless explicitly brought into scope.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
