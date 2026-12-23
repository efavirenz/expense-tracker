if ('serviceWorker' in navigator) {
  const notifyUpdateAvailable = () => {
    if (typeof showToast === 'function') {
      showToast('New version available — close and reopen the app to update', false, 10000);
    }
  };

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js')
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          notifyUpdateAvailable();
        }
        if (navigator.onLine !== false) {
          reg.update().catch((err) => console.error('SW update check error:', err));
        }
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (newWorker) {
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                notifyUpdateAvailable();
              }
            });
          }
        });
      })
      .catch((err) => console.error('SW registration failed:', err));
  });
}
