'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { DURATION, popover, slideIndicator } from '@/lib/motion';
import { API_URL } from '@/store/api/baseQuery';
import { useAppSelector } from '@/store/hooks';
import { toFilterParams } from '@/store/api/analyticsApi';
import {
  downloadCsv,
  downloadPdf,
  downloadServerCsv,
  type ExportTable,
} from '@/lib/export';

export interface ExportMenuProps {
  /** The rows currently on screen. */
  table: ExportTable;
  /** Resource name for the full server-side export, when one applies. */
  serverResource?: 'orders' | 'sessions' | 'products' | 'timeseries';
}

/**
 * Export control.
 *
 * Offers three things, because they are genuinely different: CSV and PDF of the
 * current page (instant, no request), and a full-range CSV from the server (the
 * whole filtered dataset, which the browser does not have).
 *
 * Hidden entirely for viewers. The API enforces this too — export requires the
 * manager role — but showing a button that always 403s is worse than not showing it.
 */
export function ExportMenu({ table, serverResource }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const user = useAppSelector((state) => state.auth.user);
  const accessToken = useAppSelector((state) => state.auth.accessToken);
  const filters = useAppSelector((state) => state.filters);

  // Close on outside click and on Escape — a menu that traps focus is worse than
  // no menu.
  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const canExport = user?.role === 'admin' || user?.role === 'manager';
  if (!canExport) return null;

  const run = async (kind: string, action: () => Promise<void> | void) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <motion.button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        whileHover={{ y: -1 }}
        whileTap={{ scale: 0.96 }}
        transition={slideIndicator}
        className="flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] transition-colors hover:bg-[var(--surface-hover)]"
        style={{ color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
      >
        Export
        {/* The caret points at the menu it opened, so its direction is state rather
            than decoration. */}
        <motion.span
          aria-hidden="true"
          className="text-[8px]"
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: DURATION.base }}
        >
          ▼
        </motion.span>
      </motion.button>

      <AnimatePresence>
        {open ? (
          <motion.div
            role="menu"
            variants={popover}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="card absolute right-0 z-20 mt-1.5 w-60 overflow-hidden p-1"
            style={{
              background: 'var(--surface-raised)',
              transformOrigin: 'top right',
              boxShadow: 'var(--elev-3)',
            }}
          >
            <MenuItem
              onClick={() => void run('csv', () => downloadCsv(table))}
              busy={busy === 'csv'}
              title="CSV — this page"
              detail={`${table.rows.length} rows currently shown`}
            />
            <MenuItem
              onClick={() => void run('pdf', () => downloadPdf(table))}
              busy={busy === 'pdf'}
              title="PDF — this page"
              detail="Formatted table, generated in-browser"
            />

            {serverResource && accessToken ? (
              <>
                <div className="my-1 h-px" style={{ background: 'var(--border)' }} />
                <MenuItem
                  onClick={() =>
                    void run('server', () =>
                      downloadServerCsv({
                        apiUrl: API_URL,
                        accessToken,
                        params: {
                          ...toFilterParams(filters),
                          resource: serverResource,
                          format: 'csv',
                          limit: '10000',
                        },
                      }),
                    )
                  }
                  busy={busy === 'server'}
                  title="CSV — full range"
                  detail="Every row matching the filters, up to 10,000"
                />
              </>
            ) : null}

            {error ? (
              <p
                className="px-2.5 py-1.5 text-[10px]"
                style={{ color: 'var(--delta-bad)' }}
                role="alert"
              >
                {error}
              </p>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function MenuItem({
  onClick,
  busy,
  title,
  detail,
}: {
  onClick: () => void;
  busy: boolean;
  title: string;
  detail: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={busy}
      className="w-full rounded px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
    >
      <div className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
        {busy ? 'Preparing…' : title}
      </div>
      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
        {detail}
      </div>
    </button>
  );
}
