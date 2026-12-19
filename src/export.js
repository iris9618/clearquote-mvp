function citationFor(source) {
  if (!Number.isInteger(source?.page) || !Number.isInteger(source?.line)) return null;
  return { page: source.page, line: source.line };
}

function exportFlag(flag) {
  const type = flag.type === "missing" ? "missing" : "possible-match";
  return {
    type,
    message: type === "missing"
      ? "Not stated in every quote."
      : "Possible match; verify against the cited source.",
  };
}

export function buildComparisonExport(result, exportedAt = new Date().toISOString()) {
  const missingRowCount = result.rows.filter((row) => row.values.some((value) => !value)).length;

  return {
    schemaVersion: 1,
    exportedAt,
    suppliers: result.quotes.map((quote) => ({
      id: quote.id,
      name: quote.name,
      pageCount: quote.pages.length,
    })),
    summary: {
      reviewCount: result.reviewCount,
      missingRowCount,
      possibleMatchCount: result.ambiguous.length,
      exclusionCount: result.exclusions.length,
    },
    comparisons: result.rows.map((row) => ({
      key: row.key,
      label: row.label,
      group: row.group,
      values: row.values.map((value, index) => {
        if (!value) return null;
        return {
          supplierId: result.quotes[index].id,
          display: value.display,
          amount: typeof value.amount === "number" ? value.amount : null,
          currency: value.currency ?? null,
          citation: citationFor(value.source),
        };
      }),
      flags: row.flags.map(exportFlag),
    })),
    exclusions: result.exclusions.map(({ quote, source }) => ({
      supplierId: quote.id,
      type: "potential-exclusion",
      message: "Review the cited source text for a possible exclusion.",
      citation: citationFor(source),
    })),
  };
}

export function downloadComparisonJson(data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = "clearquote-comparison.json";
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }
}
