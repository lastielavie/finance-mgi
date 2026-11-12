# Taste

## Reporting UI

- Dislikes repeated or redundant aggregate values in tabular reports ("gini bikin bingung total qty", "total qty ga usah deh"): prefers totals in a dedicated summary table ("Total per barang") and keeping the detail table lean (date, item, qty only), not a total column repeated on every date row. Confidence: 0.65

- For report exports, wants a formatted XLSX rather than plain CSV: one sheet per branch, tidy/highlighted headers and data, plus a summary sheet first (total across all branches, then per-branch totals) — "per cabang dibuat sheet masing2 lalu tampilan header dan data rapih. ini sih yg penting". Confidence: 0.6

- Wants the period of exported data stated explicitly and prominently ("dibuat tegas") on every sheet — e.g. an "AR per tanggal DD/MM/YYYY" banner on the dashboard and each branch sheet, plus per-branch headline totals above the detail table — rather than leaving the date implicit. Confidence: 0.6

## Communication

- Wants a short feasibility answer ("bisa gak?") before implementation starts: confirm whether a request is doable and clarify ambiguous scope first, then build. Confidence: 0.65

## Tooling & Solutions

- Wants solutions delivered through the API — rejects UI-automation/headless-browser, manual Excel export, or similar workarounds when an API path is expected ("maunya via api"). Confidence: 0.6
