// D1 may queue a statement after JS captured its bind values. Keep that value as
// a lower bound (also useful for deterministic clocks), and check DB execution time.
export const databaseNowMs="(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))"
export function withDatabaseTime(sql:string){return sql.replace(/\b(expires_at|deadline_at)(\s*)(<=|>=|<|>)(\s*)\?/g,(_match,column,space,operator)=>`${column}${space}${operator}MAX(?,${databaseNowMs})`)}
