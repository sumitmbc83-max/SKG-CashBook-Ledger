import { type FormEvent, useState } from 'react';
import type { User } from 'firebase/auth';
import { signInAnonymously, signInWithPopup } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Share2,
} from 'lucide-react';
import {
  ADMIN_EMAIL,
  auth,
  db,
  extractFriendlyError,
  googleProvider,
  WORKSPACE_ID,
} from '../firebase';
import {
  type AppSession,
  type CredentialRecord,
  DEFAULT_EXPENSE_HEADS,
} from '../types';
import { deriveCredentialKey, isValidUsernameFormat, normalizeUsername } from '../utils/crypto';

const FIREBASE_AUTH_CONSOLE_URL =
  'https://console.firebase.google.com/project/gen-lang-client-0980414258/authentication/providers';

interface AuthViewProps {
  firebaseUser: User | null;
  onSessionUnlocked: (session: AppSession) => void;
  initialNotice?: string;
}

export function AuthView({ onSessionUnlocked, initialNotice }: AuthViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(initialNotice || '');
  const [shareFeedback, setShareFeedback] = useState('');
  const [needsAnonSetup, setNeedsAnonSetup] = useState(false);

  // Forgot password inline view
  const [forgotMode, setForgotMode] = useState(false);
  const [resetUsername, setResetUsername] = useState('');
  const [resetNote, setResetNote] = useState('');
  const [resetSent, setResetSent] = useState(false);

  const ensureSilentSession = async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    try {
      const result = await signInAnonymously(auth);
      setNeedsAnonSetup(false);
      return result.user;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : String(err);
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation' ||
        msg.includes('operation-not-allowed') ||
        msg.includes('admin-restricted-operation')
      ) {
        setNeedsAnonSetup(true);
        return null;
      }
      throw err;
    }
  };

  const handleSignIn = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');
    setNotice('');
    setNeedsAnonSetup(false);

    const rawUser = username.trim();
    if (!rawUser) {
      setError('Please enter your username.');
      return;
    }
    if (password.length < 4) {
      setError('Please enter your password.');
      return;
    }

    const isAdminIdentifier =
      rawUser.toLowerCase() === ADMIN_EMAIL.toLowerCase() ||
      normalizeUsername(rawUser) === 'admin';

    setBusy(true);
    try {
      const user = await ensureSilentSession();
      if (!user) {
        setBusy(false);
        return;
      }

      // 1) Admin username/password verification (ZERO Google popup!)
      if (isAdminIdentifier) {
        const enteredKey = await deriveCredentialKey('admin', password);
        const bootstrapSnap = await getDoc(doc(db, 'workspace', 'bootstrap'));

        if (!bootstrapSnap.exists()) {
          // First-time Admin password claim (permanently locked in same atomic batch)
          if (password.length < 6) {
            setError('Choose an admin password with at least 6 characters.');
            setBusy(false);
            return;
          }
          const batch = writeBatch(db);
          batch.set(doc(db, 'adminCredentials', enteredKey), {
            credentialKey: enteredKey,
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'adminLinks', user.uid), {
            uid: user.uid,
            credentialKey: enteredKey,
            linkedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'workspace', 'bootstrap'), {
            claimed: true,
            claimedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'workspace', 'main'), {
            name: 'SKG CashBook Ledger',
            currency: 'INR',
            openingBalance: 0,
            monthlyBudget: 0,
            categoryBudgets: {},
            expenseHeads: DEFAULT_EXPENSE_HEADS,
            adminEmail: ADMIN_EMAIL,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        } else {
          const adminCredSnap = await getDoc(doc(db, 'adminCredentials', enteredKey));
          if (!adminCredSnap.exists() || adminCredSnap.data()?.active !== true) {
            setError('Incorrect username or password.');
            setBusy(false);
            return;
          }
          await setDoc(doc(db, 'adminLinks', user.uid), {
            uid: user.uid,
            credentialKey: enteredKey,
            linkedAt: serverTimestamp(),
          });
        }

        onSessionUnlocked({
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
        return;
      }

      // 2) Team Member username/password verification (ZERO Google popup!)
      const normalized = normalizeUsername(rawUser);
      if (!isValidUsernameFormat(normalized)) {
        setError('Invalid username or password.');
        setBusy(false);
        return;
      }

      const credKey = await deriveCredentialKey(normalized, password);
      const credSnap = await getDoc(doc(db, 'credentials', credKey));

      if (!credSnap.exists()) {
        setError('Invalid username or password.');
        setBusy(false);
        return;
      }

      const cred = credSnap.data() as CredentialRecord;
      if (!cred.active) {
        setError('This account is disabled. Contact the administrator.');
        setBusy(false);
        return;
      }

      await setDoc(doc(db, 'memberLinks', user.uid), {
        workspaceId: WORKSPACE_ID,
        uid: user.uid,
        memberId: cred.memberId,
        username: cred.username,
        credentialKey: credKey,
        linkedAt: serverTimestamp(),
      });

      onSessionUnlocked({
        uid: user.uid,
        email: '',
        displayName: cred.displayName,
        isAdmin: false,
        username: cred.username,
        memberId: cred.memberId,
        role: cred.role,
        canAddExpense: cred.canAddExpense,
        canReceiveFunds: cred.canReceiveFunds,
        canExport: cred.canExport,
        canVerify: cred.canVerify,
      });
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');
    setResetSent(false);
    setNeedsAnonSetup(false);

    const raw = resetUsername.trim();
    if (!raw) {
      setError('Enter your username.');
      return;
    }

    const isAdminReset =
      raw.toLowerCase() === ADMIN_EMAIL.toLowerCase() || normalizeUsername(raw) === 'admin';

    setBusy(true);
    try {
      // Only admin recovery asks for owner verification if they forgot their own admin password
      if (isAdminReset) {
        const newAdminPass = resetNote.trim();
        if (newAdminPass.length < 6) {
          setError('Enter your new password (at least 6 characters).');
          setBusy(false);
          return;
        }
        const googleResult = await signInWithPopup(auth, googleProvider);
        if (
          !googleResult.user.emailVerified ||
          googleResult.user.email?.toLowerCase() !== ADMIN_EMAIL.toLowerCase()
        ) {
          setError(`Only ${ADMIN_EMAIL} can reset the admin password.`);
          setBusy(false);
          return;
        }
        const newKey = await deriveCredentialKey('admin', newAdminPass);
        const bootstrapSnap = await getDoc(doc(db, 'workspace', 'bootstrap'));
        const batch = writeBatch(db);
        batch.set(doc(db, 'adminCredentials', newKey), {
          credentialKey: newKey,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'adminLinks', googleResult.user.uid), {
          uid: googleResult.user.uid,
          credentialKey: newKey,
          linkedAt: serverTimestamp(),
        });
        if (!bootstrapSnap.exists()) {
          batch.set(doc(db, 'workspace', 'bootstrap'), {
            claimed: true,
            claimedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        setPassword('');
        setUsername(ADMIN_EMAIL);
        setForgotMode(false);
        setResetNote('');
        setNotice('Password updated. Sign in with your new password.');
        return;
      }

      const user = await ensureSilentSession();
      if (!user) {
        setBusy(false);
        return;
      }

      const normalized = normalizeUsername(raw);
      if (!isValidUsernameFormat(normalized)) {
        setError('Enter a valid username (3–32 characters).');
        setBusy(false);
        return;
      }

      await setDoc(doc(db, 'resetRequests', user.uid), {
        workspaceId: WORKSPACE_ID,
        uid: user.uid,
        username: normalized,
        contactNote: resetNote.trim().slice(0, 120),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setResetSent(true);
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleShareApp = async (): Promise<void> => {
    setError('');
    setShareFeedback('');
    const url = window.location.origin;
    const shareData = {
      title: 'SKG CashBook Ledger',
      text: 'SKG CashBook Ledger — Expense & Cash Book app',
      url,
    };

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share(shareData);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      setShareFeedback('App link copied');
      window.setTimeout(() => setShareFeedback(''), 2500);
    } catch {
      setError('Could not copy link. Please copy the address from your browser bar.');
    }
  };

  const isAdminForgotInput =
    resetUsername.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase() ||
    normalizeUsername(resetUsername) === 'admin';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        {/* Clean Brand Wordmark */}
        <div className="flex flex-col items-center mb-7">
          <span className="w-11 h-11 rounded-xl bg-teal-700 flex items-center justify-center mb-3">
            <FileSpreadsheet className="w-5 h-5 text-white" />
          </span>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            SKG CashBook Ledger
          </h1>
        </div>

        {/* Single Login Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-7">
          {notice && (
            <div className="mb-4 p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900">
              {notice}
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}

          {needsAnonSetup && (
            <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
              <p className="font-semibold">One-time Firebase setting needed</p>
              <p className="leading-relaxed">
                To allow direct Username &amp; Password login without any Google popup, enable{' '}
                <span className="font-semibold">Anonymous</span> under{' '}
                <span className="font-medium">Authentication → Sign-in method</span> in Firebase
                Console, then tap <span className="font-semibold">Sign In</span> again.
              </p>
              <a
                href={FIREBASE_AUTH_CONSOLE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block font-semibold text-teal-800 underline"
              >
                Open Firebase Sign-in Settings →
              </a>
            </div>
          )}

          {forgotMode ? (
            resetSent ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-teal-50 border border-teal-200 flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                  <p className="text-xs text-teal-900 leading-relaxed">
                    Request sent for{' '}
                    <span className="font-mono font-semibold">{normalizeUsername(resetUsername)}</span>.
                    Contact admin ({ADMIN_EMAIL}) for your new password.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(false);
                    setResetSent(false);
                    setError('');
                  }}
                  className="w-full h-11 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
                >
                  Back to Sign In
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Forgot Password</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {isAdminForgotInput
                      ? 'Enter a new password to reset the admin login.'
                      : `Enter your username to notify the admin (${ADMIN_EMAIL}).`}
                  </p>
                </div>

                <div>
                  <label htmlFor="forgot-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Username
                  </label>
                  <input
                    id="forgot-username"
                    type="text"
                    value={resetUsername}
                    onChange={(e) => setResetUsername(e.target.value)}
                    placeholder="Enter username"
                    autoComplete="username"
                    maxLength={120}
                    required
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

                <div>
                  <label htmlFor="forgot-note" className="block text-xs font-medium text-slate-700 mb-1.5">
                    {isAdminForgotInput ? 'New Password' : 'Note / Phone (optional)'}
                  </label>
                  <input
                    id="forgot-note"
                    type={isAdminForgotInput ? 'password' : 'text'}
                    value={resetNote}
                    onChange={(e) => setResetNote(e.target.value)}
                    placeholder={isAdminForgotInput ? 'Min 6 characters' : 'Optional note for admin'}
                    maxLength={120}
                    required={isAdminForgotInput}
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                </div>

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotMode(false);
                      setError('');
                    }}
                    className="h-11 px-4 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 h-11 px-4 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                    {isAdminForgotInput ? 'Reset Password' : 'Send Request'}
                  </button>
                </div>
              </form>
            )
          ) : (
            <form onSubmit={handleSignIn} className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter username or email"
                  autoComplete="username"
                  maxLength={120}
                  required
                  className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-password" className="text-xs font-medium text-slate-700">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotMode(true);
                      setResetUsername(username);
                      setResetNote('');
                      setError('');
                      setNotice('');
                      setNeedsAnonSetup(false);
                    }}
                    className="text-xs font-medium text-teal-700 hover:text-teal-800 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                    maxLength={64}
                    required
                    className="w-full h-11 pl-3.5 pr-11 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-slate-500 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 px-4 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                Sign In
              </button>

              <button
                type="button"
                onClick={handleShareApp}
                className="w-full h-11 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors flex items-center justify-center gap-2"
              >
                {shareFeedback ? (
                  <>
                    <Check className="w-4 h-4 text-teal-700" />
                    <span className="text-teal-700">{shareFeedback}</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-4 h-4" />
                    Share App
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="mt-6 text-center text-[10px] text-slate-400">
          App Created By - Sudhanshu Shekhar Shukla
        </p>
      </div>
    </div>
  );
}
