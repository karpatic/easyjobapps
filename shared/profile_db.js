import { queryDb } from './queryDb.js'

const PROFILE_SCOPED_TABLES = [
  'userinfo',
  'companies',
  'posts',
  'junk',
  'sitemaps',
  'extracts',
]

async function deleteProfileRecords(profileId) {
  if (!profileId) return
  for (const table of PROFILE_SCOPED_TABLES) {
    try {
      await queryDb(`DELETE FROM ${table} WHERE user_id = ?`, [profileId])
    } catch (error) {
      if (!/does not exist/i.test(error?.message || '')) throw error
    }
  }
}

export {
  PROFILE_SCOPED_TABLES,
  deleteProfileRecords,
}
