import type { ComputedLedgerRow, LedgerEntry, Timeframe } from '../types';

const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

const INR_EXACT_FORMATTER = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

export function formatINR(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  return INR_FORMATTER.format(value);
}

export function formatINRExact(value: number): string {
  if (!Number.isFinite(value)) return '0.00';
  return INR_EXACT_FORMATTER.format(value);
}

export function formatCompactINR(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateDisplay(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatShortDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
  });
}

function getCreatedMillis(entry: LedgerEntry): number {
  if (!entry.createdAt) return 0;
  try {
    return entry.createdAt.toMillis();
  } catch {
    return 0;
  }
}

/**
 * Computes exact chronological running balances across all entries:
 *   totalCashAvailable = previousAvailableBalance + amountReceived
 *   availableBalance   = totalCashAvailable - expenditureAmount
 */
export function computeLedgerRows(
  entries: LedgerEntry[],
  openingBalance: number
): ComputedLedgerRow[] {
  const sorted = [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const ta = getCreatedMillis(a);
    const tb = getCreatedMillis(b);
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });

  let runningBalance = Number.isFinite(openingBalance) ? openingBalance : 0;

  return sorted.map((entry, idx) => {
    const totalCashAvailable = round2(runningBalance + (Number(entry.amountReceived) || 0));
    const availableBalance = round2(totalCashAvailable - (Number(entry.expenditureAmount) || 0));
    runningBalance = availableBalance;
    return {
      ...entry,
      serialNo: idx + 1,
      totalCashAvailable,
      availableBalance,
    };
  });
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function toISODate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface PeriodRange {
  startISO: string;
  endISO: string;
  label: string;
}

export function getPeriodRange(timeframe: Timeframe, anchorDate: Date = new Date()): PeriodRange {
  const d = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate());

  if (timeframe === 'weekly') {
    // Monday-Sunday week
    const day = d.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const start = new Date(d);
    start.setDate(d.getDate() + diffToMon);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const startISO = toISODate(start);
    const endISO = toISODate(end);
    return {
      startISO,
      endISO,
      label: `${formatShortDate(startISO)} – ${formatDateDisplay(endISO)}`,
    };
  }

  if (timeframe === 'monthly') {
    const start = new Date(d.getFullYear(), d.getMonth(), 1);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return {
      startISO: toISODate(start),
      endISO: toISODate(end),
      label: start.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
    };
  }

  // Yearly
  const start = new Date(d.getFullYear(), 0, 1);
  const end = new Date(d.getFullYear(), 11, 31);
  return {
    startISO: toISODate(start),
    endISO: toISODate(end),
    label: `Year ${d.getFullYear()}`,
  };
}

export function shiftPeriodAnchor(timeframe: Timeframe, anchor: Date, delta: number): Date {
  const next = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  if (timeframe === 'weekly') {
    next.setDate(next.getDate() + delta * 7);
  } else if (timeframe === 'monthly') {
    next.setMonth(next.getMonth() + delta);
  } else {
    next.setFullYear(next.getFullYear() + delta);
  }
  return next;
}

export interface TrendBucket {
  label: string;
  received: number;
  expense: number;
  gst: number;
}

export function buildTrendBuckets(
  entries: LedgerEntry[],
  timeframe: Timeframe,
  range: PeriodRange
): TrendBucket[] {
  const start = parseISODate(range.startISO);

  if (timeframe === 'weekly') {
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const map = new Map<string, TrendBucket>();
    const list: TrendBucket[] = [];
    for (let i = 0; i < 7; i += 1) {
      const cur = new Date(start);
      cur.setDate(start.getDate() + i);
      const iso = toISODate(cur);
      const bucket: TrendBucket = { label: `${dayNames[i]} ${cur.getDate()}`, received: 0, expense: 0, gst: 0 };
      map.set(iso, bucket);
      list.push(bucket);
    }
    for (const e of entries) {
      const b = map.get(e.date);
      if (b) {
        b.received = round2(b.received + (e.amountReceived || 0));
        b.expense = round2(b.expense + (e.expenditureAmount || 0));
        b.gst = round2(b.gst + (e.gst || 0));
      }
    }
    return list;
  }

  if (timeframe === 'monthly') {
    // Group into 5 clean weekly bands inside the month
    const bands: TrendBucket[] = [
      { label: 'Days 1–7', received: 0, expense: 0, gst: 0 },
      { label: 'Days 8–14', received: 0, expense: 0, gst: 0 },
      { label: 'Days 15–21', received: 0, expense: 0, gst: 0 },
      { label: 'Days 22–28', received: 0, expense: 0, gst: 0 },
      { label: 'Days 29+', received: 0, expense: 0, gst: 0 },
    ];
    for (const e of entries) {
      if (e.date < range.startISO || e.date > range.endISO) continue;
      const dayNum = Number(e.date.slice(8, 10));
      const idx = Math.min(4, Math.floor((dayNum - 1) / 7));
      bands[idx].received = round2(bands[idx].received + (e.amountReceived || 0));
      bands[idx].expense = round2(bands[idx].expense + (e.expenditureAmount || 0));
      bands[idx].gst = round2(bands[idx].gst + (e.gst || 0));
    }
    return bands;
  }

  // Yearly: Jan-Dec
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const list: TrendBucket[] = months.map((m) => ({ label: m, received: 0, expense: 0, gst: 0 }));
  for (const e of entries) {
    if (e.date < range.startISO || e.date > range.endISO) continue;
    const mIdx = Number(e.date.slice(5, 7)) - 1;
    if (mIdx >= 0 && mIdx < 12) {
      list[mIdx].received = round2(list[mIdx].received + (e.amountReceived || 0));
      list[mIdx].expense = round2(list[mIdx].expense + (e.expenditureAmount || 0));
      list[mIdx].gst = round2(list[mIdx].gst + (e.gst || 0));
    }
  }
  return list;
}
