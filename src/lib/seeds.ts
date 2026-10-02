export type ReviewStatus = "approved" | "draft" | "follow-up" | "rejected" | "unknown";

export interface StudioProduct {
  id: string;
  shortName: string;
  name: string;
  segment: string;
  productType: string;
  side: "asset" | "liability";
  balance: number;
  baseClientRate: number;
  referenceRateId: string;
  rateType: "fixed" | "floating" | "administered";
  pricingMechanic: "ftp-only" | "ftp-plus-margin" | "full-client-rate";
  pricingScope: "whole-book" | "new-and-renewal" | "new-production-only";
  priceSetter: "market" | "bank" | "contract";
  lowerInflectionRate: number;
  upperInflectionRate: number;
  betaLow: number;
  betaMid: number;
  betaHigh: number;
  floor: number;
  cap: number;
  lagMonths: number;
  elasticity: number;
  volumeMin: number;
  volumeMax: number;
  volumeLagMonths: number;
  /** Monthly structural runoff before scenario-sensitive volume response. */
  monthlyRunoffRate: number;
  /** Explicit scenario factor used by the bounded volume response. */
  volumeDriverFactorId: string;
  volumeDirection: "positive" | "negative";
  migrationDestination?: string;
  migrationShare?: number;
  competitorRelationship: string;
  amortization: string;
  confidence: number;
  source: string;
  provenance: string;
  status: ReviewStatus;
  owner: string;
  lastReviewDate: string;
  sensitiveComponent: string;
}

export interface StudioScenario {
  id: string;
  name: string;
  narrative: string;
  summary: string;
  horizonMonths: number;
  confidence: number;
  paths: Record<string, number[]>;
  sourceSentences: Record<string, string>;
  ambiguities: string[];
}

export interface HistoricalPoint {
  month: string;
  policyRate: number;
  sofr: number;
  primeRate: number;
  competitorRate: number;
  mortgageRate: number;
  savingsObservedRate: number;
  savingsPredictedRate: number;
  savingsObservedBalance: number;
  savingsPredictedBalance: number;
}

export const riskFactors = [
  { id: "policy-rate", name: "Policy rate", unit: "%", category: "Market rate", baseValue: 0.0525 },
  { id: "sofr", name: "SOFR", unit: "%", category: "Market rate", baseValue: 0.0531 },
  { id: "prime-rate", name: "Prime rate", unit: "%", category: "Market rate", baseValue: 0.085 },
  { id: "mortgage-rate", name: "30Y mortgage rate", unit: "%", category: "Market rate", baseValue: 0.0675 },
  { id: "competitor-rate", name: "Competitor deposit offer", unit: "%", category: "Competition", baseValue: 0.045 },
  { id: "prepayment-index", name: "Mortgage prepayment index", unit: "index", category: "Behavior", baseValue: 0.85 },
  { id: "retail-savings-beta-multiplier", name: "Savings beta multiplier", unit: "x", category: "Behavior", baseValue: 1 },
  { id: "retail-term-beta-multiplier", name: "Term-deposit beta multiplier", unit: "x", category: "Behavior", baseValue: 1 },
] as const;

