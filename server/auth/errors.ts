export class AuthError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: number) { super(message) }
}
export const invalidCredentials = () => new AuthError(401, 'INVALID_CREDENTIALS', '登录信息不正确，请检查后重试')
export const invalidCode = () => new AuthError(400, 'INVALID_CODE', '验证码无效或已过期，请重新获取')
