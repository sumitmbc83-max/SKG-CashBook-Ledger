const USERNAME_REGEX = /^[a-z0-9_-]{3,32}$/;

export function normalizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '');
}

export function isValidUsernameFormat(raw: string): boolean {
  return USERNAME_REGEX.test(raw);
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Derives a 64-char hex credential lookup key from username + password using Web Crypto PBKDF2.
 * Plaintext passwords are never stored in Firestore or localStorage.
 */
export async function deriveCredentialKey(username: string, password: string): Promise<string> {
  const normalized = normalizeUsername(username);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(`${normalized}::${password}`),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const salt = enc.encode(`cashbook-ledger-v1::${normalized}`);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return toHex(derivedBits);
}

/**
 * Generates a readable, high-contrast password the admin can share with a team member.
 */
export function generateMemberPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const symbols = ['@', '#', '$', '!'];
  const randomValues = new Uint32Array(10);
  crypto.getRandomValues(randomValues);

  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += chars[randomValues[i] % chars.length];
  }
  const sym = symbols[randomValues[8] % symbols.length];
  const digits = String((randomValues[9] % 90) + 10);
  return `${out.slice(0, 4)}${sym}${out.slice(4)}${digits}`;
}

export function generateDocId(prefix: string): string {
  const randomBytes = new Uint8Array(8);
  crypto.getRandomValues(randomBytes);
  const rand = Array.from(randomBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}
