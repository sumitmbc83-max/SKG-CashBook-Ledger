import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  BookOpen,
  FileSpreadsheet,
  LayoutDashboard,
  Loader2,
  LogOut,
  Plus,
  Settings,
  Users,
} from 'lucide-react';
import { AuthView } from './components/AuthView';
import { DashboardView } from './components/DashboardView';
import { EntryFormModal } from './components/EntryFormModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LedgerView } from './components/LedgerView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReceiptViewerModal } from './components/ReceiptViewerModal';
import { SettingsView } from './components/SettingsView';
import { TeamManagementView } from './components/TeamManagementView';
import {
  ADMIN_EMAIL,
  auth,
  db,
  extractFriendlyError,
  handleFirestoreError,
  OperationType,
  testConnection,
  WORKSPACE_ID,
} from './firebase';
import {
  type AppSession,
  type ComputedLedgerRow,
  type CredentialRecord,
  DEFAULT_EXPENSE_HEADS,
  type LedgerEntry,
  type MemberLinkRecord,
  type WorkspaceConfig,
} from './types';
import { exportLedgerToExcel, exportLedgerToPDF } from './utils/exports';
import { computeLedgerRows } from './utils/format';

type NavTab = 'dashboard' | 'ledger' | 'team' | 'settings';

const DEFAULT_WORKSPACE_CONFIG: WorkspaceConfig = {
  name: 'SKG CashBook Ledger',
  currency: 'INR',
  openingBalance: 0,
  monthlyBudget: 0,
  categoryBudgets: {},
  expenseHeads: DEFAULT_EXPENSE_HEADS,
  adminEmail: ADMIN_EMAIL,
};

