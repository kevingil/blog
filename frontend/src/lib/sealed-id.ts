const STORAGE_KEY = "ui.s";
const LEGACY_KEY = "blog-visitor-id";
const DB_NAME = "ui";
const STORE = "k";
const KEY_NAME = "a";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export async function sealText(key: CryptoKey, value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(value),
    ),
  );
  const packed = new Uint8Array(iv.length + cipher.length);
  packed.set(iv);
  packed.set(cipher, iv.length);
  return bytesToBase64(packed);
}

export async function openText(key: CryptoKey, packed: string): Promise<string> {
  const bytes = base64ToBytes(packed);
  if (bytes.length <= 12) throw new Error("sealed value is too short");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12) },
    key,
    bytes.subarray(12),
  );
  return new TextDecoder().decode(plain);
}

export async function visitorId(): Promise<string> {
  try {
    const key = await storageKey();
    const sealed = localStorage.getItem(STORAGE_KEY);
    if (sealed) {
      const opened = await openText(key, sealed);
      if (isUuid(opened)) return opened;
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    const next = legacy && isUuid(legacy) ? legacy : crypto.randomUUID();
    localStorage.setItem(STORAGE_KEY, await sealText(key, next));
    localStorage.removeItem(LEGACY_KEY);
    return next;
  } catch {
    return crypto.randomUUID();
  }
}

async function storageKey(): Promise<CryptoKey> {
  const db = await openDb();
  const existing = await idbGet(db, KEY_NAME);
  if (existing instanceof CryptoKey) return existing;
  const created = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  await idbPut(db, KEY_NAME, created);
  return created;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbGet(db: IDBDatabase, name: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbPut(db: IDBDatabase, name: string, value: CryptoKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).put(value, name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
