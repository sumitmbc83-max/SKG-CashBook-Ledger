import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Plus,
} from 'lucide-react';
import type { ComputedLedgerRow, Timeframe, WorkspaceConfig } from '../types';
import {
  buildTrendBuckets,
  formatCompactINR,
  formatDateDisplay,
  formatINR,
  getPeriodRange,
  round2,
  shiftPeriodAnchor,
} from '../utils/format';

interface DashboardViewProps {
  allRows: ComputedLedgerRow[];
  config: WorkspaceConfig;
  currentBalance: number;
  isAdmin: boolean;
  memberLabel: string;
  memberOptions: { id: string; displayName: string; username: string }[];
  canAdd: boolean;
  canExport: boolean;
  onAddEntry: () => void;
  onOpenLedger: () => void;
  onOpenMemberLedger: (memberId: string) => void;
  onOpenReceipt: (row: ComputedLedgerRow) => void;
  onExportExcel: (rows: ComputedLedgerRow[], label: string) => void;
  onExportPDF: (rows: ComputedLedgerRow[], label: string) => void;
}

export function DashboardView({
  allRows,
  config,
  currentBalance,
  isAdmin,
  memberLabel,
  memberOptions,
  canAdd,
  canExport,
  onAddEntry,
  onOpenLedger,
  onOpenMemberLedger,
  onOpenReceipt,
  onExportExcel,
  onExportPDF,
}: DashboardViewProps) {
  const [timeframe, setTimeframe] = useState<Timeframe>('monthly');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());

  const range = useMemo(() => getPeriodRange(timeframe, anchorDate), [timeframe, anchorDate]);

  const periodRows = useMemo(
    () => allRows.filter((r) => r.date >= range.startISO && r.date <= range.endISO),
    [allRows, range]
  );

  const stats = useMemo(() => {
    let totalReceived = 0;
    let totalExpense = 0;
    let totalBasic = 0;
    let totalGst = 0;
    let unverifiedCount = 0;
    let missingReceiptCount = 0;

    const headMap = new Map<string, number>();
    const modeMap = new Map<string, number>();
    const payerMap = new Map<string, number>();

    for (const r of periodRows) {
      totalReceived = round2(totalReceived + (r.amountReceived || 0));
      totalExpense = round2(totalExpense + (r.expenditureAmount || 0));
      totalBasic = round2(totalBasic + (r.basicCost || 0));
      totalGst = round2(totalGst + (r.gst || 0));
      if (!r.verified) unverifiedCount += 1;
      if (r.expenditureAmount > 0 && !r.receiptId && r.typeOfBill !== 'No Bill') {
        missingReceiptCount += 1;
      }

      if (r.expenditureAmount > 0) {
        const head = r.headOfExpenditure || 'Miscellaneous';
        headMap.set(head, round2((headMap.get(head) || 0) + r.expenditureAmount));
        const mode = r.modeOfExpenditure || 'Other';
        modeMap.set(mode, round2((modeMap.get(mode) || 0) + r.expenditureAmount));
        const payer = r.paidByWhom || 'Unassigned';
        payerMap.set(payer, round2((payerMap.get(payer) || 0) + r.expenditureAmount));
      }
    }

    const headBreakdown = Array.from(headMap.entries())
      .map(([name, amount]) => ({
        name,
        amount,
        share: totalExpense > 0 ? Math.round((amount / totalExpense) * 100) : 0,
        budget: Number(config.categoryBudgets?.[name]) || 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    const modeBreakdown = Array.from(modeMap.entries())
      .map(([name, amount]) => ({
        name,
        amount,
        share: totalExpense > 0 ? Math.round((amount / totalExpense) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    const payerBreakdown = Array.from(payerMap.entries())
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 6);

    return {
      totalReceived,
      totalExpense,
      totalBasic,
      totalGst,
      netFlow: round2(totalReceived - totalExpense),
      unverifiedCount,
      missingReceiptCount,
      headBreakdown,
      modeBreakdown,
      payerBreakdown,
    };
  }, [periodRows, config.categoryBudgets]);

  const trendData = useMemo(
    () => buildTrendBuckets(periodRows, timeframe, range),
    [periodRows, timeframe, range]
  );

  const recentRows = useMemo(
    () => [...allRows].reverse().slice(0, 6),
    [allRows]
  );

  // Current month spend for budget progress bar
  const budgetMetrics = useMemo(() => {
    const budget = Number(config.monthlyBudget) || 0;
    const nowRange = getPeriodRange('monthly', timeframe === 'monthly' ? anchorDate : new Date());
    const monthSpend = allRows
      .filter((r) => r.date >= nowRange.startISO && r.date <= nowRange.endISO)
      .reduce((s, r) => s + (r.expenditureAmount || 0), 0);
    const pct = budget > 0 ? Math.round((monthSpend / budget) * 100) : 0;
    return { budget, monthSpend: round2(monthSpend), pct, label: nowRange.label };
  }, [allRows, config.monthlyBudget, timeframe, anchorDate]);

  const memberSummary = useMemo(() => {
    if (!isAdmin) return [];
    const lookup = new Map<
      string,
      {
        id: string;
        displayName: string;
        username: string;
        periodReceived: number;
        periodExpense: number;
        pendingCount: number;
        allReceived: number;
        allExpense: number;
        entriesCount: number;
      }
    >();

    const ensure = (id: string) => {
      const existing = lookup.get(id);
      if (existing) return existing;
      const meta = memberOptions.find((m) => m.id === id);
      const created = {
        id,
        displayName: id === 'admin' ? 'Admin / Main Account' : meta?.displayName || id,
        username: id === 'admin' ? 'admin' : meta?.username || id,
        periodReceived: 0,
        periodExpense: 0,
        pendingCount: 0,
        allReceived: 0,
        allExpense: 0,
        entriesCount: 0,
      };
      lookup.set(id, created);
      return created;
    };

    ensure('admin');
    for (const m of memberOptions) ensure(m.id);

    for (const r of allRows) {
      const owner = r.ownerMemberId || 'admin';
      const bucket = ensure(owner);
      bucket.allReceived = round2(bucket.allReceived + (r.amountReceived || 0));
      bucket.allExpense = round2(bucket.allExpense + (r.expenditureAmount || 0));
      bucket.entriesCount += 1;
      if (r.date >= range.startISO && r.date <= range.endISO) {
        bucket.periodReceived = round2(bucket.periodReceived + (r.amountReceived || 0));
        bucket.periodExpense = round2(bucket.periodExpense + (r.expenditureAmount || 0));
        if (!r.verified) bucket.pendingCount += 1;
      }
    }

    return Array.from(lookup.values()).sort(
      (a, b) => b.periodExpense - a.periodExpense || b.allExpense - a.allExpense
    );
  }, [isAdmin, allRows, memberOptions, range]);

  const ownerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    map.set('admin', 'Admin');
    for (const m of memberOptions) {
      map.set(m.id, `@${m.username}`);
    }
    return map;
  }, [memberOptions]);

  return (
    <div className="space-y-6">
      {/* Control Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
            Expense Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {isAdmin
              ? `${
                  timeframe === 'weekly'
                    ? 'Weekly cash flow and expenses'
                    : timeframe === 'monthly'
                      ? 'Monthly cash flow and budget control'
                      : 'Yearly expenditure overview'
                } · All accounts · ${range.label}`
              : `My Account (${memberLabel}) · ${range.label}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Weekly / Monthly / Yearly Switcher */}
          <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg" role="group" aria-label="Timeframe">
            {(['weekly', 'monthly', 'yearly'] as Timeframe[]).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors whitespace-nowrap ${
                  timeframe === tf
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* Period Navigator */}
          <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => setAnchorDate((d) => shiftPeriodAnchor(timeframe, d, -1))}
              aria-label="Previous period"
              className="h-8 w-8 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-l-lg"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(new Date())}
              className="h-8 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 border-x border-slate-200 whitespace-nowrap"
            >
              Current
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate((d) => shiftPeriodAnchor(timeframe, d, 1))}
              aria-label="Next period"
              className="h-8 w-8 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-r-lg"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {canExport && (
            <div className="hidden md:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onExportExcel(periodRows, range.label)}
                disabled={periodRows.length === 0}
                className="h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => onExportPDF(periodRows, range.label)}
                disabled={periodRows.length === 0}
                className="h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-rose-700" />
                PDF
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Available Balance</p>
          <p
            className={`mt-2 text-xl sm:text-2xl font-mono font-semibold tabular-nums tracking-tight ${
              currentBalance < 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {formatINR(currentBalance)}
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {isAdmin
              ? `Opening ${formatCompactINR(config.openingBalance)} · Live cash book`
              : 'My account balance · Live sync'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Amount Received</p>
          <p className="mt-2 text-xl sm:text-2xl font-mono font-semibold tabular-nums tracking-tight text-emerald-700">
            {formatINR(stats.totalReceived)}
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {periodRows.filter((r) => r.amountReceived > 0).length} inflows · {timeframe}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Expenditure</p>
          <p className="mt-2 text-xl sm:text-2xl font-mono font-semibold tabular-nums tracking-tight text-rose-700">
            {formatINR(stats.totalExpense)}
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
            Basic {formatCompactINR(stats.totalBasic)} · GST {formatCompactINR(stats.totalGst)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Verification Queue</p>
          <p className="mt-2 text-xl sm:text-2xl font-mono font-semibold tabular-nums tracking-tight text-slate-900">
            {stats.unverifiedCount}
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500">
            {stats.unverifiedCount === 0
              ? 'All period entries verified'
              : `${stats.missingReceiptCount} missing bill`}
          </p>
        </div>
      </div>

      {/* Empty State when no entries exist yet */}
      {allRows.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            Your Cash Book is ready
          </h2>
          <p className="text-sm text-slate-500 mt-1.5 max-w-md mx-auto">
            Add your first cash received entry or expenditure with bill details and receipt photo.
            Weekly, monthly, and yearly charts will populate automatically.
          </p>
          {canAdd && (
            <button
              type="button"
              onClick={onAddEntry}
              className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add First Entry
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Monthly Budget Control Strip (Admin / workspace level) */}
          {isAdmin && budgetMetrics.budget > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2.5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Monthly Expense Control · {budgetMetrics.label}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    Spent {formatINR(budgetMetrics.monthSpend)} of {formatINR(budgetMetrics.budget)} budget ({budgetMetrics.pct}%)
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold inline-flex items-center gap-1 ${
                    budgetMetrics.pct >= 100
                      ? 'text-rose-700'
                      : budgetMetrics.pct >= 80
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {budgetMetrics.pct >= 80 && <AlertCircle className="w-3.5 h-3.5" />}
                  {budgetMetrics.pct >= 100
                    ? `Over budget by ${formatINR(budgetMetrics.monthSpend - budgetMetrics.budget)}`
                    : budgetMetrics.pct >= 80
                      ? `Near limit · ${formatINR(budgetMetrics.budget - budgetMetrics.monthSpend)} left`
                      : `Within budget · ${formatINR(budgetMetrics.budget - budgetMetrics.monthSpend)} left`}
                </span>
              </div>
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    budgetMetrics.pct >= 100
                      ? 'bg-rose-600'
                      : budgetMetrics.pct >= 80
                        ? 'bg-amber-500'
                        : 'bg-teal-600'
                  }`}
                  style={{ width: `${Math.min(100, budgetMetrics.pct)}%` }}
                />
              </div>
            </div>
          )}

          {/* Main Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
            {/* Trend Chart (2 cols) */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Received vs Expenditure ({timeframe})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    Net period flow:{' '}
                    <span className={stats.netFlow >= 0 ? 'text-emerald-700 font-medium' : 'text-rose-700 font-medium'}>
                      {stats.netFlow >= 0 ? '+' : ''}
                      {formatINR(stats.netFlow)}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-teal-600" />
                    Received
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-rose-600" />
                    Expenditure
                  </span>
                </div>
              </div>

              <div className="h-[260px] sm:h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => formatCompactINR(Number(v)).replace('₹', '')}
                    />
                    <Tooltip
                      cursor={{ fill: '#f1f5f9' }}
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                      formatter={(value: unknown, name: unknown) => [
                        formatINR(Number(value) || 0),
                        name === 'received' ? 'Received' : 'Expenditure',
                      ]}
                    />
                    <Bar dataKey="received" name="received" fill="#0d9488" radius={[3, 3, 0, 0]} maxBarSize={32} />
                    <Bar dataKey="expense" name="expense" fill="#e11d48" radius={[3, 3, 0, 0]} maxBarSize={32} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Head of Expenditure Ranking */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-slate-900">
                  Where Money Went
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Top expenditure heads · {range.label}
                </p>
              </div>

              {stats.headBreakdown.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  No expenditure recorded in this period.
                </p>
              ) : (
                <div className="space-y-3.5 overflow-y-auto max-h-[290px] pr-1">
                  {stats.headBreakdown.slice(0, 8).map((item) => {
                    const overBudget = item.budget > 0 && item.amount > item.budget;
                    return (
                      <div key={item.name} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium text-slate-800 truncate">{item.name}</span>
                          <span className="font-mono tabular-nums text-slate-900 shrink-0">
                            {formatINR(item.amount)}
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${overBudget ? 'bg-rose-600' : 'bg-teal-600'}`}
                            style={{ width: `${Math.max(4, item.share)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{item.share}% of total</span>
                          {item.budget > 0 && (
                            <span className={overBudget ? 'text-rose-700 font-medium' : 'text-slate-500'}>
                              {overBudget
                                ? `Over limit (${formatCompactINR(item.budget)})`
                                : `Limit ${formatCompactINR(item.budget)}`}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Secondary Breakdown Row + Recent Ledger */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
            {/* Payment Modes & Paid By */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 mb-3">
                  Mode of Expenditure
                </h2>
                {stats.modeBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">No spending modes yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.modeBreakdown.map((m) => (
                      <div key={m.name} className="py-2 flex items-center justify-between text-xs">
                        <span className="text-slate-700">
                          {m.name} · <span className="text-slate-400">{m.share}%</span>
                        </span>
                        <span className="font-mono tabular-nums font-medium text-slate-900">
                          {formatINR(m.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100">
                <h2 className="text-sm font-semibold text-slate-900 mb-3">
                  Top Paid By Whom
                </h2>
                {stats.payerBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">No payouts recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.payerBreakdown.map((p) => (
                      <div key={p.name} className="py-2 flex items-center justify-between text-xs">
                        <span className="text-slate-700 truncate pr-2">{p.name}</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900 shrink-0">
                          {formatINR(p.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Recent Activity Table */}
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Recent Cash Book Entries
                </h2>
                <button
                  type="button"
                  onClick={onOpenLedger}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 whitespace-nowrap"
                >
                  Open full ledger
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 pr-3 whitespace-nowrap">Date</th>
                      <th className="py-2 px-3">Particulars</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Received</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Expense</th>
                      <th className="py-2 pl-3 text-right whitespace-nowrap">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {recentRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(row.date)}
                        </td>
                        <td className="py-2.5 px-3 min-w-[160px]">
                          <p className="font-medium text-slate-900 truncate max-w-[260px]">
                            {row.detailsOfExpenditure || row.amountReceivedByWhom || row.headOfExpenditure || 'Funds Received'}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate max-w-[260px]">
                            {[
                              isAdmin ? ownerNameMap.get(row.ownerMemberId || 'admin') || `@${row.ownerMemberId}` : '',
                              row.headOfExpenditure,
                              row.paidByWhom || row.amountReceivedByWhom,
                              row.receiptId ? 'Bill attached' : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                            {row.receiptId && (
                              <button
                                type="button"
                                onClick={() => onOpenReceipt(row)}
                                className="ml-2 text-teal-700 font-medium hover:underline"
                              >
                                View
                              </button>
                            )}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                          {row.amountReceived > 0 ? `+${formatINR(row.amountReceived)}` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                          {row.expenditureAmount > 0 ? `-${formatINR(row.expenditureAmount)}` : '—'}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {formatINR(row.availableBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Admin-only Member-wise Expense Breakdown */}
          {isAdmin && memberSummary.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Member-wise Expense Summary
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Received and spent per account in {range.label}. Select a row to open that member&apos;s ledger.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 pr-3 whitespace-nowrap">Account</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Received</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Expenditure</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">All-Time Net</th>
                      <th className="py-2 pl-3 text-right whitespace-nowrap">Pending Bills</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {memberSummary.map((m) => {
                      const net = round2(m.allReceived - m.allExpense);
                      return (
                        <tr
                          key={m.id}
                          onClick={() => onOpenMemberLedger(m.id)}
                          className="hover:bg-teal-50/40 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <p className="font-medium text-slate-900">{m.displayName}</p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              @{m.username} · {m.entriesCount} entries
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                            {formatINR(m.periodReceived)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700 font-medium whitespace-nowrap">
                            {formatINR(m.periodExpense)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                              net < 0 ? 'text-rose-700' : 'text-slate-900'
                            }`}
                          >
                            {formatINR(net)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {m.pendingCount}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
