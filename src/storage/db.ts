import type { Background } from '../board/render';
import type { Stroke } from '../board/types';

/** Datos ligeros de una pizarra (para la lista). */
export interface BoardMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Miniatura (imagen JPEG en texto) o null si está vacía. */
  thumb: string | null;
}

/** Contenido de una pizarra. */
export interface BoardContent {
  id: string;
  strokes: Stroke[];
  background: Background;
  view: { x: number; y: number; scale: number };
}

const DB_NAME = 'nottecode';
const DB_VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('meta', { keyPath: 'id' });
      db.createObjectStore('content', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbPromise;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Todas las pizarras, la más reciente primero. */
export async function listBoards(): Promise<BoardMeta[]> {
  const db = await open();
  const all = await req(db.transaction('meta').objectStore('meta').getAll() as IDBRequest<BoardMeta[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getMeta(id: string): Promise<BoardMeta | undefined> {
  const db = await open();
  return req(db.transaction('meta').objectStore('meta').get(id) as IDBRequest<BoardMeta | undefined>);
}

export async function getContent(id: string): Promise<BoardContent | undefined> {
  const db = await open();
  return req(db.transaction('content').objectStore('content').get(id) as IDBRequest<BoardContent | undefined>);
}

export async function saveBoard(meta: BoardMeta, content: BoardContent): Promise<void> {
  const db = await open();
  const tx = db.transaction(['meta', 'content'], 'readwrite');
  tx.objectStore('meta').put(meta);
  tx.objectStore('content').put(content);
  await done(tx);
}

export async function saveMeta(meta: BoardMeta): Promise<void> {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(meta);
  await done(tx);
}

export async function deleteBoard(id: string): Promise<void> {
  const db = await open();
  const tx = db.transaction(['meta', 'content'], 'readwrite');
  tx.objectStore('meta').delete(id);
  tx.objectStore('content').delete(id);
  await done(tx);
}
