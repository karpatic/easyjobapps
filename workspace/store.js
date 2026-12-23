// State is local to this installation. Serialise edits across tabs; commit a
// complete checkpoint (outbox + received cursor + log) in one IDB transaction.
let connection
const database = () => connection ??= new Promise((resolve, reject) => {
  const request = indexedDB.open('FreeJobAppsWorkspace', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('checkpoints')
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
let volatile
export async function load(scope) {
  if (scope.startsWith('telegram-')) return structuredClone(volatile)
  const db = await database()
  return new Promise((resolve, reject) => {
    const req = db.transaction('checkpoints').objectStore('checkpoints').get(scope)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
export async function save(scope, state) {
  if (scope.startsWith('telegram-')) {
    volatile = structuredClone(state)
    return
  }
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('checkpoints', 'readwrite')
    tx.objectStore('checkpoints').put(state, scope)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}
export function blank() {
  return { device: crypto.randomUUID(), profiles: [], active: null, auth: null, revision: 0 }
}