export const products: StudioProduct[] = [
  {
    id: "retail-nib-dda", shortName: "Demand deposits", name: "Retail non-interest-bearing demand deposits",
    segment: "Retail", productType: "Demand deposit", side: "liability", balance: 3_200_000_000,
    baseClientRate: 0.0005, referenceRateId: "policy-rate", rateType: "administered", pricingMechanic: "ftp-only", pricingScope: "whole-book",
    priceSetter: "bank", lowerInflectionRate: 0.02, upperInflectionRate: 0.05, betaLow: 0.01, betaMid: 0.03,
    betaHigh: 0.07, floor: 0, cap: 0.005, lagMonths: 3, elasticity: -1.1, volumeMin: 0.86, volumeMax: 1.07,
    volumeLagMonths: 2, monthlyRunoffRate: 0.012, volumeDriverFactorId: "competitor-rate", volumeDirection: "positive",
    migrationDestination: "retail-savings", migrationShare: 0.7,
    competitorRelationship: "Migration accelerates when savings offers exceed the paid DDA rate.",
    amortization: "Behavioral runoff of 1.2% monthly before scenario response.", confidence: 0.72,
    source: "2026 retail deposit workshop", provenance: "Synthetic interview evidence INT-001 turns 4–8",
    status: "approved", owner: "Maya Chen · Head of Everyday Banking", lastReviewDate: "2026-09-18", sensitiveComponent: "FTP only",
  },
  {
    id: "retail-savings", shortName: "Savings", name: "Retail interest-bearing savings",
    segment: "Retail", productType: "Savings deposit", side: "liability", balance: 2_800_000_000,
    baseClientRate: 0.038, referenceRateId: "policy-rate", rateType: "administered", pricingMechanic: "full-client-rate", pricingScope: "whole-book",
    priceSetter: "bank", lowerInflectionRate: 0.025, upperInflectionRate: 0.05, betaLow: 0.22, betaMid: 0.55,
    betaHigh: 0.78, floor: 0.001, cap: 0.065, lagMonths: 2, elasticity: 2.4, volumeMin: 0.85, volumeMax: 1.18,
    volumeLagMonths: 2, monthlyRunoffRate: 0, volumeDriverFactorId: "competitor-rate", volumeDirection: "positive",
    competitorRelationship: "Balances respond to offered-rate gap versus the synthetic competitor index.",
    amortization: "No contractual runoff; modeled through bounded rate-sensitive response.", confidence: 0.78,
    source: "Deposit pricing interview + 36-month fit", provenance: "Synthetic interview INT-002 and history HIST-SAV-01",
    status: "follow-up", owner: "Elena Ruiz · VP, Deposit Pricing", lastReviewDate: "2026-09-19", sensitiveComponent: "Full client rate",
  },
  {
    id: "retail-term", shortName: "Term deposits", name: "Retail term deposits",
    segment: "Retail", productType: "Term deposit", side: "liability", balance: 1_600_000_000,
    baseClientRate: 0.0475, referenceRateId: "competitor-rate", rateType: "fixed", pricingMechanic: "ftp-plus-margin", pricingScope: "new-and-renewal",
    priceSetter: "market", lowerInflectionRate: 0.03, upperInflectionRate: 0.05, betaLow: 0.6, betaMid: 0.86,
    betaHigh: 0.97, floor: 0.005, cap: 0.075, lagMonths: 3, elasticity: 3.1, volumeMin: 0.78, volumeMax: 1.25,
    volumeLagMonths: 1, monthlyRunoffRate: 0.0238, volumeDriverFactorId: "competitor-rate", volumeDirection: "positive",
    competitorRelationship: "New-book pricing follows peer offers; balances roll at weighted maturity.",
    amortization: "8.5% weighted monthly maturity; 72% renews in the baseline.", confidence: 0.83,
    source: "Synthetic pricing committee pack", provenance: "Document DOC-TD-2026-Q3 §§2–4",
    status: "approved", owner: "Elena Ruiz · VP, Deposit Pricing", lastReviewDate: "2026-09-20", sensitiveComponent: "FTP + commercial margin",
  },
  {
    id: "mortgages-fixed", shortName: "Mortgages", name: "Fixed-rate residential mortgages",
    segment: "Consumer", productType: "Residential mortgage", side: "asset", balance: 4_400_000_000,
    baseClientRate: 0.0525, referenceRateId: "mortgage-rate", rateType: "fixed", pricingMechanic: "ftp-plus-margin", pricingScope: "new-production-only",
    priceSetter: "contract", lowerInflectionRate: 0.035, upperInflectionRate: 0.06, betaLow: 0, betaMid: 0,
    betaHigh: 0, floor: 0.0525, cap: 0.0525, lagMonths: 0, elasticity: -1.8, volumeMin: 0.82, volumeMax: 1.03,
    volumeLagMonths: 2, monthlyRunoffRate: 0.0055, volumeDriverFactorId: "prepayment-index", volumeDirection: "negative",
    competitorRelationship: "Existing-book coupon is fixed; market rates affect prepayments and new production only.",
    amortization: "0.55% monthly contractual amortization plus a rate-sensitive prepayment multiplier.", confidence: 0.74,
    source: "Synthetic servicing cohort analysis", provenance: "Historical sample HIST-MTG-01",
    status: "follow-up", owner: "Noah Williams · Mortgage Treasurer", lastReviewDate: "2026-09-16", sensitiveComponent: "Runoff / prepayment",
  },
  {
    id: "heloc-floating", shortName: "HELOC", name: "Floating-rate home-equity lines",
    segment: "Consumer", productType: "Home-equity line", side: "asset", balance: 1_350_000_000,
    baseClientRate: 0.0875, referenceRateId: "prime-rate", rateType: "floating", pricingMechanic: "ftp-plus-margin", pricingScope: "whole-book",
    priceSetter: "contract", lowerInflectionRate: 0.03, upperInflectionRate: 0.08, betaLow: 1, betaMid: 1,
    betaHigh: 1, floor: 0.035, cap: 0.18, lagMonths: 0, elasticity: -0.7, volumeMin: 0.9, volumeMax: 1.1,
    volumeLagMonths: 1, monthlyRunoffRate: 0.01, volumeDriverFactorId: "prime-rate", volumeDirection: "negative",
    competitorRelationship: "Utilization rises modestly as policy rates decline.",
    amortization: "1.0% monthly paydown offset by scenario-sensitive draws.", confidence: 0.91,
    source: "Synthetic contractual terms", provenance: "Document DOC-HELOC-TERMS §5",
    status: "approved", owner: "Ava Patel · Consumer Lending", lastReviewDate: "2026-09-21", sensitiveComponent: "Reference rate; fixed margin",
  },
  {
    id: "commercial-ci", shortName: "C&I loans", name: "Floating-rate commercial and industrial loans",
    segment: "Commercial", productType: "C&I loan", side: "asset", balance: 3_100_000_000,
    baseClientRate: 0.0765, referenceRateId: "sofr", rateType: "floating", pricingMechanic: "ftp-plus-margin", pricingScope: "whole-book",
    priceSetter: "contract", lowerInflectionRate: 0.02, upperInflectionRate: 0.06, betaLow: 0.96, betaMid: 1,
    betaHigh: 1, floor: 0.025, cap: 0.2, lagMonths: 0, elasticity: -0.45, volumeMin: 0.88, volumeMax: 1.08,
    volumeLagMonths: 2, monthlyRunoffRate: 0.007, volumeDriverFactorId: "sofr", volumeDirection: "negative",
    competitorRelationship: "Borrower utilization responds inversely to all-in cost with a two-month lag.",
    amortization: "0.7% contractual monthly runoff before utilization response.", confidence: 0.88,
    source: "Synthetic loan tape and contracts", provenance: "Historical HIST-CI-01 + document DOC-CI-TERMS",
    status: "approved", owner: "Marcus Lee · Commercial Treasury", lastReviewDate: "2026-09-22", sensitiveComponent: "SOFR; fixed margin",
  },
];

