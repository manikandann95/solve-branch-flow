export const PASSWORD_HASH_ITERATIONS = 600_000;
const MAX_PASSWORD_HASH_ITERATIONS = 1_000_000;
const PASSWORD_HASH_BITS = 256;
const MINIMUM_PASSWORD_HASH_ITERATIONS = 1_000;

export type PasswordHistoryEntry = {
  password_hash: string;
  salt: string;
  iterations: number;
};

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string): Uint8Array | null {
  if (value.length % 2 !== 0 || !/^[\da-f]+$/i.test(value)) return null;

  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function isValidIterationCount(iterations: number): boolean {
  return Number.isSafeInteger(iterations)
    && iterations >= MINIMUM_PASSWORD_HASH_ITERATIONS
    && iterations <= MAX_PASSWORD_HASH_ITERATIONS;
}

async function derivePasswordHash(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const hash = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBuffer, iterations },
    key,
    PASSWORD_HASH_BITS,
  );
  return new Uint8Array(hash);
}

export async function createPasswordHistoryEntry(
  password: string,
  iterations = PASSWORD_HASH_ITERATIONS,
): Promise<PasswordHistoryEntry> {
  if (!isValidIterationCount(iterations)) {
    throw new Error("Invalid password-history hash settings.");
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePasswordHash(password, salt, iterations);
  return {
    password_hash: toHex(hash),
    salt: toHex(salt),
    iterations,
  };
}

export async function passwordMatchesHistoryEntry(
  password: string,
  entry: PasswordHistoryEntry,
): Promise<boolean> {
  if (!isValidIterationCount(entry.iterations)) {
    throw new Error("Invalid password-history hash settings.");
  }

  const salt = fromHex(entry.salt);
  const expectedHash = fromHex(entry.password_hash);
  if (!salt || salt.length < 16 || !expectedHash || expectedHash.length !== PASSWORD_HASH_BITS / 8) {
    throw new Error("Invalid password-history entry.");
  }

  const actualHash = await derivePasswordHash(password, salt, entry.iterations);
  let difference = 0;
  for (let index = 0; index < actualHash.length; index += 1) {
    difference |= (actualHash[index] ?? 0) ^ (expectedHash[index] ?? 0);
  }
  return difference === 0;
}