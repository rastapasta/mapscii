// Files attached to notes (photos, videos, songs, PDFs, anything), kept in the phone's IndexedDB: local storage
// holds only a few MB, IndexedDB as much as the phone allows. Each file is kept under an id the note keeps.
'use strict';

const DB = 'dotpath-files';
const STORE = 'files';

let opening = null;
// The database, opened once
function db() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('this browser keeps no files'));
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('the phone\'s file storage can\'t be opened'));
    });
    opening.catch(() => {
      opening = null;
    });
  }
  return opening;
}

// Runs one request on the store; resolves with its result
async function run(mode, fn) {
  const base = await db();
  return new Promise((resolve, reject) => {
    const tx = base.transaction(STORE, mode);
    const request = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error || new Error('the phone\'s storage for this app is full'));
    tx.onabort = () => reject(tx.error || new Error('the phone\'s storage for this app is full'));
  });
}

const AppFiles = {
  // Keeps a file (a File or Blob); resolves with {id, name, type, size}
  async put(file, name = file.name || 'file') {
    const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await run('readwrite', (store) => store.put({blob: file, name, type: file.type || '', size: file.size || 0}, id));
    return {id, name, type: file.type || '', size: file.size || 0};
  },

  // The file kept under an id: {blob, name, type, size}, or null
  async get(id) {
    try {
      return (await run('readonly', (store) => store.get(id))) || null;
    } catch (error) {
      return null;
    }
  },

  // Forgets a file
  async remove(id) {
    try {
      await run('readwrite', (store) => store.delete(id));
    } catch (error) {
      void 0;
    }
  },
};

module.exports = AppFiles;