const path = (start: number, end: number, moveMonths: number, horizon = 12) =>
  Array.from({ length: horizon }, (_, index) => index < moveMonths
    ? start + (end - start) * ((index + 1) / moveMonths)
    : end);

export const scenarios: StudioScenario[] = [
  {
    id: "rapid-easing", name: "Rapid easing", horizonMonths: 12, confidence: 0.86,
    narrative: "Assume the central bank cuts rates by 150 basis points over the next six months, but deposit competition remains intense for another quarter and mortgage prepayments begin to rise.",
    summary: "Front-loaded policy easing with a sticky deposit market and accelerating mortgage prepayments.",
    paths: {
      "policy-rate": path(0.0525, 0.0375, 6), "sofr": path(0.0531, 0.0382, 6), "prime-rate": path(0.085, 0.07, 6),
      "mortgage-rate": path(0.0675, 0.0555, 9),
      "competitor-rate": [0.047, 0.047, 0.0465, 0.0448, 0.043, 0.0415, 0.04, 0.039, 0.0382, 0.0376, 0.0372, 0.0368],
      "prepayment-index": [0.86, 0.88, 0.92, 0.98, 1.05, 1.12, 1.18, 1.22, 1.25, 1.27, 1.28, 1.3],
    },
    sourceSentences: {
      "policy-rate": "central bank cuts rates by 150 basis points over the next six months",
      "sofr": "central bank cuts rates by 150 basis points over the next six months",
      "prime-rate": "central bank cuts rates by 150 basis points over the next six months",
      "mortgage-rate": "mortgage prepayments begin to rise",
      "competitor-rate": "deposit competition remains intense for another quarter",
      "prepayment-index": "mortgage prepayments begin to rise",
    },
    ambiguities: ["‘Intense’ deposit competition is interpreted as a three-month hold before gradual normalization."],
  },
  {
    id: "higher-for-longer", name: "Higher for longer", horizonMonths: 12, confidence: 0.9,
    narrative: "Policy rates rise 75 basis points over three months and remain elevated. Deposit competition increases and mortgage prepayments slow.",
    summary: "A parallel near-term tightening with persistent funding pressure and slower asset runoff.",
    paths: {
      "policy-rate": path(0.0525, 0.06, 3), "sofr": path(0.0531, 0.0606, 3), "prime-rate": path(0.085, 0.0925, 3),
      "mortgage-rate": path(0.0675, 0.0735, 4), "competitor-rate": path(0.045, 0.053, 4), "prepayment-index": path(0.85, 0.63, 4),
    },
    sourceSentences: {
      "policy-rate": "Policy rates rise 75 basis points over three months and remain elevated.",
      "sofr": "Policy rates rise 75 basis points over three months and remain elevated.",
      "prime-rate": "Policy rates rise 75 basis points over three months and remain elevated.",
      "mortgage-rate": "mortgage prepayments slow", "competitor-rate": "Deposit competition increases",
      "prepayment-index": "mortgage prepayments slow",
    }, ambiguities: [],
  },
  {
    id: "deposit-pressure", name: "Competitive deposit pressure", horizonMonths: 12, confidence: 0.79,
    narrative: "Market deposit offers rise independently of policy. Savings and term-deposit betas increase, and demand-deposit migration accelerates.",
    summary: "Non-policy funding shock that compresses deposit margins and changes mix.",
    paths: {
      "policy-rate": path(0.0525, 0.0525, 1), "sofr": path(0.0531, 0.0531, 1), "prime-rate": path(0.085, 0.085, 1),
      "mortgage-rate": path(0.0675, 0.0675, 1), "competitor-rate": path(0.045, 0.057, 4), "prepayment-index": path(0.85, 0.85, 1),
      "retail-savings-beta-multiplier": path(1, 1.15, 4), "retail-term-beta-multiplier": path(1, 1.1, 4),
    },
    sourceSentences: {
      "policy-rate": "rise independently of policy", "sofr": "rise independently of policy", "prime-rate": "rise independently of policy",
      "mortgage-rate": "rise independently of policy", "competitor-rate": "Market deposit offers rise independently of policy",
      "prepayment-index": "rise independently of policy",
      "retail-savings-beta-multiplier": "Savings betas increase under competitive pressure.",
      "retail-term-beta-multiplier": "Term-deposit betas increase under competitive pressure.",
    }, ambiguities: ["The size of the peer-offer increase is not stated; the central variant assumes 120 bp."],
  },
];

