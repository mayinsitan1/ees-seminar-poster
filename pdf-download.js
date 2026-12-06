let serviceWorker;
try {
  if (window.isSecureContext) serviceWorker = navigator.serviceWorker;
} catch {
  // Some embedded browsers do not expose service workers to this page.
}
const workerURL = new URL('./pdf-download-worker.js', import.meta.url);
let controllerReady;
let available;

function workerController() {
  const controller = serviceWorker?.controller;
  return controller?.scriptURL === workerURL.href ? controller : null;
}

function waitForController() {
  if (workerController()) return Promise.resolve(workerController());
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(null), 2500);
    function finish(worker) {
      clearTimeout(timer);
      serviceWorker.removeEventListener('controllerchange', onChange);
      resolve(worker);
    }
    function onChange() {
      const worker = workerController();
      if (worker) finish(worker);
    }
    serviceWorker.addEventListener('controllerchange', onChange);
    // Check once more in case it took control just before we attached the listener.
    onChange();
  });
}

export function prepareMobileDownloads() {
  if (!serviceWorker || controllerReady) return;
  serviceWorker.addEventListener('message', event => {
    if (event.source?.scriptURL !== workerURL.href || event.data?.type !== 'read-local-pdf') return;
    const match = available && event.data.ticket === available.ticket;
    event.ports[0]?.postMessage(match ? available : null);
  });
  controllerReady = Promise.resolve()
    .then(() => serviceWorker.register(workerURL.href))
    .then(waitForController)
    .catch(() => null);
}

function registerPdf(worker, entry) {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => complete(null), 900);
    function complete(clientId) {
      clearTimeout(timer);
      channel.port1.close();
      resolve(clientId);
    }
    channel.port1.onmessage = event => complete(event.data?.clientId || null);
    try {
      worker.postMessage({ type: 'register-local-pdf', ...entry }, [channel.port2]);
    } catch {
      complete(null);
    }
  });
}

export async function createMobilePdfLinks(blob, name) {
  if (!controllerReady || !window.crypto?.getRandomValues) return null;
  const worker = workerController() || await new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 2800);
    controllerReady.then(value => {
      clearTimeout(timer);
      resolve(value);
    });
  });
  if (!worker) return null;
  const ticket = Array.from(crypto.getRandomValues(new Uint8Array(16)), value =>
    value.toString(16).padStart(2, '0')).join('');
  const entry = { blob, name, ticket };
  available = entry;
  const clientId = await registerPdf(worker, entry);
  if (!clientId) {
    if (available === entry) available = undefined;
    return null;
  }
  const download = new URL('./_local-pdf/' + ticket + '.pdf', workerURL);
  download.searchParams.set('client', clientId);
  const inline = new URL(download);
  inline.searchParams.set('view', '1');
  return {
    download: download.href,
    inline: inline.href,
    dispose() {
      if (available === entry) available = undefined;
      workerController()?.postMessage({ type: 'forget-local-pdf', ticket });
    },
  };
}
