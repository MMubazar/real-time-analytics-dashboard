import type { ApiSuccess, PaginationMeta, ResponseMeta } from '@analytics/shared';
import type { Request, Response } from 'express';

/**
 * Response envelope helpers.
 *
 * Every success goes through here so `requestId`, `tookMs`, and `X-Cache` are
 * present on all of them. A controller that builds its own `res.json` would ship a
 * payload the client's typed unwrapper cannot read, so there is exactly one way to
 * reply.
 */

function meta(req: Request, pagination?: PaginationMeta): ResponseMeta {
  const out: ResponseMeta = {
    requestId: req.id,
    // Rounded to a tenth of a millisecond: enough resolution to spot a slow query,
    // not so much that the number looks like false precision.
    tookMs: Math.round((performance.now() - req.startedAt) * 10) / 10,
    cache: req.cacheStatus ?? 'BYPASS',
  };
  if (pagination) out.pagination = pagination;
  return out;
}

export function ok<T>(req: Request, res: Response, data: T, status = 200): void {
  // Mirrored into a header so the cache can be inspected in the network panel
  // without expanding the response body.
  res.setHeader('X-Cache', req.cacheStatus ?? 'BYPASS');
  res.setHeader('X-Request-Id', req.id);

  const body: ApiSuccess<T> = { success: true, data, meta: meta(req) };
  res.status(status).json(body);
}

/** For paginated payloads: lifts `pagination` out of the body and into `meta`. */
export function okPaginated<T>(
  req: Request,
  res: Response,
  payload: { items: T[]; pagination: PaginationMeta },
): void {
  res.setHeader('X-Cache', req.cacheStatus ?? 'BYPASS');
  res.setHeader('X-Request-Id', req.id);

  const body: ApiSuccess<{ items: T[]; pagination: PaginationMeta }> = {
    success: true,
    data: payload,
    meta: meta(req, payload.pagination),
  };
  res.status(200).json(body);
}

export function noContent(res: Response): void {
  res.status(204).end();
}

/** Records the cache outcome so `ok` can report it. */
export function markCache(req: Request, hit: boolean): void {
  req.cacheStatus = hit ? 'HIT' : 'MISS';
}
