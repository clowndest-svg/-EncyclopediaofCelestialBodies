import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { normalizeSandboxUniverse } from '../.work/sandbox-schema.mjs';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest('hex');
const sessionLifetime = 12 * 60 * 60 * 1000;
const usernamePattern = /^[a-z0-9_]{3,24}$/;
const saveIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const achievementIds = new Set(['cradle', 'tde', 'roche', 'gw', 'kilonova', 'chandra', 'genesis', 'grab', 'wormhole', 'impact']);
const markLimits = { favorites: 500, visits: 300, achievements: achievementIds.size };
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const saveColumns = 'id, name, preset, body_count, created_at';

export function openAccountStore(dataDir) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dataDir, 'accounts.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    db.exec(readFileSync(new URL('./sql/001-accounts.sql', import.meta.url), 'utf8'));
  } catch (error) {
    db.close();
    throw error;
  }

  const statements = {
    account: db.prepare('SELECT * FROM accounts WHERE username = ?'),
    register: db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING'),
    authenticate: db.prepare('SELECT owner_id AS id FROM account_sessions WHERE token_hash = ? AND expires_at > ?'),
    expire: db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?'),
    session: db.prepare('INSERT INTO account_sessions VALUES (?, ?, ?)'),
    revoke: db.prepare('DELETE FROM account_sessions WHERE token_hash = ?'),
    pruneSessions: db.prepare('DELETE FROM account_sessions WHERE owner_id = ? AND token_hash IN (SELECT token_hash FROM account_sessions WHERE owner_id = ? ORDER BY expires_at DESC, rowid DESC LIMIT -1 OFFSET 12)'),
    marks: db.prepare('SELECT item_id FROM account_marks WHERE owner_id = ? AND kind = ? ORDER BY seq'),
    mark: db.prepare('INSERT INTO account_marks(owner_id, kind, item_id) VALUES (?, ?, ?) ON CONFLICT(owner_id, kind, item_id) DO NOTHING'),
    markCount: db.prepare('SELECT count(*) AS count FROM account_marks WHERE owner_id = ? AND kind = ?'),
    hasMark: db.prepare('SELECT 1 FROM account_marks WHERE owner_id = ? AND kind = ? AND item_id = ?'),
    unmark: db.prepare('DELETE FROM account_marks WHERE owner_id = ? AND kind = ? AND item_id = ?'),
    trimMarks: db.prepare('DELETE FROM account_marks WHERE owner_id = ? AND kind = ? AND seq IN (SELECT seq FROM account_marks WHERE owner_id = ? AND kind = ? ORDER BY seq DESC LIMIT -1 OFFSET ?)'),
    saves: db.prepare('SELECT ' + saveColumns + ' FROM account_saves WHERE owner_id = ? AND payload IS NOT NULL ORDER BY created_at DESC, id DESC'),
    save: db.prepare('SELECT ' + saveColumns + ', payload, request_hash FROM account_saves WHERE owner_id = ? AND id = ?'),
    insertSave: db.prepare('INSERT INTO account_saves VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    removeSave: db.prepare('UPDATE account_saves SET payload = NULL WHERE owner_id = ? AND id = ? AND payload IS NOT NULL'),
    saveCount: db.prepare('SELECT count(*) AS count FROM account_saves WHERE owner_id = ? AND payload IS NOT NULL'),
  };
  function atomic(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function profile(owner) {
    return Object.fromEntries(Object.entries({ favorites: 'favorites', visited: 'visits', achievements: 'achievements' }).map(([key, kind]) =>
      [key, statements.marks.all(owner, kind).map(row => row.item_id)]));
  }
  let deriving = 0;
  async function signIn(isRegistration, username, password) {
    if (!usernamePattern.test(username) || typeof password !== 'string' ||
        [...password].length < 10 || Buffer.byteLength(password) > 256) {
      throw fail(400, '账号需为 3–24 位字母、数字或下划线，密码至少 10 个字符且不超过 256 字节。');
    }
    if (deriving >= 4) throw fail(429, '登录请求繁忙，请稍后重试。');
    const existing = isRegistration ? null : statements.account.get(username);
    const salt = existing?.password_salt ?? randomBytes(16).toString('hex');
    deriving++;
    let key;
    try {
      key = await derive(password, salt, 64, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
    } finally {
      deriving--;
    }
    if (!isRegistration && (!existing || !timingSafeEqual(key, Buffer.from(existing.password_hash, 'hex')))) {
      throw fail(401, '账号或密码错误。');
    }
    const owner = existing?.id ?? randomUUID();
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    return atomic(() => {
      if (isRegistration && !statements.register.run(owner, username, salt, key.toString('hex'), new Date(now).toISOString()).changes) {
        throw fail(409, '这个账号名已被使用。');
      }
      statements.expire.run(now);
      statements.session.run(hash(token), owner, now + sessionLifetime);
      statements.pruneSessions.run(owner, owner);
      return { username, token, profile: profile(owner) };
    });
  }
  return {
    signIn,
    authenticate(token) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      return statements.authenticate.get(hash(token), Date.now())?.id ?? null;
    },
    signOut(token) { statements.revoke.run(hash(token)); },
    profile,
    setMark(owner, kind, id, saved = true) {
      if (kind === 'achievements' && !achievementIds.has(id)) throw fail(400, '无效的成就。');
      atomic(() => {
        if (!saved) {
          statements.unmark.run(owner, kind, id);
          return;
        }
        if (statements.hasMark.get(owner, kind, id)) return;
        if (kind === 'favorites' && statements.markCount.get(owner, kind).count >= markLimits.favorites) {
          throw fail(409, '收藏已满，请先移除部分收藏。');
        }
        statements.mark.run(owner, kind, id);
        if (kind === 'visits') statements.trimMarks.run(owner, kind, owner, kind, markLimits.visits);
      });
      return { ok: true };
    },
    listSaves(owner) { return statements.saves.all(owner); },
    getSave(owner, id) {
      const row = statements.save.get(owner, id);
      if (!row?.payload) throw fail(404, '未找到该沙盘存档。');
      const { payload, request_hash, ...summary } = row;
      return { ...summary, data: JSON.parse(payload) };
    },
    save(owner, body) {
      const { id, data: raw, name: rawName, preset: rawPreset } = body ?? {};
      if (typeof id !== 'string' || !saveIdPattern.test(id)) throw fail(400, '存档请求编号无效。');
      const name = typeof rawName === 'string' ? [...rawName.trim()].slice(0, 48).join('') || '我的宇宙' : '我的宇宙';
      const preset = typeof rawPreset === 'string' ? rawPreset.slice(0, 32) : 'custom';
      const data = normalizeSandboxUniverse(raw);
      const payload = JSON.stringify(data);
      if (Buffer.byteLength(payload) > 262144) throw fail(400, '存档体积过大。');
      const requestHash = hash(JSON.stringify([name, preset, payload]));
      return atomic(() => {
        const existing = statements.save.get(owner, id);
        if (existing) {
          if (!existing.payload) throw fail(409, '该存档已删除，请重新发起保存。');
          if (existing.request_hash !== requestHash) throw fail(409, '这次保存的编号已用于另一份内容。');
          const { payload: storedPayload, request_hash, ...summary } = existing;
          return summary;
        }
        if (statements.saveCount.get(owner).count >= 40) throw fail(409, '云端存档已满，请先删除部分旧存档。');
        const body_count = data.bodies.length;
        const created_at = new Date().toISOString();
        statements.insertSave.run(owner, id, name, preset, body_count, payload, requestHash, created_at);
        return { id, name, preset, body_count, created_at };
      });
    },
    removeSave(owner, id) {
      if (!statements.removeSave.run(owner, id).changes && !statements.save.get(owner, id)) throw fail(404, '未找到该沙盘存档。');
      return { ok: true };
    },
    close() { db.close(); },
  };
}
