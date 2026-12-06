let connection;
let blobStorage;

export function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('qiming-workspaces', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspaces', { keyPath: 'profileId' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭旧版工作台标签页后再试。'));
  }).catch(error => {
    connection = null;
    throw error;
  });
  return connection;
}

async function canStoreBlob() {
  const db = await database();
  return new Promise(resolve => {
    const transaction = db.transaction('workspaces', 'readwrite');
    transaction.oncomplete = () => resolve(true);
    transaction.onabort = () => resolve(false);
    const store = transaction.objectStore('workspaces');
    const probe = ['attachment-storage-probe'];
    store.put({ profileId: probe, blob: new Blob(['q']) });
    store.delete(probe);
  });
}

export async function attachmentData(blob) {
  if (typeof indexedDB === 'undefined') return { blob };
  blobStorage ??= canStoreBlob().catch(error => {
    blobStorage = null;
    throw error;
  });
  return (await blobStorage) ? { blob } : { bytes: await blob.arrayBuffer() };
}
