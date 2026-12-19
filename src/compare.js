const FIELD_DEFINITIONS = [
  {
    key: "total",
    label: "Quoted total",
    group: "Pricing",
    pattern: /\b(?:grand total|quote total|project total|contract total|total due|total price|total cost|total)\b/i,
    exclude: /\bsubtotal\b/i,
    kind: "money",
  },
  {
    key: "materials",
    label: "Materials",
    group: "Pricing",
    pattern: /\b(?:materials?|material allowance|supply|supplies)\b/i,
    kind: "money",
  },
  {
    key: "installation",
    label: "Installation",
    group: "Pricing",
    pattern: /\b(?:installation|install(?:ation)? fee|labou?r|workmanship|fitting)\b/i,
    kind: "money",
  },
  {
    key: "permits",
    label: "Permits & fees",
    group: "Pricing",
    pattern: /\b(?:permits?|fees?|inspection charge)\b/i,
    kind: "money",
  },
  {
    key: "timeline",
    label: "Estimated timeline",
    group: "Delivery",
    pattern: /\b(?:timeline|duration|schedule|completion|delivery|lead[- ]?time|(?:\d+\s*(?:to|-)\s*)?\d+\s*(?:business\s+)?(?:weeks?|months?|days?))\b/i,
    kind: "text",
  },
  {
    key: "warranty",
    label: "Warranty",
    group: "Delivery",
    pattern: /\b(?:warrant(?:y|ies)|guarantee)\b/i,
    kind: "text",
  },
  {
    key: "payment",
    label: "Payment terms",
    group: "Terms",
    pattern: /\b(?:payment terms?|deposit|net\s+\d+|due on|balance due|payable)\b/i,
    kind: "text",
  },
];

const EXCLUSION_PATTERN = /\b(?:exclusions?|exclud(?:e[sd]?|ing)|not included|not covered|additional cost|at extra cost|by owner|owner[- ]supplied|separate charge|allowance only|subject to change|not part of)\b/i;
const MONEY_PATTERN = /([$€£])?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)/g;
const CURRENCY_NAMES = { $: "USD", "€": "EUR", "£": "GBP" };

function extractMoney(text) {
  const found = [...text.matchAll(MONEY_PATTERN)];
  if (!found.length) return null;
  const match = found[found.length - 1];
  return {
    amount: Number(match[2].replaceAll(",", "")),
    currency: CURRENCY_NAMES[match[1]] || null,
    raw: match[0].trim(),
  };
}

function normalizeText(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function words(text) {
  return new Set(normalizeText(text).split(" ").filter((word) => word.length > 2));
}

function similarity(left, right) {
  const a = words(left);
  const b = words(right);
  if (!a.size || !b.size) return 0;
  const overlap = [...a].filter((word) => b.has(word)).length;
  return overlap / (a.size + b.size - overlap);
}

function getFieldValue(definition, line) {
  if (!definition.pattern.test(line.text) || (definition.exclude && definition.exclude.test(line.text))) return null;
  const money = definition.kind === "money" ? extractMoney(line.text) : null;
  if (definition.kind === "money" && !money) return null;
  return {
    display: money ? money.raw : line.text,
    amount: money?.amount ?? null,
    currency: money?.currency ?? null,
    source: line,
    confidence: "recognized",
  };
}

function extractLineItems(quote, knownLines) {
  const items = [];
  for (const line of quote.lines) {
    if (knownLines.has(line)) continue;
    const money = extractMoney(line.text);
    if (!money) continue;
    const label = line.text.slice(0, line.text.indexOf(money.raw)).replace(/[:\s-]+$/, "").trim();
    if (label.length < 3 || /^\d+(?:\.\d+)?$/.test(label)) continue;
    items.push({
      key: normalizeText(label),
      label,
      display: money.raw,
      amount: money.amount,
      currency: money.currency,
      source: line,
    });
  }
  return items;
}

export function parseQuote(quote) {
  const fields = {};
  const matchedLines = new Set();
  const exclusions = [];

  for (const line of quote.lines) {
    if (EXCLUSION_PATTERN.test(line.text)) exclusions.push(line);
    for (const definition of FIELD_DEFINITIONS) {
      if (fields[definition.key]) continue;
      const value = getFieldValue(definition, line);
      if (value) {
        fields[definition.key] = value;
        matchedLines.add(line);
      }
    }
  }

  return {
    ...quote,
    fields,
    exclusions,
    items: extractLineItems(quote, matchedLines),
  };
}

export function compareQuotes(quotes) {
  const parsed = quotes.map(parseQuote);
  const rows = FIELD_DEFINITIONS.map(({ key, label, group }) => ({
    key,
    label,
    group,
    values: parsed.map((quote) => quote.fields[key] || null),
    flags: [],
  }));
  const ambiguous = [];
  for (const row of rows.filter((item) => ["materials", "installation", "permits"].includes(item.key))) {
    const sources = row.values.filter(Boolean).map((value) => value.source);
    if (sources.length < 2) continue;
    for (let index = 1; index < sources.length; index += 1) {
      if (similarity(sources[0].text, sources[index].text) < 0.5) {
        const warning = {
          left: sources[0].text,
          right: sources[index].text,
          message: `The ${row.label.toLowerCase()} descriptions differ; verify that both quotes cover the same work.`,
          type: "possible-match",
        };
        row.flags.push(warning);
        ambiguous.push(warning);
        break;
      }
    }
  }
  const itemRows = new Map();

  for (const [quoteIndex, quote] of parsed.entries()) {
    for (const item of quote.items) {
      const row = itemRows.get(item.key) || { key: `item:${item.key}`, label: item.label, group: "Quoted line items", values: Array(parsed.length).fill(null), flags: [] };
      row.values[quoteIndex] = item;
      itemRows.set(item.key, row);
    }
  }

  const items = [...itemRows.values()];
  for (let leftIndex = 0; leftIndex < items.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < items.length; rightIndex += 1) {
      const left = items[leftIndex];
      const right = items[rightIndex];
      const sharedQuote = left.values.some((value, index) => value && right.values[index]);
      if (sharedQuote) continue;
      const score = similarity(left.label, right.label);
      if (score >= 0.3 && score < 1) {
        const warning = {
          left: left.label,
          right: right.label,
          score,
          message: `“${left.label}” and “${right.label}” may refer to the same work; verify before comparing.`,
        };
        left.flags.push(warning);
        right.flags.push(warning);
        ambiguous.push(warning);
      }
    }
  }

  rows.push(...items);
  for (const row of rows) {
    if (row.values.some((value) => !value)) {
      row.flags.push({ type: "missing", message: `${row.label} is not stated in every quote.` });
    }
  }
  return {
    quotes: parsed,
    rows,
    ambiguous,
    exclusions: parsed.flatMap((quote) => quote.exclusions.map((source) => ({ quote, source }))),
    reviewCount: rows.reduce((count, row) => count + row.flags.length, 0) + parsed.reduce((count, quote) => count + quote.exclusions.length, 0),
  };
}

export function formatAmount(value) {
  if (!value || typeof value.amount !== "number") return value?.display || "";
  const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const amount = formatter.format(value.amount);
  return value.currency ? `${value.currency} ${amount}` : value.display || amount;
}
