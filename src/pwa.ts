import { registerSW } from 'virtual:pwa-register'

export const updateServiceWorker = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.dispatchEvent(new Event('salsa-pwa-update'))
  },
  onOfflineReady() {
    window.dispatchEvent(new Event('salsa-pwa-offline-ready'))
  },
})

