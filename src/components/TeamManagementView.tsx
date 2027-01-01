import { type FormEvent, useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { db, extractFriendlyError, handleFirestoreError, OperationType, WORKSPACE_ID } from '../firebase';
import type {
  MemberPrivateContact,
  MemberRole,
  MemberWithContact,
  ResetRequestRecord,
} from '../types';
import {
  deriveCredentialKey,
  generateMemberPassword,
  isValidUsernameFormat,
  normalizeUsername,
} from '../utils/crypto';

interface TeamManagementViewProps {
  onCountChange?: (pendingResets: number) => void;
}

interface CredentialShareCard {
  displayName: string;
  username: string;
  password: string;
  action: 'created' | 'reset';
}

export function TeamManagementView({ onCountChange }: TeamManagementViewProps) {
  const [members, setMembers] = useState<MemberWithContact[]>([]);
  const [resetRequests, setResetRequests] = useState<ResetRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add Member Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [role, setRole] = useState<MemberRole>('staff');
  const [canAddExpense, setCanAddExpense] = useState(true);
  const [canReceiveFunds, setCanReceiveFunds] = useState(false);
  const [canVerify, setCanVerify] = useState(false);
  const [canExport, setCanExport] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<MemberWithContact | null>(null);
  const [resetNewPass, setResetNewPass] = useState('');

  // Share Card (shown once after create/reset so admin can copy & send)
  const [shareCard, setShareCard] = useState<CredentialShareCard | null>(null);
  const [copied, setCopied] = useState(false);

  // Delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadData = async (): Promise<void> => {
    setLoading(true);
    setError('');
    try {
      const membersQ = query(
        collection(db, 'members'),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(100)
      );
      const resetsQ = query(
        collection(db, 'resetRequests'),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(50)
      );

      const [membersSnap, resetsSnap] = await Promise.all([
        getDocs(membersQ),
        getDocs(resetsQ),
      ]);

      const memberList: MemberWithContact[] = await Promise.all(
        membersSnap.docs.map(async (d) => {
          const data = d.data() as Omit<MemberWithContact, 'id' | 'contact'>;
          let contact: MemberPrivateContact | undefined;
          try {
            const cSnap = await getDoc(doc(db, 'members', d.id, 'private', 'contact'));
            if (cSnap.exists()) {
              contact = cSnap.data() as MemberPrivateContact;
            }
          } catch {
            // Skip missing contact
          }
          return { id: d.id, ...data, contact };
        })
      );

      memberList.sort((a, b) => a.displayName.localeCompare(b.displayName));
      setMembers(memberList);

      const resets = resetsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ResetRequestRecord, 'id'>) }))
        .filter((r) => r.status === 'pending');
      setResetRequests(resets);
      onCountChange?.(resets.length);
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openAddModal = (): void => {
    setDisplayName('');
    setUsername('');
    setPassword(generateMemberPassword());
    setPhone('');
    setEmail('');
    setNotes('');
    setRole('staff');
    setCanAddExpense(true);
    setCanReceiveFunds(false);
    setCanVerify(false);
    setCanExport(false);
    setError('');
    setShowAddModal(true);
  };

  const handleCreateMember = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError('');
    const cleanName = displayName.trim();
    const cleanUser = normalizeUsername(username);
    const cleanPass = password.trim();

    if (!cleanName) {
      setError('Enter the member full name.');
      return;
    }
    if (!isValidUsernameFormat(cleanUser)) {
      setError('Username must be 3–32 characters (lowercase letters, numbers, _ or -).');
      return;
    }
    if (cleanPass.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (members.some((m) => m.username === cleanUser)) {
      setError(`Username "${cleanUser}" already exists. Choose a different username.`);
      return;
    }

    setSaving(true);
    try {
      const credKey = await deriveCredentialKey(cleanUser, cleanPass);
      const batch = writeBatch(db);

      batch.set(doc(db, 'members', cleanUser), {
        workspaceId: WORKSPACE_ID,
        memberId: cleanUser,
        username: cleanUser,
        displayName: cleanName.slice(0, 80),
        role,
        active: true,
        canAddExpense: role === 'viewer' ? false : canAddExpense,
        canReceiveFunds: role === 'viewer' ? false : canReceiveFunds,
        canExport,
        canVerify: role === 'viewer' ? false : canVerify,
        credentialKey: credKey,
        linkedUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'members', cleanUser, 'private', 'contact'), {
        email: email.trim().slice(0, 120),
        phone: phone.trim().slice(0, 30),
        notes: notes.trim().slice(0, 300),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'credentials', credKey), {
        workspaceId: WORKSPACE_ID,
        credentialKey: credKey,
        memberId: cleanUser,
        username: cleanUser,
        displayName: cleanName.slice(0, 80),
        role,
        active: true,
        canAddExpense: role === 'viewer' ? false : canAddExpense,
        canReceiveFunds: role === 'viewer' ? false : canReceiveFunds,
        canExport,
        canVerify: role === 'viewer' ? false : canVerify,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      setShowAddModal(false);
      setShareCard({
        displayName: cleanName,
        username: cleanUser,
        password: cleanPass,
        action: 'created',
      });
      await loadData();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `members/${cleanUser}`);
      } catch (wrapped) {
        setError(extractFriendlyError(wrapped));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (member: MemberWithContact): Promise<void> => {
    setBusyId(member.id);
    setError('');
    try {
      const nextActive = !member.active;
      const batch = writeBatch(db);
      batch.update(doc(db, 'members', member.id), {
        active: nextActive,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'credentials', member.credentialKey), {
        active: nextActive,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await loadData();
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenReset = (member: MemberWithContact): void => {
    setResetTarget(member);
    setResetNewPass(generateMemberPassword());
    setError('');
  };

  const handleConfirmResetPassword = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!resetTarget) return;
    const cleanPass = resetNewPass.trim();
    if (cleanPass.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const newKey = await deriveCredentialKey(resetTarget.username, cleanPass);
      const oldKey = resetTarget.credentialKey;

      const batch = writeBatch(db);

      // Create new credential doc
      batch.set(doc(db, 'credentials', newKey), {
        workspaceId: WORKSPACE_ID,
        credentialKey: newKey,
        memberId: resetTarget.memberId,
        username: resetTarget.username,
        displayName: resetTarget.displayName,
        role: resetTarget.role,
        active: true,
        canAddExpense: resetTarget.canAddExpense,
        canReceiveFunds: resetTarget.canReceiveFunds,
        canExport: resetTarget.canExport,
        canVerify: resetTarget.canVerify,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Update member pointer & re-activate
      batch.update(doc(db, 'members', resetTarget.id), {
        credentialKey: newKey,
        active: true,
        updatedAt: serverTimestamp(),
      });

      // Immediately revoke old password across all devices
      if (oldKey && oldKey !== newKey) {
        batch.delete(doc(db, 'credentials', oldKey));
      }

      // Mark any pending reset requests for this username as resolved
      for (const req of resetRequests) {
        if (req.username === resetTarget.username) {
          batch.update(doc(db, 'resetRequests', req.id), {
            status: 'resolved',
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();

      setShareCard({
        displayName: resetTarget.displayName,
        username: resetTarget.username,
        password: cleanPass,
        action: 'reset',
      });
      setResetTarget(null);
      await loadData();
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDismissRequest = async (req: ResetRequestRecord): Promise<void> => {
    setBusyId(req.id);
    try {
      await updateDoc(doc(db, 'resetRequests', req.id), {
        status: 'resolved',
        updatedAt: serverTimestamp(),
      });
      await loadData();
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMember = async (member: MemberWithContact): Promise<void> => {
    setBusyId(member.id);
    setError('');
    try {
      await deleteDoc(doc(db, 'credentials', member.credentialKey));
      await deleteDoc(doc(db, 'members', member.id, 'private', 'contact')).catch(() => undefined);
      await deleteDoc(doc(db, 'members', member.id));
      setConfirmDeleteId(null);
      await loadData();
    } catch (err) {
      setError(extractFriendlyError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyShareCard = async (): Promise<void> => {
    if (!shareCard) return;
    const text = `SKG CashBook Ledger Login\nName: ${shareCard.displayName}\nUsername: ${shareCard.username}\nPassword: ${shareCard.password}\nApp URL: ${window.location.origin}\n\nOpen the app, enter the username and password above, and tap Sign In.`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy automatically. Please select and copy the credentials manually.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
            Team Members
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Add staff with usernames and passwords, control permissions, and handle forgotten password requests.
          </p>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="h-9 px-4 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4" />
          Add Team Member
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* One-time Credential Share Card */}
      {shareCard && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-teal-950">
                {shareCard.action === 'created'
                  ? `Member account ready for ${shareCard.displayName}`
                  : `New password set for ${shareCard.displayName}`}
              </h2>
              <p className="text-xs text-teal-800 mt-0.5">
                Copy and share these login details now. For security, the password is stored encrypted and cannot be viewed again later — you can always set a new one anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShareCard(null)}
              className="p-1.5 text-teal-800 hover:bg-teal-100 rounded-lg"
              aria-label="Close credential summary"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-white border border-teal-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block">Username</span>
              <span className="font-mono font-semibold text-sm text-slate-900 select-all">
                {shareCard.username}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Password</span>
              <span className="font-mono font-semibold text-sm text-teal-800 select-all">
                {shareCard.password}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyShareCard}
              className="h-9 px-4 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied!' : 'Copy Login Message'}
            </button>
          </div>
        </div>
      )}

      {/* Pending Password Reset Requests */}
      {resetRequests.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-amber-900">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold">
              Pending Password Reset Requests ({resetRequests.length})
            </h2>
          </div>

          <div className="divide-y divide-amber-200/70">
            {resetRequests.map((req) => {
              const matchedMember = members.find((m) => m.username === req.username);
              return (
                <div
                  key={req.id}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-medium text-amber-950">
                      Username: <span className="font-mono font-semibold">{req.username}</span>
                      {matchedMember && ` · ${matchedMember.displayName}`}
                    </p>
                    {req.contactNote && <p className="text-amber-800 mt-0.5">{req.contactNote}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {matchedMember && (
                      <button
                        type="button"
                        onClick={() => handleOpenReset(matchedMember)}
                        className="px-3 py-1.5 font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800"
                      >
                        Set New Password
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => handleDismissRequest(req)}
                      className="px-2.5 py-1.5 text-amber-900 border border-amber-300 rounded-lg hover:bg-amber-100"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Members List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            Loading team members...
          </div>
        ) : members.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-800">No team members added yet</p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Create accounts for staff so they can record daily expenses and upload receipt photos from their own mobiles.
            </p>
            <button
              type="button"
              onClick={openAddModal}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800"
            >
              <UserPlus className="w-4 h-4" />
              Add First Member
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs min-w-[700px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-4">Username</th>
                  <th className="py-3 px-4">Role &amp; Access</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => {
                  const perms = [
                    m.canAddExpense ? 'Add Expense' : '',
                    m.canReceiveFunds ? 'Receive Cash' : '',
                    m.canVerify ? 'Verify' : '',
                    m.canExport ? 'Export' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {m.displayName}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">{m.username}</td>
                      <td className="py-3 px-4 text-slate-600">
                        <span className="capitalize font-medium text-slate-800">{m.role}</span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          {perms || 'View only'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {m.contact?.phone || m.contact?.email ? (
                          <>
                            {m.contact.phone && <div className="font-mono">{m.contact.phone}</div>}
                            {m.contact.email && (
                              <div className="text-[11px] text-slate-500">{m.contact.email}</div>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-medium ${
                            m.active ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {m.active ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenReset(m)}
                            className="px-2.5 py-1.5 text-[11px] font-medium text-teal-700 border border-teal-200 rounded-md hover:bg-teal-50 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <KeyRound className="w-3 h-3" />
                            Reset Password
                          </button>
                          <button
                            type="button"
                            disabled={busyId === m.id}
                            onClick={() => handleToggleActive(m)}
                            className="px-2.5 py-1.5 text-[11px] font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                          >
                            {m.active ? 'Disable' : 'Enable'}
                          </button>
                          {confirmDeleteId === m.id ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === m.id}
                                onClick={() => handleDeleteMember(m)}
                                className="px-2 py-1.5 text-[11px] font-semibold text-white bg-rose-700 rounded-md"
                              >
                                Remove
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1.5 text-[11px] text-slate-600"
                              >
                                No
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(m.id)}
                              aria-label={`Delete ${m.displayName}`}
                              className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-md"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Member Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Team Member"
        >
          <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-xl rounded-t-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Add Team Member</h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateMember} className="p-5 overflow-y-auto space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="m-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    id="m-name"
                    type="text"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label htmlFor="m-user" className="block text-xs font-medium text-slate-700 mb-1">
                    Username
                  </label>
                  <input
                    id="m-user"
                    type="text"
                    required
                    maxLength={32}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. rahul_site"
                    className="w-full h-10 px-3 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="m-pass" className="text-xs font-medium text-slate-700">
                    Password (min 6 characters)
                  </label>
                  <button
                    type="button"
                    onClick={() => setPassword(generateMemberPassword())}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Generate
                  </button>
                </div>
                <input
                  id="m-pass"
                  type="text"
                  required
                  minLength={6}
                  maxLength={64}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="m-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    Mobile Number (private)
                  </label>
                  <input
                    id="m-phone"
                    type="tel"
                    maxLength={30}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Optional"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label htmlFor="m-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Email (private)
                  </label>
                  <input
                    id="m-email"
                    type="email"
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Optional"
                    className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Role</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['staff', 'viewer'] as MemberRole[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRole(r)}
                      className={`py-2 px-3 text-xs font-semibold rounded-lg border capitalize ${
                        role === r
                          ? 'border-teal-600 bg-teal-50 text-teal-900'
                          : 'border-slate-200 text-slate-600'
                      }`}
                    >
                      {r === 'staff' ? 'Staff (Can record entries)' : 'Viewer (Read only)'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <span className="block text-xs font-medium text-slate-700">Permissions</span>
                <div className="grid grid-cols-2 gap-2 text-xs text-slate-700">
                  <label className={`flex items-center gap-2 ${role === 'viewer' ? 'opacity-40' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={role === 'viewer'}
                      checked={role === 'viewer' ? false : canAddExpense}
                      onChange={(e) => setCanAddExpense(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Add Expense
                  </label>
                  <label className={`flex items-center gap-2 ${role === 'viewer' ? 'opacity-40' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={role === 'viewer'}
                      checked={role === 'viewer' ? false : canReceiveFunds}
                      onChange={(e) => setCanReceiveFunds(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Receive Funds
                  </label>
                  <label className={`flex items-center gap-2 ${role === 'viewer' ? 'opacity-40' : ''}`}>
                    <input
                      type="checkbox"
                      disabled={role === 'viewer'}
                      checked={role === 'viewer' ? false : canVerify}
                      onChange={(e) => setCanVerify(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Verify Bills
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={canExport}
                      onChange={(e) => setCanExport(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Export PDF / Excel
                  </label>
                </div>
              </div>

              <div>
                <label htmlFor="m-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Admin Notes (private)
                </label>
                <input
                  id="m-notes"
                  type="text"
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Department, site name, etc."
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 pb-safe">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 h-10 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 h-10 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-2"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Create Member
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reset Member Password"
        >
          <div className="bg-white w-full sm:max-w-md sm:rounded-xl rounded-t-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Reset Password · {resetTarget.username}
              </h2>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmResetPassword} className="p-5 space-y-4 pb-safe">
              {error && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {error}
                </div>
              )}
              <p className="text-xs text-slate-600">
                Setting a new password for <span className="font-semibold">{resetTarget.displayName}</span>{' '}
                immediately logs out the old password on all devices.
              </p>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="reset-new-pass" className="text-xs font-medium text-slate-700">
                    New Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setResetNewPass(generateMemberPassword())}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Generate
                  </button>
                </div>
                <input
                  id="reset-new-pass"
                  type="text"
                  required
                  minLength={6}
                  maxLength={64}
                  value={resetNewPass}
                  onChange={(e) => setResetNewPass(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 h-10 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 h-10 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 inline-flex items-center gap-2"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
