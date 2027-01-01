import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  LayoutList,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { type AppSession, type ComputedLedgerRow, PAYMENT_MODES, type Timeframe } from '../types';
import { computeLedgerRows, formatDateDisplay, formatINR, formatINRExact, getPeriodRange, round2 } from '../utils/format';

interface LedgerViewProps {
  allRows: ComputedLedgerRow[];
  expenseHeads: string[];
  session: AppSession;
  memberOptions: { id: string; displayName: string; username: string }[];
  initialAccountFilter?: string;
  onAccountFilterClear?: () => void;
  onAddEntry: () => void;
  onEditEntry: (row: ComputedLedgerRow) => void;
  onDeleteEntry: (row: ComputedLedgerRow) => Promise<void>;
  onToggleVerify: (row: ComputedLedgerRow) => Promise<void>;
  onViewReceipt: (row: ComputedLedgerRow) => void;
  onExportExcel: (rows: ComputedLedgerRow[], label: string) => void;
  onExportPDF: (rows: ComputedLedgerRow[], label: string) => void;
}

type DateScope = 'all' | Timeframe | 'custom';

export function LedgerView({
  allRows,
  expenseHeads,
  session,
  memberOptions,
  initialAccountFilter = 'all',
  onAccountFilterClear,
  onAddEntry,
  onEditEntry,
  onDeleteEntry,
  onToggleVerify,
  onViewReceipt,
  onExportExcel,
  onExportPDF,
}: LedgerViewProps) {
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState(initialAccountFilter);
  const [headFilter, setHeadFilter] = useState('all');
  const [modeFilter, setModeFilter] = useState('all');
  const [verifyFilter, setVerifyFilter] = useState<'all' | 'verified' | 'pending'>('all');
  const [receiptFilter, setReceiptFilter] = useState<'all' | 'with' | 'without'>('all');
  const [dateScope, setDateScope] = useState<DateScope>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [newestFirst, setNewestFirst] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'table'
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setAccountFilter(initialAccountFilter || 'all');
  }, [initialAccountFilter]);

  const ownerLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    map.set('admin', 'Admin');
    for (const m of memberOptions) {
      map.set(m.id, `${m.displayName} (@${m.username})`);
    }
    return map;
  }, [memberOptions]);

  const periodLabel = useMemo(() => {
    if (dateScope === 'all') return 'All Dates';
    if (dateScope === 'custom') {
      if (customFrom && customTo) return `${customFrom} to ${customTo}`;
      if (customFrom) return `From ${customFrom}`;
      if (customTo) return `Until ${customTo}`;
      return 'Custom Range';
    }
    return getPeriodRange(dateScope).label;
  }, [dateScope, customFrom, customTo]);

  const scopedBaseRows = useMemo(() => {
    if (!session.isAdmin || accountFilter === 'all') return allRows;
    const onlyAccount = allRows.filter((r) => (r.ownerMemberId || 'admin') === accountFilter);
    return computeLedgerRows(onlyAccount, 0);
  }, [allRows, session.isAdmin, accountFilter]);

  const filteredRowsChrono = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rangeStart = '';
    let rangeEnd = '';

    if (dateScope === 'weekly' || dateScope === 'monthly' || dateScope === 'yearly') {
      const r = getPeriodRange(dateScope);
      rangeStart = r.startISO;
      rangeEnd = r.endISO;
    } else if (dateScope === 'custom') {
      rangeStart = customFrom;
      rangeEnd = customTo;
    }

    return scopedBaseRows.filter((row) => {
      if (rangeStart && row.date < rangeStart) return false;
      if (rangeEnd && row.date > rangeEnd) return false;
      if (headFilter !== 'all' && row.headOfExpenditure !== headFilter) return false;
      if (
        modeFilter !== 'all' &&
        row.modeOfExpenditure !== modeFilter &&
        row.modeOfPaymentReceived !== modeFilter
      ) {
        return false;
      }
      if (verifyFilter === 'verified' && !row.verified) return false;
      if (verifyFilter === 'pending' && row.verified) return false;
      if (receiptFilter === 'with' && !row.receiptId) return false;
      if (receiptFilter === 'without' && row.receiptId) return false;

      if (q) {
        const ownerLabel = ownerLabelMap.get(row.ownerMemberId || 'admin') || row.ownerMemberId || '';
        const hay = [
          row.date,
          row.detailsOfExpenditure,
          row.headOfExpenditure,
          row.paidByWhom,
          row.amountReceivedByWhom,
          row.billNo,
          row.typeOfBill,
          row.modeOfExpenditure,
          row.modeOfPaymentReceived,
          row.receiptName,
          row.ownerMemberId,
          ownerLabel,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedBaseRows, search, headFilter, modeFilter, verifyFilter, receiptFilter, dateScope, customFrom, customTo, ownerLabelMap]);

  const displayRows = useMemo(
    () => (newestFirst ? [...filteredRowsChrono].reverse() : filteredRowsChrono),
    [filteredRowsChrono, newestFirst]
  );

  const totals = useMemo(() => {
    const received = round2(filteredRowsChrono.reduce((s, r) => s + (r.amountReceived || 0), 0));
    const expenditure = round2(filteredRowsChrono.reduce((s, r) => s + (r.expenditureAmount || 0), 0));
    const basic = round2(filteredRowsChrono.reduce((s, r) => s + (r.basicCost || 0), 0));
    const gst = round2(filteredRowsChrono.reduce((s, r) => s + (r.gst || 0), 0));
    const closing =
      filteredRowsChrono.length > 0
        ? filteredRowsChrono[filteredRowsChrono.length - 1].availableBalance
        : 0;
    return { received, expenditure, basic, gst, closing };
  }, [filteredRowsChrono]);

  const canAddAny = session.canAddExpense || session.canReceiveFunds;

  const canEditRow = (row: ComputedLedgerRow): boolean => {
    if (session.isAdmin) return true;
    return !row.verified && (row.ownerMemberId || '') === session.memberId;
  };

  const handleConfirmDelete = async (row: ComputedLedgerRow): Promise<void> => {
    setBusyId(row.id);
    try {
      await onDeleteEntry(row);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleVerifyClick = async (row: ComputedLedgerRow): Promise<void> => {
    setBusyId(row.id);
    try {
      await onToggleVerify(row);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
            Cash Book Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums">
            {session.isAdmin
              ? `${filteredRowsChrono.length} entries · ${
                  accountFilter === 'all'
                    ? 'All Accounts'
                    : ownerLabelMap.get(accountFilter) || `@${accountFilter}`
                } · ${periodLabel}`
              : `${filteredRowsChrono.length} entries · My Account (@${session.username}) · ${periodLabel}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {session.canExport && (
            <>
              <button
                type="button"
                onClick={() => onExportExcel(filteredRowsChrono, periodLabel)}
                disabled={filteredRowsChrono.length === 0}
                className="h-9 px-3 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                Export Excel
              </button>
              <button
                type="button"
                onClick={() => onExportPDF(filteredRowsChrono, periodLabel)}
                disabled={filteredRowsChrono.length === 0}
                className="h-9 px-3 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <FileText className="w-4 h-4 text-rose-700" />
                Export PDF
              </button>
            </>
          )}

          {canAddAny && (
            <button
              type="button"
              onClick={onAddEntry}
              className="h-9 px-3.5 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Entry
            </button>
          )}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row gap-2.5">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bill no., details, person, head, or mode..."
              className="w-full h-9 pl-9 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {session.isAdmin && (
              <select
                aria-label="Filter by account"
                value={accountFilter}
                onChange={(e) => {
                  setAccountFilter(e.target.value);
                  onAccountFilterClear?.();
                }}
                className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 max-w-[180px]"
              >
                <option value="all">All Accounts</option>
                <option value="admin">Admin / Main</option>
                {memberOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} (@{m.username})
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Date range"
              value={dateScope}
              onChange={(e) => setDateScope(e.target.value as DateScope)}
              className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">All Dates</option>
              <option value="weekly">This Week</option>
              <option value="monthly">This Month</option>
              <option value="yearly">This Year</option>
              <option value="custom">Custom Range</option>
            </select>

            <select
              aria-label="Filter by head of expenditure"
              value={headFilter}
              onChange={(e) => setHeadFilter(e.target.value)}
              className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 max-w-[160px]"
            >
              <option value="all">All Heads</option>
              {expenseHeads.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by payment mode"
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
              className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">All Modes</option>
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by verification status"
              value={verifyFilter}
              onChange={(e) => setVerifyFilter(e.target.value as 'all' | 'verified' | 'pending')}
              className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">All Status</option>
              <option value="verified">Verified</option>
              <option value="pending">Pending</option>
            </select>

            <select
              aria-label="Filter by bill attachment"
              value={receiptFilter}
              onChange={(e) => setReceiptFilter(e.target.value as 'all' | 'with' | 'without')}
              className="h-9 px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">All Bills</option>
              <option value="with">Bill Attached</option>
              <option value="without">No Bill Attached</option>
            </select>

            <button
              type="button"
              onClick={() => setNewestFirst((v) => !v)}
              className="h-9 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
              title="Toggle chronological display order"
            >
              <ArrowDownUp className="w-3.5 h-3.5" />
              {newestFirst ? 'Newest' : 'Oldest'}
            </button>

            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Spreadsheet table view"
                className={`h-8 px-2 rounded-md inline-flex items-center gap-1 text-xs font-medium ${
                  viewMode === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-label="Mobile card view"
                className={`h-8 px-2 rounded-md inline-flex items-center gap-1 text-xs font-medium ${
                  viewMode === 'cards' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {dateScope === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
            <label className="text-slate-600">From:</label>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-8 px-2 font-mono bg-white border border-slate-200 rounded-md"
            />
            <label className="text-slate-600 ml-2">To:</label>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-8 px-2 font-mono bg-white border border-slate-200 rounded-md"
            />
          </div>
        )}
      </div>

      {/* Filtered Totals Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <span className="text-slate-500 block">Received</span>
          <span className="font-mono font-semibold tabular-nums text-emerald-700 text-sm">
            {formatINR(totals.received)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <span className="text-slate-500 block">Expenditure</span>
          <span className="font-mono font-semibold tabular-nums text-rose-700 text-sm">
            {formatINR(totals.expenditure)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <span className="text-slate-500 block">Basic Cost</span>
          <span className="font-mono font-semibold tabular-nums text-slate-800 text-sm">
            {formatINR(totals.basic)}
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <span className="text-slate-500 block">GST</span>
          <span className="font-mono font-semibold tabular-nums text-slate-800 text-sm">
            {formatINR(totals.gst)}
          </span>
        </div>
        <div className="col-span-2 sm:col-span-1 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
          <span className="text-slate-500 block">Closing Balance</span>
          <span
            className={`font-mono font-semibold tabular-nums text-sm ${
              totals.closing < 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {formatINR(totals.closing)}
          </span>
        </div>
      </div>

      {/* Empty State */}
      {displayRows.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-800">No ledger entries match your filter</p>
          <p className="text-xs text-slate-500 mt-1">
            Adjust search criteria or record a new cash book transaction.
          </p>
          {canAddAny && allRows.length === 0 && (
            <button
              type="button"
              onClick={onAddEntry}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
            >
              <Plus className="w-4 h-4" />
              Add First Entry
            </button>
          )}
        </div>
      ) : viewMode === 'table' ? (
        /* Exact Spreadsheet Table Matching Attached Image Columns */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto ledger-scroll">
            <table className="w-full border-collapse text-[11px] min-w-[1480px]">
              <thead>
                <tr className="bg-slate-900 text-white uppercase tracking-wide text-[10px]">
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-20 bg-slate-900 border-r border-slate-700 px-3 py-2.5 text-left font-semibold whitespace-nowrap min-w-[100px]"
                  >
                    DATE
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    AMOUNT
                    <br />
                    RECEIVED
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    TOTAL CASH
                    <br />
                    AVAILABLE
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    MODE OF
                    <br />
                    PAYMENT
                    <br />
                    RECEIVED
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    AMOUNT
                    <br />
                    RECEIVED
                    <br />
                    BY WHOM
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    HEAD OF
                    <br />
                    EXPENDITURE
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    PAID BY
                    <br />
                    WHOM
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-3 py-2.5 text-left font-semibold min-w-[200px]">
                    DETAILS OF EXPENDITURE
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    EXPENDITURE
                    <br />
                    AMOUNT
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    MODE OF
                    <br />
                    EXPENDITURE
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    TYPE OF BILL
                  </th>
                  <th colSpan={3} className="border-b border-r border-slate-700 px-2.5 py-1.5 text-center font-semibold">
                    DETAILS OF BILL
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    AVAILABLE
                    <br />
                    BALANCE
                  </th>
                  <th rowSpan={2} className="border-r border-slate-700 px-2.5 py-2.5 text-center font-semibold whitespace-nowrap">
                    BILL
                  </th>
                  <th rowSpan={2} className="px-2.5 py-2.5 text-center font-semibold whitespace-nowrap">
                    ACTIONS
                  </th>
                </tr>
                <tr className="bg-slate-800 text-slate-100 uppercase text-[10px]">
                  <th className="border-r border-slate-700 px-2 py-1.5 text-center font-semibold whitespace-nowrap">
                    BILL NO.
                  </th>
                  <th className="border-r border-slate-700 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                    BASIC COST
                  </th>
                  <th className="border-r border-slate-700 px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                    GST
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {displayRows.map((row) => (
                  <tr key={row.id} className="hover:bg-teal-50/40 transition-colors bg-white group">
                    <td className="sticky left-0 z-10 bg-white group-hover:bg-teal-50/40 border-r border-slate-200 px-3 py-2.5 font-mono text-[11px] text-slate-800 whitespace-nowrap">
                      {formatDateDisplay(row.date)}
                      <div className="text-[10px] font-sans text-slate-400">
                        {row.verified ? 'Verified' : 'Pending'}
                        {session.isAdmin && (
                          <span> · {row.ownerMemberId === 'admin' ? 'Admin' : `@${row.ownerMemberId}`}</span>
                        )}
                      </div>
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                      {row.amountReceived > 0 ? formatINRExact(row.amountReceived) : '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatINRExact(row.totalCashAvailable)}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-slate-700 whitespace-nowrap">
                      {row.modeOfPaymentReceived || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-slate-700 whitespace-nowrap">
                      {row.amountReceivedByWhom || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-slate-800 font-medium whitespace-nowrap">
                      {row.headOfExpenditure || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-slate-700 whitespace-nowrap">
                      {row.paidByWhom || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-3 py-2.5 text-slate-700 max-w-[260px]">
                      <p className="line-clamp-2">{row.detailsOfExpenditure || '—'}</p>
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-700 font-medium whitespace-nowrap">
                      {row.expenditureAmount > 0 ? formatINRExact(row.expenditureAmount) : '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-slate-700 whitespace-nowrap">
                      {row.modeOfExpenditure || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2.5 py-2.5 text-slate-700 whitespace-nowrap">
                      {row.typeOfBill || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2 py-2.5 font-mono text-center text-slate-700 whitespace-nowrap">
                      {row.billNo || '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {row.basicCost > 0 ? formatINRExact(row.basicCost) : '—'}
                    </td>
                    <td className="border-r border-slate-100 px-2 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {row.gst > 0 ? formatINRExact(row.gst) : '—'}
                    </td>
                    <td
                      className={`border-r border-slate-100 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        row.availableBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINRExact(row.availableBalance)}
                    </td>
                    <td className="border-r border-slate-100 px-2 py-2.5 text-center whitespace-nowrap">
                      {row.receiptId ? (
                        <button
                          type="button"
                          onClick={() => onViewReceipt(row)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50 rounded"
                        >
                          <Paperclip className="w-3 h-3" />
                          View
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1">
                        {session.canVerify && (
                          <button
                            type="button"
                            disabled={busyId === row.id}
                            onClick={() => handleToggleVerifyClick(row)}
                            title={row.verified ? 'Mark unverified' : 'Verify entry'}
                            className={`p-1.5 rounded hover:bg-slate-100 ${
                              row.verified ? 'text-emerald-700' : 'text-slate-400 hover:text-emerald-700'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        )}
                        {canEditRow(row) && (
                          <button
                            type="button"
                            onClick={() => onEditEntry(row)}
                            title="Edit entry"
                            className="p-1.5 rounded text-slate-500 hover:text-teal-700 hover:bg-slate-100"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {session.isAdmin &&
                          (confirmDeleteId === row.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyId === row.id}
                                onClick={() => handleConfirmDelete(row)}
                                className="px-1.5 py-0.5 text-[10px] font-semibold text-white bg-rose-700 rounded"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-0.5 text-[10px] text-slate-600 hover:underline"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(row.id)}
                              title="Delete entry"
                              className="p-1.5 rounded text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>

              <tfoot>
                <tr className="bg-slate-100 font-semibold text-slate-900 border-t-2 border-slate-300">
                  <td className="sticky left-0 z-10 bg-slate-100 border-r border-slate-200 px-3 py-2.5">
                    TOTAL
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-800">
                    {formatINRExact(totals.received)}
                  </td>
                  <td colSpan={6} className="border-r border-slate-200 px-2.5 py-2.5 text-right text-slate-500 font-normal">
                    Filtered period totals ({filteredRowsChrono.length} rows)
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-800">
                    {formatINRExact(totals.expenditure)}
                  </td>
                  <td colSpan={3} className="border-r border-slate-200 px-2.5 py-2.5" />
                  <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                    {formatINRExact(totals.basic)}
                  </td>
                  <td className="border-r border-slate-200 px-2 py-2.5 text-right font-mono tabular-nums">
                    {formatINRExact(totals.gst)}
                  </td>
                  <td className="border-r border-slate-200 px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {formatINRExact(totals.closing)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : (
        /* Mobile-Friendly Card Ledger View */
        <div className="space-y-2.5">
          {displayRows.map((row) => (
            <div key={row.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-mono text-slate-500">
                    {formatDateDisplay(row.date)} ·{' '}
                    <span className={row.verified ? 'text-emerald-700 font-sans font-medium' : 'text-amber-700 font-sans font-medium'}>
                      {row.verified ? 'Verified' : 'Pending'}
                    </span>
                    {session.isAdmin && (
                      <span className="text-slate-400">
                        {' '}· {row.ownerMemberId === 'admin' ? 'Admin' : `@${row.ownerMemberId}`}
                      </span>
                    )}
                  </p>
                  <p className="text-sm font-semibold text-slate-900 mt-0.5 break-words">
                    {row.detailsOfExpenditure || row.amountReceivedByWhom || row.headOfExpenditure || 'Cash Received'}
                  </p>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  {row.expenditureAmount > 0 && (
                    <p className="text-sm font-semibold text-rose-700">
                      -{formatINR(row.expenditureAmount)}
                    </p>
                  )}
                  {row.amountReceived > 0 && (
                    <p className="text-sm font-semibold text-emerald-700">
                      +{formatINR(row.amountReceived)}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Bal {formatINR(row.availableBalance)}
                  </p>
                </div>
              </div>

              <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1 pt-2 border-t border-slate-100">
                {row.headOfExpenditure && <span>Head: {row.headOfExpenditure}</span>}
                {row.paidByWhom && <span>Paid by: {row.paidByWhom}</span>}
                {row.modeOfExpenditure && <span>Mode: {row.modeOfExpenditure}</span>}
                {row.amountReceivedByWhom && <span>Received by: {row.amountReceivedByWhom}</span>}
                {row.billNo && <span className="font-mono">Bill #{row.billNo}</span>}
                {row.gst > 0 && (
                  <span className="font-mono">
                    Basic {formatINR(row.basicCost)} + GST {formatINR(row.gst)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div>
                  {row.receiptId ? (
                    <button
                      type="button"
                      onClick={() => onViewReceipt(row)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 text-xs font-semibold text-teal-700 bg-teal-50 rounded-lg"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      View Bill
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-400">No bill attached</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {session.canVerify && (
                    <button
                      type="button"
                      disabled={busyId === row.id}
                      onClick={() => handleToggleVerifyClick(row)}
                      className={`min-h-[36px] px-2.5 text-xs font-medium rounded-lg border ${
                        row.verified
                          ? 'text-emerald-700 border-emerald-200 bg-emerald-50'
                          : 'text-slate-700 border-slate-200 bg-white'
                      }`}
                    >
                      {row.verified ? 'Verified' : 'Verify'}
                    </button>
                  )}
                  {canEditRow(row) && (
                    <button
                      type="button"
                      onClick={() => onEditEntry(row)}
                      className="min-h-[36px] px-2.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg"
                    >
                      Edit
                    </button>
                  )}
                  {session.isAdmin &&
                    (confirmDeleteId === row.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(row)}
                          className="min-h-[36px] px-2.5 text-xs font-semibold text-white bg-rose-700 rounded-lg"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[36px] px-2 text-xs text-slate-600"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(row.id)}
                        className="min-h-[36px] px-2.5 text-xs font-medium text-rose-700 border border-rose-200 rounded-lg"
                      >
                        Delete
                      </button>
                    ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
