// Register the BLOODBOY service worker so the site can run offline.
// The worker is only registered in secure contexts (HTTPS or localhost).
(function () {
  if (!('serviceWorker' in navigator)) return
  var secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'
  if (!secure) return
  window.addEventListener('load', function () {
    try {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function (err) {
        console.warn('BLOODBOY: service worker registration failed:', err)
      })
    } catch (err) {
      console.warn('BLOODBOY: service worker registration failed:', err)
    }
  })
})()

// Clear caches and service workers, then reload to pick up a fresh build.
window.bloodboyRefreshCache = async function () {
  try {
    if ('serviceWorker' in navigator) {
      var regs = await navigator.serviceWorker.getRegistrations()
      for (var i = 0; i < regs.length; i++) {
        try { await regs[i].unregister() } catch (e) {}
      }
    }
    if ('caches' in window) {
      var keys = await caches.keys()
      await Promise.all(keys.map(function (k) { return caches.delete(k) }))
    }
  } catch (e) {}
  location.reload()
}
