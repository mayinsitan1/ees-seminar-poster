const route = new URL('./_local-pdf/', self.registration.scope);
const documents = new Map();
const lifetime = 10 * 60 * 1000;

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function validDocument(entry, ticket) {
  return entry && entry.ticket === ticket && /^[a-f0-9]{32}$/.test(ticket) &&
    entry.blob instanceof Blob && entry.blob.type === 'application/pdf' &&
    typeof entry.name === 'string';
}

function prune() {
  const now = Date.now();
  for (const [client, entry] of documents) {
    if (entry.expires <= now) documents.delete(client);
  }
}

self.addEventListener('message', event => {
  const clientId = event.source?.id;
  const data = event.data;
  if (!clientId || !data) return;
  prune();
  if (data.type === 'forget-local-pdf') {
    if (documents.get(clientId)?.ticket === data.ticket) documents.delete(clientId);
  } else if (data.type === 'register-local-pdf' && validDocument(data, data.ticket)) {
    documents.set(clientId, { ...data, expires: Date.now() + lifetime });
    event.ports[0]?.postMessage({ clientId });
  }
});

async function findPdf(clientId, ticket) {
  if (!clientId) return null;
  prune();
  const entry = documents.get(clientId);
  if (validDocument(entry, ticket)) return entry;

  // A sleeping worker can retrieve the PDF from the page that created it.
  const client = await self.clients.get(clientId);
  if (!client) return null;
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish(null), 1500);
    function finish(document) {
      clearTimeout(timer);
      channel.port1.close();
      resolve(document);
    }
    channel.port1.onmessage = event => finish(
      validDocument(event.data, ticket) ? event.data : null
    );
    try {
      client.postMessage({ type: 'read-local-pdf', ticket }, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value || '');
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end && start < size ? { start, end } : {};
}

async function servePdf(request, url, ticket) {
  const pdf = await findPdf(url.searchParams.get('client'), ticket);
  if (!pdf) {
    return new Response('请返回生成海报的原页面重新下载 PDF。', {
      status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const inline = url.searchParams.get('view') === '1';
  const name = encodeURIComponent(pdf.name).replace(/['()*]/g, char =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase());
  const headers = {
    'Content-Type': 'application/pdf',
    'Content-Disposition': (inline ? 'inline' : 'attachment') +
      '; filename="seminar-poster.pdf"; filename*=UTF-8\'\'' + name,
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
  };
  const range = byteRange(request.headers.get('Range'), pdf.blob.size);
  if (range && range.start === undefined) {
    return new Response(null, {
      status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + pdf.blob.size },
    });
  }
  let body = pdf.blob;
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${pdf.blob.size}`;
    body = body.slice(range.start, range.end + 1);
  }
  headers['Content-Length'] = String(body.size);
  return new Response(request.method === 'HEAD' ? null : body, {
    headers, status: range ? 206 : 200,
  });
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return;
  const url = new URL(event.request.url);
  if (url.origin !== route.origin || !url.pathname.startsWith(route.pathname)) return;
  const match = /^([a-f0-9]{32})\.pdf$/.exec(url.pathname.slice(route.pathname.length));
  if (match) event.respondWith(servePdf(event.request, url, match[1]));
});
