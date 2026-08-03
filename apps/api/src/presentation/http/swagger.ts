import {
  API_PREFIX,
  DEVICE_TYPES,
  EVENT_TYPES,
  GRANULARITIES,
  METRIC_KEYS,
  ORDER_STATUSES,
  REGIONS,
  USER_ROLES,
} from '@analytics/shared';

/**
 * OpenAPI 3.1 document.
 *
 * Hand-written rather than generated from JSDoc comments. Two reasons: the enum
 * lists below are imported from `@analytics/shared`, so adding a region or a metric
 * updates the docs automatically instead of leaving a stale comment behind; and a
 * single object is far easier to keep internally consistent than annotations spread
 * across a dozen route files.
 */

const filterParameters = [
  {
    name: 'from',
    in: 'query',
    required: true,
    description: 'Start of the window. ISO 8601 datetime or `YYYY-MM-DD`.',
    schema: { type: 'string', format: 'date-time' },
    example: '2026-05-01',
  },
  {
    name: 'to',
    in: 'query',
    required: true,
    description:
      'End of the window, inclusive. Must be on or after `from`, and no more than 366 days later.',
    schema: { type: 'string', format: 'date-time' },
    example: '2026-07-28',
  },
  {
    name: 'granularity',
    in: 'query',
    description:
      'Bucket size. Downgraded automatically when the requested size would exceed 750 points.',
    schema: { type: 'string', enum: GRANULARITIES, default: 'day' },
  },
  {
    name: 'organizationId',
    in: 'query',
    description:
      'Admin only. Other roles are pinned to their own organization regardless of this value.',
    schema: { type: 'string', pattern: '^[a-f\\d]{24}$' },
  },
  { name: 'region', in: 'query', schema: { type: 'string', enum: REGIONS } },
  {
    name: 'country',
    in: 'query',
    description: 'ISO 3166-1 alpha-2 code.',
    schema: { type: 'string', minLength: 2, maxLength: 2 },
    example: 'DE',
  },
  { name: 'device', in: 'query', schema: { type: 'string', enum: DEVICE_TYPES } },
  {
    name: 'compare',
    in: 'query',
    description:
      'Include the immediately preceding period of equal length for period-over-period deltas.',
    schema: { type: 'boolean', default: true },
  },
] as const;

const paginationParameters = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  {
    name: 'pageSize',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 200, default: 25 },
  },
  {
    name: 'sortBy',
    in: 'query',
    description:
      'Validated against a per-resource allowlist; an unknown column is a 400.',
    schema: { type: 'string' },
  },
  {
    name: 'sortDir',
    in: 'query',
    schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
  },
] as const;

/** Wraps a payload schema in the standard success envelope. */
function envelope(dataSchema: unknown) {
  return {
    type: 'object',
    required: ['success', 'data', 'meta'],
    properties: {
      success: { type: 'boolean', enum: [true] },
      data: dataSchema,
      meta: { $ref: '#/components/schemas/ResponseMeta' },
    },
  };
}

function jsonResponse(description: string, dataSchema: unknown) {
  return {
    description,
    content: { 'application/json': { schema: envelope(dataSchema) } },
  };
}

const errorResponses = {
  400: { $ref: '#/components/responses/BadRequest' },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  429: { $ref: '#/components/responses/RateLimited' },
  500: { $ref: '#/components/responses/ServerError' },
};

