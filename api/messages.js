// api/messages.js
// 本部⇔スタッフ/キャストのメッセージ。Supabase の messages テーブルに保存する(service_role で読み書き)。
//   GET  /api/messages?thread=staff_1           → { messages }
//   GET  /api/messages?threads=a,b,c            → { threads: { a: [...], ... } }
//   GET  /api/messages?unread=office            → { counts: { threadId: 件数 } }
//   POST /api/messages  { thread, from, text, sender }          → { message }
//   POST /api/messages  { thread, action: "read", viewpoint }   → { ok }
//   POST /api/messages?action=migrate           → 旧データ(Upstash)の過去メッセージをSupabaseへ移行(何度実行しても安全)
// SUPABASE_SERVICE_ROLE_KEY が未設定の間は、従来どおり Upstash に保存する。
const SB_URL = process.env.SUPABASE_URL || "https://bikxmzoyhtfttixfvqcx.supabase.co";
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const REST_URL = process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const THREAD_RE = /^(staff|cast)_[A-Za-z0-9_]+$/;

// 旧形式(JWT)のキーは Authorization にも付ける。新形式(sb_secret_...)は apikey のみ。
const sbHeaders = { apikey: SB_KEY, ...(String(SB_KEY).startsWith("eyJ") ? { Authorization: `Bearer ${SB_KEY}` } : {}), "Content-Type": "application/json" };
async function sb(path, opts = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { ...opts, headers: { ...sbHeaders, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`supabase-${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const toMsg = (r) => ({ id: r.id, from: r.from_kind, text: r.body, ts: r.created_at, readByOffice: r.read_by_office, readByUser: r.read_by_user });

// ---- 旧方式(Upstash) ----
async function kvGet(key) {
  const r = await fetch(`${REST_URL}/get/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${REST_TOKEN}` } });
  if (!r.ok) throw new Error("kv-get-failed");
  const d = await r.json();
  return d.result ? JSON.parse(d.result) : null;
}
async function kvSet(key, value) {
  const r = await fetch(`${REST_URL}/set/${encodeURIComponent(key)}`, { method: "POST", headers: { Authorization: `Bearer ${REST_TOKEN}`, "Content-Type": "text/plain" }, body: JSON.stringify(value) });
  if (!r.ok) throw new Error("kv-set-failed");
}
const legacyThread = async (tid) => { const v = await kvGet(`kanri:messages:${tid}`); return Array.isArray(v) ? v : []; };

async function migrate() {
  // Upstash上の全スレッドを走査し、Supabaseにまだ無いスレッドだけ取り込む
  let cursor = "0", keys = [];
  do {
    const r = await fetch(`${REST_URL}/scan/${cursor}/match/${encodeURIComponent("kanri:messages:*")}/count/500`, { headers: { Authorization: `Bearer ${REST_TOKEN}` } });
    const d = await r.json();
    cursor = String(d.result[0]); keys.push(...d.result[1]);
  } while (cursor !== "0");
  let migrated = 0;
  for (const key of keys) {
    const tid = key.replace("kanri:messages:", "");
    if (!THREAD_RE.test(tid)) continue;
    const exists = await sb(`messages?thread_id=eq.${encodeURIComponent(tid)}&select=id&limit=1`);
    if (exists.length) continue;
    const msgs = await legacyThread(tid);
    if (!msgs.length) continue;
    await sb("messages", {
      method: "POST", headers: { Prefer: "return=minimal" },
      body: JSON.stringify(msgs.map((m) => ({
        thread_id: tid, from_kind: m.from === "office" ? "office" : "user", body: String(m.text || ""),
        created_at: m.ts || new Date().toISOString(), read_by_office: !!m.readByOffice, read_by_user: !!m.readByUser,
      }))),
    });
    migrated += 1;
  }
  return migrated;
}

// 相手の画面に「新着/既読の変更があった」ことをリアルタイムで知らせる(失敗しても処理は続ける)
async function ping(thread) {
  if (!SB_KEY) return;
  try {
    await fetch(`${SB_URL}/realtime/v1/api/broadcast`, {
      method: "POST", headers: { apikey: SB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: `msg:${thread}`, event: "ping", payload: {}, private: false }] }),
    });
  } catch (e) { /* 定期更新で反映される */ }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const { thread, threads, unread } = req.query;
      if (unread) {
        if (!SB_KEY) return res.status(200).json({ legacy: true });
        const rows = await sb("messages?read_by_office=eq.false&from_kind=eq.user&select=thread_id");
        const counts = {};
        rows.forEach((r) => { counts[r.thread_id] = (counts[r.thread_id] || 0) + 1; });
        return res.status(200).json({ counts });
      }
      if (threads) {
        const ids = String(threads).split(",").filter((t) => THREAD_RE.test(t));
        const out = Object.fromEntries(ids.map((t) => [t, []]));
        if (SB_KEY) {
          if (ids.length) {
            const rows = await sb(`messages?thread_id=in.(${ids.join(",")})&select=*&order=created_at.asc`);
            rows.forEach((r) => out[r.thread_id].push(toMsg(r)));
          }
        } else {
          await Promise.all(ids.map(async (t) => { out[t] = await legacyThread(t); }));
        }
        return res.status(200).json({ threads: out });
      }
      if (!THREAD_RE.test(String(thread || ""))) return res.status(400).json({ error: "bad-thread" });
      if (SB_KEY) {
        const rows = await sb(`messages?thread_id=eq.${encodeURIComponent(thread)}&select=*&order=created_at.asc`);
        return res.status(200).json({ messages: rows.map(toMsg) });
      }
      return res.status(200).json({ messages: await legacyThread(thread) });
    }
    if (req.method === "POST") {
      if (req.query.action === "migrate") {
        if (!SB_KEY) return res.status(200).json({ migrated: 0, legacy: true });
        return res.status(200).json({ migrated: await migrate() });
      }
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const { thread, action } = body;
      if (!THREAD_RE.test(String(thread || ""))) return res.status(400).json({ error: "bad-thread" });
      if (action === "read") {
        const office = body.viewpoint === "office";
        if (SB_KEY) {
          await sb(`messages?thread_id=eq.${encodeURIComponent(thread)}&${office ? "read_by_office" : "read_by_user"}=eq.false`, {
            method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(office ? { read_by_office: true } : { read_by_user: true }),
          });
        } else {
          const cur = await legacyThread(thread);
          if (cur.length) await kvSet(`kanri:messages:${thread}`, cur.map((m) => ({ ...m, [office ? "readByOffice" : "readByUser"]: true })));
        }
        await ping(thread);
        return res.status(200).json({ ok: true });
      }
      const text = String(body.text || "").slice(0, 4000);
      const from = body.from === "office" ? "office" : "user";
      if (!text.trim()) return res.status(400).json({ error: "empty" });
      if (SB_KEY) {
        const rows = await sb("messages", {
          method: "POST", headers: { Prefer: "return=representation" },
          body: JSON.stringify({ thread_id: thread, from_kind: from, sender: body.sender || null, body: text, read_by_office: from === "office", read_by_user: from === "user" }),
        });
        await ping(thread);
        return res.status(200).json({ message: toMsg(rows[0]) });
      }
      const cur = await legacyThread(thread);
      const msg = { id: `m${Date.now()}${Math.floor(Math.random() * 1000)}`, from, text, ts: new Date().toISOString(), readByOffice: from === "office", readByUser: from === "user" };
      await kvSet(`kanri:messages:${thread}`, [...cur, msg]);
      return res.status(200).json({ message: msg });
    }
    return res.status(405).json({ error: "method" });
  } catch (e) {
    return res.status(500).json({ error: "failed" });
  }
}
