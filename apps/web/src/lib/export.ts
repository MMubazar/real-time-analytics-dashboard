import Papa from 'papaparse';

export interface ExportTable {
  filename: string;
  headers: string[];
  rows: (string | number)[][];
  /** Shown under the PDF title so the export records what it is a view of. */
  subtitle?: string;
}

/**
 * CSV via Papaparse rather than a hand-rolled `join(',')`.
 *
 * Quoting is the reason: a product name containing a comma, a quote, or a newline
 * silently shifts every later column in a spreadsheet, and that class of bug is
 * invisible until someone reconciles the numbers by hand. Papaparse implements
 * RFC 4180 quoting correctly.
 */
export function downloadCsv(table: ExportTable): void {
  const csv = Papa.unparse(
    { fields: table.headers, data: table.rows },
    { quotes: true, newline: '\r\n' },
  );

  // Excel misreads UTF-8 without a BOM, mangling accented country names and
  // non-Latin product titles. Written as \uFEFF rather than a literal invisible
  // character — an unprintable byte in source is a hazard for anyone editing it.
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `${table.filename}.csv`);
}

/**
 * PDF via jsPDF, generated in the browser.
 *
 * Deliberately client-side: the browser already has the fonts and the layout
 * context, and doing it here keeps a PDF engine out of the API image. jsPDF and its
 * autotable plugin are ~350kB together, so they are imported dynamically — the
 * dashboard must not pay for them unless someone actually exports a PDF.
 */
export async function downloadPdf(table: ExportTable): Promise<void> {
  const [{ default: JsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  // Landscape: these tables are wider than tall, and portrait would compress the
  // columns into unreadable slivers.
  const doc = new JsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  doc.setFontSize(14);
  doc.text(table.filename.replace(/[_-]/g, ' '), 40, 40);

  doc.setFontSize(9);
  doc.setTextColor(120);
  const generated = `Generated ${new Date().toLocaleString('en-US')}`;
  doc.text(table.subtitle ? `${table.subtitle} · ${generated}` : generated, 40, 56);

  autoTable(doc, {
    head: [table.headers],
    body: table.rows.map((row) => row.map((cell) => String(cell))),
    startY: 72,
    styles: { fontSize: 8, cellPadding: 4, overflow: 'linebreak' },
    // Slot-1 blue from the validated palette, so the export matches the dashboard.
    headStyles: { fillColor: [42, 120, 214], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 248, 246] },
    margin: { left: 40, right: 40 },
  });

  doc.save(`${table.filename}.pdf`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Without this the blob is retained for the lifetime of the document; repeated
  // exports of a 10k-row table would accumulate tens of megabytes.
  URL.revokeObjectURL(url);
}

/**
 * Server-side export for a full dataset.
 *
 * The client-side helpers above export what is on screen — one page. This asks the
 * API for the whole filtered range, which is the export people usually want and
 * which the browser never held.
 */
export async function downloadServerCsv(options: {
  apiUrl: string;
  accessToken: string;
  params: Record<string, string>;
}): Promise<void> {
  const query = new URLSearchParams(options.params).toString();
  const response = await fetch(`${options.apiUrl}/api/v1/export?${query}`, {
    headers: { Authorization: `Bearer ${options.accessToken}` },
  });

  if (!response.ok) {
    let message = `Export failed with status ${response.status}`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // Not JSON — keep the status-based message.
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  // The server names the file with its resource and range; fall back if the header
  // is missing or unparseable.
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^"]+)"?/.exec(disposition);
  triggerDownload(blob, match?.[1] ?? 'export.csv');
}
