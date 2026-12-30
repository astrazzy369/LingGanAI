export interface RedFoxRankingResponse { code: number; msg?: string; data: Record<string, unknown>[] }
export interface RedFoxCommentSubmitResponse { code: number; data: { taskId: string; visibleAfterTime: string; status: string } }
export interface RedFoxCommentResultResponse { code: number; data: { taskId:string; commentList: Record<string, unknown>[]; status: string; dataNum: number; received: number } }
export interface RedFoxClient {
  getDailyRanking(input: { rankDate: string; category: string }): Promise<RedFoxRankingResponse>
  submitComments(input: { opusId: string; dataNum: number }): Promise<RedFoxCommentSubmitResponse>
  getCommentResult(input: { taskId: string }): Promise<RedFoxCommentResultResponse>
}
