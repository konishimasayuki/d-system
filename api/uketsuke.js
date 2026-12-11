// api/uketsuke.js
// ドライバー/キャストのポータルが受付表を閲覧するための読み取り専用API。
// GET /api/uketsuke?sheet=hitozuma&date=2026-12-10 → { value: { header, rows } }
// 本部の受付表は Supabase に保存されているため、サーバー側(service_role)で読み取って返す。
// Supabase にまだ無い日・環境変数が未設定の場合は、従来(Upstash)のデータを返す。
const SB_URL = process.env.SUPABASE_URL || "https://bikxmzoyhtfttixfvqcx.supabase.co";
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const REST_URL = process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

async function sbGet(path) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers: { apikey: SB_KEY, ...(String(SB_KEY).startsWith("eyJ") ? { Authorization: `Bearer ${SB_KEY}` } : {}) } });
  if (!r.ok) throw new Error("supabase-" + r.status);
  return r.json();
}

async function legacyGet(sid) {
  const r = await fetch(`${REST_URL}/get/${encodeURIComponent(`kanri:uketsuke:${sid}`)}`, { headers: { Authorization: `Bearer ${REST_TOKEN}` } });
  if (!r.ok) return null;
  const d = await r.json();
  return d.result ? JSON.parse(d.result) : null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const sheet = String(req.query.sheet || "");
  const date = String(req.query.date || "");
  if (!/^[a-z]+$/.test(sheet) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "bad-request" });
  const sid = `${sheet}:${date}`;
  try {
    if (SB_KEY) {
      const rows = await sbGet(`uketsuke_rows?sheet_key=eq.${encodeURIComponent(sid)}&select=id,pos,data&order=pos.asc`);
      if (rows.length) {
        const h = await sbGet(`uketsuke_headers?sheet_key=eq.${encodeURIComponent(sid)}&select=data`);
        const clean = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== null));
        return res.status(200).json({
          value: { header: clean(h[0]?.data), rows: rows.map((r) => ({ ...clean(r.data), styles: clean(r.data?.styles) })) },
        });
      }
    }
    const legacy = await legacyGet(sid);
    return res.status(200).json({ value: legacy });
  } catch (e) {
    try { return res.status(200).json({ value: await legacyGet(sid) }); }
    catch (e2) { return res.status(500).json({ error: "failed" }); }
  }
}
