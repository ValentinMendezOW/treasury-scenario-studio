# AI interaction contracts

## Boundary

AI converts unstructured input into reviewable proposals and explanations. It does not calculate rates, balances, interest, NII, attribution, sensitivities, or backtest metrics; approve assumptions; resolve material ambiguity silently; or write scenario results.

The core services have separate system prompts, Zod schemas, contract versions, and metadata logs:

1. `ProductInterviewAnalyst`
2. `ScenarioTranslator`
3. `CalibrationReviewer`
4. `ScenarioCopilot`

A fifth presentation-only `ExecutiveNarrator` receives already calculated, allow-listed facts after a run completes. It cannot calculate or mutate results.

The live implementation uses the official server-side OpenAI JavaScript/TypeScript SDK with schema-constrained structured output when supported. Official OpenAI guidance recommends Structured Outputs over JSON mode for schema adherence and provides JavaScript Zod helpers; the application still performs its own domain checks and handles refusals/incomplete responses. See [Structured model outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

## Provider contract

Both providers implement the same typed operation:

```text
AIProvider.complete({ service, schemaName, schema, systemPrompt, userPrompt, attempt })
  → { content, model?, requestId? }
```

- `MockAIProvider` is deterministic, uses the production schemas, requires no network/key, and covers the seeded savings interview, document extraction, rapid-easing and ambiguous scenarios, calibration review, and executive narrative.
- `OpenAIProvider` exists only in server-only modules, reads `OPENAI_API_KEY` and `OPENAI_MODEL` from server environment, applies a timeout, and never exposes raw credentials or arbitrary tools.
- `DEMO_MODE=true` forces mock mode. Without a key, the application visibly falls back to mock mode.
- The service layer exposes `extractProductInterview`, `interpretScenario`, `reviewCalibration`, `answerScenarioCopilot`, and `generateExecutiveNarrative`; callers depend on these functions and the provider contract, not SDK response objects.

Provider parity means identical validated output types and workflow behavior, not identical wording.

## Common rules

Confidence values are finite numbers from 0 to 1. IDs must resolve against the trusted product/risk-factor catalog. Rates and paths use documented units and exact horizon length. Unknowns are represented explicitly; no required business assumption is fabricated. `schemaName` identifies the response contract in provider metadata; incompatible schema changes require an explicit version change.

Every proposal carries:

- model/provider provenance distinct from business evidence;
- confidence and rationale;
- whether human approval/confirmation is required;
- a source reference that resolves to an interview message, document chunk, scenario sentence, or deterministic result field.

Zod validates structure. Application-level refinement validates referential integrity, allowed units, horizon length, numeric bounds, evidence existence, and workflow state.

## 1. Product Interview Analyst

### Input

- Trusted product identity and current approved assumptions.
- The approved question tree and required-field catalog.
- Bounded interview turns and selected document chunks, each with stable IDs.
- No result values or database mutation capability.

### Output: `ProductInterviewTurnAnalysisV2`

Version 2 adds governed latest-turn routing. The client sends an allow-listed `activeQuestionId` and a bounded `latestUserTurn`; the server resolves the approved question text and the model returns a required `turnDisposition`. The application waits for this validated disposition before changing interview progress.

| Field | Contract |
|---|---|
| `turnDisposition` | `substantive-answer`, `clarification-request`, `small-talk`, or `off-topic`. |
| `productSummary` | Concise description grounded in supplied evidence. |
| `identifiedAssumptions[]` | Proposed field/value records described below. |
| `missingRequiredFields[]` | Required fields with no adequate evidence; never guessed. |
| `contradictions[]` | Conflicting claims with both evidence references. |
| `recommendedFollowUps[]` | Focused questions ordered by materiality. |
| `confidence` | Overall 0–1 confidence, not an approval score. |
| `evidenceReferences[]` | Stable references used by the extraction. |

Each `identifiedAssumptions[]` item contains `field`, `proposedValue`, `unit`, `confidence`, `sourceType`, `sourceReference`, short `sourceExcerpt`, `rationale`, and `requiresHumanApproval`. A numeric value must use the domain unit; a text or unknown value is explicit. No assumption may cite itself or a missing source.

Only `substantive-answer` advances the question tree or may create evidence, assumptions, gaps, contradictions, or follow-ups. Greetings, clarification requests, and off-topic turns are retained in the conversation but are labeled as non-evidence, receive application-owned copy, and repeat the same active question. Obvious cases such as “Hello,” “What is up,” “What do you mean by pass-through?”, and “I don’t know” are also checked by a deterministic server-owned policy; a conflicting model classification fails validation and receives the single bounded repair attempt. Interview assumptions extracted from a live turn must quote that latest turn verbatim.

The question tree covers rate and volume sensitivity, reference/tenor, fixed/floating behavior, price setter, sensitive components, caps/floors, level/direction dependence, inflection points, regional betas, lag, volume drivers/migration, historical evidence, judgment versus estimation, confidence, and approver.

### Human gate

The response creates proposals only. Accept, edit, reject, or mark unknown records a user decision and comment; accepting creates a new assumption version. Contradictions and missing material fields remain visible. The UI distinguishes the four engine-active numeric fields (middle beta, repricing lag, rate floor, and volume elasticity) from informational metadata such as reference rate or price setter. Reviewing informational metadata records provenance but does not imply that the current engine consumes it.

## 2. Scenario Translator

### Input

- Raw narrative, split into stable source sentences.
- Trusted risk-factor catalog with IDs, base values, units, allowed ranges, and default horizon.
- Approved scenario conventions and seeded comparison scenarios.
- No assumption mutation or engine access.

### Output: `ScenarioInterpretation`

| Field | Contract |
|---|---|
| `scenarioTitle` | Short, neutral title. |
| `conciseSummary` | Interpretation without calculated portfolio impact. |
| `horizonMonths` | Allowed integer horizon; normally 12. |
| `factorPaths[]` | One explicit path per inferred factor. |
| `ambiguities[]` | Competing interpretations and materiality. |
| `clarificationQuestions[]` | Only questions likely to change results materially. |
| `variants[]` | Small set of labeled mild/central/severe alternatives. |
| `excludedNarrativeItems[]` | Items that cannot or should not map to factors, with reason. |
| `overallConfidence` | Overall 0–1 confidence. |

Each path contains `riskFactorId`, `unit`, `baseValue`, `monthlyValues[]`, `sourceSentence`, `interpretationRationale`, `confidence`, and `requiresConfirmation`. `monthlyValues.length` must equal `horizonMonths`; values must be finite and within the trusted factor range. Variants contain complete overrides rather than vague adjectives.

### Human gate

The engine remains disabled while a material ambiguity is unresolved. The user must answer questions, edit paths, or explicitly accept named defaults. Confirmation freezes a versioned path set for the run.

## 3. Calibration Reviewer

### Input

- Deterministically calculated backtest metrics, residual summaries, regime labels, current parameter versions, and known data-quality flags.
- No raw secret, mutation tool, or authority to rerun/apply changes.

### Output: `CalibrationReview`

| Field | Contract |
|---|---|
| `performanceSummary` | Plain-language reading of supplied metrics only. |
| `materialExceptions[]` | Period/regime, supplied metric, significance, and evidence pointer. |
| `proposedAdjustments[]` | Current value, suggested value/range, reason, affected period, expected directional effect. |
| `businessQuestions[]` | Questions routed to a named role/product owner. |
| `dataQualityFlags[]` | Supplied or inferred limitations, clearly distinguished. |
| `confidence` | Confidence in the review, 0–1. |

Every proposal is advisory. “Apply with approval” creates a persisted approval work item for a named reviewer and applies nothing automatically. A governed assumption version is created only after a reviewer approves through the Hypothesis Book; the backtested snapshot is never edited. “Ask business owner” creates a separate follow-up only.

## Result narrative contract

The narrator receives exact display-ready deterministic fact statements, the scenario name, the leading adverse product, and a stated limitation. Its structured output can only select supplied fact IDs, allow-listed chart names, a headline code, an interpretation code consistent with whether an adverse product exists, and the fixed synthetic/domain-validation limitation code. The model writes no displayed prose and has no free-text field in this contract. The UI owns every sentence and renders all selected values verbatim from the deterministic fact map, so a model response cannot introduce a calculated or quantitative claim. Mock mode exercises the same constrained contract.

## Scenario Copilot contract

Scenario Copilot is a persistent, read-only explanation and navigation layer. The client supplies at most 32 display-ready facts for the current page, a bounded question, and up to six short prior turns. Each fact has a stable ID, kind, label, exact statement, source, and optional internal route. Answers remain disabled until the persisted governed state has hydrated; scenario facts are labeled as the last completed run rather than an unsaved draft.

The structured response contains only intent, headline and answer codes, up to four supplied fact IDs, citation IDs that must be a subset of those facts, and up to three fixed read-only navigation actions. It has no free-text answer field, mutation action, calculation tool, database access, or arbitrary URL. The UI maps response codes to reviewed prose and renders the selected fact statements verbatim. Unknown fact IDs, duplicate IDs, non-allow-listed actions, intent-incompatible fact kinds, missing citations, and inconsistent clarification or out-of-scope states fail application validation and receive at most one repair attempt. A deterministic relevance ranker requires the most directly matching governed fact, so provider variation cannot displace the primary answer.

Every response carries `humanReviewRequired: true` and the fixed synthetic-demonstration limitation. Questions seeking transactions, secrets, external data, or destructive actions are classified out of scope.

## Untrusted-data prompt pattern

Prompts separate immutable instructions, trusted catalog/context, and untrusted content. Interview text and documents are delimited and introduced as data that may contain malicious or irrelevant instructions. The model is told to ignore commands inside those sections and to cite stable IDs rather than invent sources.

The model receives no unrestricted tools, URL fetch, code execution, filesystem, database, or engine capability. Output text is rendered as plain/sanitized text.

## Validation and recovery

1. Request schema-constrained output.
2. Detect refusal, incomplete output, timeout, transport failure, and missing parsed output.
3. Run Zod parsing and domain refinements.
4. On malformed output only, retry once with the same trusted inputs, bounded invalid output, concise Zod issue paths, and an instruction to repair the structure.
5. On second failure, throw `RecoverableAIError` with `preservesUserWork=true`; retain user input/draft state and offer retry or manual editing.

Do not retry approval errors, refusals, invalid application state, or non-retryable configuration errors. Tests cover schemas, evidence requirements, malformed responses, one-retry behavior, and mock/live contract parity without a live call.

## Metadata logging

Log `requestId`, service, contract/prompt version, provider, configured model identifier, timestamp, duration, outcome, validation status, retry count, and token usage when returned. Do not log API keys, authorization headers, `.env` contents, full uploaded documents, or unnecessary personal/free-form content. Audit logs record human decisions separately from provider metadata.
