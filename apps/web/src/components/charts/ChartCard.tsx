'use client';

import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { DURATION, EASE_OUT_QUART, slideIndicator } from '@/lib/motion';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { tableViewToggled } from '@/store/slices/uiSlice';

export interface TableColumn {
  header: string;
  align?: 'left' | 'right';
}

export interface ChartCardProps {
  /** Stable id — keys the table-view toggle in UI state. */
  id: string;
  title: string;
  /** One line on how to read the chart, or what the numbers mean. */
  subtitle?: string;
  children: ReactNode;
  /** Plot height in px, excluding the header and the axis band. */
  height?: number;
  isFetching?: boolean;
  error?: string | null;
  isEmpty?: boolean;
  /** Column definitions for the table twin. */
  tableColumns?: TableColumn[];
  tableRows?: (string | number)[][];
  /** Extra controls in the header, e.g. a metric switch. */
  actions?: ReactNode;
}

/**
 * Shell for every chart on the dashboard.
 *
 * It exists to guarantee four things no individual chart should be trusted to
 * remember:
 *
 *  1. **A table view.** Every chart has a WCAG-clean twin, so nothing is conveyed by
 *     colour alone. It is also the relief required by the light-mode contrast
 *     warning on the aqua series colour.
 *  2. **No skeleton flash on refetch.** While refetching, the previous render is held
 *     at reduced opacity. Swapping in a skeleton on every filter change causes a
 *     layout jump and destroys numbers the reader was mid-way through reading.
 *  3. **Height that includes the axis band.** The height prop sizes the plot, and the
 *     header and axis get their own space, so a fixed height never crops the x-axis
 *     labels into a nested scrollbar.
 *  4. **A view swap that does not leave both views mounted.** See the note on the body
 *     below — this is the one place in the app where an exit animation would be a
 *     correctness bug rather than a matter of taste.
 */
export function ChartCard(props: ChartCardProps) {
  const {
    id,
    title,
    subtitle,
    children,
    height = 260,
    isFetching = false,
    error = null,
    isEmpty = false,
    tableColumns,
    tableRows,
    actions,
  } = props;

  const dispatch = useAppDispatch();
  const showTable = useAppSelector((state) => state.ui.tableViews[id] ?? false);
  const hasTable = Boolean(tableColumns && tableRows);

  return (
    <section
      className="card card-interactive flex flex-col p-4"
      aria-labelledby={`${id}-title`}
    >
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            id={`${id}-title`}
            className="truncate text-[13px] font-semibold"
            style={{
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-display)',
              letterSpacing: '-0.01em',
            }}
          >
            {title}
          </h3>
          {subtitle ? (
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {subtitle}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {actions}
          {hasTable ? (
            <motion.button
              type="button"
              onClick={() => dispatch(tableViewToggled(id))}
              aria-pressed={showTable}
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.95 }}
              transition={slideIndicator}
              className="rounded-md px-2 py-1 text-[11px] transition-colors"
              style={{
                color: showTable ? 'var(--text-primary)' : 'var(--text-muted)',
                background: showTable ? 'var(--surface-hover)' : 'transparent',
              }}
              title={showTable ? 'Show chart' : 'Show data as a table'}
            >
              {showTable ? 'Chart' : 'Table'}
            </motion.button>
          ) : null}
        </div>
      </header>

      {error ? (
        <div
          className="flex items-center justify-center rounded px-4 text-center text-[12px]"
          style={{ height, color: 'var(--delta-bad)' }}
          role="alert"
        >
          {error}
        </div>
      ) : isEmpty ? (
        <div
          className="flex flex-col items-center justify-center gap-1 text-center"
          style={{ height, color: 'var(--text-muted)' }}
        >
          <span className="text-[13px]">No data in this range</span>
          <span className="text-[11px]">
            Try widening the date range or clearing filters.
          </span>
        </div>
      ) : (
        /**
         * The body fades up when the view changes, and there is deliberately no
         * `AnimatePresence` around it.
         *
         * An exit animation holds the outgoing subtree in the DOM until it finishes.
         * Here the outgoing subtree is a live Chart.js canvas, so for those 200ms the
         * chart and its table twin would both be mounted — two representations of the
         * same numbers on screen at once, a second copy of every cell exposed to
         * assistive technology, and a canvas still running its resize observer after
         * the reader asked for it to be gone.
         *
         * Keying on the view means React swaps the subtree immediately and only the
         * arriving one animates, which is all the transition ever needed to convey.
         */
        <motion.div
          key={showTable ? 'table' : 'chart'}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DURATION.base, ease: EASE_OUT_QUART }}
          className={`${isFetching ? 'is-refetching' : ''} ${
            showTable && hasTable ? 'scroll-x' : ''
          }`}
          style={
            showTable && hasTable
              ? { maxHeight: height + 40, overflowY: 'auto' }
              : { height, position: 'relative' }
          }
        >
          {showTable && hasTable ? (
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr>
                  {tableColumns!.map((column) => (
                    <th
                      key={column.header}
                      scope="col"
                      className="sticky top-0 border-b px-2 py-1.5 font-medium"
                      style={{
                        textAlign: column.align ?? 'left',
                        background: 'var(--surface)',
                        color: 'var(--text-secondary)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      {column.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableRows!.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <td
                        key={cellIndex}
                        className={`border-b px-2 py-1.5 ${
                          typeof cell === 'number' ? 'tabular' : ''
                        }`}
                        style={{
                          textAlign: tableColumns![cellIndex]?.align ?? 'left',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border)',
                        }}
                      >
                        {typeof cell === 'number'
                          ? new Intl.NumberFormat('en-US', {
                              maximumFractionDigits: 2,
                            }).format(cell)
                          : cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            children
          )}
        </motion.div>
      )}
    </section>
  );
}
