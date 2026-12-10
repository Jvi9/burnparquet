// Installable app (PWA): service worker for offline use, install button, update notice.
import { toast } from '../ui/toast.js'

export function setupPwa() {
  const installBtn = document.getElementById('installApp')
  const offlineLink = document.getElementById('offlineCopy')
  const served = location.protocol === 'http:' || location.protocol === 'https:'

  // The single-file copy is only offered by the website; a local copy already is one.
  offlineLink.hidden = !served

  // No service worker in development, so edits show up on reload.
  if (served && !__DEV__ && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const next = reg.installing
        next?.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller) {
            toast('A new version of BurnParquet is ready', { action: 'Reload', onAction: () => next.postMessage('skipWaiting'), timeout: 0 })
          }
        })
      })
    }).catch(() => { /* no offline support, app still works */ })
    // Reload only when an update replaced a running version, not on the very first install.
    const hadController = !!navigator.serviceWorker.controller
    let reloading = false
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading || !hadController) return
      reloading = true
      location.reload()
    })
  }

  let deferred = null
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault()
    deferred = e
    installBtn.hidden = false
  })
  installBtn.onclick = async () => {
    if (!deferred) return
    deferred.prompt()
    await deferred.userChoice
    deferred = null
    installBtn.hidden = true
  }
  window.addEventListener('appinstalled', () => {
    installBtn.hidden = true
    toast('Installed. You can now open .parquet files with BurnParquet from your file manager.')
  })
}
