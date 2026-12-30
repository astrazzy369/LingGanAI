import { defineStore } from 'pinia'
import { ref } from 'vue'
export const useSelectionStore=defineStore('xhs-selection',()=>{
  const message=ref(''),error=ref(false)
  let timer:ReturnType<typeof setTimeout>|undefined
  function notify(text:string,isError=false){clearTimeout(timer);message.value=text;error.value=isError;timer=setTimeout(()=>message.value='',4500)}
  return {message,error,notify}
})