export const assumptions = products.flatMap((product, productIndex) => [
  {
    id: `${product.id}-beta-mid`, productId: product.id, driver: "Rate pass-through", field: "Middle beta",
    value: product.betaMid, unit: "x", confidence: product.confidence, status: product.status,
    owner: product.owner, source: product.source, evidence: product.provenance, version: productIndex % 2 ? 3 : 2,
    material: true, updatedAt: product.lastReviewDate,
  },
  {
    id: `${product.id}-lag`, productId: product.id, driver: "Rate pass-through", field: "Repricing lag",
    value: product.lagMonths, unit: "months", confidence: Math.max(0.62, product.confidence - 0.04), status: product.status === "follow-up" ? "draft" : "approved",
    owner: product.owner, source: product.source, evidence: product.provenance, version: 2, material: true, updatedAt: product.lastReviewDate,
  },
  {
    id: `${product.id}-elasticity`, productId: product.id, driver: "Volume behavior", field: "Volume elasticity",
    value: product.elasticity, unit: "score", confidence: Math.max(0.55, product.confidence - 0.11), status: product.id === "retail-savings" ? "draft" : product.status,
    owner: product.owner, source: "36-month synthetic backtest", evidence: `Backtest ${product.id.toUpperCase()}-2026`, version: 1,
    material: true, updatedAt: product.lastReviewDate,
  },
  {
    id: `${product.id}-floor`, productId: product.id, driver: "Contract", field: "Rate floor",
    value: product.floor, unit: "%", confidence: Math.min(0.98, product.confidence + 0.08), status: "approved",
    owner: product.owner, source: "Synthetic contractual terms", evidence: `Contract extract ${product.id} §rates`, version: 1,
    material: true, updatedAt: product.lastReviewDate,
  },
]);

export const history: HistoricalPoint[] = Array.from({ length: 36 }, (_, index) => {
  const date = new Date(Date.UTC(2023, 9 + index, 1));
  const cycle = Math.sin(index / 4.4);
  const policyRate = index < 10 ? 0.0475 + index * 0.0005 : index < 23 ? 0.0525 : 0.0525 - (index - 22) * 0.00055;
  const competitorRate = Math.max(0.022, policyRate - 0.008 + 0.0018 * cycle);
  const savingsPredictedRate = Math.max(0.001, 0.008 + policyRate * 0.56);
  const savingsObservedRate = Math.max(0.001, savingsPredictedRate + 0.0013 * Math.sin(index * 1.17) - (index === 24 ? 0.0022 : 0));
  const savingsPredictedBalance = 2_460_000_000 + index * 10_200_000 + 78_000_000 * Math.tanh((savingsPredictedRate - competitorRate) * 34);
  const savingsObservedBalance = savingsPredictedBalance * (1 + 0.012 * Math.sin(index * 0.83));
  return {
    month: date.toISOString().slice(0, 7), policyRate, sofr: policyRate + 0.0006, primeRate: policyRate + 0.0325,
    competitorRate, mortgageRate: policyRate + 0.015 + 0.0015 * Math.cos(index / 5), savingsObservedRate,
    savingsPredictedRate, savingsObservedBalance, savingsPredictedBalance,
  };
});

export const SYNTHETIC_LABEL = "Synthetic demonstration data — not a regulatory model or forecast.";
export const PROTOTYPE_DISCLAIMER = "Prototype for demonstration purposes. Uses synthetic data and illustrative behavioral relationships. Not approved for regulatory, pricing, capital, liquidity, or risk-management decisions.";
