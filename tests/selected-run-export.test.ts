import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";
import { serializeSelectedRunCsv, SELECTED_RUN_CSV_UNITS } from "../src/lib/selected-run-export";
import { SYNTHETIC_LABEL } from "../src/lib/seeds";
import { calculateStudioRun } from "../src/lib/studio-model";

describe("selected-run CSV export", () => {
  it("exports every auditable run record and neutralizes spreadsheet formulas", () => {
    const output = structuredClone(calculateStudioRun("rapid-easing", "central"));
    const assumption = output.snapshot.productAssumptions[0]!;
    output.scenario.name = "=HYPERLINK(\"https://invalid.test\")";
    output.snapshot.products[0]!.name = "=Unsafe product name";
    output.confirmedFactorPaths[0]!.sourceSentence = "+SUM(1,1)";
    assumption.status = "draft";
    assumption.textValue = "-formula";
    assumption.sourceExcerpt = "@SUM(1,1)";
    output.snapshot.confirmedDraftAssumptions = [{
      id: assumption.id,
      version: assumption.version,
      confirmedBy: "@reviewer",
      confirmedAt: "2026-09-26T12:00:00.000Z",
    }];

    const csv = serializeSelectedRunCsv(output, SYNTHETIC_LABEL);
    const [, table] = csv.split("\r\n\r\n");
    const rows = parse(table!, { columns: true, skip_empty_lines: true }) as Array<Record<string, string>>;
    const rowsOf = (recordType: string) => rows.filter((row) => row.record_type === recordType);

    expect(csv).toContain(`"disclaimer","${SYNTHETIC_LABEL}"`);
    expect(csv).toContain(`"units","${SELECTED_RUN_CSV_UNITS}"`);
    expect(rowsOf("run_metadata")).toHaveLength(1);
    expect(rowsOf("snapshot_product")).toHaveLength(output.snapshot.products.length);
    expect(rowsOf("rate_sensitivity")).toHaveLength(output.snapshot.rateSensitivities.length);
    expect(rowsOf("volume_sensitivity")).toHaveLength(output.snapshot.volumeSensitivities.length);
    expect(rowsOf("risk_factor")).toHaveLength(output.snapshot.riskFactors.length);
    expect(rowsOf("factor_path")).toHaveLength(output.confirmedFactorPaths.length);
    expect(rowsOf("assumption")).toHaveLength(output.snapshot.productAssumptions.length);
    expect(rowsOf("product_result")).toHaveLength(output.results.length);
    expect(rowsOf("portfolio_month")).toHaveLength(output.monthlyPortfolio.length);
    expect(rowsOf("migration")).toHaveLength(output.migrations.length);
    expect(rowsOf("attribution")).toHaveLength(1);

    expect(rowsOf("run_metadata")[0]).toMatchObject({
      run_id: output.run.id,
      scenario_name: `'${output.scenario.name}`,
      snapshot_version: output.run.assumptionSnapshotVersion,
      engine_version: output.run.engineVersion,
    });
    expect(rowsOf("factor_path")[0]!.source_sentence).toBe("'+SUM(1,1)");
    expect(JSON.parse(rowsOf("snapshot_product")[0]!.record_json)).toEqual(output.snapshot.products[0]);
    expect(JSON.parse(rowsOf("rate_sensitivity")[0]!.record_json)).toEqual(output.snapshot.rateSensitivities[0]);
    expect(JSON.parse(rowsOf("volume_sensitivity")[0]!.record_json)).toEqual(output.snapshot.volumeSensitivities[0]);
    expect(JSON.parse(rowsOf("risk_factor")[0]!.record_json)).toEqual(output.snapshot.riskFactors[0]);
    expect(rowsOf("assumption").find((row) => row.assumption_id === assumption.id)).toMatchObject({
      text_value: "'-formula",
      source_excerpt: "'@SUM(1,1)",
      draft_confirmed: "true",
      draft_confirmed_by: "'@reviewer",
      draft_confirmed_at: "2026-09-26T12:00:00.000Z",
    });
    expect(rowsOf("product_result")[0]).toMatchObject({
      run_id: output.run.id,
      product_id: output.results[0]!.productId,
      baseline_nii: String(output.results[0]!.baselineNii),
    });
  });
});
