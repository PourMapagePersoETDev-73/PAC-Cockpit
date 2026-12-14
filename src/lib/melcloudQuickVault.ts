const DB_NAME = 'pac_cockpit_quick_vault_v1';
const DB_VERSION = 1;
const KEY_STORE = 'keys';
const VAULT_STORE = 'vault';
const KEY_ID = 'melcloud_non_extractable_key';
const VAULT_ID = 'melcloud_credentials';

export interface QuickMelcloudCredentials {
  platform: 'melcloud_home' | 'melcloud_classic';
  username: string;
  password: string;
}

interface EncryptedVaultRecord {
  id: string;
  iv: string;
  ciphertext: string;
  alg: 'AES-GCM-256';
  savedAt: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function isQuickVaultSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.indexedDB !== 'undefined' &&
    Boolean(window.crypto?.subtle)
  );
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEY_STORE)) {
        db.createObjectStore(KEY_STORE);
      }
      if (!db.objectStoreNames.contains(VAULT_STORE)) {
        db.createObjectStore(VAULT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB indisponible'));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('Lecture IndexedDB impossible'));
  });
}

function idbPut(
  db: IDBDatabase,
  storeName: string,
  value: unknown,
  key?: IDBValidKey
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = key !== undefined ? store.put(value, key) : store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Écriture IndexedDB impossible'));
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Suppression IndexedDB impossible'));
  });
}

async function getOrCreateNonExtractableKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await idbGet<CryptoKey>(db, KEY_STORE, KEY_ID);
  if (existing) return existing;

  // Clé AES-256-GCM non extractible (impossible à exporter en clair via JavaScript)
  const created = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  await idbPut(db, KEY_STORE, created, KEY_ID);
  return created;
}

export async function saveQuickMelcloudVault(creds: QuickMelcloudCredentials): Promise<boolean> {
  if (!isQuickVaultSupported()) return false;
  const username = creds.username.trim();
  const password = creds.password;
  if (!username || !password) return false;

  const db = await openVaultDb();
  try {
    const key = await getOrCreateNonExtractableKey(db);
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(
      JSON.stringify({
        platform: creds.platform === 'melcloud_classic' ? 'melcloud_classic' : 'melcloud_home',
        username,
        password,
      })
    );
    const cipher = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      plaintext as BufferSource
    );
    const record: EncryptedVaultRecord = {
      id: VAULT_ID,
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(cipher)),
      alg: 'AES-GCM-256',
      savedAt: new Date().toISOString(),
    };
    await idbPut(db, VAULT_STORE, record);

    // Enregistrer aussi dans le gestionnaire de mots de passe natif du navigateur si supporté
    try {
      const win = window as unknown as {
        PasswordCredential?: new (data: {
          id: string;
          password: string;
          name?: string;
        }) => Credential;
      };
      if (navigator.credentials?.store && win.PasswordCredential) {
        const cred = new win.PasswordCredential({
          id: username,
          password,
          name: 'MELCloud Home (PAC Cockpit)',
        });
        await navigator.credentials.store(cred);
      }
    } catch {
      // Ignore if PasswordCredential API is restricted in iframe
    }
    return true;
  } catch {
    return false;
  } finally {
    db.close();
  }
}

export async function loadQuickMelcloudVault(): Promise<QuickMelcloudCredentials | null> {
  if (isQuickVaultSupported()) {
    let db: IDBDatabase | null = null;
    try {
      db = await openVaultDb();
      const record = await idbGet<EncryptedVaultRecord>(db, VAULT_STORE, VAULT_ID);
      const key = await idbGet<CryptoKey>(db, KEY_STORE, KEY_ID);
      if (record && key && record.alg === 'AES-GCM-256') {
        const iv = fromBase64(record.iv);
        const ciphertext = fromBase64(record.ciphertext);
        const plainBuf = await window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: iv as BufferSource },
          key,
          ciphertext as BufferSource
        );
        const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<QuickMelcloudCredentials>;
        if (
          typeof parsed.username === 'string' &&
          parsed.username.trim().length > 0 &&
          typeof parsed.password === 'string' &&
          parsed.password.length > 0
        ) {
          return {
            platform:
              parsed.platform === 'melcloud_classic' ? 'melcloud_classic' : 'melcloud_home',
            username: parsed.username.trim(),
            password: parsed.password,
          };
        }
      }
    } catch {
      // Fall through to browser Credential Management API
    } finally {
      db?.close();
    }
  }

  // Repli via le gestionnaire natif du navigateur (Credential Management API)
  try {
    if (typeof navigator !== 'undefined' && navigator.credentials?.get) {
      const cred = (await navigator.credentials.get({
        password: true,
        mediation: 'optional',
      } as CredentialRequestOptions)) as { id?: string; password?: string } | null;
      if (cred?.id && cred?.password) {
        return {
          platform: 'melcloud_home',
          username: cred.id,
          password: cred.password,
        };
      }
    }
  } catch {
    // Ignore if blocked in embedded context
  }

  return null;
}

export async function hasQuickMelcloudVault(): Promise<boolean> {
  if (!isQuickVaultSupported()) return false;
  let db: IDBDatabase | null = null;
  try {
    db = await openVaultDb();
    const record = await idbGet<EncryptedVaultRecord>(db, VAULT_STORE, VAULT_ID);
    const key = await idbGet<CryptoKey>(db, KEY_STORE, KEY_ID);
    return Boolean(record && key);
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function clearQuickMelcloudVault(): Promise<void> {
  if (!isQuickVaultSupported()) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openVaultDb();
    await idbDelete(db, VAULT_STORE, VAULT_ID);
  } catch {
    // ignore
  } finally {
    db?.close();
  }
}
