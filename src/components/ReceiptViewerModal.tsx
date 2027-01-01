import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { CheckCircle2, Download, FileText, Loader2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { db, extractFriendlyError } from '../firebase';
import type { ComputedLedgerRow, ReceiptFile } from '../types';
import { formatDateDisplay, formatINR } from '../utils/format';
import { formatFileSize } from '../utils/receipts';

interface ReceiptViewerModalProps {
  entry: ComputedLedgerRow | null;
  onClose: () => void;
  canVerify: boolean;
  onToggleVerify: (entry: ComputedLedgerRow) => Promise<void>;
}

export function ReceiptViewerModal({
  entry,
  onClose,
  canVerify,
  onToggleVerify,
}: ReceiptViewerModalProps) {
  const [receipt, setReceipt] = useState<ReceiptFile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [zoomed, setZoomed] = useState(false);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (!entry || !entry.receiptId) {
      setReceipt(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');
    setZoomed(false);

    (async () => {
      try {
        const snap = await getDoc(doc(db, 'receipts', entry.receiptId));
        if (cancelled) return;
        if (!snap.exists()) {
          setError('Receipt file could not be found. It may have been removed.');
          setReceipt(null);
        } else {
          setReceipt(snap.data() as ReceiptFile);
        }
      } catch (err) {
        if (!cancelled) setError(extractFriendlyError(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entry]);

  if (!entry) return null;

  const isSafeDataUrl =
    receipt?.dataUrl &&
    (receipt.dataUrl.startsWith('data:image/') || receipt.dataUrl.startsWith('data:application/pdf'));

  const handleDownload = (): void => {
    if (!receipt || !isSafeDataUrl) return;
    const link = document.createElement('a');
    link.href = receipt.dataUrl;
    link.download = receipt.fileName || 'receipt';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleVerifyClick = async (): Promise<void> => {
    setVerifying(true);
    try {
      await onToggleVerify(entry);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Invoice and Receipt Viewer"
    >
      <div className="bg-white w-full sm:max-w-3xl max-h-[92vh] sm:rounded-xl rounded-t-2xl flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate">
              {entry.receiptName || 'Receipt / Invoice'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
              <span>{formatDateDisplay(entry.date)}</span>
              {entry.billNo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">Bill #{entry.billNo}</span>
                </>
              )}
              {entry.expenditureAmount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-800">{formatINR(entry.expenditureAmount)}</span>
                </>
              )}
              {entry.amountReceived > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-emerald-700">+{formatINR(entry.amountReceived)}</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt viewer"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[280px]">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              <p className="text-xs">Loading receipt...</p>
            </div>
          ) : error ? (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3">
              {error}
            </p>
          ) : receipt && isSafeDataUrl ? (
            receipt.mimeType === 'application/pdf' ? (
              <div className="w-full h-[60vh] flex flex-col items-center justify-center bg-white border border-slate-200 rounded-lg overflow-hidden">
                <iframe
                  title={receipt.fileName}
                  src={receipt.dataUrl}
                  className="w-full h-full hidden sm:block"
                />
                <div className="sm:hidden p-6 text-center space-y-3">
                  <FileText className="w-10 h-10 text-teal-700 mx-auto" />
                  <p className="text-sm font-medium text-slate-900">{receipt.fileName}</p>
                  <p className="text-xs text-slate-500">{formatFileSize(receipt.sizeBytes)} PDF</p>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg"
                  >
                    <Download className="w-4 h-4" />
                    Download PDF
                  </button>
                </div>
              </div>
            ) : (
              <img
                src={receipt.dataUrl}
                alt={`Receipt for ${entry.detailsOfExpenditure || entry.headOfExpenditure || entry.billNo}`}
                onClick={() => setZoomed((z) => !z)}
                className={`rounded-lg border border-slate-200 bg-white transition-transform cursor-zoom-in ${
                  zoomed ? 'max-w-none w-[150%] cursor-zoom-out' : 'max-h-[65vh] w-auto object-contain'
                }`}
              />
            )
          ) : null}
        </div>

        {/* Footer details & actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 pb-safe">
          <div className="text-xs text-slate-500 space-x-2">
            <span>{entry.detailsOfExpenditure || entry.headOfExpenditure || 'Cash Book Entry'}</span>
            {receipt && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatFileSize(receipt.sizeBytes)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className={entry.verified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
              {entry.verified ? `Verified by ${entry.verifiedBy || 'Admin'}` : 'Pending verification'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {receipt && receipt.mimeType !== 'application/pdf' && (
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                {zoomed ? 'Fit' : 'Zoom'}
              </button>
            )}
            {receipt && isSafeDataUrl && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            )}
            {canVerify && (
              <button
                type="button"
                onClick={handleVerifyClick}
                disabled={verifying}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                  entry.verified
                    ? 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                    : 'text-white bg-teal-700 hover:bg-teal-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {entry.verified ? 'Mark Unverified' : 'Verify Bill'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
