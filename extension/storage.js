const DATABASE = 'contact-research';
const STORE = 'workbook';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function access(mode, operation) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode, { durability: 'strict' });
      const request = operation(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Could not save local progress.'));
    });
  } finally {
    db.close();
  }
}

export const loadJob = () => access('readonly', store => store.get('job'));
export const loadBytes = () => access('readonly', store => store.get('original'));
export const saveJob = job => access('readwrite', store => store.put(job, 'job'));

export function replaceWorkbook(job, bytes) {
  return access('readwrite', store => {
    store.put(bytes, 'original');
    return store.put(job, 'job');
  });
}
