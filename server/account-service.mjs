import Fastify from 'fastify';
import { createReadStream, readFileSync, realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openAccountStore } from './accounts.mjs';

const prefix = '/cosmic-api/v1';
const publicOrigin = 'https://scientificexploration.art';
const itemIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,179}$/;
const assetNames = {
  'cosmic-atlas-windows-x64.exe': ['application/octet-stream', 'cosmic-atlas-windows-x64.exe'],
  'cosmic-atlas-android.apk': ['application/vnd.android.package-archive', 'cosmic-atlas-android.apk'],
};
const allowedOrigin = origin => origin === publicOrigin || origin === 'https://cosmic.app' ||
  /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(origin);
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

function limiter(maxKeys) {
  const buckets = new Map();
  return (key, ceiling, windowMs) => {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.until <= now) {
      if (buckets.size >= maxKeys) {
        for (const [id, entry] of buckets) if (entry.until <= now) buckets.delete(id);
        if (buckets.size >= maxKeys && !buckets.has(key)) throw fail(429, '请求过多，请稍后重试。');
      }
      bucket = { count: 0, until: now + windowMs };
      buckets.set(key, bucket);
    }
    if (++bucket.count > ceiling) throw fail(429, '请求过多，请稍后重试。');
  };
}

export function createAccountService({
  dataDir, downloadDir, appDir, proxyNetwork = false,
  catalogDir = new URL('./data/', import.meta.url)
}) {
  const ids = new Set();
  for (const file of ['catalog-real.json', 'catalog-curated.json', 'catalog-imagined.json']) {
    for (const item of JSON.parse(readFileSync(new URL(file, catalogDir), 'utf8'))) ids.add(item.id);
  }
  const store = openAccountStore(dataDir);
  const app = Fastify({ bodyLimit: 524288, trustProxy: proxyNetwork });
  const throttle = limiter(32000);
  app.addHook('onClose', () => store.close());
  app.setErrorHandler((error, request, reply) => {
    const status = Number(error.statusCode) || 500;
    if (status >= 500) console.error(request.method, request.routeOptions.url, error);
    reply.code(status).send({ error: status >= 500 ? '服务暂时不可用。' : error.message });
  });

  app.register(async api => {
    api.addHook('onRequest', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Vary', 'Origin');
      const origin = req.headers.origin;
      if (!origin) return;
      if (!allowedOrigin(origin)) throw fail(403, '此页面来源未获授权。');
      reply.header('Access-Control-Allow-Origin', origin);
    });
    api.options('/*', async (_req, reply) => reply
      .header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      .header('Access-Control-Max-Age', '600').code(204).send());

    for (const action of ['register', 'login']) {
      api.post('/' + action, { bodyLimit: 2048 }, async req => {
        const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
        const registering = action === 'register';
        throttle(action + ':ip:' + req.ip, registering ? 6 : 20, 600000);
        if (registering) throttle('register:global', 100, 3600000);
        else if (/^[a-z0-9_]{3,24}$/.test(username)) throttle('login:account:' + username, 20, 600000);
        return store.signIn(registering, username, req.body?.password);
      });
    }

    api.register(async personal => {
      personal.decorateRequest('owner', null);
      personal.decorateRequest('sessionToken', null);
      personal.addHook('onRequest', async req => {
        const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
        const owner = store.authenticate(token);
        if (!owner) throw fail(401, '请重新登录。');
        req.owner = owner;
        req.sessionToken = token;
        throttle('private:' + owner, 1200, 600000);
      });
      personal.post('/logout', async req => { store.signOut(req.sessionToken); return { ok: true }; });
      personal.get('/profile', async req => store.profile(req.owner));
      for (const kind of ['favorites', 'visits', 'achievements']) {
        personal.put('/' + kind + '/:id', { bodyLimit: 1024 }, async req => {
          const { id } = req.params;
          if (!itemIdPattern.test(id) || (kind !== 'achievements' && !ids.has(id))) throw fail(400, '无效的天体编号。');
          if (kind === 'favorites' && typeof req.body?.saved !== 'boolean') throw fail(400, '收藏状态无效。');
          return store.setMark(req.owner, kind, id, kind === 'favorites' ? req.body.saved : true);
        });
      }
      personal.get('/saves', async req => ({ saves: store.listSaves(req.owner) }));
      personal.get('/saves/:id', async req => store.getSave(req.owner, req.params.id));
      personal.post('/saves', async (req, reply) => {
        throttle('save:' + req.owner, 45, 600000);
        return reply.code(201).send(store.save(req.owner, req.body));
      });
      personal.delete('/saves/:id', async req => store.removeSave(req.owner, req.params.id));
    });
    api.get('/health', async () => ({ ok: true }));
  }, { prefix });

  // 万象寰宇 Web 版（单文件产物 + 百科目录 + glb 模型）
  // 仅当 COSMIC_APP_DIR 指向一个真实目录时启用，未设置时行为与之前完全一致。
  if (appDir) {
    const sendFile = async (reply, absPath, type, cache) => {
      const info = await stat(absPath).catch(() => null);
      if (!info || !info.isFile()) throw fail(404, '文件不存在');
      const etag = '"' + info.size.toString(16) + '-' + Math.trunc(info.mtimeMs).toString(16) + '"';
      reply.type(type).header('Cache-Control', cache)
        .header('X-Content-Type-Options', 'nosniff').header('ETag', etag);
      return reply.send(createReadStream(absPath));
    };
    const appHtml = join(appDir, 'cosmic_atlas_3_0.html');
    const serveHtml = async (_req, reply) => sendFile(reply, appHtml, 'text/html; charset=utf-8', 'no-cache');
    app.get('/cosmic/app', (req, reply) => {
      const queryIndex = req.url.indexOf('?');
      return reply.redirect('/cosmic/app/' + (queryIndex < 0 ? '' : req.url.slice(queryIndex)), 308);
    });
    app.get('/cosmic/app/', serveHtml);
    app.get('/cosmic/app/encyclopedia-catalog.js', async (_req, reply) =>
      sendFile(reply, join(appDir, 'encyclopedia-catalog.js'), 'application/javascript; charset=utf-8', 'public, max-age=3600'));
    app.get('/cosmic/app/models/:name', async (req, reply) => {
      const name = String(req.params.name || '');
      if (!/^[a-z0-9_-]+\.glb$/i.test(name)) throw fail(404, '模型不存在');
      return sendFile(reply, join(appDir, 'models', name), 'model/gltf-binary', 'public, max-age=3600');
    });
  }

  if (downloadDir) {
    app.get('/cosmic/', async (_req, reply) => reply
      .header('Cache-Control', 'no-cache').header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
      .type('text/html; charset=utf-8').send(createReadStream(join(downloadDir, 'index.html'))));
    app.get('/cosmic/download/:name', async (req, reply) => {
      const asset = Object.hasOwn(assetNames, req.params.name) && assetNames[req.params.name];
      if (!asset) throw fail(404, '没有这个下载文件。');
      const [mime, filename] = asset;
      const file = join(downloadDir, filename);
      const info = await stat(file);
      const etag = '"' + info.size.toString(16) + '-' + Math.trunc(info.mtimeMs).toString(16) + '"';
      const lastModified = info.mtime.toUTCString();
      reply.type(mime).header('Content-Disposition', 'attachment; filename="' + filename + '"')
        .header('X-Content-Type-Options', 'nosniff').header('Accept-Ranges', 'bytes')
        .header('Cache-Control', 'public, max-age=300, no-transform').header('ETag', etag)
        .header('Last-Modified', lastModified);
      if (!req.headers.range && (req.headers['if-none-match'] === etag ||
          (!req.headers['if-none-match'] && req.headers['if-modified-since'] === lastModified))) {
        return reply.code(304).send();
      }
      let start = 0;
      let end = info.size - 1;
      const range = req.headers.range;
      const ifRange = req.headers['if-range'];
      if (range && (!ifRange || ifRange === etag || ifRange === lastModified)) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match && (match[1] || match[2])) {
          start = match[1] ? Number(match[1]) : Math.max(info.size - Number(match[2]), 0);
          end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end;
        } else start = info.size;
        if (!Number.isSafeInteger(start) || start >= info.size || end < start) {
          return reply.header('Content-Range', 'bytes */' + info.size).code(416).send();
        }
        reply.header('Content-Range', 'bytes ' + start + '-' + end + '/' + info.size).code(206);
      }
      reply.header('Content-Length', end - start + 1);
      if (req.method === 'HEAD') {
        reply.hijack();
        reply.raw.writeHead(reply.statusCode, reply.getHeaders());
        reply.raw.end();
        return;
      }
      return reply.send(createReadStream(file, { start, end }));
    });
  }
  return app;
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const app = createAccountService({
    dataDir: process.env.COSMIC_ACCOUNT_DATA ?? './server/data',
    downloadDir: process.env.COSMIC_DOWNLOAD_DIR,
    appDir: process.env.COSMIC_APP_DIR,
    proxyNetwork: process.env.COSMIC_PROXY_NETWORK || false,
  });
  await app.listen({ host: process.env.COSMIC_ACCOUNT_HOST ?? '127.0.0.1', port: Number(process.env.COSMIC_ACCOUNT_PORT ?? 8091) });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
