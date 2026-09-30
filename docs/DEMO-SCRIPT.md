# Guided demonstration script

## Objective

In 10–12 minutes, show that Treasury Scenario Studio is a governed scenario-intelligence workflow—not merely a chatbot—and demonstrate the traceable path from business evidence to a reproducible NII result. Scenario Copilot is the conversational layer across the workflow; governed data and the deterministic engine remain the system of record.

Use mock mode for a reliable offline demo unless live AI is specifically required. Never paste an API key into the browser or screen share; configure it locally with the masked setup command.

## Before the meeting

```bash
pnpm install
pnpm run setup
pnpm db:migrate
pnpm db:reset
pnpm dev
```

Verify the setup status shows database connected, seed loaded, parser available, and either Mock AI or configured OpenAI. Open at a 1440×900 viewport. Confirm every page and export says **“Synthetic demonstration data — not a regulatory model or forecast.”** Close developer tooling and clear unrelated notifications.

## Storyboard

### 1. Command center — 60 seconds

Open the home page and point to the three executive messages, then the five-stage pipeline: Capture, Hypothesis Book, Scenario Studio, Outcomes, and Backtest Lab. Select **Run the guided demo** to enter presentation mode; use the presenter rail rather than the sidebar for the remainder of the walkthrough.

Say: “This is a structured workflow. AI accelerates interpretation, but a deterministic, versioned engine owns every financial number.”

Open **Scenario Copilot** once and ask, “What should I review first?” Point out that its answer is assembled from allow-listed page facts, contains direct workflow links, and cannot change an assumption or run a model.

### 2. Capture business judgment — 90 seconds

Select **Retail interest-bearing savings** and resume the seeded interview. Answer a focused rate or volume question using a quick response, then show the optional supporting-document path.

Point out the live assumptions panel: proposed value, units, confidence, evidence excerpt, and source. Accept one assumption, edit the middle beta, and mark another item unknown. Show that uncertainty is preserved rather than silently filled.

Say: “The analyst moves from transcription and spreadsheet plumbing to review, challenge, and approval.”

### 3. Govern the Hypothesis Book — 75 seconds

Open **Hypothesis Book**. Filter to savings and show the newly versioned decisions, evidence, owner, confidence, status, and outstanding question. Expand version history and the pass-through curve; identify lower/upper inflection points and the three beta regions.

Emphasize that material risk parameters cannot be bulk-approved and that prior versions remain available.

### 4. Translate an executive scenario — 90 seconds

Open **Scenario Studio** and enter:

> Assume the central bank cuts rates by 150 basis points over the next six months, but deposit competition remains intense for another quarter and mortgage prepayments begin to rise.

Run interpretation. Show the source sentence beside each monthly factor path, confidence, material ambiguity, and mild/central/severe variants. Resolve or explicitly accept the suggested central defaults, then confirm the central interpretation.

Say: “The words are converted into editable numbers before calculation. Nothing material is hidden in a prompt.”

### 5. Calculate and explain outcomes — 2 minutes

Run the scenario. While it executes, point out the stored scenario, assumption snapshot, and engine versions. In **Outcomes**, show:

- scenario NII and change from baseline;
- balance and average client-rate movement;
- product-contribution waterfall and monthly baseline/scenario path;
- product-by-factor heatmap;
- price, volume, and interaction reconciliation;
- deposit migration and leading assumption sensitivities.

Use **Show assumptions behind this number** on a material contribution. Trace it back to the confirmed factor path, assumption version, and evidence. Do not memorize a fixed result value; read the value calculated by the selected seeded run.

Ask Scenario Copilot, “What drove this result?” The panel should cite exact calculated facts and route to Outcomes or Backtest Lab. Emphasize that the model selects evidence; it does not author or calculate the displayed numbers.

### 6. Change, rerun, compare — 75 seconds

Open the savings assumption detail, change the middle beta, state why it is a sensitivity rather than a recommended calibration, and rerun. Show the delta from the prior run and confirm the prior run still renders unchanged. Compare the central and severe variants.

Say: “Faster exploration does not sacrifice reproducibility; every comparison names the scenario, snapshot, and engine version.”

### 7. Validate and route gaps — 75 seconds

Open **Backtest Lab** for savings. Show actual versus predicted client rate and balance, residuals, MAE, RMSE, directional accuracy, and regime performance. Review the suggested calibration, decline automatic application, and choose **Ask business owner**.

Point out that the same behavioral functions power forward scenarios and historical replay; AI explains exceptions but cannot apply a parameter.

### 8. Executive handoff — 60 seconds

Open the **Executive Brief** for the selected run. Show confirmed paths, portfolio impact, drivers, sensitivities, confidence gaps, backtest note, methodology, versions, and disclaimer. Preview browser print, then export CSV and JSON and confirm they identify the same run.

Close with the value hypotheses: fewer manual analyst steps, faster scenario turnaround, broader scenario coverage, and direct traceability from business assumption to result. Describe liquidity and CCAR as future extensions, not delivered modules.

## Presenter checkpoints

- Never claim a calculated amount that is not visible in the selected run.
- Call model text a proposal or interpretation; call engine values calculated results.
- If live AI is slow or unavailable, switch visibly to Mock AI and continue the same workflow.
- If an upload fails, explain the supported type/size boundary and continue with seeded evidence.
- If a run fails reconciliation, do not show it as complete; preserve inputs and use the last valid run.
- Do not imply measured FTE savings, production readiness, or regulatory approval.
