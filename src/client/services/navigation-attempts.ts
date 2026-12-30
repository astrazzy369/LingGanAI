import {shallowRef,type ShallowRef} from 'vue'
import type {Router} from 'vue-router'
const attempts=new WeakMap<Router,ShallowRef<number>>()
export function navigationAttempts(router:Router){
 let value=attempts.get(router)
 if(!value){value=shallowRef(0);attempts.set(router,value)}
 return value
}
// Install before asynchronous authentication guards. A confirmed-route watcher
// alone cannot see a newer user navigation still awaiting auth.refresh().
export function installNavigationTracking(router:Router){
 const value=navigationAttempts(router)
 return router.beforeEach(()=>{value.value++})
}
