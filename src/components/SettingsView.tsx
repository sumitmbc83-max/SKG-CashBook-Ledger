import { type FormEvent, useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import { ADMIN_EMAIL, db, extractFriendlyError, handleFirestoreError, OperationType } from '../firebase';
import { FIELD_LIMITS, type WorkspaceConfig } from '../types';

interface SettingsViewProps {
  config: WorkspaceConfig;
  onUpdated: (next: WorkspaceConfig) => void;
}

export function SettingsView({ config, onUpdated }: SettingsViewProps) {
  const [name, setName] = useState(config.name);
  const [openingBalance, setOpeningBalance] = useState(String(config.openingBalance || 0));
  const [monthlyBudget, setMonthlyBudget] = useState(String(config.monthlyBudget || 0));
  const [heads, setHeads] = useState<string[]>(config.expenseHeads);
  const [catBudgets, setCatBudgets] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(config.categoryBudgets || {})) {
      if (v > 0) out[k] = String(v);
    }
    return out;
  });
  const [newHead, setNewHead] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setName(config.name);
    setOpeningBalance(String(config.openingBalance || 0));
    setMonthlyBudget(String(config.monthlyBudget || 0));
    setHeads(config.expenseHeads);
  }, [config]);

  const handleAddHead = (): void => {
    const clean = newHead.trim().slice(0, FIELD_LIMITS.head);
    if (!clean) return;
    if (heads.length >= FIELD_LIMITS.maxHeads) {
      setError(`Maximum ${FIELD_LIMITS.maxHeads} expenditure heads allowed.`);
      return;
    }
    if (heads.some((h) => h.toLowerCase() === clean.toLowerCase())) {
      setError('This expenditure head already exists.');
      return;
    }
    setHeads((prev) => [...prev, clean]);
    setNewHead('');
    setError('');
  };

  const handleRemoveHead = (head: string): void => {
    setHeads((prev) => prev.filter((h) => h !== head));
    setCatBudgets((prev) => {
      const next = { ...prev };
      delete next[head];
      return next;
    });
  };

  const handleSave = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');
    setSavedMsg('');

    const cleanName = name.trim().slice(0, FIELD_LIMITS.workspaceName);
    if (!cleanName) {
      setError('Enter a workspace name.');
      return;
    }
    const opening = Number(openingBalance) || 0;
    const monthly = Math.max(0, Number(monthlyBudget) || 0);

    const parsedCatBudgets: Record<string, number> = {};
    for (const h of heads) {
      const val = Number(catBudgets[h]) || 0;
      if (val > 0) parsedCatBudgets[h] = val;
    }

    const nextConfig: WorkspaceConfig = {
      name: cleanName,
      currency: 'INR',
      openingBalance: opening,
      monthlyBudget: monthly,
      categoryBudgets: parsedCatBudgets,
      expenseHeads: heads,
      adminEmail: ADMIN_EMAIL,
    };

    setSaving(true);
    try {
      try {
        await setDoc(doc(db, 'workspace', 'main'), {
          ...nextConfig,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'workspace/main');
      }
      onUpdated(nextConfig);
      setSavedMsg('Workspace settings and expense budgets saved.');
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
          Budget &amp; Settings
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Control opening balance, monthly spending limits, and custom expenditure heads.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {savedMsg}
        </div>
      )}

      {/* Workspace Details */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">Cash Book Configuration</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="ws-name" className="block text-xs font-medium text-slate-700 mb-1">
              Business / Cash Book Name
            </label>
            <input
              id="ws-name"
              type="text"
              required
              maxLength={FIELD_LIMITS.workspaceName}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label htmlFor="ws-opening" className="block text-xs font-medium text-slate-700 mb-1">
              Opening Cash Balance (₹)
            </label>
            <input
              id="ws-opening"
              type="number"
              step="0.01"
              inputMode="decimal"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Starting cash carried forward before the first entry.
            </p>
          </div>

          <div>
            <label htmlFor="ws-monthly" className="block text-xs font-medium text-slate-700 mb-1">
              Overall Monthly Expense Budget (₹)
            </label>
            <input
              id="ws-monthly"
              type="number"
              min="0"
              step="100"
              inputMode="decimal"
              value={monthlyBudget}
              onChange={(e) => setMonthlyBudget(e.target.value)}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Shows live budget progress on the dashboard (0 hides bar).
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
          Single Administrator Email: <span className="font-medium text-slate-800">{ADMIN_EMAIL}</span>
        </p>
      </div>

      {/* Expense Heads & Per-Head Limits */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Heads of Expenditure &amp; Monthly Limits
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Customize categories shown in the ledger dropdown and optionally set a monthly cap per head.
          </p>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={newHead}
            onChange={(e) => setNewHead(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddHead();
              }
            }}
            placeholder="Add new expenditure head (e.g. Machinery Rent)"
            maxLength={FIELD_LIMITS.head}
            className="flex-1 h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
          />
          <button
            type="button"
            onClick={handleAddHead}
            className="h-10 px-4 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Head
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {heads.map((head) => (
            <div key={head} className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-sm text-slate-800 truncate">{head}</span>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="number"
                  min="0"
                  step="100"
                  inputMode="decimal"
                  aria-label={`Monthly limit for ${head}`}
                  value={catBudgets[head] || ''}
                  onChange={(e) =>
                    setCatBudgets((prev) => ({ ...prev, [head]: e.target.value }))
                  }
                  placeholder="Limit ₹"
                  className="w-28 h-8 px-2 text-xs font-mono text-right tabular-nums border border-slate-200 rounded-md focus:outline-none focus:border-teal-600"
                />
                <button
                  type="button"
                  onClick={() => handleRemoveHead(head)}
                  aria-label={`Remove ${head}`}
                  className="p-1.5 text-slate-400 hover:text-rose-700 rounded-md"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="h-10 px-6 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-2"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          Save Settings
        </button>
      </div>
    </form>
  );
}