function MainApp() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [session, setSession] = useState<AppSession | null>(null);
  const [authNotice, setAuthNotice] = useState('');

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [config, setConfig] = useState<WorkspaceConfig>(DEFAULT_WORKSPACE_CONFIG);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [membersList, setMembersList] = useState<{ id: string; displayName: string; username: string }[]>([]);
  const [ledgerAccountFilter, setLedgerAccountFilter] = useState<string>('all');
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [pendingResets, setPendingResets] = useState(0);

  // Modals
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);
  const [viewingReceiptRow, setViewingReceiptRow] = useState<ComputedLedgerRow | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  // Test Firestore connection once at startup
  useEffect(() => {
    void testConnection();
  }, []);

  // Subscribe to Firebase Auth state & resolve Admin / Active Member session
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthNotice('');

      if (!user) {
        setSession(null);
        setEntries([]);
        setAuthReady(true);
        return;
      }

      // Check active Admin credential link (works for direct username/password sessions)
      try {
        const adminLinkSnap = await getDoc(doc(db, 'adminLinks', user.uid));
        if (adminLinkSnap.exists()) {
          const linkData = adminLinkSnap.data() as { credentialKey?: string };
          if (linkData.credentialKey) {
            const adminCredSnap = await getDoc(doc(db, 'adminCredentials', linkData.credentialKey));
            if (adminCredSnap.exists() && adminCredSnap.data()?.active === true) {
              setSession({
                uid: user.uid,
                email: ADMIN_EMAIL,
                displayName: 'Administrator',
                isAdmin: true,
                username: 'admin',
                memberId: 'admin',
                role: 'admin',
                canAddExpense: true,
                canReceiveFunds: true,
                canExport: true,
                canVerify: true,
              });
              setAuthReady(true);
              return;
            }
          }
        }
      } catch {
        // Not an admin link
      }

      // Check active Team Member credential link
      try {
        const linkSnap = await getDoc(doc(db, 'memberLinks', user.uid));
        if (linkSnap.exists()) {
          const link = linkSnap.data() as MemberLinkRecord;
          const credSnap = await getDoc(doc(db, 'credentials', link.credentialKey));
          if (credSnap.exists()) {
            const cred = credSnap.data() as CredentialRecord;
            if (cred.active) {
              setSession({
                uid: user.uid,
                email: user.email || '',
                displayName: cred.displayName,
                isAdmin: false,
                username: cred.username,
                memberId: cred.memberId,
                role: cred.role,
                canAddExpense: cred.canAddExpense,
                canReceiveFunds: cred.canReceiveFunds,
                canExport: cred.canExport,
                canVerify: false,
              });
              setAuthReady(true);
              return;
            }
          }
          setAuthNotice('Your previous login was reset or deactivated. Please sign in with your updated password.');
        }
      } catch (err) {
        console.error('Member link check:', err);
      }

      setSession(null);
      setAuthReady(true);
    });

    return unsubscribe;
  }, []);

  // Live sync: Workspace config + Ledger entries (scoped by ownerMemberId for team members)
  const sessionUid = session?.uid;
  const sessionIsAdmin = session?.isAdmin ?? false;
  const sessionMemberId = session?.memberId;

  useEffect(() => {
    if (!authReady || !sessionUid || !sessionMemberId) return;

    setLoadingEntries(true);

    const unsubConfig = onSnapshot(
      doc(db, 'workspace', 'main'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as WorkspaceConfig;
          setConfig({
            name:
              !data.name || data.name === 'CashBook Ledger'
                ? DEFAULT_WORKSPACE_CONFIG.name
                : data.name,
            currency: 'INR',
            openingBalance: Number(data.openingBalance) || 0,
            monthlyBudget: Number(data.monthlyBudget) || 0,
            categoryBudgets: data.categoryBudgets || {},
            expenseHeads:
              Array.isArray(data.expenseHeads) && data.expenseHeads.length > 0
                ? data.expenseHeads
                : DEFAULT_EXPENSE_HEADS,
            adminEmail: data.adminEmail || ADMIN_EMAIL,
          });
        }
      },
      (err) => {
        console.error('Workspace config snapshot error:', err);
      }
    );

    const entriesQuery = sessionIsAdmin
      ? query(collection(db, 'entries'), where('workspaceId', '==', WORKSPACE_ID), limit(500))
      : query(
          collection(db, 'entries'),
          where('workspaceId', '==', WORKSPACE_ID),
          where('ownerMemberId', '==', sessionMemberId),
          limit(500)
        );

    const unsubEntries = onSnapshot(
      entriesQuery,
      (snapshot) => {
        const list: LedgerEntry[] = snapshot.docs.map((d) => {
          const raw = d.data() as Omit<LedgerEntry, 'id'>;
          return {
            id: d.id,
            ...raw,
            ownerMemberId: raw.ownerMemberId || 'admin',
          };
        });
        setEntries(list);
        setLoadingEntries(false);
      },
      (error) => {
        setLoadingEntries(false);
        handleFirestoreError(error, OperationType.LIST, 'entries');
      }
    );

    let unsubResets: (() => void) | undefined;
    let unsubMembers: (() => void) | undefined;
    if (sessionIsAdmin) {
      const resetsQuery = query(
        collection(db, 'resetRequests'),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(50)
      );
      unsubResets = onSnapshot(
        resetsQuery,
        (snap) => {
          const pending = snap.docs.filter((d) => d.data().status === 'pending').length;
          setPendingResets(pending);
        },
        (err) => {
          console.error('Reset requests snapshot warning:', err);
        }
      );

      const membersQuery = query(
        collection(db, 'members'),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(100)
      );
      unsubMembers = onSnapshot(
        membersQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => {
              const data = d.data() as { displayName?: string; username?: string };
              return {
                id: d.id,
                displayName: data.displayName || data.username || d.id,
                username: data.username || d.id,
              };
            })
            .sort((a, b) => a.displayName.localeCompare(b.displayName));
          setMembersList(list);
        },
        (err) => {
          console.error('Members snapshot warning:', err);
        }
      );
    } else {
      setMembersList([]);
    }

    return () => {
      unsubConfig();
      unsubEntries();
      unsubResets?.();
      unsubMembers?.();
    };
  }, [authReady, sessionUid, sessionIsAdmin, sessionMemberId]);

  const effectiveOpeningBalance = sessionIsAdmin ? config.openingBalance : 0;

  // Compute exact running balances chronologically
  const computedRows = useMemo(
    () => computeLedgerRows(entries, effectiveOpeningBalance),
    [entries, effectiveOpeningBalance]
  );

  const currentBalance =
    computedRows.length > 0
      ? computedRows[computedRows.length - 1].availableBalance
      : effectiveOpeningBalance;

  const peopleSuggestions = useMemo(() => {
    const set = new Set<string>();
    if (session?.displayName) set.add(session.displayName);
    for (const r of entries) {
      if (r.paidByWhom) set.add(r.paidByWhom);
      if (r.amountReceivedByWhom) set.add(r.amountReceivedByWhom);
    }
    return Array.from(set).slice(0, 30);
  }, [entries, session?.displayName]);

  const handleSignOut = async (): Promise<void> => {
    try {
      try {
        window.sessionStorage.removeItem('cashbook_admin_unlocked');
      } catch {
        // ignore storage error
      }
      if (firebaseUser) {
        if (session?.isAdmin) {
          await deleteDoc(doc(db, 'adminLinks', firebaseUser.uid)).catch(() => undefined);
        } else {
          await deleteDoc(doc(db, 'memberLinks', firebaseUser.uid)).catch(() => undefined);
        }
      }
      await signOut(auth);
      setSession(null);
      setEntries([]);
      setMembersList([]);
      setLedgerAccountFilter('all');
      setActiveTab('dashboard');
    } catch (err) {
      showToast(extractFriendlyError(err), 'err');
    }
  };

  const handleOpenAddEntry = (): void => {
    setEditingEntry(null);
    setEntryModalOpen(true);
  };

  const handleEditEntry = (row: ComputedLedgerRow): void => {
    setEditingEntry(row);
    setEntryModalOpen(true);
  };

  const handleDeleteEntry = async (row: ComputedLedgerRow): Promise<void> => {
    try {
      if (row.receiptId) {
        await deleteDoc(doc(db, 'receipts', row.receiptId)).catch(() => undefined);
      }
      try {
        await deleteDoc(doc(db, 'entries', row.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `entries/${row.id}`);
      }
      showToast('Ledger entry deleted.');
    } catch (err) {
      showToast(extractFriendlyError(err), 'err');
    }
  };

  const handleToggleVerify = async (row: ComputedLedgerRow): Promise<void> => {
    if (!session || !session.canVerify) return;
    try {
      const nextVerified = !row.verified;
      try {
        await updateDoc(doc(db, 'entries', row.id), {
          verified: nextVerified,
          verifiedBy: nextVerified ? session.displayName.slice(0, 80) : '',
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `entries/${row.id}`);
      }
      setViewingReceiptRow((prev) =>
        prev && prev.id === row.id
          ? { ...prev, verified: nextVerified, verifiedBy: nextVerified ? session.displayName : '' }
          : prev
      );
      showToast(nextVerified ? 'Bill marked as verified.' : 'Bill marked as pending.');
    } catch (err) {
      showToast(extractFriendlyError(err), 'err');
    }
  };

  const handleExportExcel = (rows: ComputedLedgerRow[], label: string): void => {
    if (!session) return;
    try {
      exportLedgerToExcel(rows, {
        workspaceName: session.isAdmin ? config.name : `${config.name} - ${session.displayName}`,
        periodLabel: label,
        openingBalance: effectiveOpeningBalance,
        generatedBy: session.displayName,
      });
      showToast('Excel ledger exported.');
    } catch (err) {
      showToast(extractFriendlyError(err), 'err');
    }
  };

  const handleExportPDF = (rows: ComputedLedgerRow[], label: string): void => {
    if (!session) return;
    try {
      exportLedgerToPDF(rows, {
        workspaceName: session.isAdmin ? config.name : `${config.name} - ${session.displayName}`,
        periodLabel: label,
        openingBalance: effectiveOpeningBalance,
        generatedBy: session.displayName,
      });
      showToast('PDF ledger exported.');
    } catch (err) {
      showToast(extractFriendlyError(err), 'err');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
        <p className="text-xs font-medium">Loading SKG CashBook Ledger...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <AuthView
        firebaseUser={firebaseUser}
        onSessionUnlocked={(unlocked) => {
          if (unlocked.isAdmin) {
            try {
              window.sessionStorage.setItem('cashbook_admin_unlocked', '1');
            } catch {
              // ignore storage error
            }
            void (async () => {
              try {
                const cfgRef = doc(db, 'workspace', 'main');
                const cfgSnap = await getDoc(cfgRef);
                if (!cfgSnap.exists()) {
                  await setDoc(cfgRef, {
                    ...DEFAULT_WORKSPACE_CONFIG,
                    updatedAt: serverTimestamp(),
                  });
                }
              } catch (err) {
                console.error('Workspace bootstrap warning:', err);
              }
            })();
          }
          setSession(unlocked);
          setActiveTab('dashboard');
        }}
        initialNotice={authNotice}
      />
    );
  }

  const canAddAny = session.canAddExpense || session.canReceiveFunds;

  const navItems: { id: NavTab; label: string; icon: typeof LayoutDashboard; badge?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'ledger', label: 'Ledger', icon: BookOpen },
    ...(session.isAdmin
      ? [
          {
            id: 'team' as NavTab,
            label: 'Team',
            icon: Users,
            badge: pendingResets > 0 ? pendingResets : undefined,
          },
          { id: 'settings' as NavTab, label: 'Budgets', icon: Settings },
        ]
      : []),
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-[240px] lg:shrink-0 lg:flex-col bg-white border-r border-slate-200 lg:sticky lg:top-0 lg:h-screen">
        <div className="h-16 px-5 border-b border-slate-100 flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-teal-700 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-4 h-4 text-white" />
          </span>
          <span className="text-sm font-bold tracking-tight text-slate-900 truncate">
            {config.name}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full h-10 px-3 rounded-lg text-sm font-medium flex items-center justify-between transition-colors ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span className="text-[11px] font-semibold font-mono text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">
              {session.displayName}
            </p>
            <p className="text-[11px] text-slate-500 capitalize truncate">
              {session.isAdmin ? `Admin · ${ADMIN_EMAIL}` : `${session.role} · @${session.username}`}
            </p>
          </div>
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full h-9 px-3 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (compact on mobile to stay well within 15% sticky height cap) */}
        <header className="sticky top-0 z-30 h-13 lg:h-16 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 lg:px-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-md bg-teal-700 flex items-center justify-center lg:hidden shrink-0">
              <FileSpreadsheet className="w-3.5 h-3.5 text-white" />
            </span>
            <span className="text-sm lg:text-base font-semibold text-slate-900 truncate">
              {activeTab === 'dashboard'
                ? config.name
                : activeTab === 'ledger'
                  ? 'Cash Book Ledger'
                  : activeTab === 'team'
                    ? 'Team Members'
                    : 'Budgets & Settings'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="lg:hidden">
              <PWAInstallButton variant="header" />
            </div>
            {canAddAny && (
              <button
                type="button"
                onClick={handleOpenAddEntry}
                className="h-9 px-3 lg:px-4 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Entry</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-600 border border-slate-200 hover:bg-slate-50"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 p-4 lg:p-7 pb-24 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {loadingEntries && entries.length === 0 ? (
            <div className="py-20 flex flex-col items-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
              <p className="text-xs">Syncing ledger entries...</p>
            </div>
          ) : activeTab === 'dashboard' ? (
            <DashboardView
              allRows={computedRows}
              config={config}
              currentBalance={currentBalance}
              isAdmin={session.isAdmin}
              memberLabel={`@${session.username}`}
              memberOptions={membersList}
              canAdd={canAddAny}
              canExport={session.canExport}
              onAddEntry={handleOpenAddEntry}
              onOpenLedger={() => {
                setLedgerAccountFilter('all');
                setActiveTab('ledger');
              }}
              onOpenMemberLedger={(memberId) => {
                setLedgerAccountFilter(memberId);
                setActiveTab('ledger');
              }}
              onOpenReceipt={setViewingReceiptRow}
              onExportExcel={handleExportExcel}
              onExportPDF={handleExportPDF}
            />
          ) : activeTab === 'ledger' ? (
            <LedgerView
              allRows={computedRows}
              expenseHeads={config.expenseHeads}
              session={session}
              memberOptions={membersList}
              initialAccountFilter={ledgerAccountFilter}
              onAccountFilterClear={() => setLedgerAccountFilter('all')}
              onAddEntry={handleOpenAddEntry}
              onEditEntry={handleEditEntry}
              onDeleteEntry={handleDeleteEntry}
              onToggleVerify={handleToggleVerify}
              onViewReceipt={setViewingReceiptRow}
              onExportExcel={handleExportExcel}
              onExportPDF={handleExportPDF}
            />
          ) : activeTab === 'team' && session.isAdmin ? (
            <TeamManagementView onCountChange={setPendingResets} />
          ) : activeTab === 'settings' && session.isAdmin ? (
            <SettingsView config={config} onUpdated={setConfig} />
          ) : null}

          <footer className="mt-10 pt-3 text-center">
            <p className="text-[10px] text-slate-400">
              App Created By - Sudhanshu Shekhar Shukla
            </p>
          </footer>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Primary mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div
          className={`grid h-14 ${
            navItems.length === 4
              ? 'grid-cols-4'
              : navItems.length === 3
                ? 'grid-cols-3'
                : 'grid-cols-2'
          }`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                  active ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium leading-none">{item.label}</span>
                {item.badge !== undefined && (
                  <span className="absolute top-1.5 right-1/4 text-[9px] font-bold bg-amber-600 text-white px-1 rounded-full leading-tight">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
      <EntryFormModal
        open={entryModalOpen}
        editingEntry={editingEntry}
        session={session}
        expenseHeads={config.expenseHeads}
        defaultPeopleSuggestions={peopleSuggestions}
        memberOptions={membersList}
        currentBalance={currentBalance}
        onClose={() => setEntryModalOpen(false)}
        onSaved={(msg) => showToast(msg)}
      />

      <ReceiptViewerModal
        entry={viewingReceiptRow}
        onClose={() => setViewingReceiptRow(null)}
        canVerify={session.canVerify}
        onToggleVerify={handleToggleVerify}
      />

      <OfflineIndicator />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 px-4 py-2.5 rounded-lg text-xs font-medium shadow-md border ${
            toast.tone === 'err'
              ? 'bg-rose-900 text-white border-rose-800'
              : 'bg-slate-900 text-white border-slate-800'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
