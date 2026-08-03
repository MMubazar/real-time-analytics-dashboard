import { MetricKey } from '@analytics/shared';
import type { MetricValue } from '@analytics/shared';
import { configureStore } from '@reduxjs/toolkit';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { describe, expect, it } from 'vitest';
import { ChartCard } from '@/components/charts/ChartCard';
import { DataTable, type Column } from '@/components/dashboard/DataTable';
import { KpiCard } from '@/components/dashboard/KpiCard';
import uiReducer from '@/store/slices/uiSlice';

/**
 * Component tests.
 *
 * These focus on the presentation rules that are easy to get quietly wrong and that
 * a typecheck cannot catch: how a null delta renders, whether direction follows the
 * metric's own semantics, and whether the accessible table twin is actually reachable.
 */

/** Minimal store — these components only read `ui`. */
function renderWithStore(ui: React.ReactElement) {
  const store = configureStore({ reducer: { ui: uiReducer } });
  return { store, ...render(<Provider store={store}>{ui}</Provider>) };
}

function metric(overrides: Partial<MetricValue> = {}): MetricValue {
  return {
    key: MetricKey.REVENUE,
    label: 'Revenue',
    value: 1234.5,
    previous: 1000,
    changePct: 23.5,
    format: 'currency',
    higherIsBetter: true,
    ...overrides,
  };
}

describe('KpiCard', () => {
  it('formats a currency value', () => {
    render(<KpiCard metric={metric()} mode="light" />);
    expect(screen.getByText('$1,235')).toBeInTheDocument();
    expect(screen.getByText('Revenue')).toBeInTheDocument();
  });

  it('formats a percent value', () => {
    render(
      <KpiCard
        metric={metric({ key: MetricKey.BOUNCE_RATE, label: 'Bounce Rate', value: 42.3, format: 'percent' })}
        mode="light"
      />,
    );
    expect(screen.getByText('42.3%')).toBeInTheDocument();
  });

  /**
   * The most important assertion in this file. `changePct: null` means "no
   * comparable previous period". Rendering it as 0% would assert "flat", which is a
   * different and false claim.
   */
  it('renders an em dash, not 0%, when there is no comparable period', () => {
    render(<KpiCard metric={metric({ changePct: null, previous: null })} mode="light" />);
    expect(screen.getByText(/—/)).toBeInTheDocument();
    expect(screen.queryByText(/0\.0%/)).not.toBeInTheDocument();
    expect(screen.getByText('no prior period')).toBeInTheDocument();
  });

  it('shows the previous value when one exists', () => {
    render(<KpiCard metric={metric({ previous: 1000 })} mode="light" />);
    expect(screen.getByText(/vs \$1,000/)).toBeInTheDocument();
  });

  it('colours a rise as good for a higher-is-better metric', () => {
    const { container } = render(
      <KpiCard metric={metric({ changePct: 20, higherIsBetter: true })} mode="light" />,
    );
    const delta = container.querySelector('.tabular') as HTMLElement;
    expect(delta.textContent).toContain('↑');
    // The light-mode success text step.
    expect(delta.style.color).toBe('rgb(0, 99, 0)');
  });

  /**
   * Bounce rate inverts. A rise is bad even though the number went up, so the
   * colour must follow `higherIsBetter` rather than the sign.
   */
  it('colours a rise as bad for bounce rate', () => {
    const { container } = render(
      <KpiCard
        metric={metric({
          key: MetricKey.BOUNCE_RATE,
          label: 'Bounce Rate',
          changePct: 12,
          higherIsBetter: false,
        })}
        mode="light"
      />,
    );
    const delta = container.querySelector('.tabular') as HTMLElement;
    expect(delta.style.color).toBe('rgb(208, 59, 59)');
  });

  it('colours a fall as good for bounce rate', () => {
    const { container } = render(
      <KpiCard
        metric={metric({
          key: MetricKey.BOUNCE_RATE,
          label: 'Bounce Rate',
          changePct: -12,
          higherIsBetter: false,
        })}
        mode="light"
      />,
    );
    const delta = container.querySelector('.tabular') as HTMLElement;
    expect(delta.textContent).toContain('↓');
    expect(delta.style.color).toBe('rgb(0, 99, 0)');
  });

  it('carries the direction in a glyph as well as in colour', () => {
    const { container } = render(<KpiCard metric={metric({ changePct: 5 })} mode="light" />);
    // So the meaning survives for a colourblind reader.
    expect(container.textContent).toMatch(/[↑↓→]/);
  });

  it('renders a sparkline when given enough points', () => {
    const { container } = render(
      <KpiCard metric={metric()} mode="light" sparkline={[1, 5, 3, 9, 4]} />,
    );
    const polyline = container.querySelector('svg polyline');
    expect(polyline).toBeTruthy();
    expect(polyline?.getAttribute('points')?.split(' ')).toHaveLength(5);
  });

  it('omits the sparkline for a single point', () => {
    const { container } = render(
      <KpiCard metric={metric()} mode="light" sparkline={[42]} />,
    );
    // One point is not a trend.
    expect(container.querySelector('svg polyline')).toBeNull();
  });

  it('survives a completely flat sparkline without dividing by zero', () => {
    const { container } = render(
      <KpiCard metric={metric()} mode="light" sparkline={[5, 5, 5, 5]} />,
    );
    const points = container.querySelector('svg polyline')?.getAttribute('points') ?? '';
    expect(points).not.toContain('NaN');
  });

  it('shows a live delta badge when events arrived since the figure was computed', () => {
    render(<KpiCard metric={metric()} mode="light" pendingDelta={17} />);
    expect(screen.getByText(/\+17 live/)).toBeInTheDocument();
  });

  it('hides the live badge when there is no pending delta', () => {
    render(<KpiCard metric={metric()} mode="light" pendingDelta={0} />);
    expect(screen.queryByText(/live/)).not.toBeInTheDocument();
  });
});

