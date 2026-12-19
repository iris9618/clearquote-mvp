import { compareQuotes, formatAmount } from "./compare.js";
import { buildComparisonExport, downloadComparisonJson } from "./export.js";

const PDFJS_VERSION = "4.10.38";
const PDFJS_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.mjs`;
const PDF_WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.mjs`;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const state = { quotes: [], result: null };
let pdfjsPromise;

const elements = {
  fileInput: document.querySelector("#quote-files"),
  uploadZone: document.querySelector("#upload-zone"),
  fileList: document.querySelector("#file-list"),
  uploadError: document.querySelector("#upload-error"),
  compareButton: document.querySelector("#compare-button"),
  sampleButton: document.querySelector("#sample-button"),
  comparisonSection: document.querySelector("#comparison-section"),
  comparisonTable: document.querySelector("#comparison-table"),
  exportButton: document.querySelector("#export-button"),
  reviewCount: document.querySelector("#review-count"),
  reviewBanner: document.querySelector("#review-banner"),
  reviewSummary: document.querySelector("#review-summary"),
  exclusionsPanel: document.querySelector("#exclusions-panel"),
  sourceSection: document.querySelector("#source-section"),
  sourceMeta: document.querySelector("#source-meta"),
  sourceLines: document.querySelector("#source-lines"),
  closeSource: document.querySelector("#close-source"),
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `quote-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function setUploadError(message) {
  elements.uploadError.textContent = message;
  elements.uploadError.hidden = !message;
}

function renderFiles() {
  elements.fileList.innerHTML = state.quotes.map((quote) => `
    <div class="file-card">
      <div class="file-icon" aria-hidden="true">PDF</div>
      <div class="file-info">
        <div class="file-name" title="${escapeHtml(quote.name)}">${escapeHtml(quote.name)}</div>
        <div class="file-meta">${quote.pages.length} ${quote.pages.length === 1 ? "page" : "pages"} · ${quote.lines.length} text lines</div>
      </div>
      <button class="remove-file" type="button" data-remove-quote="${escapeHtml(quote.id)}" aria-label="Remove ${escapeHtml(quote.name)}">×</button>
    </div>
  `).join("");
  elements.compareButton.disabled = state.quotes.length < 2;
  elements.exportButton.disabled = !state.result;
}

function groupPageLines(items) {
  const lines = [];
  const sorted = items
    .filter((item) => typeof item.str === "string" && item.str.trim())
    .map((item) => ({ text: item.str.trim(), x: item.transform?.[4] || 0, y: item.transform?.[5] || 0 }))
    .sort((a, b) => Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x);

  for (const item of sorted) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2);
    if (!line) {
      line = { y: item.y, parts: [] };
      lines.push(line);
    }
    line.parts.push(item);
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(PDFJS_URL).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
      return pdfjs;
    }).catch((error) => {
      pdfjsPromise = null;
      throw new Error(`Could not load the PDF text reader. Check your internet connection and try again. ${error.message}`);
    });
  }
  return pdfjsPromise;
}

async function extractPdf(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than the 20 MB limit.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new Error(`${file.name} does not look like a PDF file.`);
  const pdfjs = await loadPdfjs();
  const document = await pdfjs.getDocument({ data: bytes }).promise;
  const pages = [];
  const lines = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const pageLines = groupPageLines((await page.getTextContent()).items);
    pages.push({ pageNumber, lines: pageLines });
    pageLines.forEach((text, index) => lines.push({ text, page: pageNumber, line: index + 1 }));
  }
  if (!lines.length) throw new Error(`${file.name} has no selectable text. This first version supports text-based PDFs, not scans.`);
  return { id: makeId(), name: file.name, pages, lines, source: "pdf" };
}

async function addFiles(files) {
  setUploadError("");
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setUploadError(`${file.name} is not a PDF. Choose text-based PDF quotes.`);
      continue;
    }
    try {
      const quote = await extractPdf(file);
      state.quotes.push(quote);
      state.result = null;
      elements.comparisonSection.hidden = true;
      renderFiles();
    } catch (error) {
      setUploadError(error.message);
    }
  }
}

function citationButton(quote, source, label) {
  if (!source) return "";
  return `<button type="button" class="citation-link" data-cite-quote="${escapeHtml(quote.id)}" data-cite-page="${source.page}" data-cite-line="${source.line}">${escapeHtml(label)}</button>`;
}

function renderValue(value, quote) {
  if (!value) return '<span class="cell-missing">Missing info</span>';
  const display = formatAmount(value);
  const page = value.source?.page;
  const reference = page ? citationButton(quote, value.source, `p. ${page} · view source`) : "";
  return `<span class="cell-value">${escapeHtml(display)}</span>${reference ? `<span class="cell-source">${reference}</span>` : ""}`;
}

function flagMarkup(row) {
  return row.flags.some((flag) => flag.type !== "missing")
    ? '<span class="flag">Possible match · verify</span>'
    : "";
}

function renderComparison(result) {
  elements.exportButton.disabled = !state.result;
  const supplierHeaders = result.quotes.map((quote) => `
    <th scope="col">
      <div class="supplier-heading"><span class="supplier-dot"></span><span title="${escapeHtml(quote.name)}">${escapeHtml(quote.name.replace(/\.pdf$/i, ""))}</span></div>
      <div class="supplier-sub">${quote.pages.length} ${quote.pages.length === 1 ? "page" : "pages"}</div>
    </th>
  `).join("");
  const groups = [...new Set(result.rows.map((row) => row.group))];
  const rowsMarkup = groups.map((group) => {
    const groupRows = result.rows.filter((row) => row.group === group);
    return `<tr class="group-row"><td colspan="${result.quotes.length + 1}">${escapeHtml(group)}</td></tr>${
      groupRows.map((row) => `<tr>
        <td>${escapeHtml(row.label)}</td>
        ${row.values.map((value, index) => `<td>${flagMarkup(row)}${renderValue(value, result.quotes[index])}</td>`).join("")}
      </tr>`).join("")
    }`;
  }).join("");

  elements.comparisonTable.innerHTML = `
    <thead><tr><th scope="col">Comparison detail</th>${supplierHeaders}</tr></thead>
    <tbody>${rowsMarkup}</tbody>
  `;
  elements.reviewCount.textContent = result.reviewCount
    ? `${result.reviewCount} item${result.reviewCount === 1 ? "" : "s"} to verify`
    : "No obvious gaps detected";
  elements.reviewBanner.hidden = result.reviewCount === 0;
  elements.reviewSummary.textContent = `${result.rows.filter((row) => row.values.some((value) => !value)).length} comparison rows have missing details, ${result.ambiguous.length} possible scope or line-item match${result.ambiguous.length === 1 ? "" : "es"}, and ${result.exclusions.length} exclusion note${result.exclusions.length === 1 ? "" : "s"} found. These are review prompts, not confirmed conclusions.`;
  elements.exclusionsPanel.hidden = result.exclusions.length === 0;
  elements.exclusionsPanel.innerHTML = result.exclusions.map(({ quote, source }) => `
    <article class="exclusion-card">
      <h3>Potential exclusion · ${escapeHtml(quote.name.replace(/\.pdf$/i, ""))}</h3>
      <p>${escapeHtml(source.text)} ${citationButton(quote, source, `View source · p. ${source.page}`)}</p>
    </article>
  `).join("");
  elements.comparisonSection.hidden = false;
}

function openSource(quoteId, pageNumber, lineNumber) {
  const quote = state.quotes.find((item) => item.id === quoteId);
  const page = quote?.pages.find((item) => item.pageNumber === pageNumber);
  if (!quote || !page) return;
  elements.sourceMeta.textContent = `${quote.name} · Page ${pageNumber} · extracted quote text`;
  elements.sourceLines.innerHTML = page.lines.map((text, index) => {
    const isHighlighted = index + 1 === lineNumber;
    return `<div class="source-line${isHighlighted ? " is-highlighted" : ""}"${isHighlighted ? ' id="highlighted-source-line"' : ""}><span class="source-line-number">${index + 1}</span><span>${escapeHtml(text)}</span></div>`;
  }).join("");
  elements.sourceSection.hidden = false;
  elements.sourceSection.scrollIntoView({ behavior: "smooth", block: "start" });
  requestAnimationFrame(() => {
    const highlighted = document.querySelector("#highlighted-source-line");
    highlighted?.scrollIntoView({ block: "center", behavior: "smooth" });
    elements.sourceLines.focus({ preventScroll: true });
  });
}

function loadSample() {
  state.quotes = [
    {
      id: makeId(), name: "Northstar Renovation.pdf", source: "sample",
      pages: [
        { pageNumber: 1, lines: ["NORTHSTAR RENOVATION — KITCHEN REFRESH", "Cabinet installation: $4,800", "Quartz countertop supply: $3,250", "Electrical work: $1,100", "Estimated completion: 4–5 weeks", "Workmanship warranty: 2 years", "Quoted total: $9,150", "Payment terms: 30% deposit, balance on completion"] },
        { pageNumber: 2, lines: ["EXCLUSIONS: Plumbing fixture relocation is not included.", "Permit fees are an allowance only and may change."] },
      ],
      lines: [
        { text: "NORTHSTAR RENOVATION — KITCHEN REFRESH", page: 1, line: 1 },
        { text: "Cabinet installation: $4,800", page: 1, line: 2 },
        { text: "Quartz countertop supply: $3,250", page: 1, line: 3 },
        { text: "Electrical work: $1,100", page: 1, line: 4 },
        { text: "Estimated completion: 4–5 weeks", page: 1, line: 5 },
        { text: "Workmanship warranty: 2 years", page: 1, line: 6 },
        { text: "Quoted total: $9,150", page: 1, line: 7 },
        { text: "Payment terms: 30% deposit, balance on completion", page: 1, line: 8 },
        { text: "EXCLUSIONS: Plumbing fixture relocation is not included.", page: 2, line: 1 },
        { text: "Permit fees are an allowance only and may change.", page: 2, line: 2 },
      ],
    },
    {
      id: makeId(), name: "Evergreen Build Co.pdf", source: "sample",
      pages: [
        { pageNumber: 1, lines: ["EVERGREEN BUILD CO — KITCHEN PROPOSAL", "Cabinet fitting: $5,100", "Countertop material: $2,950", "Electrical: $900", "Project duration: 6 weeks", "Warranty: 5 years", "Total price: $9,800", "Deposit: 50%, remainder at practical completion", "Plumbing fixture relocation: $650"] },
      ],
      lines: [
        { text: "EVERGREEN BUILD CO — KITCHEN PROPOSAL", page: 1, line: 1 },
        { text: "Cabinet fitting: $5,100", page: 1, line: 2 },
        { text: "Countertop material: $2,950", page: 1, line: 3 },
        { text: "Electrical: $900", page: 1, line: 4 },
        { text: "Project duration: 6 weeks", page: 1, line: 5 },
        { text: "Warranty: 5 years", page: 1, line: 6 },
        { text: "Total price: $9,800", page: 1, line: 7 },
        { text: "Deposit: 50%, remainder at practical completion", page: 1, line: 8 },
        { text: "Plumbing fixture relocation: $650", page: 1, line: 9 },
      ],
    },
  ];
  setUploadError("");
  renderFiles();
  runComparison();
  document.querySelector("#comparison-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

function runComparison() {
  state.result = compareQuotes(state.quotes);
  renderComparison(state.result);
}

elements.fileInput.addEventListener("change", (event) => {
  addFiles([...event.target.files]);
  event.target.value = "";
});
elements.uploadZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  elements.uploadZone.classList.add("is-dragging");
});
elements.uploadZone.addEventListener("dragleave", () => elements.uploadZone.classList.remove("is-dragging"));
elements.uploadZone.addEventListener("drop", (event) => {
  event.preventDefault();
  elements.uploadZone.classList.remove("is-dragging");
  addFiles([...event.dataTransfer.files]);
});
elements.fileList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-quote]");
  if (!button) return;
  state.quotes = state.quotes.filter((quote) => quote.id !== button.dataset.removeQuote);
  state.result = null;
  elements.comparisonSection.hidden = true;
  renderFiles();
});
elements.compareButton.addEventListener("click", runComparison);
elements.exportButton.addEventListener("click", () => {
  if (!state.result) return;
  downloadComparisonJson(buildComparisonExport(state.result));
});
elements.sampleButton.addEventListener("click", loadSample);
elements.comparisonTable.addEventListener("click", (event) => {
  const button = event.target.closest("[data-cite-quote]");
  if (button) openSource(button.dataset.citeQuote, Number(button.dataset.citePage), Number(button.dataset.citeLine));
});
elements.exclusionsPanel.addEventListener("click", (event) => {
  const button = event.target.closest("[data-cite-quote]");
  if (button) openSource(button.dataset.citeQuote, Number(button.dataset.citePage), Number(button.dataset.citeLine));
});
elements.closeSource.addEventListener("click", () => { elements.sourceSection.hidden = true; });
