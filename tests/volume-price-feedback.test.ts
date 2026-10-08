import { describe, expect, it } from "vitest";
import { productVolumeSignal, volumeMultiplierFromSensitivity } from "../src/lib/engine";
import { buildSnapshot, calculateStudioRun } from "../src/lib/studio-model";

describe("product own-price volume feedback", () => {
  it("increases remunerated deposit volume with own pricing while preserving competition effects", () => {
    const snapshot = buildSnapshot();
    for (const id of ["retail-savings", "retail-term"]) {
      const product = snapshot.products.find((item) => item.id === id)!;
      const sensitivity = snapshot.volumeSensitivities.find((item) => item.productId === id)!;
      const competitor = snapshot.riskFactors.find((item) => item.id === sensitivity.driverFactorId)!.baseValue;
      const response = (ownChange: number, competitorChange = 0) => volumeMultiplierFromSensitivity(
        productVolumeSignal(product, product.baseClientRate + ownChange, competitor + competitorChange, competitor),
        0,
        sensitivity,
      );
      expect(response(-0.01)).toBeLessThan(response(0));
      expect(response(0.01)).toBeGreaterThan(response(0));
      expect(response(0, 0.01)).toBeLessThan(response(0));
      expect(response(0.01, 0.01)).toBe(1);
    }
  });

  it("decreases floating lending demand with the actual borrower coupon, after caps and floors", () => {
    const snapshot = buildSnapshot();
    for (const id of ["heloc-floating", "commercial-ci"]) {
      const product = snapshot.products.find((item) => item.id === id)!;
      const sensitivity = snapshot.volumeSensitivities.find((item) => item.productId === id)!;
      const driver = snapshot.riskFactors.find((item) => item.id === sensitivity.driverFactorId)!.baseValue;
      const response = (ownChange: number) => volumeMultiplierFromSensitivity(
        productVolumeSignal(product, product.baseClientRate + ownChange, driver, driver),
        0,
        sensitivity,
      );
      expect(response(-0.01)).toBeGreaterThan(1);
      expect(response(0.01)).toBeLessThan(1);
      const rate = snapshot.rateSensitivities.find((item) => item.productId === id)!;
      rate.rateFloor = product.baseClientRate;
      rate.rateCap = product.baseClientRate;
    }
    const capped = calculateStudioRun("higher-for-longer", "central", {}, { snapshot });
    expect(capped.run.engineVersion).toBe("1.1.0");
    for (const row of capped.results.filter((item) => ["heloc-floating", "commercial-ci"].includes(item.productId))) {
      expect(row.clientRate).toBe(snapshot.products.find((item) => item.id === row.productId)!.baseClientRate);
      expect(row.volumeChange).toBe(0);
    }
  });

  it("keeps fixed-mortgage contractual prepayment separate from new-loan demand", () => {
    const snapshot = buildSnapshot();
    const product = snapshot.products.find((item) => item.id === "mortgages-fixed")!;
    const sensitivity = snapshot.volumeSensitivities.find((item) => item.productId === product.id)!;
    const baseDriver = snapshot.riskFactors.find((item) => item.id === sensitivity.driverFactorId)!.baseValue;
    expect(productVolumeSignal(product, product.baseClientRate + 0.01, baseDriver, baseDriver)).toBe(0);
    const prepaymentSignal = productVolumeSignal(product, product.baseClientRate, baseDriver + 0.2, baseDriver);
    expect(volumeMultiplierFromSensitivity(prepaymentSignal, 0, sensitivity)).toBeLessThan(1);
    const easing = calculateStudioRun("rapid-easing", "central", {}, { snapshot });
    const flatPrepayment = calculateStudioRun("rapid-easing", "central", {}, {
      snapshot,
      pathOverrides: { "prepayment-index": Array(12).fill(baseDriver) as number[] },
    });
    expect(easing.results.filter((item) => item.productId === product.id).at(-1)!.balance)
      .toBeLessThan(flatPrepayment.results.filter((item) => item.productId === product.id).at(-1)!.balance);
  });
});