describe('ChartCard', () => {
  const tableProps = {
    tableColumns: [{ header: 'Bucket' }, { header: 'Revenue', align: 'right' as const }],
    tableRows: [
      ['Jun 1', 100],
      ['Jun 2', 250],
    ],
  };

  it('renders its children as the chart by default', () => {
    renderWithStore(
      <ChartCard id="c1" title="Revenue" {...tableProps}>
        <div data-testid="chart-body">chart</div>
      </ChartCard>,
    );
    expect(screen.getByTestId('chart-body')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  /**
   * Every chart must have a WCAG-clean twin — it is the accessible equivalent of
   * anything colour alone conveys, and the relief the light-mode contrast warning
   * on the aqua series colour requires.
   */
  it('swaps to an accessible table view and back', async () => {
    const user = userEvent.setup();
    renderWithStore(
      <ChartCard id="c2" title="Revenue" {...tableProps}>
        <div data-testid="chart-body">chart</div>
      </ChartCard>,
    );

    await user.click(screen.getByRole('button', { name: 'Table' }));

    const table = screen.getByRole('table');
    expect(table).toBeInTheDocument();
    expect(screen.queryByTestId('chart-body')).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Bucket' })).toBeInTheDocument();
    expect(screen.getByText('250')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Chart' }));
    expect(screen.getByTestId('chart-body')).toBeInTheDocument();
  });

  it('offers no table toggle when no table data was supplied', () => {
    renderWithStore(
      <ChartCard id="c3" title="Revenue">
        <div>chart</div>
      </ChartCard>,
    );
    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
  });

  it('shows an error instead of the chart', () => {
    renderWithStore(
      <ChartCard id="c4" title="Revenue" error="Could not reach the API">
        <div data-testid="chart-body">chart</div>
      </ChartCard>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the API');
    expect(screen.queryByTestId('chart-body')).not.toBeInTheDocument();
  });

  it('shows an actionable empty state', () => {
    renderWithStore(
      <ChartCard id="c5" title="Revenue" isEmpty>
        <div data-testid="chart-body">chart</div>
      </ChartCard>,
    );
    expect(screen.getByText('No data in this range')).toBeInTheDocument();
    expect(screen.getByText(/widening the date range/)).toBeInTheDocument();
  });

  /**
   * On refetch the previous render is held at reduced opacity. A skeleton on every
   * filter change causes a layout jump and destroys numbers mid-read.
   */
  it('keeps the previous render visible while refetching', () => {
    const { container } = renderWithStore(
      <ChartCard id="c6" title="Revenue" isFetching>
        <div data-testid="chart-body">chart</div>
      </ChartCard>,
    );
    expect(screen.getByTestId('chart-body')).toBeInTheDocument();
    expect(container.querySelector('.is-refetching')).toBeTruthy();
  });

  it('associates its heading with the section for screen readers', () => {
    renderWithStore(
      <ChartCard id="c7" title="Revenue over time">
        <div>chart</div>
      </ChartCard>,
    );
    const section = screen.getByRole('region', { name: 'Revenue over time' });
    expect(section).toBeInTheDocument();
  });
});

describe('DataTable', () => {
  interface Row {
    id: string;
    name: string;
    total: number;
  }

  const columns: Column<Row>[] = [
    { key: 'name', header: 'Name', render: (row) => row.name },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      sortable: true,
      render: (row) => row.total,
    },
  ];

  const rows: Row[] = [
    { id: '1', name: 'Alpha', total: 10 },
    { id: '2', name: 'Beta', total: 20 },
  ];

  it('renders headers and rows', () => {
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} />);
    expect(screen.getByRole('columnheader', { name: /Name/ })).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3); // header + 2
  });

  it('shows an empty message rather than a bare table', () => {
    render(
      <DataTable
        columns={columns}
        rows={[]}
        rowKey={(r) => r.id}
        emptyMessage="No orders in this date range"
      />,
    );
    expect(screen.getByText('No orders in this date range')).toBeInTheDocument();
  });

  it('offers a sort control only for sortable columns', () => {
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} onSortChange={() => {}} />);
    expect(screen.getByRole('button', { name: /Total/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Name/ })).not.toBeInTheDocument();
  });

  it('toggles sort direction and reports it', async () => {
    const user = userEvent.setup();
    const changes: [string, string][] = [];

    const { rerender } = render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sortBy="total"
        sortDir="desc"
        onSortChange={(key, dir) => changes.push([key, dir])}
      />,
    );

    // Already sorted descending, so clicking flips to ascending.
    await user.click(screen.getByRole('button', { name: /Total/ }));
    expect(changes).toEqual([['total', 'asc']]);

    rerender(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sortBy="total"
        sortDir="asc"
        onSortChange={(key, dir) => changes.push([key, dir])}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Total/ }));
    expect(changes[1]).toEqual(['total', 'desc']);
  });

  it('exposes sort state via aria-sort', () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sortBy="total"
        sortDir="asc"
        onSortChange={() => {}}
      />,
    );
    expect(screen.getByRole('columnheader', { name: /Total/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
      'aria-sort',
      'none',
    );
  });

  it('renders a pager with a human-readable range', () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        pagination={{
          page: 2,
          pageSize: 25,
          total: 57,
          totalPages: 3,
          hasNext: true,
          hasPrev: true,
        }}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByText('26–50 of 57')).toBeInTheDocument();
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('disables navigation at the boundaries', () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        pagination={{
          page: 1,
          pageSize: 25,
          total: 10,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        }}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });

  it('reports the requested page', async () => {
    const user = userEvent.setup();
    const pages: number[] = [];
    render(
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        pagination={{
          page: 2,
          pageSize: 25,
          total: 100,
          totalPages: 4,
          hasNext: true,
          hasPrev: true,
        }}
        onPageChange={(p) => pages.push(p)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    await user.click(screen.getByRole('button', { name: 'Last' }));
    await user.click(screen.getByRole('button', { name: 'First' }));
    expect(pages).toEqual([3, 1, 4, 1]);
  });
});
