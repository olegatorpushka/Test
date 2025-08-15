const DB_NAME = 'NotebookDB';
const DB_VERSION = 1;

let openDbPromise = null;

function openDatabase() {
  if (openDbPromise) return openDbPromise;
  openDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;

      if (!db.objectStoreNames.contains('categories')) {
        const categories = db.createObjectStore('categories', { keyPath: 'id', autoIncrement: true });
        categories.createIndex('byName', 'name', { unique: false });
      }

      if (!db.objectStoreNames.contains('notes')) {
        const notes = db.createObjectStore('notes', { keyPath: 'id', autoIncrement: true });
        notes.createIndex('byCategory', 'categoryId', { unique: false });
        notes.createIndex('byUpdatedAt', 'updatedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains('attachments')) {
        const attachments = db.createObjectStore('attachments', { keyPath: 'id', autoIncrement: true });
        attachments.createIndex('byNote', 'noteId', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return openDbPromise;
}

async function getDb() {
  return openDatabase();
}

function toArrayFromRequest(request) {
  return new Promise((resolve, reject) => {
    const results = [];
    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor) {
        results.push(cursor.value);
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    request.onerror = () => reject(request.error);
  });
}

function runTransaction(storeNames, mode, runner) {
  return getDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    const stores = storeNames.reduce((acc, name) => {
      acc[name] = tx.objectStore(name);
      return acc;
    }, {});

    let resultPromise;
    try {
      resultPromise = Promise.resolve(runner(stores, tx));
    } catch (err) {
      reject(err);
      return;
    }

    tx.oncomplete = async () => {
      try {
        const result = await resultPromise;
        resolve(result);
      } catch (err) {
        reject(err);
      }
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  }));
}

export async function ensureDefaultCategoryExists() {
  const categories = await getAllCategories();
  if (categories.length === 0) {
    await createCategory('Общее');
  }
}

// Category operations
export function getAllCategories() {
  return runTransaction(['categories'], 'readonly', ({ categories }) => {
    return new Promise((resolve, reject) => {
      const request = categories.openCursor();
      toArrayFromRequest(request).then(resolve).catch(reject);
    });
  }).then((items) => items.sort((a, b) => (a.name || '').localeCompare(b.name || '')));
}

export function createCategory(name) {
  const now = Date.now();
  const category = { name, createdAt: now };
  return runTransaction(['categories'], 'readwrite', ({ categories }) => {
    return new Promise((resolve, reject) => {
      const req = categories.add(category);
      req.onsuccess = () => resolve({ ...category, id: req.result });
      req.onerror = () => reject(req.error);
    });
  });
}

export async function renameCategory(id, newName) {
  return runTransaction(['categories'], 'readwrite', ({ categories }) => {
    return new Promise((resolve, reject) => {
      const getReq = categories.get(Number(id));
      getReq.onsuccess = () => {
        const item = getReq.result;
        if (!item) { resolve(null); return; }
        item.name = newName;
        const putReq = categories.put(item);
        putReq.onsuccess = () => resolve(item);
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  });
}

export async function deleteCategory(id) {
  const categoryId = Number(id);
  return runTransaction(['categories', 'notes', 'attachments'], 'readwrite', ({ categories, notes, attachments }) => {
    return new Promise((resolve, reject) => {
      // Collect notes in this category
      const byCategoryIndex = notes.index('byCategory');
      const notesReq = byCategoryIndex.openCursor(IDBKeyRange.only(categoryId));
      const noteIds = [];

      notesReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          noteIds.push(cursor.primaryKey);
          cursor.continue();
        } else {
          if (noteIds.length === 0) {
            categories.delete(categoryId);
            resolve(true);
            return;
          }

          let scansRemaining = noteIds.length;
          let deletionsPending = 0;
          let failed = false;

          const maybeFinish = () => {
            if (!failed && scansRemaining === 0 && deletionsPending === 0) {
              noteIds.forEach((nid) => notes.delete(nid));
              categories.delete(categoryId);
              resolve(true);
            }
          };

          noteIds.forEach((nid) => {
            const idx = attachments.index('byNote');
            const attReq = idx.openCursor(IDBKeyRange.only(nid));
            attReq.onsuccess = (ev) => {
              const c = ev.target.result;
              if (c) {
                deletionsPending += 1;
                const delReq = attachments.delete(c.primaryKey);
                delReq.onsuccess = () => { deletionsPending -= 1; maybeFinish(); };
                delReq.onerror = () => { failed = true; reject(delReq.error); };
                c.continue();
              } else {
                scansRemaining -= 1;
                maybeFinish();
              }
            };
            attReq.onerror = () => { failed = true; reject(attReq.error); };
          });
        }
      };
      notesReq.onerror = () => reject(notesReq.error);
    });
  });
}

// Note operations
export function getNotesByCategory(categoryId) {
  const catId = Number(categoryId);
  return runTransaction(['notes'], 'readonly', ({ notes }) => {
    return new Promise((resolve, reject) => {
      const index = notes.index('byCategory');
      const request = index.openCursor(IDBKeyRange.only(catId));
      toArrayFromRequest(request).then((items) => {
        items.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
        resolve(items);
      }).catch(reject);
    });
  });
}

export function getNote(id) {
  return runTransaction(['notes'], 'readonly', ({ notes }) => {
    return new Promise((resolve, reject) => {
      const req = notes.get(Number(id));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  });
}

export function createNote({ categoryId, title, content }) {
  const now = Date.now();
  const note = { categoryId: Number(categoryId), title: title || 'Без названия', content: content || '', createdAt: now, updatedAt: now };
  return runTransaction(['notes'], 'readwrite', ({ notes }) => {
    return new Promise((resolve, reject) => {
      const req = notes.add(note);
      req.onsuccess = () => resolve({ ...note, id: req.result });
      req.onerror = () => reject(req.error);
    });
  });
}

export function updateNote({ id, title, content, categoryId }) {
  const noteId = Number(id);
  return runTransaction(['notes'], 'readwrite', ({ notes }) => {
    return new Promise((resolve, reject) => {
      const getReq = notes.get(noteId);
      getReq.onsuccess = () => {
        const item = getReq.result;
        if (!item) { resolve(null); return; }
        if (typeof title === 'string') item.title = title;
        if (typeof content === 'string') item.content = content;
        if (typeof categoryId !== 'undefined') item.categoryId = Number(categoryId);
        item.updatedAt = Date.now();
        const putReq = notes.put(item);
        putReq.onsuccess = () => resolve(item);
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  });
}

export function deleteNote(id) {
  const noteId = Number(id);
  return runTransaction(['notes', 'attachments'], 'readwrite', ({ notes, attachments }) => {
    return new Promise((resolve, reject) => {
      const idx = attachments.index('byNote');
      const req = idx.openCursor(IDBKeyRange.only(noteId));
      const toDelete = [];
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) { toDelete.push(cursor.primaryKey); cursor.continue(); }
        else {
          toDelete.forEach((pk) => attachments.delete(pk));
          notes.delete(noteId);
          resolve(true);
        }
      };
      req.onerror = () => reject(req.error);
    });
  });
}

// Attachment operations
export function getAttachmentsByNote(noteId) {
  const nid = Number(noteId);
  return runTransaction(['attachments'], 'readonly', ({ attachments }) => {
    return new Promise((resolve, reject) => {
      const idx = attachments.index('byNote');
      const req = idx.openCursor(IDBKeyRange.only(nid));
      toArrayFromRequest(req).then((items) => {
        const mapped = items.map((x) => ({ id: x.id, noteId: x.noteId, name: x.name, type: x.type, size: x.size, createdAt: x.createdAt }));
        resolve(mapped);
      }).catch(reject);
    });
  });
}

export function addAttachments(noteId, files) {
  const nid = Number(noteId);
  const now = Date.now();
  return runTransaction(['attachments'], 'readwrite', ({ attachments }) => {
    return Promise.all(Array.from(files).map((file) => new Promise((resolve, reject) => {
      const record = { noteId: nid, name: file.name, type: file.type, size: file.size, blob: file, createdAt: now };
      const req = attachments.add(record);
      req.onsuccess = () => resolve({ ...record, id: req.result });
      req.onerror = () => reject(req.error);
    })));
  });
}

export function deleteAttachment(id) {
  const attId = Number(id);
  return runTransaction(['attachments'], 'readwrite', ({ attachments }) => {
    return new Promise((resolve, reject) => {
      const req = attachments.delete(attId);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  });
}

export function getAttachmentBlob(id) {
  const attId = Number(id);
  return runTransaction(['attachments'], 'readonly', ({ attachments }) => {
    return new Promise((resolve, reject) => {
      const req = attachments.get(attId);
      req.onsuccess = () => resolve(req.result ? req.result.blob : null);
      req.onerror = () => reject(req.error);
    });
  });
}