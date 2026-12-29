import type { Bytes } from "../../src/crypto/bytes";
import type { Data } from "./state";

/** The name says which project it belongs to, because all sites of one GitHub account share it. */
const NAME = "securecloud-guardian-demo";
const STATE = "state";
const PIECES = "pieces";

type PieceKey = [fileId: string, node: string, chunk: number];

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("The browser storage failed"));
    };
  });
}

/** Keeps the data of the demo in this browser, so it is still there after a reload. */
export class Store {
  readonly #database: IDBDatabase;

  private constructor(database: IDBDatabase) {
    this.#database = database;
  }

  static async open(): Promise<Store> {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STATE);
      request.result.createObjectStore(PIECES);
    };
    return new Store(await done(request));
  }

  /** Resolves when the browser has saved everything, not only when it has taken the request. */
  #change(name: string, change: (store: IDBObjectStore) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.#database.transaction(name, "readwrite");
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error("The browser storage failed"));
      };
      change(transaction.objectStore(name));
    });
  }

  #read(name: string): IDBObjectStore {
    return this.#database.transaction(name).objectStore(name);
  }

  load(): Promise<Data | undefined> {
    return done(this.#read(STATE).get("data") as IDBRequest<Data | undefined>);
  }

  save(data: Data): Promise<void> {
    return this.#change(STATE, (store) => store.put(data, "data"));
  }

  savePieces(pieces: [PieceKey, Bytes][]): Promise<void> {
    return this.#change(PIECES, (store) => {
      for (const [key, piece] of pieces) store.put(piece, key);
    });
  }

  readPiece(...key: PieceKey): Promise<Bytes | undefined> {
    return done(this.#read(PIECES).get(key) as IDBRequest<Bytes | undefined>);
  }

  async filesWithPieces(): Promise<Set<string>> {
    const keys = await done(this.#read(PIECES).getAllKeys());
    return new Set(keys.map((key) => (key as PieceKey)[0]));
  }

  deletePieces(fileIds: Iterable<string>): Promise<void> {
    return this.#change(PIECES, (store) => {
      // An array sorts after every text and number, so this covers all pieces of the file.
      for (const id of fileIds) store.delete(IDBKeyRange.bound([id], [id, []]));
    });
  }

  async clear(): Promise<void> {
    await this.#change(STATE, (store) => store.clear());
    await this.#change(PIECES, (store) => store.clear());
  }
}
