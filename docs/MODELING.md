# Deterministic modeling specification

## Purpose and conventions

The engine illustrates monthly interest-rate and NII sensitivity; it is not a regulatory, pricing, capital, liquidity, or forecasting model. It is pure TypeScript with explicit inputs and no dependency on AI, UI, database, clock, network, or randomness.

- Rates are decimals internally: `0.0525` means 5.25%; 100 bp = `0.01`.
- Balances and interest are USD. Persist at a fixed declared scale and round only at persistence/display boundaries.
- Horizon is 12 monthly periods. The prototype uses `1/12` accrual; no day-count/calendar convention is implied.
- Asset interest is positive NII; liability interest expense is negative NII.
- Parameters outside their allowed ranges fail validation; they are not silently corrected.

## Piecewise rate response

Let lower and upper inflection rates be `L < U`, and regional betas be `βlow`, `βmid`, and `βhigh`. Define the continuous antiderivative anchored at `L`:

```text
G(r) = βlow × (r − L)                                      when r ≤ L
     = βmid × (r − L)                                      when L < r ≤ U
     = βmid × (U − L) + βhigh × (r − U)                    when r > U
```

For base reference rate `r0` and scenario rate `rt`:

```text
passThroughChange(t) = G(rt) − G(r0)
```

This integrates every crossed region, works for upward and downward shocks, and is continuous at both inflection points. It must not be replaced by `final shock × final-region beta`.

The unlagged target client rate is selected by the product pricing mechanic:

- **Full-client-rate / market-set:** `baseClientRate + passThroughChange`.
- **Floating with fixed margin:** `scenarioReferenceRate + (baseClientRate − baseReferenceRate)`.
- **FTP plus margin:** pass-through applies to the configured sensitive component; any configured commercial-margin adjustment is added explicitly.
- **FTP-only:** only the internal FTP component reprices; absent a separately approved client-price rule, the external client rate stays at base. This decomposition is illustrative.
- **Bank-set commercial margin:** use an explicit, approved margin path; never infer one inside the engine.

Finally apply contractual bounds:

```text
boundedTarget = min(rateCap, max(rateFloor, unboundedTarget))
```

## Repricing lag

Lag is transparent exponential convergence. For target rate `Tt`, prior realized rate `Ct−1`, and integer lag `k ≥ 0`:

```text
Ct = Tt                                           when k = 0
Ct = Ct−1 + (Tt − Ct−1) / k                     when k > 0
```

The same rule may be applied to target balance for `adjustmentLagMonths`. This is a smoothing convention, not a literal contractual schedule. Tests cover zero lag, convergence, changing targets, caps/floors, and both shock directions.

## Product pricing application scope

The Hypothesis Book distinguishes where a pricing relationship applies:

- **Whole book:** the reviewed pricing relationship applies to the modeled outstanding balance.
- **New and renewed balances:** term-deposit pricing applies as balances mature or renew; weighted maturity and repricing lag proxy how the offer enters the book.
- **New production only:** the mortgage offer curve follows the 30-year mortgage reference plus margin, while the existing-book coupon remains fixed in current-book NII. New-production flows are not mixed into the outstanding mortgage balance until a governed production-flow assumption is added.

The scope label is a control, not permission to apply a new-production curve to an existing contractual balance.

## Bounded volume response

Let the pricing gap be `g = offeredClientRate − competitorRate`, direction `d ∈ {−1, +1}`, and elasticity `e ≥ 0`. Calculate:

```text
u = tanh(d × e × g)              // −1 < u < 1

desiredMultiplier = 1 + u × (upperBoundMultiplier − 1)    when u ≥ 0
desiredMultiplier = 1 + u × (1 − lowerBoundMultiplier)    when u < 0
```

Thus the multiplier stays between approved lower and upper bounds and equals 1 at a zero gap. The desired balance is based on the run’s opening/base balance, then converges using the volume lag rule. Runoff, amortization, and prepayment are explicit product inputs applied once per period; their prototype behaviors are illustrative.

### Deposit migration

For fungible deposits, an approved share of eligible source outflow may migrate to savings or term deposits:

```text
migration(source → destination) = eligibleOutflow × migrationShare
```

For each month, total destination inflows must exactly equal migration removed from sources at engine precision. Organic growth/runoff is shown separately so migration conservation is testable and visible.

## Monthly balances, interest, and NII

For product `p` and month `t`:

```text
averageBalance = (openingBalance + closingBalance) / 2
interestAmount = averageBalance × clientRate / 12
niiContribution = interestAmount × sign
sign = +1 for assets, −1 for liabilities
```

The run stores opening/average/closing balance, reference/client rates, volume change, interest, and NII per product/month. Portfolio NII must reconcile exactly, within the declared rounding tolerance, to the sum of product contributions. A failed reconciliation invalidates the run.

## Price, volume, and interaction attribution

Evaluate the same interest function using baseline/scenario rate and balance pairs:

```text
B  = NII(baseline balance, baseline rate)
P* = NII(baseline balance, scenario rate)
V* = NII(scenario balance, baseline rate)
S  = NII(scenario balance, scenario rate)

price effect       = P* − B
volume effect      = V* − B
interaction effect = S − P* − V* + B
```

Therefore `B + price + volume + interaction = S`. The bridge is calculated at the lowest stored grain and then summed, preserving the asset/liability sign convention.

## Baseline and scenario comparison

A scenario run uses identical product identities, horizon, opening balances, and assumption snapshot for baseline and scenario calculations; only confirmed scenario factor paths differ. Comparison views must compare compatible run definitions and disclose if engine or snapshot versions differ.

## Balance-sheet optimizer

The Scenario Studio optimizer performs a bounded deterministic search. For each eligible ordered pair on the same side of the balance sheet, it shifts the selected share of the source balance to the destination, preserves total asset or liability balances, reruns every selected seeded scenario through the same engine, and ranks the proposal by either average annual NII or worst-case annual NII. It evaluates one reallocation at a time and never persists or applies the result. The output remains a synthetic proposal requiring human review.

## Backtesting

Historical replay supplies observed reference/competitor paths and the assumption version effective for the test period to the same rate and volume functions. For observations `yt` and predictions `ŷt`:

```text
MAE  = mean(|ŷt − yt|)
RMSE = sqrt(mean((ŷt − yt)²))
directional accuracy = share(sign(ŷt − yt−1) = sign(yt − yt−1))
```

Report units and sample count. Segment performance by documented rate regimes without changing the underlying observations. Calibration output is advisory; applying it requires human approval and a new assumption version.

## Reproducibility

Each run persists:

- scenario ID and version, narrative, confirmed monthly factor paths;
- immutable assumption snapshot ID/version and all effective parameters;
- product/opening-balance inputs and horizon;
- engine semantic version and run timestamp;
- monthly results, attribution, migrations, and reconciliation status.

Re-rendering a historical run reads stored results and snapshot identity. Recalculation is a new run, never an overwrite.

## Required invariant tests

- Piecewise continuity and correct integration across both inflection points.
- Upward/downward shocks, caps/floors, and zero/nonzero lag.
- Bounded volume response and zero-gap neutrality.
- Deposit migration conservation.
- Asset/liability signs and product-to-portfolio NII reconciliation.
- Attribution bridge equality.
- Same inputs plus engine version produce the same outputs.
- A saved run remains unchanged after assumption edits.
- Optimizer proposals preserve same-side total balances, cover every selected scenario, and do not mutate the governed snapshot.
