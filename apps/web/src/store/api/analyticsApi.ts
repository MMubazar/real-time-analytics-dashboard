import type {
  ActivityItem,
  AnalyticsFilter,
  AuthSession,
  AuthenticatedUser,
  OrganizationSummary,
  Breakdown,
  ConversionFunnel,
  DashboardOverview,
  Heatmap,
  IngestResult,
  LoginInput,
  MetricKey,
  OrderRow,
  Paginated,
  ProductPerformance,
  SessionRow,
  TimeSeries,
  UserGrowthPoint,
} from '@analytics/shared';
import { createApi } from '@reduxjs/toolkit/query/react';
import type { FiltersState } from '../slices/filtersSlice';
import { baseQueryWithReauth, unwrap } from './baseQuery';

/** The filter query string every analytics endpoint shares. */
export interface FilterArgs {
  from: string;
  to: string;
  granularity: string;
  compare: boolean;
  region?: string | null;
  country?: string | null;
  device?: string | null;
  organizationId?: string | null;
}

/**
 * Maps the filter slice to query parameters.
 *
 * Null dimensions are omitted rather than sent as empty strings, so `?device=` and
 * "no device filter" produce the same request — and therefore the same RTK Query
 * cache entry and the same Redis key on the server.
 */
export function toFilterParams(filters: FiltersState): Record<string, string> {
  const params: Record<string, string> = {
    from: filters.from,
    to: filters.to,
    granularity: filters.granularity,
    compare: String(filters.compare),
  };
  if (filters.region) params['region'] = filters.region;
  if (filters.country) params['country'] = filters.country;
  if (filters.device) params['device'] = filters.device;
  if (filters.organizationId) params['organizationId'] = filters.organizationId;
  return params;
}

export interface PageArgs {
  page: number;
  pageSize: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
}

export interface ActivityFeedResponse {
  items: ActivityItem[];
  activeVisitors: number;
  connectedClients: number;
}

/**
 * The single API slice.
 *
 * RTK Query owns all server state: caching, de-duplication, refetch on filter
 * change, and loading flags. The hand-written slices own only client state
 * (auth, filters, live pushes). Keeping that split strict is what prevents the
 * classic mess of server data half-copied into local reducers where it goes stale.
 */
