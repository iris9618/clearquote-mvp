import { compareQuotes } from "../src/compare.js";
import { buildComparisonExport, downloadComparisonJson } from "../src/export.js";

function quote(name, texts) {
  return {
    id: name,
    name,
    pages: [{ pageNumber: 1, lines: texts }],
    lines: texts.map((text, index) => ({ text, page: 1, line: index + 1 })),
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function runExportTests() {
  const results = [];
  const test = async (name, callback) => {
    await callback();
    results.push(name);
  };
  const result = compareQuotes([
    quote("Supplier A.pdf", [
      "Quoted total: $1,200",
      "EXCLUSIONS: internal handling note not included",
      "CONFIDENTIAL FOOTER OUTSIDE COMPARISON",
    ]),
    quote("Supplier B.pdf", ["Total price: $1,250", "Warranty: 2 years"]),
  ]);
  const exportedAt = "2026-01-02T03:04:05.000Z";
  const data = buildComparisonExport(result, exportedAt);

  await test("exports normalized quote values and source citations", () => {
    const total = data.comparisons.find((row) => row.key === "total");
    assert(data.schemaVersion === 1, "export schema version should be present");
    assert(data.exportedAt === exportedAt, "export timestamp should be preserved");
    assert(data.suppliers.length === 2, "supplier names should be included");
    assert(total.values[0].amount === 1200, "normalized amount should be included");
    assert(total.values[0].currency === "USD", "normalized currency should be included");
    assert(total.values[0].citation.page === 1 && total.values[0].citation.line === 1, "page and line citation should be included");
  });

  await test("exports missing and exclusion flags without extracted source text", () => {
    const serialized = JSON.stringify(data);
    const warranty = data.comparisons.find((row) => row.key === "warranty");
    assert(warranty.values[0] === null, "unstated warranty should remain missing");
    assert(warranty.flags.some((flag) => flag.type === "missing"), "missing information should be flagged");
    assert(data.exclusions.length === 1, "potential exclusions should be exported");
    assert(data.exclusions[0].type === "potential-exclusion", "exclusion should be visibly typed");
    assert(data.exclusions[0].citation.page === 1 && data.exclusions[0].citation.line === 2, "exclusion citation should be included");
    assert(!serialized.includes("CONFIDENTIAL FOOTER"), "uncompared extracted text must not be exported");
    assert(!serialized.includes("internal handling note"), "exclusion source text must not be exported");
    assert(!serialized.includes('"pages"') && !serialized.includes('"lines"'), "full extracted page and line collections must not be exported");
  });

  await test("downloads a local JSON Blob and revokes its object URL", async () => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const originalClick = HTMLAnchorElement.prototype.click;
    let capturedBlob;
    let capturedLink;
    let revokedUrl;
    URL.createObjectURL = (blob) => {
      capturedBlob = blob;
      return "blob:clearquote-export-test";
    };
    URL.revokeObjectURL = (url) => { revokedUrl = url; };
    HTMLAnchorElement.prototype.click = function click() { capturedLink = this; };
    try {
      downloadComparisonJson(data);
      assert(capturedBlob.type === "application/json", "download should use an application/json Blob");
      assert(capturedLink.download === "clearquote-comparison.json", "download filename should be clear");
      assert(capturedLink.href === "blob:clearquote-export-test", "download should use the local Blob URL");
      assert(!revokedUrl, "object URL revocation should wait until after the click");
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      assert(revokedUrl === "blob:clearquote-export-test", "object URL should be revoked");
      const downloaded = JSON.parse(await capturedBlob.text());
      assert(downloaded.schemaVersion === 1, "downloaded Blob should contain the comparison JSON");
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      HTMLAnchorElement.prototype.click = originalClick;
    }
  });

  return results;
}
