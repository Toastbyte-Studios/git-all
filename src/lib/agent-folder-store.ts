import type { FolderHandle } from './agent-folder';
import type { AgentActivitySource } from './types';

// Remembers picked folders in this browser. Only IndexedDB can hold a folder
// handle. Nothing here is sent to the server.

const DATABASE = 'gitall';
const STORE = 'agent-folders';

export interface RememberedFolder {
  handle: FolderHandle;
  /**
   * Everything changed before this has been counted and saved, in epoch
   * milliseconds.
   */
  syncedAt: number;
  /** The account's number of removals when this was connected. */
  removals: number;
}

/**
 * Includes the user, because people can share a browser: one person's activity
 * must never be added to another's account.
 */
const keyOf = (userId: string, source: AgentActivitySource) =>
  `${userId}/${source}`;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** Resolves to undefined if there is none, or storage is unavailable. */
export async function loadFolder(
  userId: string,
  source: AgentActivitySource,
): Promise<RememberedFolder | undefined> {
  try {
    return await withStore<RememberedFolder | undefined>('readonly', (store) =>
      store.get(keyOf(userId, source)),
    );
  } catch {
    return undefined;
  }
}

/** Resolves to false if the browser wouldn't store it, as in private windows. */
export async function rememberFolder(
  userId: string,
  source: AgentActivitySource,
  folder: RememberedFolder,
): Promise<boolean> {
  try {
    await withStore('readwrite', (store) =>
      store.put(folder, keyOf(userId, source)),
    );
    return true;
  } catch {
    return false;
  }
}

/** Forgets one folder, or all of a user's if no source is given. */
export async function forgetFolders(
  userId: string,
  source?: AgentActivitySource,
): Promise<void> {
  try {
    await withStore('readwrite', (store) =>
      store.delete(
        source
          ? keyOf(userId, source)
          : // Every key that starts with `<userId>/`; `0` follows `/`.
            IDBKeyRange.bound(`${userId}/`, `${userId}0`, false, true),
      ),
    );
  } catch {
    // Nothing is stored if storage is unavailable.
  }
}