export const analyticsApi = createApi({
  reducerPath: 'analyticsApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Overview', 'Series', 'Table', 'Activity', 'Me', 'Organizations'],
  // Analytics reads are already cached server-side in Redis with short TTLs, so the
  // client keeps entries only long enough to make navigation feel instant.
  keepUnusedDataFor: 60,
  refetchOnReconnect: true,

  endpoints: (builder) => ({
    // ---------------------------------------------------------------------
    // Auth
    // ---------------------------------------------------------------------

    login: builder.mutation<AuthSession, LoginInput>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      transformResponse: unwrap<AuthSession>,
      // A new session must not read another account's cached numbers.
      invalidatesTags: ['Overview', 'Series', 'Table', 'Activity', 'Me'],
    }),

    me: builder.query<AuthenticatedUser, void>({
      query: () => '/auth/me',
      transformResponse: unwrap<AuthenticatedUser>,
      providesTags: ['Me'],
    }),

    logout: builder.mutation<void, { refreshToken: string }>({
      query: (body) => ({ url: '/auth/logout', method: 'POST', body }),
    }),

    /**
     * Tenants the caller may query. Admin-only; a viewer or manager gets 403.
     *
     * Kept for a long time in the client cache — the tenant list changes far more
     * rarely than any analytics payload, and refetching it on every filter change
     * would be pure waste.
     */
    getOrganizations: builder.query<OrganizationSummary[], void>({
      query: () => '/organizations',
      transformResponse: unwrap<OrganizationSummary[]>,
      providesTags: ['Organizations'],
      keepUnusedDataFor: 600,
    }),

    // ---------------------------------------------------------------------
    // Analytics
    // ---------------------------------------------------------------------

    getOverview: builder.query<DashboardOverview, FilterArgs>({
      query: (args) => ({ url: '/analytics/overview', params: cleanParams(args) }),
      transformResponse: unwrap<DashboardOverview>,
      providesTags: ['Overview'],
    }),

    getTimeSeries: builder.query<
      TimeSeries,
      FilterArgs & { metrics: readonly MetricKey[] }
    >({
      query: ({ metrics, ...args }) => ({
        url: '/analytics/timeseries',
        params: { ...cleanParams(args), metrics: metrics.join(',') },
      }),
      transformResponse: unwrap<TimeSeries>,
      providesTags: ['Series'],
    }),

    getRevenueSeries: builder.query<TimeSeries, FilterArgs>({
      query: (args) => ({ url: '/analytics/revenue', params: cleanParams(args) }),
      transformResponse: unwrap<TimeSeries>,
      providesTags: ['Series'],
    }),

    getTrafficSeries: builder.query<TimeSeries, FilterArgs>({
      query: (args) => ({ url: '/analytics/traffic', params: cleanParams(args) }),
      transformResponse: unwrap<TimeSeries>,
      providesTags: ['Series'],
    }),

    getUserGrowth: builder.query<UserGrowthPoint[], FilterArgs>({
      query: (args) => ({ url: '/analytics/users', params: cleanParams(args) }),
      transformResponse: unwrap<UserGrowthPoint[]>,
      providesTags: ['Series'],
    }),

    getFunnel: builder.query<ConversionFunnel, FilterArgs>({
      query: (args) => ({ url: '/analytics/conversions', params: cleanParams(args) }),
      transformResponse: unwrap<ConversionFunnel>,
      providesTags: ['Series'],
    }),

    getHeatmap: builder.query<Heatmap, FilterArgs>({
      query: (args) => ({ url: '/analytics/heatmap', params: cleanParams(args) }),
      transformResponse: unwrap<Heatmap>,
      providesTags: ['Series'],
    }),

    getBreakdown: builder.query<
      Breakdown,
      FilterArgs & { dimension: string; metric: string; limit?: number }
    >({
      query: ({ dimension, metric, limit, ...args }) => ({
        url: '/analytics/breakdown',
        params: {
          ...cleanParams(args),
          dimension,
          metric,
          ...(limit ? { limit: String(limit) } : {}),
        },
      }),
      transformResponse: unwrap<Breakdown>,
      providesTags: ['Series'],
    }),

    getTopProducts: builder.query<
      ProductPerformance[],
      FilterArgs & { limit?: number; metric?: 'revenue' | 'units' }
    >({
      query: ({ limit, metric, ...args }) => ({
        url: '/analytics/products',
        params: {
          ...cleanParams(args),
          ...(limit ? { limit: String(limit) } : {}),
          ...(metric ? { metric } : {}),
        },
      }),
      transformResponse: unwrap<ProductPerformance[]>,
      providesTags: ['Table'],
    }),

    getOrders: builder.query<
      Paginated<OrderRow>,
      FilterArgs & PageArgs & { status?: string | null; search?: string | null }
    >({
      query: ({ page, pageSize, sortBy, sortDir, status, search, ...args }) => ({
        url: '/analytics/orders',
        params: {
          ...cleanParams(args),
          page: String(page),
          pageSize: String(pageSize),
          ...(sortBy ? { sortBy } : {}),
          ...(sortDir ? { sortDir } : {}),
          ...(status ? { status } : {}),
          ...(search ? { search } : {}),
        },
      }),
      transformResponse: unwrap<Paginated<OrderRow>>,
      providesTags: ['Table'],
    }),

    getSessions: builder.query<Paginated<SessionRow>, FilterArgs & PageArgs>({
      query: ({ page, pageSize, sortBy, sortDir, ...args }) => ({
        url: '/analytics/sessions',
        params: {
          ...cleanParams(args),
          page: String(page),
          pageSize: String(pageSize),
          ...(sortBy ? { sortBy } : {}),
          ...(sortDir ? { sortDir } : {}),
        },
      }),
      transformResponse: unwrap<Paginated<SessionRow>>,
      providesTags: ['Table'],
    }),

    getActivityFeed: builder.query<ActivityFeedResponse, FilterArgs>({
      query: (args) => ({ url: '/analytics/activity', params: cleanParams(args) }),
      transformResponse: unwrap<ActivityFeedResponse>,
      providesTags: ['Activity'],
    }),

    // ---------------------------------------------------------------------
    // Ingest
    // ---------------------------------------------------------------------

    ingestEvent: builder.mutation<IngestResult, Record<string, unknown>>({
      query: (body) => ({ url: '/events', method: 'POST', body }),
      transformResponse: unwrap<IngestResult>,
      // A write changes every aggregate, so the whole read cache is dropped.
      invalidatesTags: ['Overview', 'Series', 'Table', 'Activity'],
    }),
  }),
});

/** Drops null and undefined so they never reach the query string. */
function cleanParams(args: FilterArgs): Record<string, string> {
  const params: Record<string, string> = {
    from: args.from,
    to: args.to,
    granularity: args.granularity,
    compare: String(args.compare),
  };
  if (args.region) params['region'] = args.region;
  if (args.country) params['country'] = args.country;
  if (args.device) params['device'] = args.device;
  if (args.organizationId) params['organizationId'] = args.organizationId;
  return params;
}

export const {
  useLoginMutation,
  useMeQuery,
  useLogoutMutation,
  useGetOrganizationsQuery,
  useGetOverviewQuery,
  useGetTimeSeriesQuery,
  useGetRevenueSeriesQuery,
  useGetTrafficSeriesQuery,
  useGetUserGrowthQuery,
  useGetFunnelQuery,
  useGetHeatmapQuery,
  useGetBreakdownQuery,
  useGetTopProductsQuery,
  useGetOrdersQuery,
  useGetSessionsQuery,
  useGetActivityFeedQuery,
  useIngestEventMutation,
} = analyticsApi;

/** Filter description echoed by the API, useful for asserting what actually ran. */
export type ResolvedFilter = AnalyticsFilter;
