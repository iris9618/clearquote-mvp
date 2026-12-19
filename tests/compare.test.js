import { compareQuotes, formatAmount } from "../src/compare.js";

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

export function runComparisonTests() {
  const results = [];
  const test = (name, callback) => {
    callback();
    results.push(name);
  };

  test("normalizes recognized totals and keeps source locations", () => {
    const result = compareQuotes([
      quote("a.pdf", ["Quoted total: $9,150"]),
      quote("b.pdf", ["Total price: $9,800"]),
    ]);
    const row = result.rows.find((item) => item.key === "total");
    assert(row.values[0].amount === 9150, "first total should normalize to a number");
    assert(row.values[1].amount === 9800, "second total should normalize to a number");
    assert(row.values[0].source.page === 1 && row.values[0].source.line === 1, "source page and line should be preserved");
    assert(formatAmount(row.values[0]) === "USD 9,150", "currency should be normalized for display");
  });

  test("marks missing details instead of inferring them", () => {
    const result = compareQuotes([
      quote("a.pdf", ["Warranty: 2 years", "Quoted total: $100"]),
      quote("b.pdf", ["Quoted total: $120"]),
    ]);
    const warranty = result.rows.find((item) => item.key === "warranty");
    assert(warranty.values[1] === null, "unstated warranty should remain missing");
    assert(warranty.flags.some((flag) => flag.type === "missing"), "missing warranty should be flagged");
  });

  test("surfaces exclusion wording as a review prompt with its citation", () => {
    const result = compareQuotes([
      quote("a.pdf", ["Quoted total: $100", "EXCLUSIONS: plumbing relocation"]),
      quote("b.pdf", ["Quoted total: $120"]),
    ]);
    assert(result.exclusions.length === 1, "one exclusion should be detected");
    assert(result.exclusions[0].source.page === 1 && result.exclusions[0].source.line === 2, "exclusion location should be preserved");
  });

  test("flags differing scope and line-item descriptions for verification", () => {
    const result = compareQuotes([
      quote("a.pdf", ["Cabinet installation: $100", "Cabinet demolition: $30"]),
      quote("b.pdf", ["Cabinet fitting: $120", "Cabinet removal: $35"]),
    ]);
    assert(result.ambiguous.length >= 2, "possible scope and line-item matches should be reported");
    assert(result.rows.some((row) => row.key === "installation" && row.flags.length), "scope differences should be flagged");
    assert(result.rows.some((row) => row.group === "Quoted line items" && row.flags.length), "similar line items should be flagged");
  });

  return results;
}
