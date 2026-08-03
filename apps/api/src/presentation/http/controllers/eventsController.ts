import type {
  ExportQueryInput,
  IngestBatchInput,
  IngestEventInput,
} from '@analytics/shared';
import type { Request, Response } from 'express';
import type { Container } from '../../../infrastructure/container';
import { ok } from '../respond';
import { requireUser, resolveQuery } from './resolveQuery';

/** Escapes one CSV field per RFC 4180. */
function csvField(value: string | number): string {
  const text = String(value);
  // A field containing a comma, quote, or newline must be quoted, with embedded
  // quotes doubled. Skipping this is how an order note with a comma silently
  // shifts every later column in a spreadsheet.
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function eventsController(container: Container) {
  const { useCases } = container;

  return {
    /**
     * Ingest one event or a batch.
     *
     * The tenant comes from the caller's token, not the payload, so a manager
     * cannot write events into another organization by setting `organizationId`.
     * Only admins may target a different tenant, which the resolver enforces.
     */
    async ingest(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const body = req.body as IngestBatchInput | IngestEventInput;

      const events: IngestEventInput[] = 'events' in body ? body.events : [body];

      // Each event may name a tenant; a non-admin is pinned to their own.
      const organizationId = user.resolveOrganizationId(events[0]?.organizationId);

      const result = await useCases.ingestEvents.execute({ organizationId, events });
      ok(req, res, result, 202);
    },

    /**
     * Server-side export.
     *
     * Streams CSV directly rather than returning JSON for the client to convert,
     * because the point of this endpoint is exporting more rows than the client
     * currently holds — up to 50,000. Sending that as JSON and re-serializing in
     * the browser would double the payload and stall the main thread.
     */
    async exportData(req: Request, res: Response): Promise<void> {
      const user = requireUser(req);
      const { format, resource, limit } = req.query as unknown as ExportQueryInput;
      const query = resolveQuery(req);

      const table = await useCases.exportData.execute({
        user,
        query,
        resource,
        filters: {},
        limit,
      });

      // PDF is generated client-side with jsPDF: the browser already has the fonts
      // and the layout context, and rendering it here would mean shipping a PDF
      // engine into the API image for a feature the client can do better.
      if (format === 'pdf') {
        res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_FAILED',
            message:
              'PDF export is generated in the browser. Request format=csv here, or use the dashboard export menu for PDF.',
          },
          meta: { requestId: req.id },
        });
        return;
      }

      const lines = [
        table.headers.map(csvField).join(','),
        ...table.rows.map((row) => row.map(csvField).join(',')),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${table.filename}.csv"`,
      );
      // Excel needs a BOM to read UTF-8 correctly; without it, accented country
      // names and non-Latin product titles arrive mangled.
      // U+FEFF as an escape, not a literal: an invisible character in source is a
      // hazard, and lint flags it as irregular whitespace.
      res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
    },
  };
}
