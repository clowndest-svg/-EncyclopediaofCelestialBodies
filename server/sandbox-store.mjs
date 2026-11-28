import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeSandboxUniverse } from '../.work/sandbox-schema.mjs';

export function createSandboxStore(dataDir) {
  const dbPath = path.join(dataDir, 'sandbox-saves.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS sandbox_saves (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      preset TEXT NOT NULL DEFAULT 'custom',
      body_count INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const listStmt = db.prepare('SELECT id, name, preset, body_count, created_at FROM sandbox_saves ORDER BY created_at DESC, id DESC');
  const getStmt = db.prepare('SELECT id, name, preset, body_count, payload, created_at FROM sandbox_saves WHERE id = ?');
  const insStmt = db.prepare('INSERT INTO sandbox_saves (id, name, preset, body_count, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const delStmt = db.prepare('DELETE FROM sandbox_saves WHERE id = ?');
  const countStmt = db.prepare('SELECT COUNT(*) as c FROM sandbox_saves');

  return {
    list() {
      return listStmt.all();
    },
    get(id) {
      const row = getStmt.get(String(id || '').slice(0, 64));
      if (!row) return null;
      const { payload, ...summary } = row;
      return { ...summary, data: JSON.parse(payload) };
    },
    save({ name, preset = 'custom', data }) {
      const cleanName = String(name || '我的宇宙').trim().slice(0, 48) || '我的宇宙';
      const cleanPreset = String(preset || 'custom').trim().slice(0, 32);
      data = normalizeSandboxUniverse(data);
      const payload = JSON.stringify(data);
      if (Buffer.byteLength(payload, 'utf8') > 262144) {
        throw Object.assign(new Error('存档体积过大'), { statusCode: 400 });
      }
      const id = 'sb_' + crypto.randomUUID();
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        if (countStmt.get().c >= 60) {
          throw Object.assign(new Error('本机存档已满，请先删除部分旧存档。'), { statusCode: 409 });
        }
        insStmt.run(id, cleanName, cleanPreset, data.bodies.length, payload, now);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { id, name: cleanName, preset: cleanPreset, body_count: data.bodies.length, created_at: now };
    },
    remove(id) {
      const info = delStmt.run(String(id || '').slice(0, 64));
      return info.changes > 0;
    },
    close() {
      try { db.close(); } catch {}
    }
  };
}
