// A tab's expected account is a consistency check only. Authorization stays on the server.
interface AccountState {
  user: { id: string } | null
  identityEpoch: number
  privacyBlocked: boolean
}

export function createRequestScope(state: AccountState, invalidate: () => void) {
  return () => {
    const epoch = state.identityEpoch
    const owner = state.user?.id
    const headers: Record<string, string> = {}
    if (owner) headers['X-Studio-Account'] = owner
    function check(code?: string) {
      if (!state.privacyBlocked && epoch === state.identityEpoch && owner === state.user?.id) {
        if (code !== 'ACCOUNT_CHANGED') return
        invalidate()
      }
      throw new Error('账户已变化，请重新打开工作台')
    }
    check()
    return { headers, check }
  }
}

let capture: ReturnType<typeof createRequestScope> | undefined
export function installRequestScope(state: AccountState, invalidate: () => void) {
  capture = createRequestScope(state, invalidate)
}
export function accountRequest() {
  return capture?.()
}
