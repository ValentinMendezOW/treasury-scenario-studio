import type {
  AssetLiabilityType,
  AttributionBridge,
  DecimalRate,
  MoneyAmount,
} from "../domain";
import {
  RATE_SCALE,
  divideRounded,
  fromMinorUnits,
  sumMoney,
  toMinorUnits,
  toRateUnits,
} from "./decimal";

export interface ProductMonthCalculation {
  openingBalance: MoneyAmount;
  closingBalance: MoneyAmount;
  averageBalance: MoneyAmount;
  interestAmount: MoneyAmount;
  niiContribution: MoneyAmount;
}

export function averageBalance(
  openingBalance: MoneyAmount,
  closingBalance: MoneyAmount,
): MoneyAmount {
  return fromMinorUnits(
    divideRounded(toMinorUnits(openingBalance) + toMinorUnits(closingBalance), 2n),
  );
}

/** Annual rate divided into twelve equal forecast periods. */
export function monthlyInterestAmount(
  balance: MoneyAmount,
  annualRate: DecimalRate,
): MoneyAmount {
  const cents = divideRounded(
    toMinorUnits(balance) * toRateUnits(annualRate),
    BigInt(RATE_SCALE) * 12n,
  );
  return fromMinorUnits(cents);
}

export function signedNii(
  interestAmount: MoneyAmount,
  type: AssetLiabilityType,
): MoneyAmount {
  return fromMinorUnits(
    toMinorUnits(interestAmount) * (type === "asset" ? 1n : -1n),
  );
}

export function calculateProductMonth(
  openingBalance: MoneyAmount,
  closingBalance: MoneyAmount,
  annualRate: DecimalRate,
  type: AssetLiabilityType,
): ProductMonthCalculation {
  const average = averageBalance(openingBalance, closingBalance);
  const interestAmount = monthlyInterestAmount(average, annualRate);
  return {
    openingBalance,
    closingBalance,
    averageBalance: average,
    interestAmount,
    niiContribution: signedNii(interestAmount, type),
  };
}

/**
 * Standard price-volume bridge. Interaction is retained as the cent-rounded
 * residual, which guarantees the displayed bridge reconciles exactly.
 */
export function calculateNiiAttribution(
  baselineAverageBalance: MoneyAmount,
  baselineRate: DecimalRate,
  scenarioAverageBalance: MoneyAmount,
  scenarioRate: DecimalRate,
  type: AssetLiabilityType,
): AttributionBridge {
  const baselineNii = signedNii(
    monthlyInterestAmount(baselineAverageBalance, baselineRate),
    type,
  );
  const scenarioNii = signedNii(
    monthlyInterestAmount(scenarioAverageBalance, scenarioRate),
    type,
  );
  const priceEffect = signedNii(
    monthlyInterestAmount(
      baselineAverageBalance,
      scenarioRate - baselineRate,
    ),
    type,
  );
  const volumeEffect = signedNii(
    monthlyInterestAmount(
      scenarioAverageBalance - baselineAverageBalance,
      baselineRate,
    ),
    type,
  );
  const interactionEffect = fromMinorUnits(
    toMinorUnits(scenarioNii) -
      toMinorUnits(baselineNii) -
      toMinorUnits(priceEffect) -
      toMinorUnits(volumeEffect),
  );
  return {
    baselineNii,
    priceEffect,
    volumeEffect,
    interactionEffect,
    scenarioNii,
  };
}

export function aggregateAttribution(
  bridges: readonly AttributionBridge[],
): AttributionBridge {
  return {
    baselineNii: sumMoney(bridges.map((value) => value.baselineNii)),
    priceEffect: sumMoney(bridges.map((value) => value.priceEffect)),
    volumeEffect: sumMoney(bridges.map((value) => value.volumeEffect)),
    interactionEffect: sumMoney(bridges.map((value) => value.interactionEffect)),
    scenarioNii: sumMoney(bridges.map((value) => value.scenarioNii)),
  };
}

export function reconcilePortfolioNii(
  productContributions: readonly MoneyAmount[],
): MoneyAmount {
  return sumMoney(productContributions);
}

export function attributionReconciles(bridge: AttributionBridge): boolean {
  return (
    toMinorUnits(bridge.baselineNii) +
      toMinorUnits(bridge.priceEffect) +
      toMinorUnits(bridge.volumeEffect) +
      toMinorUnits(bridge.interactionEffect) ===
    toMinorUnits(bridge.scenarioNii)
  );
}
