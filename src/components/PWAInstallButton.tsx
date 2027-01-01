import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          variant === 'sidebar'
            ? 'w-full h-9 px-3 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 flex items-center justify-center gap-1.5 transition-colors'
            : 'h-9 px-2.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors'
        }
        aria-label="Install SKG CashBook Ledger app"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install on iPhone or iPad"
        >
          <div className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Install SKG Ledger
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Opens full-screen without browser link bar
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close install instructions"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="text-sm text-slate-700 space-y-2.5 list-decimal list-inside">
              <li>
                Tap the{' '}
                <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                  <Share className="w-3.5 h-3.5 text-teal-700" /> Share
                </span>{' '}
                button in Safari.
              </li>
              <li>
                Scroll down and tap <strong className="text-slate-900">Add to Home Screen</strong>.
              </li>
              <li>
                Tap <strong className="text-slate-900">Add</strong> to install on your phone.
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full h-10 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
