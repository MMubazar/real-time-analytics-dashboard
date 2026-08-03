'use client';

import { ORDER_STATUSES, OrderStatus, COUNTRY_NAMES } from '@analytics/shared';
import type { OrderRow } from '@analytics/shared';
import { useEffect, useMemo, useState } from 'react';
import { STATUS } from '@/lib/viz-tokens';
import { useGetOrdersQuery } from '@/store/api/analyticsApi';
import { errorMessageOf } from '@/store/api/baseQuery';
import { useFilterArgs } from '@/store/hooks';
import { fmt } from '../charts/chartSetup';
import { DataTable, type Column } from './DataTable';
import { ExportMenu } from './ExportMenu';

/**
 * Status colour.
 *
 * These are the reserved status tokens, used here because the values genuinely mean
 * good/bad states rather than series identities. Each is rendered next to its own
 * text label, so the colour is reinforcement and never the sole carrier of meaning.
 */
const STATUS_COLOR: Record<string, string> = {
  [OrderStatus.DELIVERED]: STATUS.good,
  [OrderStatus.SHIPPED]: STATUS.good,
  [OrderStatus.PAID]: STATUS.good,
  [OrderStatus.PENDING]: STATUS.warning,
  [OrderStatus.REFUNDED]: STATUS.serious,
  [OrderStatus.CANCELLED]: STATUS.critical,
};

export function OrdersSection() {
  const filters = useFilterArgs();
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [status, setStatus] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  // Debounced: firing a request per keystroke would issue one query per character
  // and race the responses so an earlier one could land last.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Any filter change invalidates the current page number — staying on page 7 of a
  // result set that now has 2 pages shows an empty table.
  useEffect(() => {
    setPage(1);
  }, [
    filters.from,
    filters.to,
    filters.region,
    filters.country,
    filters.device,
    status,
    search,
  ]);

  const query = useGetOrdersQuery({
    ...filters,
    page,
    pageSize: 25,
    sortBy,
    sortDir,
    status: status || null,
    search: search || null,
  });

  const columns = useMemo<Column<OrderRow>[]>(
    () => [
      {
        key: 'orderNumber',
        header: 'Order',
        sortable: true,
        render: (row) => (
          <span className="tabular font-medium" style={{ color: 'var(--text-primary)' }}>
            {row.orderNumber}
          </span>
        ),
        exportValue: (row) => row.orderNumber,
      },
      {
        key: 'createdAt',
        header: 'Date',
        sortable: true,
        render: (row) =>
          new Date(row.createdAt).toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
        exportValue: (row) => new Date(row.createdAt).toISOString(),
      },
      {
        key: 'customerEmail',
        header: 'Customer',
        render: (row) => row.customerEmail,
        exportValue: (row) => row.customerEmail,
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        render: (row) => (
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-1.5 rounded-full"
              style={{ background: STATUS_COLOR[row.status] ?? 'var(--text-muted)' }}
            />
            {/* The word is always present, so the dot is redundant reinforcement. */}
            <span className="capitalize">{row.status}</span>
          </span>
        ),
        exportValue: (row) => row.status,
      },
      {
        key: 'itemCount',
        header: 'Items',
        align: 'right',
        render: (row) => <span className="tabular">{row.itemCount}</span>,
        exportValue: (row) => row.itemCount,
      },
      {
        key: 'total',
        header: 'Total',
        align: 'right',
        sortable: true,
        render: (row) => (
          <span className="tabular font-medium" style={{ color: 'var(--text-primary)' }}>
            {fmt.currency(row.total)}
          </span>
        ),
        exportValue: (row) => row.total,
      },
      {
        key: 'country',
        header: 'Country',
        sortable: true,
        render: (row) => COUNTRY_NAMES[row.country] ?? row.country,
        exportValue: (row) => COUNTRY_NAMES[row.country] ?? row.country,
      },
      {
        key: 'device',
        header: 'Device',
        render: (row) => <span className="capitalize">{row.device}</span>,
        exportValue: (row) => row.device,
      },
    ],
    [],
  );

  const rows = query.data?.items ?? [];

  const exportTable = useMemo(
    () => ({
      filename: `orders_${filters.from.slice(0, 10)}_${filters.to.slice(0, 10)}`,
      headers: columns.map((column) => column.header),
      rows: rows.map((row) => columns.map((column) => column.exportValue?.(row) ?? '')),
      subtitle: `Page ${page} · ${query.data?.pagination.total ?? 0} orders matched`,
    }),
    [columns, rows, filters.from, filters.to, page, query.data?.pagination.total],
  );

  return (
    <section className="card" style={{ background: 'var(--surface)' }}>
      <header
        className="flex flex-wrap items-center gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <h2
          className="text-[14px] font-semibold"
          style={{
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-display)',
            letterSpacing: '-0.01em',
          }}
        >
          Orders
        </h2>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="order-search">
            Search orders by number or customer email
          </label>
          <input
            id="order-search"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Order number or email…"
            className="rounded px-2 py-1 text-[12px]"
            style={{
              background: 'var(--surface-raised)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
              minWidth: 200,
            }}
          />

          <label className="sr-only" htmlFor="order-status">
            Filter by status
          </label>
          <select
            id="order-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="cursor-pointer rounded px-2 py-1 text-[12px]"
            style={{
              background: 'var(--surface-raised)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}
          >
            <option value="">All statuses</option>
            {ORDER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {value.charAt(0).toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>

          <ExportMenu table={exportTable} serverResource="orders" />
        </div>
      </header>

      {query.error ? (
        <p
          className="px-4 py-6 text-[12px]"
          style={{ color: 'var(--delta-bad)' }}
          role="alert"
        >
          {errorMessageOf(query.error)}
        </p>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          pagination={query.data?.pagination}
          onPageChange={setPage}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={(key, dir) => {
            setSortBy(key);
            setSortDir(dir);
          }}
          isFetching={query.isFetching}
          emptyMessage={
            search || status
              ? 'No orders match these filters'
              : 'No orders in this date range'
          }
        />
      )}
    </section>
  );
}
