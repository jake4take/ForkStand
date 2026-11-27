// MAIN world: подменяет fetch и XHR страницы. Сам в сеть не ходит —
// отдаёт тело запроса в bridge.js (isolated world) → background → daemon → anvil.
(() => {
  if (window.__forkStandInstalled) return;
  window.__forkStandInstalled = true;

  const TAG = '__forkStand';
  let config = null; // { active, patterns }
  let markReady;
  const ready = new Promise((r) => (markReady = r));
  setTimeout(() => markReady(), 1500); // не держим запросы, если расширение не ответило

  const pending = new Map();
  let seq = 0;

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data[TAG] !== 'toMain') return;
    const msg = e.data;
    if (msg.type === 'config') {
      config = msg.config;
      markReady();
    } else if (msg.type === 'rpcResult') {
      const resolve = pending.get(msg.id);
      if (resolve) {
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });
  window.postMessage({ [TAG]: 'toBridge', type: 'hello' }, '*');

  const globToRe = (glob) =>
    new RegExp(`^${String(glob).trim().split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');

  function shouldIntercept(url) {
    if (!config || !config.active) return false;
    return config.patterns.some((p) => globToRe(p).test(url));
  }

  function forward(url, body) {
    return new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      window.postMessage({ [TAG]: 'toBridge', type: 'rpc', id, url, body }, '*');
    });
  }

  async function bodyToText(body) {
    if (body == null) return '';
    if (typeof body === 'string') return body;
    if (body instanceof Blob) return body.text();
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
    return String(body);
  }

  // ---- fetch ----
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    try {
      const req = input instanceof Request ? input : null;
      const url = new URL(req ? req.url : String(input), location.href).href;
      const method = String(init?.method ?? req?.method ?? 'GET').toUpperCase();
      if (method === 'POST') {
        if (!config) await ready;
        if (shouldIntercept(url)) {
          const body = init && 'body' in init ? await bodyToText(init.body) : req ? await req.clone().text() : '';
          const r = await forward(url, body);
          if (!r.passthrough) {
            return new Response(r.body, {
              status: r.status,
              statusText: r.status === 200 ? 'OK' : '',
              headers: { 'content-type': 'application/json' },
            });
          }
        }
      }
    } catch (e) {
      console.warn('[fork-stand] fetch intercept failed, falling back', e);
    }
    return origFetch.call(this, input, init);
  };

  // ---- XMLHttpRequest (ethers v5 / web3 и прочие старые клиенты) ----
  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  const origSend = XHR.send;
  XHR.open = function (method, url, ...rest) {
    try {
      this.__forkStand = { method: String(method).toUpperCase(), url: new URL(url, location.href).href };
    } catch {
      this.__forkStand = null;
    }
    return origOpen.call(this, method, url, ...rest);
  };
  XHR.send = function (body) {
    const info = this.__forkStand;
    if (!info || info.method !== 'POST' || !shouldIntercept(info.url)) return origSend.call(this, body);
    const xhr = this;
    bodyToText(body)
      .then((text) => forward(info.url, text))
      .then((r) => {
        if (r.passthrough) return origSend.call(xhr, body);
        const define = (k, v) => Object.defineProperty(xhr, k, { configurable: true, get: () => v });
        let response = r.body;
        if (xhr.responseType === 'json') {
          try {
            response = JSON.parse(r.body);
          } catch {}
        }
        define('readyState', 4);
        define('status', r.status);
        define('statusText', r.status === 200 ? 'OK' : '');
        define('responseText', r.body);
        define('response', response);
        define('responseURL', info.url);
        xhr.getResponseHeader = (name) => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null);
        xhr.getAllResponseHeaders = () => 'content-type: application/json\r\n';
        for (const type of ['readystatechange', 'load', 'loadend']) xhr.dispatchEvent(new Event(type));
      });
  };
})();
