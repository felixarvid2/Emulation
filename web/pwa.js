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
