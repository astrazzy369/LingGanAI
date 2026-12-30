import {moduleKey} from '../../../shared/navigation-performance'
import type {Router} from 'vue-router'
let pending=''
export function consumeTiming():Record<string,string>{
 if(!pending)return {}
 const sample=pending;pending=''
 return {'X-Studio-Navigation':sample}
}
export function measureNavigation(router:Router){
 const times=new WeakMap<object,number>()
 router.beforeEach(to=>{times.set(to,performance.now())})
 router.afterEach((to,from,failure)=>{
  const start=times.get(to),key=moduleKey(to.path)
  if(failure||!key||start===undefined||from.path===to.path||document.hidden)return
  const delay=Math.ceil(performance.now()-start)
  if(delay>0&&delay<=60000)pending=key+':'+delay
 })
}