export function buildOpenApiDocument(version: string): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Real-Time Business Analytics API',
      version,
      description: [
        'Multi-tenant analytics API built on Clean Architecture.',
        '',
        '### Authentication',
        'Call `POST /auth/login`, then send `Authorization: Bearer <accessToken>`.',
        'Access tokens last 15 minutes. When one expires the API returns `401` with',
        'code `TOKEN_EXPIRED` — exchange the refresh token at `POST /auth/refresh`.',
        '',
        'Refresh tokens rotate on every use. Presenting one twice revokes the whole',
        'token family, on the assumption that two holders means one of them stole it.',
        '',
        '### Roles',
        '`viewer` reads. `manager` also ingests and exports. `admin` additionally may',
        'query across organizations via `organizationId`.',
        '',
        '### Caching',
        'Analytics reads are cached in Redis. Every response carries an `X-Cache`',
        'header of `HIT`, `MISS`, or `BYPASS`, and the same value appears in',
        '`meta.cache`. Ingesting an event invalidates the whole tenant tag.',
        '',
        '### Real time',
        'Connect a Socket.io client to the same origin with',
        '`{ auth: { token: accessToken } }`. Server events: `metrics:tick`,',
        '`activity:new`, `notification:new`.',
      ].join('\n'),
      license: { name: 'MIT' },
    },
    servers: [
      { url: `http://localhost:4000${API_PREFIX}`, description: 'Local development' },
      { url: API_PREFIX, description: 'Same-origin' },
    ],
    tags: [
      { name: 'Auth', description: 'Sign in, refresh, and identity' },
      { name: 'Analytics', description: 'KPIs, time series, breakdowns, and tables' },
      { name: 'Ingest', description: 'Write events into the stream' },
      { name: 'Export', description: 'CSV downloads' },
      { name: 'System', description: 'Health and diagnostics' },
    ],
    security: [{ bearerAuth: [] }],

    paths: {
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Sign in',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['email', 'password'],
                  properties: {
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string', minLength: 8 },
                  },
                },
                example: { email: 'admin@acme.test', password: 'Password123!' },
              },
            },
          },
          responses: {
            ...errorResponses,
            200: jsonResponse('Signed in', { $ref: '#/components/schemas/AuthSession' }),
            // Overrides the shared 401 with wording specific to sign-in.
            401: {
              description:
                'Incorrect email or password. The message never distinguishes the two, to avoid confirming which accounts exist.',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
              },
            },
          },
        },
      },

      '/auth/register': {
        post: {
          tags: ['Auth'],
          summary: 'Create an account',
          description:
            'Supplying `organizationName` creates a new organization and makes the caller its admin. Omitting it joins the default organization as a viewer. The client cannot choose its own role.',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name', 'email', 'password'],
                  properties: {
                    name: { type: 'string', maxLength: 120 },
                    email: { type: 'string', format: 'email' },
                    password: {
                      type: 'string',
                      minLength: 8,
                      description:
                        'Needs an uppercase letter, a lowercase letter, and a digit.',
                    },
                    organizationName: { type: 'string', maxLength: 120 },
                  },
                },
              },
            },
          },
          responses: {
            201: jsonResponse('Account created', {
              $ref: '#/components/schemas/AuthSession',
            }),
            409: {
              description: 'Email already registered',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
              },
            },
            ...errorResponses,
          },
        },
      },

      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Rotate the session',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['refreshToken'],
                  properties: { refreshToken: { type: 'string' } },
                },
              },
            },
          },
          responses: {
            200: jsonResponse('Rotated', { $ref: '#/components/schemas/AuthSession' }),
            401: {
              description:
                'Token expired, unknown, or already used. Code `TOKEN_REUSED` means the family was revoked and the user must sign in again.',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
              },
            },
          },
        },
      },

      '/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: 'Revoke a refresh token',
          description:
            'Idempotent: revoking an unknown or expired token still returns 204.',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['refreshToken'],
                  properties: { refreshToken: { type: 'string' } },
                },
              },
            },
          },
          responses: { 204: { description: 'Revoked' } },
        },
      },

      '/auth/me': {
        get: {
          tags: ['Auth'],
          summary: 'Current user',
          responses: {
            200: jsonResponse('The authenticated user', {
              $ref: '#/components/schemas/AuthenticatedUser',
            }),
            ...errorResponses,
          },
        },
      },

      '/organizations': {
        get: {
          tags: ['Auth'],
          summary: 'Tenants the caller may query',
          description:
            'Admin only — this enumerates every organization on the platform, so the role is checked both on the route and inside the use case. Drives the dashboard organization switcher. Other roles receive 403 rather than a single-item list, since they have nothing to switch between.',
          responses: {
            200: jsonResponse('Organizations', {
              type: 'array',
              items: { $ref: '#/components/schemas/OrganizationSummary' },
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/overview': {
        get: {
          tags: ['Analytics'],
          summary: 'KPI cards with period-over-period deltas',
          description:
            'Eight KPIs plus sparklines, computed from four collections concurrently and cached as one payload so every card describes the same period.',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Overview', {
              $ref: '#/components/schemas/DashboardOverview',
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/timeseries': {
        get: {
          tags: ['Analytics'],
          summary: 'Multi-metric time series',
          parameters: [
            ...filterParameters,
            {
              name: 'metrics',
              in: 'query',
              description: `Comma-separated. Unknown keys are ignored rather than rejected. One of: ${METRIC_KEYS.join(', ')}.`,
              schema: { type: 'string' },
              example: 'revenue,orders,sessions',
            },
          ],
          responses: {
            200: jsonResponse('Series', { $ref: '#/components/schemas/TimeSeries' }),
            ...errorResponses,
          },
        },
      },

      '/analytics/revenue': {
        get: {
          tags: ['Analytics'],
          summary: 'Revenue, orders, and average order value over time',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Series', { $ref: '#/components/schemas/TimeSeries' }),
            ...errorResponses,
          },
        },
      },

      '/analytics/traffic': {
        get: {
          tags: ['Analytics'],
          summary: 'Pageviews, sessions, and bounce rate over time',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Series', { $ref: '#/components/schemas/TimeSeries' }),
            ...errorResponses,
          },
        },
      },

      '/analytics/users': {
        get: {
          tags: ['Analytics'],
          summary: 'User growth',
          description:
            'New sign-ups and active users per bucket, with a cumulative total. "Active" is derived from the session stream rather than a last-seen column.',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Growth points', {
              type: 'array',
              items: { $ref: '#/components/schemas/UserGrowthPoint' },
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/conversions': {
        get: {
          tags: ['Analytics'],
          summary: 'Conversion funnel',
          description:
            'Distinct sessions per stage, so a visitor who reloads a page cannot push a stage above 100%.',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Funnel', {
              $ref: '#/components/schemas/ConversionFunnel',
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/breakdown': {
        get: {
          tags: ['Analytics'],
          summary: 'One metric grouped by one dimension',
          description:
            'Powers the pie and bar charts. An impossible pairing — for example revenue by browser, which orders do not record — returns 400 rather than an empty chart.',
          parameters: [
            ...filterParameters,
            {
              name: 'dimension',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['region', 'country', 'device', 'browser', 'referrer', 'category'],
                default: 'region',
              },
            },
            {
              name: 'metric',
              in: 'query',
              schema: { type: 'string', enum: METRIC_KEYS, default: 'sessions' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 25, default: 8 },
            },
          ],
          responses: {
            200: jsonResponse('Breakdown', { $ref: '#/components/schemas/Breakdown' }),
            ...errorResponses,
          },
        },
      },

      '/analytics/heatmap': {
        get: {
          tags: ['Analytics'],
          summary: 'Session density by day of week and hour',
          description:
            'Always returns all 168 cells, zero-filled, so the grid cannot shift a quiet hour into the wrong slot.',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Heatmap', { $ref: '#/components/schemas/Heatmap' }),
            ...errorResponses,
          },
        },
      },

      '/analytics/products': {
        get: {
          tags: ['Analytics'],
          summary: 'Top products',
          parameters: [
            ...filterParameters,
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
            },
            {
              name: 'metric',
              in: 'query',
              schema: { type: 'string', enum: ['revenue', 'units'], default: 'revenue' },
            },
          ],
          responses: {
            200: jsonResponse('Leaderboard', {
              type: 'array',
              items: { $ref: '#/components/schemas/ProductPerformance' },
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/orders': {
        get: {
          tags: ['Analytics'],
          summary: 'Paginated orders table',
          parameters: [
            ...filterParameters,
            ...paginationParameters,
            {
              name: 'status',
              in: 'query',
              schema: { type: 'string', enum: ORDER_STATUSES },
            },
            {
              name: 'search',
              in: 'query',
              description:
                'Matches order number or customer email. Regex metacharacters are escaped.',
              schema: { type: 'string', maxLength: 120 },
            },
          ],
          responses: {
            200: jsonResponse('Orders page', {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/OrderRow' },
                },
                pagination: { $ref: '#/components/schemas/PaginationMeta' },
              },
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/sessions': {
        get: {
          tags: ['Analytics'],
          summary: 'Paginated sessions table',
          parameters: [...filterParameters, ...paginationParameters],
          responses: {
            200: jsonResponse('Sessions page', {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/SessionRow' },
                },
                pagination: { $ref: '#/components/schemas/PaginationMeta' },
              },
            }),
            ...errorResponses,
          },
        },
      },

      '/analytics/activity': {
        get: {
          tags: ['Analytics'],
          summary: 'Live activity backfill',
          description:
            'Recent events plus active-visitor and connected-client counts. Intentionally uncached — a feed labelled "live" must not be 30 seconds stale.',
          parameters: [...filterParameters],
          responses: {
            200: jsonResponse('Activity', {
              type: 'object',
              properties: {
                items: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/ActivityItem' },
                },
                activeVisitors: { type: 'integer' },
                connectedClients: { type: 'integer' },
              },
            }),
            ...errorResponses,
          },
        },
      },

      '/events': {
        post: {
          tags: ['Ingest'],
          summary: 'Ingest one event or a batch',
          description: [
            'Requires the `manager` role or higher.',
            '',
            'Accepts either a single event object or `{ "events": [...] }` with up to 500 entries.',
            "The tenant is taken from the caller's token; only admins may target another",
            "organization. On success the tenant's analytics cache is invalidated and the",
            'event is broadcast over Socket.io.',
          ].join('\n'),
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  oneOf: [
                    { $ref: '#/components/schemas/IngestEvent' },
                    {
                      type: 'object',
                      required: ['events'],
                      properties: {
                        events: {
                          type: 'array',
                          minItems: 1,
                          maxItems: 500,
                          items: { $ref: '#/components/schemas/IngestEvent' },
                        },
                      },
                    },
                  ],
                },
                example: {
                  type: 'purchase',
                  sessionId: 'sess-8f2a19',
                  country: 'DE',
                  region: 'europe',
                  device: 'mobile',
                  browser: 'Chrome',
                  revenue: 249.99,
                  quantity: 1,
                },
              },
            },
          },
          responses: {
            202: jsonResponse('Accepted', {
              type: 'object',
              properties: {
                accepted: { type: 'integer' },
                rejected: { type: 'integer' },
              },
            }),
            ...errorResponses,
          },
        },
      },

      '/export': {
        get: {
          tags: ['Export'],
          summary: 'Download a CSV',
          description:
            'Requires the `manager` role or higher. Exports the full filtered range rather than the current page. PDF is produced in the browser, so `format=pdf` here returns 400 with an explanation.',
          parameters: [
            ...filterParameters,
            {
              name: 'resource',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['orders', 'sessions', 'products', 'timeseries'],
                default: 'orders',
              },
            },
            {
              name: 'format',
              in: 'query',
              schema: { type: 'string', enum: ['csv', 'pdf'], default: 'csv' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 50000, default: 10000 },
            },
          ],
          responses: {
            200: {
              description: 'CSV file',
              content: { 'text/csv': { schema: { type: 'string' } } },
            },
            ...errorResponses,
          },
        },
      },

      '/health': {
        get: {
          tags: ['System'],
          summary: 'Health check',
          description:
            'Answers 200 when MongoDB is reachable, even if Redis is down — the API still serves traffic without a cache, just more slowly. A missing database is a real 503.',
          security: [],
          responses: {
            200: jsonResponse('Healthy or degraded', {
              $ref: '#/components/schemas/HealthReport',
            }),
            503: {
              description: 'MongoDB unreachable',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
              },
            },
          },
        },
      },
    },

    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Access token from `POST /auth/login`. Expires after 15 minutes.',
        },
      },

      responses: {
        BadRequest: {
          description: 'Validation failed. `error.details` lists the offending fields.',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
          },
        },
        Unauthorized: {
          description: 'Missing, invalid, or expired token.',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
          },
        },
        Forbidden: {
          description: 'Authenticated but the role is insufficient.',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
          },
        },
        RateLimited: {
          description: 'Rate limit exceeded.',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
          },
        },
        ServerError: {
          description:
            'Unexpected fault. The message contains only a request id — internals are logged, never disclosed.',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ApiError' } },
          },
        },
      },

      schemas: {
        ResponseMeta: {
          type: 'object',
          required: ['requestId', 'tookMs', 'cache'],
          properties: {
            requestId: { type: 'string' },
            tookMs: { type: 'number' },
            cache: { type: 'string', enum: ['HIT', 'MISS', 'BYPASS'] },
            pagination: { $ref: '#/components/schemas/PaginationMeta' },
          },
        },

        ApiError: {
          type: 'object',
          required: ['success', 'error', 'meta'],
          properties: {
            success: { type: 'boolean', enum: [false] },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: {
                  type: 'string',
                  enum: [
                    'VALIDATION_FAILED',
                    'UNAUTHENTICATED',
                    'INVALID_CREDENTIALS',
                    'TOKEN_EXPIRED',
                    'TOKEN_REUSED',
                    'FORBIDDEN',
                    'NOT_FOUND',
                    'CONFLICT',
                    'RATE_LIMITED',
                    'INTERNAL',
                  ],
                },
                message: { type: 'string' },
                details: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      path: { type: 'string' },
                      message: { type: 'string' },
                    },
                  },
                },
              },
            },
            meta: {
              type: 'object',
              properties: { requestId: { type: 'string' } },
            },
          },
        },

        PaginationMeta: {
          type: 'object',
          properties: {
            page: { type: 'integer' },
            pageSize: { type: 'integer' },
            total: { type: 'integer' },
            totalPages: { type: 'integer' },
            hasNext: { type: 'boolean' },
            hasPrev: { type: 'boolean' },
          },
        },

        AuthenticatedUser: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            email: { type: 'string', format: 'email' },
            role: { type: 'string', enum: USER_ROLES },
            organizationId: { type: 'string' },
            organizationName: { type: 'string' },
          },
        },

        OrganizationSummary: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            slug: { type: 'string' },
            currency: { type: 'string' },
          },
        },

        AuthSession: {
          type: 'object',
          properties: {
            user: { $ref: '#/components/schemas/AuthenticatedUser' },
            tokens: {
              type: 'object',
              properties: {
                accessToken: { type: 'string' },
                refreshToken: { type: 'string' },
                expiresIn: {
                  type: 'integer',
                  description: 'Seconds until the access token expires.',
                },
              },
            },
          },
        },

        MetricValue: {
          type: 'object',
          properties: {
            key: { type: 'string', enum: METRIC_KEYS },
            label: { type: 'string' },
            value: { type: 'number' },
            previous: {
              type: ['number', 'null'],
              description: 'Null when comparison is off.',
            },
            changePct: {
              type: ['number', 'null'],
              description:
                'Null — never 0 — when there is no comparable previous value. Rendering 0% for "no prior data" would be misleading.',
            },
            format: {
              type: 'string',
              enum: ['currency', 'number', 'percent', 'duration'],
            },
            higherIsBetter: {
              type: 'boolean',
              description: 'False for bounce rate, where a rise is bad.',
            },
          },
        },

        DashboardOverview: {
          type: 'object',
          properties: {
            filter: {
              type: 'object',
              description: 'The resolved filter that produced this payload.',
            },
            metrics: {
              type: 'array',
              items: { $ref: '#/components/schemas/MetricValue' },
            },
            sparklines: {
              type: 'object',
              additionalProperties: { type: 'array', items: { type: 'number' } },
            },
            generatedAt: { type: 'string', format: 'date-time' },
          },
        },

        TimeSeries: {
          type: 'object',
          properties: {
            granularity: { type: 'string', enum: GRANULARITIES },
            metrics: { type: 'array', items: { type: 'string', enum: METRIC_KEYS } },
            points: {
              type: 'array',
              items: { $ref: '#/components/schemas/TimeSeriesPoint' },
            },
            previousPoints: {
              type: 'array',
              items: { $ref: '#/components/schemas/TimeSeriesPoint' },
              description: 'Aligned by index with `points`. Empty when compare=false.',
            },
          },
        },

        TimeSeriesPoint: {
          type: 'object',
          properties: {
            t: { type: 'string', format: 'date-time', description: 'Bucket start, UTC.' },
            values: { type: 'object', additionalProperties: { type: 'number' } },
          },
        },

        Breakdown: {
          type: 'object',
          properties: {
            dimension: { type: 'string' },
            metric: { type: 'string', enum: METRIC_KEYS },
            total: { type: 'number' },
            slices: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  key: { type: 'string' },
                  label: { type: 'string' },
                  value: { type: 'number' },
                  sharePct: { type: 'number' },
                },
              },
            },
          },
        },

        ConversionFunnel: {
          type: 'object',
          properties: {
            stages: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  stage: { type: 'string', enum: EVENT_TYPES },
                  label: { type: 'string' },
                  sessions: { type: 'integer' },
                  conversionFromPrevPct: { type: 'number' },
                  conversionFromStartPct: { type: 'number' },
                  dropOff: { type: 'integer' },
                },
              },
            },
            overallConversionPct: { type: 'number' },
          },
        },

        Heatmap: {
          type: 'object',
          properties: {
            metric: { type: 'string', enum: METRIC_KEYS },
            max: {
              type: 'number',
              description: 'Largest cell value, for colour scaling.',
            },
            cells: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  dow: {
                    type: 'integer',
                    minimum: 0,
                    maximum: 6,
                    description: '0 = Sunday.',
                  },
                  hour: { type: 'integer', minimum: 0, maximum: 23 },
                  value: { type: 'number' },
                },
              },
            },
          },
        },

        ProductPerformance: {
          type: 'object',
          properties: {
            productId: { type: 'string' },
            name: { type: 'string' },
            sku: { type: 'string' },
            category: { type: 'string' },
            revenue: { type: 'number' },
            units: { type: 'integer' },
            orders: { type: 'integer' },
            avgPrice: {
              type: 'number',
              description: 'Revenue divided by units — what customers actually paid.',
            },
          },
        },

        OrderRow: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            orderNumber: { type: 'string' },
            customerEmail: { type: 'string' },
            status: { type: 'string', enum: ORDER_STATUSES },
            total: { type: 'number' },
            itemCount: { type: 'integer' },
            country: { type: 'string' },
            region: { type: 'string', enum: REGIONS },
            device: { type: 'string', enum: DEVICE_TYPES },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },

        SessionRow: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            sessionId: { type: 'string' },
            country: { type: 'string' },
            region: { type: 'string', enum: REGIONS },
            device: { type: 'string', enum: DEVICE_TYPES },
            browser: { type: 'string' },
            pageViews: { type: 'integer' },
            durationSec: { type: 'integer' },
            bounced: {
              type: 'boolean',
              description: 'Derived as `pageViews <= 1 && !converted`, never stored.',
            },
            converted: { type: 'boolean' },
            startedAt: { type: 'string', format: 'date-time' },
          },
        },

        UserGrowthPoint: {
          type: 'object',
          properties: {
            t: { type: 'string', format: 'date-time' },
            newUsers: { type: 'integer' },
            activeUsers: { type: 'integer' },
            cumulative: { type: 'integer' },
          },
        },

        ActivityItem: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            organizationId: { type: 'string' },
            type: { type: 'string', enum: EVENT_TYPES },
            at: { type: 'string', format: 'date-time' },
            country: { type: 'string' },
            region: { type: 'string', enum: REGIONS },
            device: { type: 'string', enum: DEVICE_TYPES },
            summary: { type: 'string', description: 'Pre-rendered server-side.' },
            revenue: { type: 'number' },
          },
        },

        IngestEvent: {
          type: 'object',
          required: ['type', 'sessionId'],
          properties: {
            type: { type: 'string', enum: EVENT_TYPES },
            sessionId: { type: 'string', maxLength: 64 },
            userId: { type: 'string', pattern: '^[a-f\\d]{24}$' },
            organizationId: {
              type: 'string',
              pattern: '^[a-f\\d]{24}$',
              description: 'Admin only; ignored for other roles.',
            },
            timestamp: {
              type: 'string',
              format: 'date-time',
              description: 'Defaults to server receipt time.',
            },
            country: { type: 'string', minLength: 2, maxLength: 2, default: 'US' },
            region: { type: 'string', enum: REGIONS, default: 'north_america' },
            device: { type: 'string', enum: DEVICE_TYPES, default: 'desktop' },
            browser: { type: 'string', maxLength: 40, default: 'unknown' },
            path: { type: 'string', maxLength: 500 },
            referrer: { type: 'string', maxLength: 500 },
            productId: { type: 'string', pattern: '^[a-f\\d]{24}$' },
            revenue: { type: 'number', minimum: 0 },
            quantity: { type: 'integer', minimum: 1 },
          },
        },

        HealthReport: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['ok', 'degraded'] },
            uptimeSec: { type: 'integer' },
            version: { type: 'string' },
            dependencies: {
              type: 'object',
              properties: {
                mongodb: { type: 'string', enum: ['up', 'down'] },
                redis: { type: 'string', enum: ['up', 'down'] },
              },
            },
          },
        },
      },
    },
  };
}
