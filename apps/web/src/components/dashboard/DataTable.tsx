'use client';

import { motion } from 'framer-motion';
import type { PaginationMeta } from '@analytics/shared';
import type { ReactNode } from 'react';
import { DURATION, slideIndicator, staggerContainerTight } from '@/lib/motion';

/**
 * Row entry: opacity only, deliberately no travel.
 *
 * `fadeRise` is the house entry everywhere else, but a `transform` on a `<tr>` lifts
 * the row off its own borders — the cell backgrounds move and the collapsed border grid
 * does not, so a staggered set of rows arrives with its rules visibly detached. Fading
 * gives the same cascade with none of that.
 */
const ROW_ENTRY = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.22 } },
};

export interface Column<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  /** Only columns the API allows sorting on should set this. */
  sortable?: boolean;
  render: (row: T) => ReactNode;
  /** Plain value for CSV and PDF export, which cannot serialize JSX. */
  exportValue?: (row: T) => string | number;
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  pagination?: PaginationMeta;
  onPageChange?: (page: number) => void;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  onSortChange?: (key: string, dir: 'asc' | 'desc') => void;
  isFetching?: boolean;
  emptyMessage?: string;
}

/**
 * Server-paginated table.
 *
 * Pagination is server-side, not client-side. The orders collection holds tens of
 * thousands of rows per tenant, and fetching them all to slice locally would move
 * megabytes per filter change. Only sortable columns advertise themselves, and their
 * keys match the API's sort allowlist — an unlisted column returns 400 by design.
 */
export function DataTable<T>(props: DataTableProps<T>) {
  const {
    columns,
    rows,
    rowKey,
    pagination,
    onPageChange,
    sortBy,
    sortDir = 'desc',
    onSortChange,
    isFetching = false,
    emptyMessage = 'No rows in this range',
  } = props;

  return (
    <div className="flex flex-col">
      {/* Wide tables scroll inside their own container so the page body never does. */}
      <div className={`scroll-x ${isFetching ? 'is-refetching' : ''}`}>
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr>
              {columns.map((column) => {
                const isSorted = sortBy === column.key;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    className="border-b px-3 py-2 font-medium whitespace-nowrap"
                    style={{
                      textAlign: column.align ?? 'left',
                      color: 'var(--text-secondary)',
                      borderColor: 'var(--border)',
                    }}
                    aria-sort={
                      isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                    }
                  >
                    {column.sortable && onSortChange ? (
                      <button
                        type="button"
                        onClick={() =>
                          onSortChange(
                            column.key,
                            isSorted && sortDir === 'desc' ? 'asc' : 'desc',
                          )
                        }
                        className="inline-flex items-center gap-1 hover:underline"
                        style={{ color: isSorted ? 'var(--text-primary)' : 'inherit' }}
                      >
                        {column.header}
                        {/*
                          One glyph that flips, rather than two that swap. The direction
                          of the rotation matches the direction the sort just moved, so
                          the animation restates the change instead of just marking it.
                          The unsorted state keeps its own neutral glyph — rotating a
                          double-headed arrow would say nothing.
                        */}
                        <motion.span
                          aria-hidden="true"
                          className="inline-block text-[9px]"
                          animate={{ rotate: isSorted && sortDir === 'asc' ? 180 : 0 }}
                          transition={{ duration: DURATION.base }}
                        >
                          {isSorted ? '▼' : '↕'}
                        </motion.span>
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          {/*
            The cascade is keyed on the page number, so paging re-runs it and the reader
            gets a clear signal that the rows underneath them are a different set. Sorting
            re-runs it too, which is the point: the table looks identical after a sort
            except for the order, and without the cascade the change is easy to miss.
          */}
          <motion.tbody
            key={pagination?.page ?? 'single'}
            variants={staggerContainerTight}
            initial="hidden"
            animate="visible"
          >
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-3 py-10 text-center text-[12px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <motion.tr
                  key={rowKey(row)}
                  variants={ROW_ENTRY}
                  className="transition-colors hover:bg-[var(--surface-hover)]"
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className="border-b px-3 py-2 whitespace-nowrap"
                      style={{
                        textAlign: column.align ?? 'left',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      {column.render(row)}
                    </td>
                  ))}
                </motion.tr>
              ))
            )}
          </motion.tbody>
        </table>
      </div>

      {pagination && onPageChange ? (
        <Pagination pagination={pagination} onPageChange={onPageChange} />
      ) : null}
    </div>
  );
}

function Pagination({
  pagination,
  onPageChange,
}: {
  pagination: PaginationMeta;
  onPageChange: (page: number) => void;
}) {
  const { page, pageSize, total, totalPages, hasNext, hasPrev } = pagination;
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5"
      style={{ borderColor: 'var(--border)' }}
    >
      <span className="tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
        {total === 0
          ? 'No results'
          : `${first.toLocaleString()}–${last.toLocaleString()} of ${total.toLocaleString()}`}
      </span>

      <div className="flex items-center gap-1">
        <PageButton onClick={() => onPageChange(1)} disabled={!hasPrev} label="First">
          «
        </PageButton>
        <PageButton
          onClick={() => onPageChange(page - 1)}
          disabled={!hasPrev}
          label="Previous page"
        >
          ‹
        </PageButton>
        <span
          className="tabular px-2 text-[11px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          {page} / {totalPages}
        </span>
        <PageButton
          onClick={() => onPageChange(page + 1)}
          disabled={!hasNext}
          label="Next page"
        >
          ›
        </PageButton>
        <PageButton
          onClick={() => onPageChange(totalPages)}
          disabled={!hasNext}
          label="Last"
        >
          »
        </PageButton>
      </div>
    </div>
  );
}

function PageButton({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick: () => void;
  disabled: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      // No press feedback at a boundary: a control that visibly responds to a click it
      // is going to ignore reads as the click having been lost rather than refused.
      whileHover={disabled ? undefined : { y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.9 }}
      transition={slideIndicator}
      // 24px minimum hit target.
      className="flex size-6 items-center justify-center rounded text-[12px] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-30"
      style={{
        color: 'var(--text-secondary)',
        border: '1px solid var(--border)',
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {children}
    </motion.button>
  );
}
