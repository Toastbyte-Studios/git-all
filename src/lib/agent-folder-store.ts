import type { FolderHandle } from './agent-folder';
import type { AgentActivitySource } from './types';

// Remembers picked folders in this browser. Only IndexedDB can hold a folder
// handle. Nothing here is sent to the server.

const DATABASE = 'gitall';
const STORE = 'agent-folders';

export interface RememberedFolder {
  /** Unique to each time a folder is connected. */
  id: string;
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

/**
 * Does nothing if the folder has since been disconnected, or connected again,
 * in another tab.
 */
async function changeIfCurrent(
  userId: string,
  source: AgentActivitySource,
  id: string,
  change: (store: IDBObjectStore, key: string) => void,
): Promise<void> {
  const key = keyOf(userId, source);
  try {
    await withStore<RememberedFolder | undefined>('readwrite', (store) => {
      const request = store.get(key);
      request.addEventListener('success', () => {
        if (request.result?.id === id) change(store, key);
      });
      return request;
    });
  } catch {
    // The next visit tries again.
  }
}

/** Records that a remembered folder was updated, if it is still connected. */
export const updateFolder = (
  userId: string,
  source: AgentActivitySource,
  folder: RememberedFolder,
) =>
  changeIfCurrent(userId, source, folder.id, (store, key) =>
    store.put(folder, key),
  );

/** Forgets a folder that can't be used any more, but not one that replaced it. */
export const forgetConnection = (
  userId: string,
  source: AgentActivitySource,
  id: string,
) => changeIfCurrent(userId, source, id, (store, key) => store.delete(key));

/**
 * Forgets one folder, or all of a user's if no source is given. Resolves to
 * false if that failed, so they may still be remembered.
 */
export async function forgetFolders(
  userId: string,
  source?: AgentActivitySource,
): Promise<boolean> {
  try {
    await withStore('readwrite', (store) =>
      store.delete(
        source
          ? keyOf(userId, source)
          : // Every key that starts with `<userId>/`; `0` follows `/`.
            IDBKeyRange.bound(`${userId}/`, `${userId}0`, false, true),
      ),
    );
    return true;
  } catch {
    return false;
  }
}
