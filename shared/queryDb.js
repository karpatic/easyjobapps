// Local IndexedDB-backed query adapter for the standalone extension.

import { SQLDatabase } from "../client/table.js";

const db = new SQLDatabase();

function queryDb(sql, params = []) { 
  // console.log('~~~~~~', sql, params);
  return db.parseQuery(sql, params);
}

export { queryDb };
