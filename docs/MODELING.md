# Deterministic modeling specification

## Purpose and conventions

The engine illustrates monthly interest-rate and NII sensitivity, with a synthetic hedge/EVE overlay. Engine version 1.1.0 uses the actual borrower coupon change for floating-loan volume response, including caps, floors, and lag. Existing saved runs retain their stored engine versions and results. Financial functions are pure TypeScript with explicit inputs and no dependency on AI, UI, database, clock, network, or randomness.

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

The shared `productVolumeSignal` specifies the driver by product:

- Savings and term deposits: offered client rate minus the competitor offer. With the competitor offer held constant, increasing the bank's offered rate increases the bounded balance response.
- Floating HELOC and C&I loans: realized borrower coupon minus the base borrower coupon. Increasing the borrowing rate reduces the bounded demand response. The realized coupon includes pricing caps, floors, and lag.
- Existing fixed-rate mortgages: the prepayment-index change remains the runoff driver. Higher new-offer borrowing rates reduce new lending demand, but new production is not modeled in the existing contractual book. Slower prepayments can increase retained existing balances. The Hypothesis Book separates these effects explicitly.

The graph uses the same signal as the engine. Deposit competition and mortgage runoff must not be represented as a universal response to the absolute level of the policy rate.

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

## Treasury hedge optimizer

The Scenario Studio optimizer holds product balances and reviewed assumptions constant while evaluating a synthetic swap overlay across at least two selected seeded scenarios. There is no recommendation to expand or shrink a lending/deposit product. All calculations occur in the deterministic engine.

Two objectives are available:

- **Earnings:** maximize the minimum 12-month NII across the selected scenarios, subject to worst adverse EVE change being no more than the selected percentage of synthetic Tier 1 capital.
- **Value:** minimize the largest adverse EVE change, subject to every selected scenario meeting an absolute 12-month NII floor. An omitted floor preserves the current hedge book's worst-case NII.

The default 10% EVE limit is a user-specified illustrative risk tolerance, not a regulatory threshold. EVE loss means `max(0, -scenarioDeltaEve)`; favorable value changes are not counted as losses. The denominator is visibly disclosed synthetic Tier 1 capital of USD 1.25 billion.

### Synthetic swap cash flows and value

For monthly floating rate `r`, fixed rate `k`, and notional `N`:

```text
pay-fixed / receive-floating income = N × (r - k) / 12
receive-fixed / pay-floating income = N × (k - r) / 12
```

NII adds monthly swap settlements to the same portfolio NII engine over 12 months. Swap notionals are never exchanged. Fixed rates are the synthetic base SOFR rate, representing par swaps on the flat assumed curve, not executable quotes.

EVE discounts starting-book coupons and principal through declared maturity:

```text
PV = sum(cashflow[t] / (1 + discountRate / 12)^t)
EVE = PV(assets) - PV(liabilities) + PV(net swap coupons)
deltaEVE = scenarioEVE - baseEVE
```

The flat discount curve takes scenario month-12 SOFR as a time-zero shock. Endpoint product factors set future coupon targets, with reviewed repricing rules and lag. Existing mortgages and term deposits retain fixed coupons. Remaining principal is repaid at assumed maturity. EVE runs off the starting book without new business, migration, or scenario-dependent prepayments; NII retains the existing volume behavior. Declared behavioral maturities are 36 months for DDA/savings, 12 for term deposits, 120 for mortgages, 60 for HELOC, and 36 for C&I.

### Search, controls, and limitations

Current synthetic swaps occupy one-, three-, and seven-year buckets. A deterministic grid evaluates 125 combinations of changes up to USD 500 million per bucket in USD 250 million steps, with a disclosed total gross notional cap. A zero-change candidate participates. If no candidate meets the constraint, the UI reports infeasibility and shows current positions for reference without a trade recommendation. No search mutates assumptions, balances, persisted runs, or hedge positions.

Maturity-bucket exposure includes asset, liability, and hedge present values plus an actual repriced value change for a parallel one-basis-point rise. This is a parallel sensitivity grouped by declared maturity, not key-rate duration.

The six-product book has no separate investment portfolio. Recommendations therefore adjust the treasury overlay against modeled fixed/floating exposures. Full yield curves, basis risk, optionality, transaction costs, collateral, hedge accounting, investment securities, and bank-calibrated cash flows require a later reviewed extension. This proxy is not the Basel standardized IRRBB calculation.

Conceptual references: [Basel EVE definition](https://www.bis.org/publications/fsi-summary-irrbb-pillar-2-standardised-framework-executive-summary) and [Federal Reserve swap guidance, section 4325.1](https://www.federalreserve.gov/boarddocs/supmanual/trading.pdf).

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
- Deposit responses rise with their own offered-rate advantage, and floating-loan responses fall with the actual borrowing-rate change.
- Hedge cashflow direction, zero-shock par value, fixed/floating coupon behavior, terminal principal, maturity-bucket reconciliation, both objectives/constraints, infeasibility, and snapshot immutability.
