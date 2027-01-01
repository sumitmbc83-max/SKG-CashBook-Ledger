import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Camera, FileText, Loader2, Trash2, Upload, X } from 'lucide-react';
import { db, extractFriendlyError, handleFirestoreError, OperationType, WORKSPACE_ID } from '../firebase';
import {
  type AppSession,
  BILL_TYPES,
  type EntryType,
  FIELD_LIMITS,
  type LedgerEntry,
  PAYMENT_MODES,
} from '../types';
import { generateDocId } from '../utils/crypto';
import { formatINR, round2, todayISO } from '../utils/format';
import { formatFileSize, type PreparedReceipt, prepareReceiptFile } from '../utils/receipts';

interface EntryFormModalProps {
  open: boolean;
  editingEntry: LedgerEntry | null;
  session: AppSession;
  expenseHeads: string[];
  defaultPeopleSuggestions: string[];
  memberOptions?: { id: string; displayName: string; username: string }[];
  currentBalance: number;
  onClose: () => void;
  onSaved: (message: string) => void;
}

const GST_PRESETS = [0, 5, 12, 18, 28];

export function EntryFormModal({
  open,
  editingEntry,
  session,
  expenseHeads,
  defaultPeopleSuggestions,
  memberOptions = [],
  currentBalance,
  onClose,
  onSaved,
}: EntryFormModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const defaultEntryType: EntryType = session.canAddExpense
    ? 'expense'
    : 'received';

  const [entryType, setEntryType] = useState<EntryType>(defaultEntryType);
  const [ownerMemberId, setOwnerMemberId] = useState<string>(session.memberId);
  const [date, setDate] = useState(todayISO());

  // Cash received fields
  const [amountReceived, setAmountReceived] = useState('');
  const [modeOfPaymentReceived, setModeOfPaymentReceived] = useState('Cash');
  const [amountReceivedByWhom, setAmountReceivedByWhom] = useState('');

  // Expenditure fields
  const [headOfExpenditure, setHeadOfExpenditure] = useState(expenseHeads[0] || 'Miscellaneous');
  const [paidByWhom, setPaidByWhom] = useState('');
  const [detailsOfExpenditure, setDetailsOfExpenditure] = useState('');
  const [modeOfExpenditure, setModeOfExpenditure] = useState('Cash');
  const [typeOfBill, setTypeOfBill] = useState('Tax Invoice');
  const [billNo, setBillNo] = useState('');
  const [basicCost, setBasicCost] = useState('');
  const [gst, setGst] = useState('');
  const [manualTotal, setManualTotal] = useState('');
  const [useManualTotal, setUseManualTotal] = useState(false);

  // Receipt upload state
  const [preparedReceipt, setPreparedReceipt] = useState<PreparedReceipt | null>(null);
  const [keepExistingReceipt, setKeepExistingReceipt] = useState(true);
  const [processingFile, setProcessingFile] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setPreparedReceipt(null);

    if (editingEntry) {
      setEntryType(editingEntry.entryType);
      setOwnerMemberId(editingEntry.ownerMemberId || 'admin');
      setDate(editingEntry.date);
      setAmountReceived(editingEntry.amountReceived ? String(editingEntry.amountReceived) : '');
      setModeOfPaymentReceived(editingEntry.modeOfPaymentReceived || 'Cash');
      setAmountReceivedByWhom(editingEntry.amountReceivedByWhom || '');
      setHeadOfExpenditure(editingEntry.headOfExpenditure || expenseHeads[0] || 'Miscellaneous');
      setPaidByWhom(editingEntry.paidByWhom || '');
      setDetailsOfExpenditure(editingEntry.detailsOfExpenditure || '');
      setModeOfExpenditure(editingEntry.modeOfExpenditure || 'Cash');
      setTypeOfBill(editingEntry.typeOfBill || 'Tax Invoice');
      setBillNo(editingEntry.billNo || '');
      setBasicCost(editingEntry.basicCost ? String(editingEntry.basicCost) : '');
      setGst(editingEntry.gst ? String(editingEntry.gst) : '');
      const sum = round2((editingEntry.basicCost || 0) + (editingEntry.gst || 0));
      const differs = Math.abs(sum - (editingEntry.expenditureAmount || 0)) > 0.01 && editingEntry.expenditureAmount > 0;
      setUseManualTotal(differs);
      setManualTotal(editingEntry.expenditureAmount ? String(editingEntry.expenditureAmount) : '');
      setKeepExistingReceipt(!!editingEntry.receiptId);
    } else {
      setEntryType(defaultEntryType);
      setOwnerMemberId(session.memberId);
      setDate(todayISO());
      setAmountReceived('');
      setModeOfPaymentReceived('Cash');
      setAmountReceivedByWhom(session.displayName);
      setHeadOfExpenditure(expenseHeads[0] || 'Miscellaneous');
      setPaidByWhom(session.displayName);
      setDetailsOfExpenditure('');
      setModeOfExpenditure('Cash');
      setTypeOfBill('Tax Invoice');
      setBillNo('');
      setBasicCost('');
      setGst('');
      setManualTotal('');
      setUseManualTotal(false);
      setKeepExistingReceipt(false);
    }
  }, [open, editingEntry, expenseHeads, defaultEntryType, session.displayName, session.memberId]);

  if (!open) return null;

  const showReceived = entryType === 'received' || entryType === 'both';
  const showExpense = entryType === 'expense' || entryType === 'both';

  const recNum = showReceived ? Math.max(0, Number(amountReceived) || 0) : 0;
  const basicNum = showExpense ? Math.max(0, Number(basicCost) || 0) : 0;
  const gstNum = showExpense ? Math.max(0, Number(gst) || 0) : 0;
  const expNum = showExpense
    ? useManualTotal
      ? Math.max(0, Number(manualTotal) || 0)
      : round2(basicNum + gstNum)
    : 0;

  const previewCashAvailable = round2(currentBalance + recNum);
  const previewAvailableAfter = round2(previewCashAvailable - expNum);

  const applyGstPreset = (pct: number): void => {
    const base = Number(basicCost) || 0;
    const calc = round2((base * pct) / 100);
    setGst(calc > 0 ? String(calc) : '0');
    setUseManualTotal(false);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setProcessingFile(true);
    try {
      const prepared = await prepareReceiptFile(file);
      setPreparedReceipt(prepared);
      setKeepExistingReceipt(false);
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setProcessingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Please select a valid date.');
      return;
    }

    if (showReceived && recNum <= 0 && !showExpense) {
      setError('Enter an amount received greater than 0.');
      return;
    }

    if (showExpense && expNum <= 0 && !showReceived) {
      setError('Enter Basic Cost / GST or Expenditure Amount greater than 0.');
      return;
    }

    if (recNum > FIELD_LIMITS.maxAmount || expNum > FIELD_LIMITS.maxAmount || basicNum > FIELD_LIMITS.maxAmount || gstNum > FIELD_LIMITS.maxAmount) {
      setError('Entered amount exceeds the maximum allowed value.');
      return;
    }

    if (showExpense && !detailsOfExpenditure.trim()) {
      setError('Please enter details of expenditure so future verification is clear.');
      return;
    }

    setSaving(true);
    try {
      const entryId = editingEntry?.id || generateDocId('ent');
      const effectiveOwnerMemberId = session.isAdmin
        ? ownerMemberId || 'admin'
        : editingEntry?.ownerMemberId || session.memberId;
      let receiptId = editingEntry && keepExistingReceipt ? editingEntry.receiptId : '';
      let receiptName = editingEntry && keepExistingReceipt ? editingEntry.receiptName : '';
      let receiptMime = editingEntry && keepExistingReceipt ? editingEntry.receiptMime : '';

      // Upload new receipt document first if attached
      if (preparedReceipt) {
        const newReceiptId = generateDocId('rcp');
        try {
          await setDoc(doc(db, 'receipts', newReceiptId), {
            workspaceId: WORKSPACE_ID,
            entryId,
            ownerMemberId: effectiveOwnerMemberId,
            fileName: preparedReceipt.fileName.slice(0, FIELD_LIMITS.receiptName),
            mimeType: preparedReceipt.mimeType,
            sizeBytes: preparedReceipt.sizeBytes,
            dataUrl: preparedReceipt.dataUrl,
            uploadedByUid: session.uid,
            uploadedByName: session.displayName.slice(0, FIELD_LIMITS.person),
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `receipts/${newReceiptId}`);
        }
        receiptId = newReceiptId;
        receiptName = preparedReceipt.fileName.slice(0, FIELD_LIMITS.receiptName);
        receiptMime = preparedReceipt.mimeType;
      }

      // Clean up replaced/removed receipt if needed
      if (editingEntry?.receiptId && editingEntry.receiptId !== receiptId) {
        try {
          await deleteDoc(doc(db, 'receipts', editingEntry.receiptId));
        } catch {
          // Non-fatal cleanup
        }
      }

      const finalBasicCost = showExpense ? (useManualTotal && basicNum === 0 && gstNum === 0 ? expNum : basicNum) : 0;
      const finalGst = showExpense ? gstNum : 0;

      const payload = {
        date,
        ownerMemberId: effectiveOwnerMemberId,
        entryType,
        amountReceived: round2(recNum),
        modeOfPaymentReceived: showReceived ? modeOfPaymentReceived.trim().slice(0, FIELD_LIMITS.mode) : '',
        amountReceivedByWhom: showReceived ? amountReceivedByWhom.trim().slice(0, FIELD_LIMITS.person) : '',
        headOfExpenditure: showExpense ? headOfExpenditure.trim().slice(0, FIELD_LIMITS.head) : '',
        paidByWhom: showExpense ? paidByWhom.trim().slice(0, FIELD_LIMITS.person) : '',
        detailsOfExpenditure: showExpense ? detailsOfExpenditure.trim().slice(0, FIELD_LIMITS.details) : '',
        expenditureAmount: round2(expNum),
        modeOfExpenditure: showExpense ? modeOfExpenditure.trim().slice(0, FIELD_LIMITS.mode) : '',
        typeOfBill: showExpense ? typeOfBill.trim().slice(0, FIELD_LIMITS.billType) : '',
        billNo: showExpense ? billNo.trim().slice(0, FIELD_LIMITS.billNo) : '',
        basicCost: round2(finalBasicCost),
        gst: round2(finalGst),
        receiptId,
        receiptName,
        receiptMime,
        updatedAt: serverTimestamp(),
      };

      if (editingEntry) {
        try {
          await updateDoc(doc(db, 'entries', entryId), payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `entries/${entryId}`);
        }
        onSaved('Ledger entry updated.');
      } else {
        try {
          await setDoc(doc(db, 'entries', entryId), {
            workspaceId: WORKSPACE_ID,
            ...payload,
            verified: session.isAdmin,
            verifiedBy: session.isAdmin ? session.displayName.slice(0, FIELD_LIMITS.person) : '',
            createdByUid: session.uid,
            createdByName: session.displayName.slice(0, FIELD_LIMITS.person),
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `entries/${entryId}`);
        }
        onSaved('Ledger entry added.');
      }
      onClose();
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const allowBoth = session.canAddExpense && session.canReceiveFunds;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingEntry ? 'Edit Ledger Entry' : 'Add Ledger Entry'}
    >
      <div className="bg-white w-full sm:max-w-2xl max-h-[94vh] sm:rounded-xl rounded-t-2xl flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {editingEntry ? 'Edit Ledger Entry' : 'New Cash Book Entry'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              All running balances update automatically after saving.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close entry form"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable form body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}

          {/* Type Selector + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">Entry Type</span>
              <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                {session.canAddExpense && (
                  <button
                    type="button"
                    onClick={() => setEntryType('expense')}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      entryType === 'expense'
                        ? 'bg-white text-rose-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Expense
                  </button>
                )}
                {session.canReceiveFunds && (
                  <button
                    type="button"
                    onClick={() => setEntryType('received')}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      entryType === 'received'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Received
                  </button>
                )}
                {allowBoth && (
                  <button
                    type="button"
                    onClick={() => setEntryType('both')}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      entryType === 'both'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Both
                  </button>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="entry-date" className="block text-xs font-medium text-slate-700 mb-1.5">
                Date
              </label>
              <input
                id="entry-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              />
            </div>
          </div>

          {session.isAdmin && memberOptions.length > 0 && (
            <div>
              <label htmlFor="entry-account" className="block text-xs font-medium text-slate-700 mb-1.5">
                Account / Team Member
              </label>
              <select
                id="entry-account"
                value={ownerMemberId}
                onChange={(e) => setOwnerMemberId(e.target.value)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                <option value="admin">Admin / Main Account</option>
                {memberOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} (@{m.username})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                {ownerMemberId === 'admin'
                  ? 'Visible only in Admin account.'
                  : 'This entry and its receipt will appear in the selected member\u2019s account.'}
              </p>
            </div>
          )}

          {/* Section 1: Amount Received */}
          {showReceived && (
            <fieldset className="pt-4 border-t border-slate-100 space-y-3.5">
              <legend className="text-xs font-semibold text-emerald-800 pr-2">
                Cash / Funds Received
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label htmlFor="amount-received" className="block text-xs font-medium text-slate-700 mb-1">
                    Amount Received (₹)
                  </label>
                  <input
                    id="amount-received"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={amountReceived}
                    onChange={(e) => setAmountReceived(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

                <div>
                  <label htmlFor="mode-received" className="block text-xs font-medium text-slate-700 mb-1">
                    Mode of Payment Received
                  </label>
                  <select
                    id="mode-received"
                    value={modeOfPaymentReceived}
                    onChange={(e) => setModeOfPaymentReceived(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="received-by" className="block text-xs font-medium text-slate-700 mb-1">
                    Amount Received By Whom
                  </label>
                  <input
                    id="received-by"
                    type="text"
                    list="people-list"
                    value={amountReceivedByWhom}
                    onChange={(e) => setAmountReceivedByWhom(e.target.value)}
                    placeholder="Name"
                    maxLength={FIELD_LIMITS.person}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>
              </div>
            </fieldset>
          )}

          {/* Section 2: Expenditure Details */}
          {showExpense && (
            <fieldset className="pt-4 border-t border-slate-100 space-y-3.5">
              <legend className="text-xs font-semibold text-rose-800 pr-2">
                Expenditure &amp; Bill Details
              </legend>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="exp-head" className="block text-xs font-medium text-slate-700 mb-1">
                    Head of Expenditure
                  </label>
                  <select
                    id="exp-head"
                    value={headOfExpenditure}
                    onChange={(e) => setHeadOfExpenditure(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    {expenseHeads.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="paid-by" className="block text-xs font-medium text-slate-700 mb-1">
                    Paid By Whom
                  </label>
                  <input
                    id="paid-by"
                    type="text"
                    list="people-list"
                    value={paidByWhom}
                    onChange={(e) => setPaidByWhom(e.target.value)}
                    placeholder="Person who paid"
                    maxLength={FIELD_LIMITS.person}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="exp-details" className="block text-xs font-medium text-slate-700 mb-1">
                  Details of Expenditure
                </label>
                <textarea
                  id="exp-details"
                  rows={2}
                  value={detailsOfExpenditure}
                  onChange={(e) => setDetailsOfExpenditure(e.target.value)}
                  placeholder="Describe what was purchased or paid for, vendor name, site, etc."
                  maxLength={FIELD_LIMITS.details}
                  required={showExpense}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="mode-exp" className="block text-xs font-medium text-slate-700 mb-1">
                    Mode of Expenditure
                  </label>
                  <select
                    id="mode-exp"
                    value={modeOfExpenditure}
                    onChange={(e) => setModeOfExpenditure(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="type-bill" className="block text-xs font-medium text-slate-700 mb-1">
                    Type of Bill
                  </label>
                  <select
                    id="type-bill"
                    value={typeOfBill}
                    onChange={(e) => setTypeOfBill(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  >
                    {BILL_TYPES.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Details of Bill: Bill No. / Basic Cost / GST */}
              <div className="bg-slate-50 rounded-lg p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Details of Bill</span>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-slate-500 mr-1">GST %:</span>
                    {GST_PRESETS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => applyGstPreset(pct)}
                        className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:border-teal-600 hover:text-teal-700"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="bill-no" className="block text-[11px] font-medium text-slate-600 mb-1">
                      Bill No.
                    </label>
                    <input
                      id="bill-no"
                      type="text"
                      value={billNo}
                      onChange={(e) => setBillNo(e.target.value)}
                      placeholder="e.g. INV-204"
                      maxLength={FIELD_LIMITS.billNo}
                      className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="basic-cost" className="block text-[11px] font-medium text-slate-600 mb-1">
                      Basic Cost (₹)
                    </label>
                    <input
                      id="basic-cost"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={basicCost}
                      onChange={(e) => {
                        setBasicCost(e.target.value);
                        setUseManualTotal(false);
                      }}
                      placeholder="0.00"
                      className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="gst-cost" className="block text-[11px] font-medium text-slate-600 mb-1">
                      GST (₹)
                    </label>
                    <input
                      id="gst-cost"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={gst}
                      onChange={(e) => {
                        setGst(e.target.value);
                        setUseManualTotal(false);
                      }}
                      placeholder="0.00"
                      className="w-full h-9 px-2.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={useManualTotal}
                      onChange={(e) => {
                        setUseManualTotal(e.target.checked);
                        if (e.target.checked) setManualTotal(String(round2(basicNum + gstNum)));
                      }}
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    Override total manually
                  </label>

                  {useManualTotal ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-700">Expenditure Amt:</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={manualTotal}
                        onChange={(e) => setManualTotal(e.target.value)}
                        className="w-32 h-8 px-2 text-sm font-mono font-semibold text-right tabular-nums bg-white border border-slate-300 rounded"
                      />
                    </div>
                  ) : (
                    <div className="text-xs text-slate-600">
                      Expenditure Amount:{' '}
                      <span className="font-mono font-semibold text-sm text-rose-700 tabular-nums">
                        {formatINR(expNum)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </fieldset>
          )}

          {/* Section 3: Receipt / Invoice Upload */}
          <div className="pt-4 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Invoice / Receipt Attachment
              </span>
              <span className="text-[11px] text-slate-500">
                Photo auto-compressed · PDF max 600 KB
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              onChange={handleFileChange}
              className="hidden"
            />

            {processingFile ? (
              <div className="h-20 rounded-lg border border-dashed border-slate-300 flex items-center justify-center gap-2 text-xs text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                Optimizing receipt for fast mobile upload...
              </div>
            ) : preparedReceipt ? (
              <div className="p-3 rounded-lg border border-teal-200 bg-teal-50/60 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {preparedReceipt.mimeType === 'application/pdf' ? (
                    <div className="w-11 h-11 rounded bg-white border border-slate-200 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5 text-teal-700" />
                    </div>
                  ) : (
                    <img
                      src={preparedReceipt.dataUrl}
                      alt="Receipt preview"
                      className="w-11 h-11 rounded object-cover border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 truncate">
                      {preparedReceipt.fileName}
                    </p>
                    <p className="text-[11px] text-teal-800">
                      Ready to upload · {formatFileSize(preparedReceipt.sizeBytes)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPreparedReceipt(null)}
                  className="p-2 text-slate-500 hover:text-rose-700 rounded-lg hover:bg-white"
                  aria-label="Remove selected receipt"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ) : editingEntry?.receiptId && keepExistingReceipt ? (
              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-teal-700 shrink-0" />
                  <span className="text-xs font-medium text-slate-800 truncate">
                    {editingEntry.receiptName || 'Attached receipt'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1.5 text-xs font-medium text-teal-700 hover:bg-white rounded border border-slate-200"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => setKeepExistingReceipt(false)}
                    className="px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-white rounded border border-slate-200"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-12 px-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:border-teal-600 hover:bg-teal-50/40 transition-colors flex items-center justify-center gap-2 text-xs font-medium text-slate-700"
                >
                  <Upload className="w-4 h-4 text-teal-700" />
                  Upload Bill / PDF
                </button>
                <label className="h-12 px-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:border-teal-600 hover:bg-teal-50/40 transition-colors flex items-center justify-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <Camera className="w-4 h-4 text-teal-700" />
                  Take Photo
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>
            )}
          </div>

          <datalist id="people-list">
            {defaultPeopleSuggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          {/* Footer live balance preview + submit */}
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-safe">
            {!editingEntry ? (
              <div className="text-xs text-slate-600 tabular-nums">
                Estimated balance after entry:{' '}
                <span
                  className={`font-mono font-semibold ${
                    previewAvailableAfter < 0 ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {formatINR(previewAvailableAfter)}
                </span>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Running balance recalculates chronologically.
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-10 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || processingFile}
                className="px-5 h-10 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors disabled:opacity-60 flex items-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {editingEntry ? 'Save Changes' : 'Save Entry'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
