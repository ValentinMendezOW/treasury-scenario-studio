# Keeping Treasury Scenario Studio alive

This is the operating plan for a controlled colleague/client pilot. Assign the roles below before extending access. The pilot continues to use synthetic inputs and human-reviewed proposals.

> Synthetic demonstration data — not a regulatory model or forecast.

## Ownership

| Role | Accountable for |
|---|---|
| Product owner | Pilot scope, access list, feedback priority, success measures, and rollout decision. |
| Treasury methodology owner | Product behavior, scenario severity, NII/EVE conventions, hedge constraints, and assumption approvals. |
| Technical maintainer | Repository, releases, availability, database recovery, dependencies, and incident response. |
| AI service owner | Server-side credentials, model/prompt versions, quality regressions, usage, and API budget. |
| Independent reviewer | Checks material assumption/model changes and pilot evidence before wider use. |

One person may cover several roles during the pilot, but a material methodology change still needs a second reviewer.

## Current hosting and the persistence gate

The live Render service's Free plan and `corepack pnpm db:reset && corepack pnpm start` command were confirmed on 7 October 2026. The committed `render.yaml` configures SQLite at `file:/tmp/treasury-scenario-studio.db`. That start command recreates the synthetic database: interview turns, approved versions, custom scenarios, runs, and follow-ups from the previous instance do not survive a restart. Browser state is not a durable backup.

Render Free services also lose local files on restart, redeploy, or idle spin-down; they sleep after 15 idle minutes and typically need about one minute to wake. Export useful pilot evidence before ending a session and warm the app before a scheduled presentation. These platform facts were checked against [Render Free documentation](https://render.com/docs/free) on 7 October 2026. Confirm dashboard settings against the committed configuration before changing hosting or retention promises.

For a durable single-presenter pilot, the smallest upgrade path is a paid web service with a persistent disk mounted at `/var/data`, `DATABASE_URL=file:/var/data/treasury-scenario-studio.db`, and a migrate-then-start command. Seed once on an empty database; do not run `db:reset` or routinely reseed a database containing pilot work. The current seed command upserts fixed synthetic inputs and seeded scenarios/results. Move any session evidence explicitly before switching the service. No paid upgrade or disk has been purchased as part of this work.

Add a daily consistent SQLite backup and a pre-release backup, retain copies outside the service, and test recovery before promising retention. A disk only persists its mounted path, serves one instance, and introduces brief deployment downtime. Render provides disk snapshots, but database-aware backups and tested restores remain necessary. See [Render persistent disks](https://render.com/docs/disks). For concurrent users or enterprise use, select managed durable storage and implement the repository adapter, individual access, retention, and audit controls before rollout; the current adapter accepts SQLite only.

## Cadence

| When | Minimum activity | Owner |
|---|---|---|
| Before each demo | Open the live link, check access and `/api/health`, verify the intended AI mode, complete one capture/scenario/run journey, and export session evidence. | Technical maintainer |
| Weekly during the pilot | Triage feedback; review AI failures, latency, token usage/cost, Render usage, and dependency/security notices. | Product owner + AI service owner + technical maintainer |
| Monthly | Review assumptions and confidence gaps with product owners; replay rate/volume backtests; review hedge duration, EVE normalization, and target/constraint behavior. Approve new versions explicitly. | Treasury methodology owner + independent reviewer |
| Every prompt, model, or engine change | Run the fixed regression set, compare to the approved baseline, and review changed answers/results. | AI service owner or technical maintainer + methodology owner |
| Quarterly, or after a material incident | Restore a backup in an isolated environment, review access and credentials, refresh the maintenance backlog, and reassess readiness for wider use. | Technical maintainer + product owner |

Backtesting synthetic history checks workflow and consistency, not empirical accuracy. Any move to real data needs a separately approved data and model-validation scope.

## Release and rollback

1. Record the change, reviewer, affected assumptions/formulas/prompts, and expected behavior. Commit the lockfile; use `pnpm install --frozen-lockfile` for reproducible releases.
2. Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and the relevant `pnpm test:e2e` journeys. Automated tests use `DEMO_MODE=true` and never call a live model. Formula/unit/schema changes need matching checks and model documentation.
3. Review populated browser screenshots, preserved-work error states, exports, immutable historical runs, and the human approval gate. In a durable environment, take a consistent database backup and confirm migration compatibility first.
4. Push the reviewed release to the connected GitHub branch, confirm Render is live on that commit, and smoke-test authenticated pages, one governed calculation, and one live AI interaction when live mode is intended. Retain release evidence and the previous successful commit/deploy.
5. If results, access, or AI behavior regress, pause the pilot and roll back to a recent successful Render deploy. Check the AI mode/model and relevant environment settings after rollback. Render Dashboard rollback disables automatic deploys; reenable them after the fix. Code rollback does not undo persisted database migrations or restore data, so use the tested database recovery plan when necessary. See [Render rollback documentation](https://render.com/docs/rollbacks).

With the current Free/reset configuration, rollback also starts a fresh seeded database. Export first whenever the application is still accessible.

## AI operations

- Keep `OPENAI_API_KEY` only in the server environment. Use a dedicated project credential, restrict access to operators who need it, replace exposed/revoked credentials, and rotate according to the agreed key policy. Check live mode after any environment edit: `DEMO_MODE=false` plus a configured key selects OpenAI; `DEMO_MODE=true` forces the offline provider.
- Pin the approved `OPENAI_MODEL` in Render. Treat a model, system prompt, schema, or grounding-policy change as a release. Review interview recovery after off-topic turns, prompt-injection attempts, missing evidence, scenario ambiguity, unsupported questions, and grounded Copilot answers. Include representative legitimate answers so stronger guardrails do not block normal treasury work.
- Track requests, failures, repair attempts, latency, token usage, and cost by service/model. Review the provider dashboard against an agreed monthly budget and alert threshold. The application records request metadata and token usage when available; budget monitoring and alerting are operator responsibilities, not an implemented spend cap.
- Keep live evaluation separate from automated tests and run it on synthetic examples with bounded volume. AI proposals remain subject to human review; financial calculations stay in the deterministic engine. Never log credentials or full uploaded evidence in operational telemetry.

## Pilot feedback and rollout decision

Use one shared issue list with page/step, expected behavior, actual behavior, synthetic reproduction, screenshot, severity, owner, and disposition. Keep credentials and confidential information out of tickets. Treat calculation/traceability defects as release blockers; prioritize confusing flows and legitimate-answer failures before cosmetic polish.

Ask colleagues and friendly clients to complete the same scripted journey independently. Record baseline versus demo time, manual interventions/rework, scenario coverage, evidence completeness, answer-grounding defects, and whether they can explain a result back to its approved assumptions. Record hedge recommendations as reviewable proposals, including infeasible constraints and model limitations. Do not infer realized FTE savings from a successful demonstration.

The immediate next step is a short controlled pilot, followed by a readout and ranked backlog. Broader rollout requires agreed success thresholds, resolved material defects, an assigned owner/capacity, durable recovery, access controls suited to the audience, and treasury methodology sign-off. Liquidity, CCAR, real data, and execution of hedge trades require separate scope and approval.
