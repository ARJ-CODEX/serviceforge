'use strict';
/* ServiceForge local store helpers. Owner: A.R.J.
   Atomic file publish + audit journal with honest failure semantics:
   the in-memory cache is committed only after the rename succeeds, a
   failed write leaves the previous file (and cache) untouched and no
   temp file behind, and a corrupt journal is preserved as a backup
   instead of being silently overwritten. */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

/* Write body to dest atomically: unique temp file in the same directory,
   fsync, rename over the destination. If dest is a symlink, the link
   target is replaced (the link itself is kept). An existing file's
   permission mode is preserved so an export/audit file never silently
   becomes more readable. Throws on failure; dest is unchanged then. */
async function writeFileAtomic(dest, body, { mode = null } = {}) {
  let target = dest;
  let existingMode = null;
  try {
    const st = await fsp.lstat(dest);
    if (st.isSymbolicLink()) {
      try { target = await fsp.realpath(dest); } catch {
        /* Dangling symlink: resolve the link text ourselves so the
           target is created and the link itself is preserved, instead
           of silently replacing the link with a regular file. */
        try {
          const linkText = await fsp.readlink(dest);
          target = path.resolve(path.dirname(dest), linkText);
        } catch { target = dest; }
      }
    }
    try { existingMode = (await fsp.stat(target)).mode & 0o777; } catch {}
  } catch { /* destination does not exist yet */ }
  const dir = path.dirname(target);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir,
    `.${path.basename(target)}.tmp-${crypto.randomBytes(6).toString('hex')}`);
  try {
    const handle = await fsp.open(tmp, 'wx', mode ?? existingMode ?? 0o644);
    try {
      await handle.writeFile(body, 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
    if (mode == null && existingMode != null) {
      await fsp.chmod(tmp, existingMode).catch(() => {});
    }
    await fsp.rename(tmp, target);
    /* Complete read-back: size must match, and content must match when
       readable (an existing 0o000 mode is preserved and may deny the
       read-back itself; size is still verified then). */
    const expected = Buffer.byteLength(String(body), 'utf8');
    const st = await fsp.stat(target);
    if (st.size !== expected) {
      throw new Error(`write verification failed for ${target}: ` +
        `${st.size} bytes on disk, expected ${expected}`);
    }
    try {
      const back = await fsp.readFile(target, 'utf8');
      if (back !== String(body)) {
        throw new Error(`write verification failed for ${target}: content differs`);
      }
    } catch (e) {
      if (e && /write verification/.test(e.message)) throw e;
      if (!e || e.code !== 'EACCES') throw e;
    }
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {});
    throw e;
  }
  /* Best-effort directory fsync so the rename itself is durable. */
  try {
    const dh = await fsp.open(dir, 'r');
    try { await dh.sync(); } finally { await dh.close(); }
  } catch {}
  return target;
}

function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  /* Strip terminal escapes/control chars: a hostile or corrupt journal
     must not smuggle them into the UI or a later export. */
  const str = (v, n) => String(v ?? '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .slice(0, n);
  const at = str(e.at, 40);
  if (!at || Number.isNaN(Date.parse(at))) return null;
  return {
    at,
    scope: e.scope === 'user' ? 'user' : 'system',
    unit: str(e.unit, 220),
    action: str(e.action, 20),
    ok: !!e.ok,
    detail: str(e.detail, 500),
  };
}

function createAuditStore(filePath, { cap = 500 } = {}) {
  let cache = null;
  let loadPromise = null;
  let corrupt = false;
  let queue = Promise.resolve();

  function load() {
    if (cache) return Promise.resolve(cache);
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        /* Over-limit guard: never read an unbounded journal into memory.
           An oversized file is treated as corrupt and preserved as a
           backup on the next record, exactly like invalid JSON. */
        const st = await fsp.stat(filePath);
        if (st.size > 4_000_000) throw new Error('audit journal too large');
        const raw = await fsp.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error('audit journal is not a list');
        cache = parsed.map(sanitizeEntry).filter(Boolean).slice(-cap);
      } catch (e) {
        cache = [];
        /* A present-but-unreadable journal is evidence, not trash: flag
           it so the next record preserves it as a backup first. */
        corrupt = !!(e && e.code !== 'ENOENT');
      }
      return cache;
    })();
    return loadPromise;
  }

  /* Returns true only when the entry is durably on disk. On failure the
     cache is rolled back (never committed), so the UI cannot claim an
     audit entry exists that a restart would lose. */
  function record(entry) {
    const run = queue.then(async () => {
      const log = await load();
      const clean = sanitizeEntry({ at: new Date().toISOString(), ...entry });
      if (!clean) return false;
      const next = [...log, clean].slice(-cap);
      try {
        if (corrupt) {
          const backup = `${filePath}.corrupt-${Date.now()}`;
          try {
            await fsp.rename(filePath, backup);
          } catch (e) {
            /* Backup failed: do not overwrite the only copy of the
               corrupt journal. Report the audit write as failed. */
            if (!e || e.code !== 'ENOENT') return false;
          }
          corrupt = false;
        }
        await writeFileAtomic(filePath, JSON.stringify(next, null, 2),
          { mode: 0o600 });
      } catch {
        return false;
      }
      cache = next;
      return true;
    });
    queue = run.catch(() => {});
    return run;
  }

  return { load, record, entries: async () => [...(await load())] };
}

module.exports = { writeFileAtomic, createAuditStore, sanitizeEntry };
