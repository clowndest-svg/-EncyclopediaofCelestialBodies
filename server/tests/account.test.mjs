import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccountService } from '../account-service.mjs';

const dir = await mkdtemp(join(tmpdir(), 'cosmic-account-test-'));
const download = 'cosmic-atlas-android.apk';
await writeFile(join(dir, download), '0123456789');
const app = createAccountService({ dataDir: dir, downloadDir: dir });
test.after(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const call = (method, path, token, payload, headers = {}) => app.inject({
  method, url: '/cosmic-api/v1' + path, payload,
  headers: token ? { ...headers, authorization: 'Bearer ' + token } : headers,
});
const password = '独立测试密码-only';

test('public web app redirects to a directory URL and serves only bundle assets', async () => {
  await writeFile(join(dir, 'cosmic_atlas_3_0.html'), '<!doctype html><title>Cosmic Atlas</title>');
  await writeFile(join(dir, 'encyclopedia-catalog.js'), 'window.catalog = [];');
  await mkdir(join(dir, 'models'));
  await writeFile(join(dir, 'models', 'earth.glb'), 'glTF');
  const web = createAccountService({ dataDir: dir, appDir: dir });
  try {
    const redirect = await web.inject('/cosmic/app?test=1');
    assert.equal(redirect.statusCode, 308);
    assert.equal(redirect.headers.location, '/cosmic/app/?test=1');
    assert.match((await web.inject(redirect.headers.location)).body, /Cosmic Atlas/);
    assert.match((await web.inject('/cosmic/app/encyclopedia-catalog.js')).body, /window.catalog/);
    const model = await web.inject('/cosmic/app/models/earth.glb');
    assert.equal(model.statusCode, 200);
    assert.equal(model.headers['content-type'], 'model/gltf-binary');
    assert.equal((await web.inject('/cosmic/app/models/earth.json')).statusCode, 404);
    assert.equal((await web.inject('/cosmic/app/models/absent.glb')).statusCode, 404);
  } finally {
    await web.close();
  }
});
const register = async (username) => {
  const result = await call('POST', '/register', null, { username, password });
  assert.equal(result.statusCode, 200, result.body);
  return result.json().token;
};

test('personal routes fail closed and native clients can preflight', async () => {
  assert.equal((await call('GET', '/profile')).statusCode, 401);
  assert.equal((await call('GET', '/saves', randomUUID())).statusCode, 401);
  const origin = 'https://cosmic.app';
  const allowed = await call('OPTIONS', '/saves', null, undefined, { origin });
  assert.equal(allowed.statusCode, 204);
  assert.equal(allowed.headers['access-control-allow-origin'], origin);
  const blocked = await call('GET', '/health', null, undefined, { origin: 'https://other.example' });
  assert.equal(blocked.statusCode, 403);
  assert.equal(blocked.headers['access-control-allow-origin'], undefined);
});

test('favorites, visits, achievements, saves, retries and logout are scoped to authenticated owners', async () => {
  const first = await register('test_first');
  const second = await register('test_second');
  const empty = { favorites: [], visited: [], achievements: [] };
  assert.deepEqual((await call('GET', '/profile', second)).json(), empty);
  assert.equal((await call('POST', '/register', null, { username: 'TEST_FIRST', password })).statusCode, 409);
  assert.equal((await call('POST', '/login', null, { username: 'test_first', password: password + '-' })).statusCode, 401);
  const updates = [
    call('PUT', '/favorites/earth', first, { saved: true, owner: second }),
    call('PUT', '/favorites/moon', first, { saved: true }),
    call('PUT', '/visits/earth', first),
    call('PUT', '/achievements/genesis', first),
  ];
  for (const result of await Promise.all(updates)) assert.equal(result.statusCode, 200, result.body);
  const profile = (await call('GET', '/profile', first)).json();
  assert.deepEqual(new Set(profile.favorites), new Set(['earth', 'moon']));
  assert.deepEqual(profile.visited, ['earth']);
  assert.deepEqual(profile.achievements, ['genesis']);
  assert.deepEqual((await call('GET', '/profile', second)).json(), empty);
  const data = { bodies: [{ name: '地球', kind: 'planet', mass: 1, radius: 1, pos: [0, 0, 0] }] };
  const id = randomUUID();
  const original = { id, name: '测试宇宙', data };
  const [created, retry] = await Promise.all([call('POST', '/saves', first, original), call('POST', '/saves', first, original)]);
  assert.equal(created.statusCode, 201, created.body);
  assert.equal(retry.statusCode, 201);
  assert.deepEqual(created.json(), retry.json());
  assert.equal((await call('POST', '/saves', first, { ...original, name: '冲突' })).statusCode, 409);
  assert.deepEqual((await call('GET', '/saves', second)).json(), { saves: [] });
  assert.equal((await call('GET', '/saves/' + id, second)).statusCode, 404);
  assert.equal((await call('DELETE', '/saves/' + id, second)).statusCode, 404);
  assert.equal((await call('POST', '/saves', second, { ...original, name: '另一个人' })).statusCode, 201);
  assert.equal((await call('GET', '/saves/' + id, first)).json().name, '测试宇宙');
  assert.equal((await call('GET', '/saves/' + id, second)).json().name, '另一个人');
  const login = await call('POST', '/login', null, { username: 'TEST_FIRST', password });
  assert.deepEqual(login.json().profile, profile);
  assert.equal(login.headers['cache-control'], 'no-store');
  assert.equal((await call('POST', '/logout', first)).statusCode, 200);
  assert.equal((await call('GET', '/profile', first)).statusCode, 401);
  const fresh = login.json().token;
  assert.equal((await call('DELETE', '/saves/' + id, fresh)).statusCode, 200);
  assert.equal((await call('DELETE', '/saves/' + id, fresh)).statusCode, 200);
  assert.equal((await call('POST', '/saves', fresh, original)).statusCode, 409);
  assert.deepEqual((await call('GET', '/saves', fresh)).json(), { saves: [] });
  assert.equal((await call('GET', '/saves/' + id, second)).json().name, '另一个人');
});

test('desktop guest IPC sends exactly one reply, after reading or committing the file', async () => {
  const handlers = new Map();
  const app = { commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true,
    getPath: () => dir, whenReady: () => new Promise(() => {}), on() {} };
  const ipcMain = { on: (name, callback) => handlers.set(name, callback), handle() {} };
  const require = createRequire(import.meta.url);
  const page = { mainFrame: { url: 'http://127.0.0.1:1234/' } };
  const ctx = vm.createContext({ require: name => name === 'electron' ? { app, ipcMain } : require(name), page, Buffer });
  const source = await readFile(new URL('../../desktop/main.cjs', import.meta.url), 'utf8');
  vm.runInContext(source + '\nserverUrl = page.mainFrame.url; mainWindow = { webContents: page };', ctx);
  await mkdir(join(dir, 'cosmic-data'));
  const key = 'cosmic-book-favorites';
  function invoke(action, ...args) {
    const replies = [];
    handlers.get('desktop:' + action + '-guest')({ sender: page, senderFrame: page.mainFrame,
      set returnValue(value) { replies.push(value); } }, key, ...args);
    assert.equal(replies.length, 1, 'sendSync receives the first reply, not the last assignment');
    return replies[0];
  }
  assert.equal(invoke('read'), null);
  assert.equal(invoke('write', '["earth"]'), true);
  assert.equal(invoke('read'), '["earth"]');
  assert.equal(invoke('write', JSON.stringify([...JSON.parse(invoke('read')), 'moon'])), true);
  assert.deepEqual(JSON.parse(invoke('read')), ['earth', 'moon']);
  const file = join(dir, 'cosmic-data', key + '.json');
  await rm(file);
  await mkdir(file); // A file-system failure is not a missing list.
  assert.equal(invoke('read'), false);
  assert.equal(invoke('write', '[]'), false);
});

test('download supports HEAD, byte ranges, and rejects unknown assets', async () => {
  const url = '/cosmic/download/' + download;
  const head = await app.inject({ method: 'HEAD', url });
  assert.equal(head.statusCode, 200);
  assert.equal(head.headers['content-length'], '10');
  const tail = await app.inject({ url, headers: { range: 'bytes=-3' } });
  assert.equal(tail.statusCode, 206);
  assert.equal(tail.headers['content-range'], 'bytes 7-9/10');
  assert.equal(tail.body, '789');
  assert.equal((await app.inject({ url, headers: { range: 'bytes=10-20' } })).statusCode, 416);
  assert.equal((await app.inject({ url: '/cosmic/download/package.json' })).statusCode, 404);
});
