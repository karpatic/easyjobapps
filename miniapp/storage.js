// A separate database keeps local Mini App copies independent from Chrome.
export async function openStore() {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('FreeJobAppsMini', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('workspace')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return {
    load: () => new Promise((resolve, reject) => {
      const req = db.transaction('workspace').objectStore('workspace').get('state')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    }),
    save: value => new Promise((resolve, reject) => {
      const tx = db.transaction('workspace', 'readwrite')
      const store = tx.objectStore('workspace')
      const read = store.get('state')
      let stale = false
      read.onsuccess = () => {
        if ((read.result?.version || 0) !== value.version - 1) {
          stale = true
          tx.abort()
        } else store.put(value, 'state')
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(new Error(stale
        ? 'Another tab changed this workspace. Reload before making more edits.'
        : 'Could not save on this device. Check available storage and try again.'))
    }),
  }
}
