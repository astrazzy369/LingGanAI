export interface AuthContext { userId: string; role: 'user' | 'admin' }
export interface AuthAdapter {
  getCurrentUser(request: Request): Promise<AuthContext | null>
  requireUser(request: Request): Promise<AuthContext>
  requireAdmin(request: Request): Promise<AuthContext>
}
export class SelectionError extends Error { constructor(public code:string,public status:number,message:string){super(message)} }
export class StudioAuthAdapter implements AuthAdapter {
  constructor(private resolve:(request:Request)=>Promise<AuthContext|null>) {}
  getCurrentUser(request:Request){return this.resolve(request)}
  async requireUser(request:Request){const user=await this.getCurrentUser(request);if(!user)throw new SelectionError('UNAUTHENTICATED',401,'请先登录');return user}
  async requireAdmin(request:Request){const user=await this.requireUser(request);if(user.role!=='admin')throw new SelectionError('FORBIDDEN',403,'需要管理员权限');return user}
}
export class DevAuthAdapter extends StudioAuthAdapter {
  constructor(env:{APP_ENV:string;DEV_AUTH_ENABLED?:string}) {
    if(env.APP_ENV!=='local'||env.DEV_AUTH_ENABLED!=='true')throw new SelectionError('DEV_AUTH_DISABLED',503,'开发身份仅可在 local 启用')
    super(async request=>{
      if(!['127.0.0.1','localhost','[::1]'].includes(new URL(request.url).hostname))throw new SelectionError('LOCAL_ONLY',403,'独立测试仅允许本机访问')
      return {userId:'dev-user-001',role:'user'}
    })
  }
}
/** Dedicated local tooling identity. The token is never given to a browser user. */
export class LocalAdminAuthAdapter extends StudioAuthAdapter {
  constructor(env:{APP_ENV:string;DEV_AUTH_ENABLED?:string;XHS_TEST_ADMIN_TOKEN?:string}){
    const dev=new DevAuthAdapter(env)
    super(async request=>{
      const user=await dev.requireUser(request),expected=env.XHS_TEST_ADMIN_TOKEN??''
      const received=request.headers.get('Authorization')?.replace(/^Bearer /,'')??''
      if(expected.length<32||received.length!==expected.length)return user
      let difference=0;for(let i=0;i<expected.length;i++)difference|=expected.charCodeAt(i)^received.charCodeAt(i)
      return difference===0?{userId:'local-test-admin',role:'admin'}:user
    })
  }
}
