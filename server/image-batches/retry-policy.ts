// Provider failures can be retried manually only when there is no contrary
// accounting or delivery evidence. Evaluate once for display and again at CAS.
export const imageRetryUnderReview=`(p.capability IN ('image_edit','image_generation') AND (
 (p.error_code IS 'IMAGE_PROVIDER_UNAVAILABLE_FREE')
 OR (p.error_code IS 'IMAGE_PROVIDER_FAILED' AND (
  p.status IS NOT 'failed' OR p.result_json IS NOT NULL OR p.output_count>0 OR p.charge_cny_micros>0
  OR (p.billing_request IS NOT NULL AND (p.billing_request IS NOT p.provider_request_id
    OR p.charge_cny_micros IS NOT 0 OR p.charge_basis IS NOT 'receipt'))
  OR EXISTS(SELECT 1 FROM model_holds h WHERE h.run_id=p.id AND (h.paid>0 OR h.state!='released'))
  OR EXISTS(SELECT 1 FROM model_receipts r WHERE r.run_id=p.id AND (r.micros>0 OR r.state NOT IN ('record','exempt')))
  OR EXISTS(SELECT 1 FROM model_call_attempts a WHERE a.run_id=p.id AND a.returned_images>0)
 ))))`
