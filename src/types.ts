import type { Timestamp } from 'firebase/firestore';

export type EntryType = 'received' | 'expense' | 'both';
export type MemberRole = 'staff' | 'viewer';
export type Timeframe = 'weekly' | 'monthly' | 'yearly';

export const DEFAULT_EXPENSE_HEADS: string[] = [
  'Salary & Wages',
  'Raw Material',
  'Transport & Freight',
  'Fuel & Conveyance',
  'Rent & Utilities',
  'Electricity & Water',
  'Office Supplies',
  'Site Expenses',
  'Repairs & Maintenance',
  'Food & Hospitality',
  'Communication & Internet',
  'Professional Fees',
  'Taxes & Statutory',
  'Miscellaneous',
];

export const PAYMENT_MODES: string[] = [
  'Cash',
  'UPI',
  'Bank Transfer',
  'NEFT / RTGS',
  'Cheque',
  'Debit / Credit Card',
  'Petty Cash',
  'Other',
];

export const BILL_TYPES: string[] = [
  'Tax Invoice',
  'Cash Memo',
  'Payment Voucher',
  'Receipt',
  'Estimate / Slip',
  'Self Voucher',
  'No Bill',
];

export interface WorkspaceConfig {
  name: string;
  currency: 'INR';
  openingBalance: number;
  monthlyBudget: number;
  categoryBudgets: Record<string, number>;
  expenseHeads: string[];
  adminEmail: string;
  updatedAt?: Timestamp;
}

export interface MemberRecord {
  id: string;
  workspaceId: 'main';
  memberId: string;
  username: string;
  displayName: string;
  role: MemberRole;
  active: boolean;
  canAddExpense: boolean;
  canReceiveFunds: boolean;
  canExport: boolean;
  canVerify: boolean;
  credentialKey: string;
  linkedUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MemberPrivateContact {
  email: string;
  phone: string;
  notes: string;
  updatedAt?: Timestamp;
}

export interface MemberWithContact extends MemberRecord {
  contact?: MemberPrivateContact;
}

export interface CredentialRecord {
  workspaceId: 'main';
  credentialKey: string;
  memberId: string;
  username: string;
  displayName: string;
  role: MemberRole;
  active: boolean;
  canAddExpense: boolean;
  canReceiveFunds: boolean;
  canExport: boolean;
  canVerify: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MemberLinkRecord {
  workspaceId: 'main';
  uid: string;
  memberId: string;
  username: string;
  credentialKey: string;
  linkedAt?: Timestamp;
}

export interface ResetRequestRecord {
  id: string;
  workspaceId: 'main';
  uid: string;
  username: string;
  contactNote: string;
  status: 'pending' | 'resolved';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LedgerEntry {
  id: string;
  workspaceId: 'main';
  date: string; // YYYY-MM-DD
  entryType: EntryType;
  amountReceived: number;
  modeOfPaymentReceived: string;
  amountReceivedByWhom: string;
  headOfExpenditure: string;
  paidByWhom: string;
  detailsOfExpenditure: string;
  expenditureAmount: number;
  modeOfExpenditure: string;
  typeOfBill: string;
  billNo: string;
  basicCost: number;
  gst: number;
  receiptId: string;
  receiptName: string;
  receiptMime: string;
  verified: boolean;
  verifiedBy: string;
  ownerMemberId: string;
  createdByUid: string;
  createdByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ComputedLedgerRow extends LedgerEntry {
  serialNo: number;
  totalCashAvailable: number;
  availableBalance: number;
}

export interface ReceiptFile {
  workspaceId: 'main';
  entryId: string;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  sizeBytes: number;
  dataUrl: string;
  ownerMemberId: string;
  uploadedByUid: string;
  uploadedByName: string;
  createdAt?: Timestamp;
}

export interface AppSession {
  uid: string;
  email: string;
  displayName: string;
  isAdmin: boolean;
  username: string;
  memberId: string;
  role: 'admin' | 'staff' | 'viewer';
  canAddExpense: boolean;
  canReceiveFunds: boolean;
  canExport: boolean;
  canVerify: boolean;
}

export const FIELD_LIMITS = {
  workspaceName: 80,
  usernameMin: 3,
  usernameMax: 32,
  displayName: 80,
  email: 120,
  phone: 30,
  notes: 300,
  mode: 40,
  person: 80,
  head: 60,
  details: 500,
  billNo: 60,
  billType: 40,
  receiptName: 120,
  contactNote: 120,
  maxAmount: 1000000000,
  maxHeads: 40,
} as const;
