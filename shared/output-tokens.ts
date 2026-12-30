// Request ceilings, not actual usage. The daily safety ledger reserves max_tokens before sending.
export const outputTokens={
 chat:12000,
 probe:5000,
 vision:20000,
 text:16000,
 geminiNote:81920,
 copyPolicyMax:40960,
 plan:(quantity:number)=>Math.min(100000,12000+quantity*8000),
} as const
