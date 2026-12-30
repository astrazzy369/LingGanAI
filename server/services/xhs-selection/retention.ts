export function expiredRawCleanupSql(cutoff=Date.now()):string {
  if(!Number.isSafeInteger(cutoff)||cutoff<0)throw new Error('INVALID_RETENTION_CUTOFF')
  return `DELETE FROM xhs_raw_responses WHERE expires_at<=${cutoff}`
}
