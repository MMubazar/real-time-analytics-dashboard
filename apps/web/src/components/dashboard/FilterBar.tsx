'use client';

import {
  DEVICE_TYPES,
  GRANULARITIES,
  REGIONS,
  REGION_LABELS,
  COUNTRIES_BY_REGION,
  COUNTRY_NAMES,
} from '@analytics/shared';
import type { DeviceType, Region, Granularity } from '@analytics/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useMemo } from 'react';
import { DURATION, slideIndicator } from '@/lib/motion';
import { useGetOrganizationsQuery } from '@/store/api/analyticsApi';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import {
  compareToggled,
  countrySelected,
  deviceSelected,
  filtersReset,
  granularitySelected,
  organizationSelected,
  presetSelected,
  regionSelected,
  type DatePreset,
} from '@/store/slices/filtersSlice';

const PRESETS: { value: Exclude<DatePreset, 'custom'>; label: string }[] = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'mtd', label: 'Month to date' },
];

/**
 * One filter row, above everything it scopes.
 *
 * Filters live here rather than inside each chart card. Per-chart filters let two
 * cards show different date ranges side by side, which is the quickest way to make a
 * dashboard contradict itself. One row means one slice of data and every chart
 * re-renders against it together.
 */
export function FilterBar() {
  const dispatch = useAppDispatch();
  const filters = useAppSelector((state) => state.filters);
  const role = useAppSelector((state) => state.auth.user?.role);
  const ownOrganizationName = useAppSelector(
    (state) => state.auth.user?.organizationName,
  );
  const ownOrganizationId = useAppSelector((state) => state.auth.user?.organizationId);

  // Admin-only. `skip` matters: the endpoint 403s for any other role, and firing it
  // regardless would put a guaranteed failure in every viewer's network panel.
  const isAdmin = role === 'admin';
  const organizations = useGetOrganizationsQuery(undefined, { skip: !isAdmin });

  // Only countries within the selected region — offering all 28 alongside a region
  // filter invites a contradictory pair that returns nothing.
  const countries = useMemo(() => {
    const codes = filters.region
      ? [...(COUNTRIES_BY_REGION[filters.region] ?? [])]
      : Object.values(COUNTRIES_BY_REGION).flat();
    return [...new Set(codes)].sort((a, b) =>
      (COUNTRY_NAMES[a] ?? a).localeCompare(COUNTRY_NAMES[b] ?? b),
    );
  }, [filters.region]);

  const hasDimensionFilter =
    filters.region !== null ||
    filters.country !== null ||
    filters.device !== null ||
    filters.organizationId !== null;

  return (
    <div
      className="card flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2.5"
      style={{ background: 'var(--surface)' }}
      role="group"
      aria-label="Dashboard filters"
    >
      {/* Date presets as a segmented control. */}
      <div
        className="flex overflow-hidden rounded"
        style={{ border: '1px solid var(--border)' }}
        role="group"
        aria-label="Date range"
      >
        {PRESETS.map((preset) => {
          const active = filters.preset === preset.value;
          return (
            <button
              key={preset.value}
              type="button"
              onClick={() => dispatch(presetSelected(preset.value))}
              aria-pressed={active}
              className="relative px-2.5 py-1 text-[12px] whitespace-nowrap transition-colors"
              style={{ color: active ? '#ffffff' : 'var(--text-secondary)' }}
            >
              {/*
                The same travelling-indicator idea as the section nav, and it shares the
                spring so the two feel like one system. Here the fill is the solid
                accent rather than a 10% tint, because the label is white on top of it
                and needs the full-strength background to stay legible.

                The `layoutId` is distinct from the nav's: two indicators sharing an id
                would be treated as one object and the pill would fly across the page
                between the nav and the filter row.
              */}
              {active ? (
                <motion.span
                  layoutId="date-preset-pill"
                  transition={slideIndicator}
                  className="absolute inset-0"
                  style={{ background: 'var(--series-1)' }}
                />
              ) : null}
              <span className="relative">{preset.label}</span>
            </button>
          );
        })}
      </div>

      <Divider />

      {/*
        Organization switcher — admins only.

        Rendered only for admins because the API pins every other role to their own
        tenant regardless of what is sent. A switcher that silently has no effect is
        worse than no switcher, so the control's presence matches its actual power.
      */}
      {isAdmin && organizations.data && organizations.data.length > 1 ? (
        <>
          <Select
            label="Organization"
            value={filters.organizationId ?? ''}
            onChange={(value) => dispatch(organizationSelected(value || null))}
            // The caller's own tenant is the empty-value option, so it must be
            // filtered out of the mapped list or it appears twice.
            options={[
              { value: '', label: `${ownOrganizationName ?? 'My organization'} (own)` },
              ...organizations.data
                .filter((organization) => organization.id !== ownOrganizationId)
                .map((organization) => ({
                  value: organization.id,
                  label: organization.name,
                })),
            ]}
          />
          <Divider />
        </>
      ) : null}

      <Select
        label="Granularity"
        value={filters.granularity}
        onChange={(value) => dispatch(granularitySelected(value as Granularity))}
        options={GRANULARITIES.map((g) => ({
          value: g,
          label: g.charAt(0).toUpperCase() + g.slice(1),
        }))}
        hint={filters.granularityAuto ? 'auto' : undefined}
      />

      <Select
        label="Region"
        value={filters.region ?? ''}
        onChange={(value) => dispatch(regionSelected((value || null) as Region | null))}
        options={[
          { value: '', label: 'All regions' },
          ...REGIONS.map((r) => ({ value: r, label: REGION_LABELS[r] })),
        ]}
      />

      <Select
        label="Country"
        value={filters.country ?? ''}
        onChange={(value) => dispatch(countrySelected(value || null))}
        options={[
          { value: '', label: 'All countries' },
          ...countries.map((code) => ({
            value: code,
            label: COUNTRY_NAMES[code] ?? code,
          })),
        ]}
      />

      <Select
        label="Device"
        value={filters.device ?? ''}
        onChange={(value) =>
          dispatch(deviceSelected((value || null) as DeviceType | null))
        }
        options={[
          { value: '', label: 'All devices' },
          ...DEVICE_TYPES.map((d) => ({
            value: d,
            label: d.charAt(0).toUpperCase() + d.slice(1),
          })),
        ]}
      />

      <Divider />

      <label className="flex cursor-pointer items-center gap-1.5 text-[12px]">
        <input
          type="checkbox"
          checked={filters.compare}
          onChange={(event) => dispatch(compareToggled(event.target.checked))}
          className="size-3.5 cursor-pointer accent-[var(--series-1)]"
        />
        <span style={{ color: 'var(--text-secondary)' }}>Compare to previous</span>
      </label>

      {/*
        The control only exists while there is something to clear, so it fades in and
        out rather than appearing instantly in the middle of a settled row. `initial
        false` keeps it from animating on first paint when a filter is already active
        from a restored session.
      */}
      <AnimatePresence initial={false}>
        {hasDimensionFilter ? (
          <motion.button
            type="button"
            onClick={() => dispatch(filtersReset())}
            initial={{ opacity: 0, x: 6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 6 }}
            transition={{ duration: DURATION.base }}
            className="ml-auto rounded px-2 py-1 text-[11px] underline-offset-2 hover:underline"
            style={{ color: 'var(--text-muted)' }}
          >
            Clear filters
          </motion.button>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function Divider() {
  return (
    <span
      aria-hidden="true"
      className="hidden h-5 w-px sm:block"
      style={{ background: 'var(--border)' }}
    />
  );
}

interface SelectProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  hint?: string;
}

function Select({ label, value, onChange, options, hint }: SelectProps) {
  const id = `filter-${label.toLowerCase()}`;
  return (
    <span className="flex items-center gap-1.5">
      {/* Labelled for screen readers; visually the option text is self-describing. */}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="cursor-pointer rounded px-2 py-1 text-[12px]"
        style={{
          background: 'var(--surface-raised)',
          color: 'var(--text-secondary)',
          border: '1px solid var(--border)',
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint ? (
        <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
          {hint}
        </span>
      ) : null}
    </span>
  );
}
