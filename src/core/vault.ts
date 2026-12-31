/** Password protection for backups, using only the browser's own cryptography. */
const ROUNDS = 600_000;
export const MIN_PASSWORD = 8;

export interface Locked { app: string; version: 2; locked: true; rounds: number; salt: string; iv: string; data: string }

const toText = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const toBytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function keyFrom(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, raw,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function lock(app: string, text: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(password, salt, ROUNDS), new TextEncoder().encode(text));
  const locked: Locked = { app, version: 2, locked: true, rounds: ROUNDS, salt: toText(salt), iv: toText(iv), data: toText(new Uint8Array(data)) };
  return JSON.stringify(locked);
}

/** The locked file inside a backup, or null when it is not one. */
export function readLocked(app: string, text: string): Locked | null {
  try {
    const v = JSON.parse(text) as Partial<Locked> | null;
    const strings = [v?.salt, v?.iv, v?.data].every((x) => typeof x === "string");
    const rounds = Number.isInteger(v?.rounds) && v!.rounds! >= 100_000 && v!.rounds! <= 5_000_000;
    return v?.app === app && v.version === 2 && v.locked === true && strings && rounds ? (v as Locked) : null;
  } catch {
    return null;
  }
}

/** The text, or null when the password is wrong or the file was altered. */
export async function unlock(v: Locked, password: string): Promise<string | null> {
  try {
    const key = await keyFrom(password, toBytes(v.salt), v.rounds);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: toBytes(v.iv) }, key, toBytes(v.data)));
  } catch {
    return null;
  }
}
