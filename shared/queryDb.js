// Local IndexedDB-backed query adapter for the standalone extension.

import { openDatabase, SQLDatabase, withTableLock } from "../client/table.js";

const db = new SQLDatabase();

function queryDb(sql, params = []) {
  return withTableLock(() => {
    // Workspace and other panels may have appended records since the last query.
    if (globalThis.location?.protocol === 'chrome-extension:') db.tables = {};
    return db.parseQuery(sql, params);
  });
}

export { queryDb };

// Import against the latest tables, never a panel's cached snapshot. The company
// and its new posting must commit together, including when storage is full.
export function saveImportedJob(job, profileId, isCurrent) {
  return withTableLock(() => saveJob(job, profileId, isCurrent));
}

async function saveJob({ companyName, jobTitle, text, link }, profileId, isCurrent) {
  if (!profileId || !isCurrent()) throw new Error("The active profile changed.");
  const connection = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = connection.transaction("store", "readwrite");
      const store = transaction.objectStore("store");
      const companiesRequest = store.get("companies");
      const postsRequest = store.get("posts");
      let companies, posts, post;
      transaction.onabort = () => reject(new Error("Unable to save this job."));
      transaction.oncomplete = () => {
        Object.assign(db.tables, { companies, posts });
        resolve({ ...post, companyName });
      };
      // IndexedDB dispatches requests within one transaction in queue order.
      postsRequest.onsuccess = () => {
        try {
          if (!isCurrent()) return transaction.abort();
          companies = JSON.parse(companiesRequest.result);
          posts = JSON.parse(postsRequest.result);
          let company = companies.records.find(row => row.user_id === profileId && row.companyName === companyName);
          if (!company) {
            company = db.appendRecord(companies, ["companyName", "user_id"], [companyName, profileId]);
            store.put(JSON.stringify(companies), "companies");
          }
          post = db.appendRecord(posts, ["jobTitle", "text", "link", "company_id", "user_id"],
            [jobTitle, text, link, company.id, profileId]);
          if (!company.id || company.user_id !== profileId || company.companyName !== companyName ||
              !post.id || post.company_id !== company.id || post.user_id !== profileId ||
              post.jobTitle !== jobTitle || post.text !== text || post.link !== link) return transaction.abort();
          store.put(JSON.stringify(posts), "posts").onsuccess = () => {
            if (!isCurrent()) transaction.abort();
          };
        } catch {
          transaction.abort();
        }
      };
    });
  } finally {
    connection.close();
  }
}
