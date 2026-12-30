// Shared by the model ledger and operating statement. An estimated unit price
// never becomes a supplier receipt. Both queries use p for runs and r for receipts.
export const actualCost="COALESCE(r.micros,CASE WHEN p.provider='openai' THEN p.charge_cny_micros END)"
export const estimatedCost="CASE WHEN p.charge_basis='tokens' THEN r.micros WHEN p.provider='openai' AND p.charge_cny_micros IS NULL AND p.status='succeeded' THEN (SELECT a.estimate_micros FROM model_call_attempts a WHERE a.run_id=p.id ORDER BY attempt DESC LIMIT 1) END"
