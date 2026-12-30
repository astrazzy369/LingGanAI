import { defineStore } from 'pinia'

export const useInterfaceStore = defineStore('interface', {
  state: () => ({ navigating: false, routeError: false, failedRoute: '', notice: '' }),
  actions: { notify(message: string) { this.notice = message } },
})
