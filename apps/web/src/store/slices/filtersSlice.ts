import { Granularity, suggestGranularity } from '@analytics/shared';
import type { DeviceType, Region } from '@analytics/shared';
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type DatePreset = '24h' | '7d' | '30d' | '90d' | 'mtd' | 'custom';

export interface FiltersState {
  preset: DatePreset;
  /** ISO strings so the state stays serializable — Redux requires that. */
  from: string;
  to: string;
  granularity: Granularity;
  /** True while granularity follows the range automatically. */
  granularityAuto: boolean;
  region: Region | null;
  country: string | null;
  device: DeviceType | null;
  compare: boolean;
  organizationId: string | null;
}

/**
 * Range for a preset, computed at call time so "last 7 days" stays relative.
 *
 * `to` is truncated to the start of the current minute, and that is load-bearing for
 * SSR. The server computes this range while rendering; the client computes it again
 * when the store initialises, a few hundred milliseconds later. With millisecond
 * precision those two values differ, so they hash to different RTK Query cache keys
 * and different Redis keys — the client would discard the server-rendered payload and
 * immediately refetch, wasting the entire benefit of rendering it server-side.
 *
 * Truncating to the minute makes both sides agree for up to 60 seconds, which is
 * comfortably longer than a page load. The cost is that "now" can lag by under a
 * minute — irrelevant against a 30-day window, and the live socket covers the gap
 * anyway.
 */
export function rangeForPreset(preset: Exclude<DatePreset, 'custom'>): {
  from: string;
  to: string;
} {
  const now = new Date();
  now.setUTCSeconds(0, 0);
  const to = now.toISOString();

  if (preset === 'mtd') {
    const start = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
    );
    return { from: start.toISOString(), to };
  }

  const days = preset === '24h' ? 1 : preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  const from = new Date(now.getTime() - days * 86_400_000);
  // Whole days start at midnight so the first bucket is not a partial one; the
  // 24-hour view keeps its exact start because its buckets are hourly.
  if (preset !== '24h') from.setUTCHours(0, 0, 0, 0);
  return { from: from.toISOString(), to };
}

const defaultRange = rangeForPreset('30d');

const initialState: FiltersState = {
  preset: '30d',
  from: defaultRange.from,
  to: defaultRange.to,
  granularity: Granularity.DAY,
  granularityAuto: true,
  region: null,
  country: null,
  device: null,
  compare: true,
  organizationId: null,
};

/**
 * One filter object scopes every chart on the page.
 *
 * Per-chart filters were considered and rejected: two cards showing different date
 * ranges side by side is the fastest way to make a dashboard lie. A single slice
 * means every query key changes together and the whole view stays coherent.
 */
const filtersSlice = createSlice({
  name: 'filters',
  initialState,
  reducers: {
    presetSelected(state, action: PayloadAction<Exclude<DatePreset, 'custom'>>) {
      const { from, to } = rangeForPreset(action.payload);
      state.preset = action.payload;
      state.from = from;
      state.to = to;
      if (state.granularityAuto) {
        state.granularity = suggestGranularity(new Date(from), new Date(to));
      }
    },

    customRangeSelected(state, action: PayloadAction<{ from: string; to: string }>) {
      state.preset = 'custom';
      state.from = action.payload.from;
      state.to = action.payload.to;
      if (state.granularityAuto) {
        state.granularity = suggestGranularity(
          new Date(action.payload.from),
          new Date(action.payload.to),
        );
      }
    },

    /** An explicit choice switches granularity off auto and keeps it there. */
    granularitySelected(state, action: PayloadAction<Granularity>) {
      state.granularity = action.payload;
      state.granularityAuto = false;
    },

    granularityAutoRestored(state) {
      state.granularityAuto = true;
      state.granularity = suggestGranularity(new Date(state.from), new Date(state.to));
    },

    regionSelected(state, action: PayloadAction<Region | null>) {
      state.region = action.payload;
      // A country outside the newly chosen region would produce an empty result
      // that looks like "no data" rather than "contradictory filters".
      state.country = null;
    },

    countrySelected(state, action: PayloadAction<string | null>) {
      state.country = action.payload;
    },

    deviceSelected(state, action: PayloadAction<DeviceType | null>) {
      state.device = action.payload;
    },

    compareToggled(state, action: PayloadAction<boolean>) {
      state.compare = action.payload;
    },

    organizationSelected(state, action: PayloadAction<string | null>) {
      state.organizationId = action.payload;
    },

    filtersReset() {
      const range = rangeForPreset('30d');
      return { ...initialState, from: range.from, to: range.to };
    },
  },
});

export const {
  presetSelected,
  customRangeSelected,
  granularitySelected,
  granularityAutoRestored,
  regionSelected,
  countrySelected,
  deviceSelected,
  compareToggled,
  organizationSelected,
  filtersReset,
} = filtersSlice.actions;

export default filtersSlice.reducer;
