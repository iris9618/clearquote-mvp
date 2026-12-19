# ClearQuote

A local-first MVP for comparing text-based supplier quote PDFs. It extracts selectable PDF text in the browser, normalizes common quote details into a side-by-side view, and links each extracted value to its source page and highlighted line.

## Run locally

From this directory, start Ruby's built-in static file server:

```sh
ruby -run -e httpd . -p 4173
```

Open [http://localhost:4173](http://localhost:4173). The PDF.js reader is loaded from cdnjs when a PDF is added; PDF contents are processed in the browser and are not uploaded.

## GitHub Pages

Pushing to `main` deploys this static site through the workflow in `.github/workflows/pages.yml`. Quote PDFs are processed in the browser and are not uploaded.

## Checks

Open [http://localhost:4173/tests/](http://localhost:4173/tests/) for the focused comparison-logic checks. They cover normalized prices and citations, missing details, exclusion detection, and ambiguous line-item matching.

This first version supports text-based PDFs up to 20 MB each. Scanned/image-only PDFs, OCR, automatic currency conversion, and persistent storage are not included. Flags are heuristic review prompts, not verified contract interpretations.
