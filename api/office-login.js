// api/office-login.js
// 本部スタッフのログイン連携。これまでのシステム(スタッフ登録のログインID・パスワード)で認証できた人に、
// Supabase のログイン(受付表・メッセージのリアルタイム共有用)を自動で発行する。
// → スタッフ登録だけで運用でき、Supabase側での個別登録は不要。パスワード変更・削除もスタッフ登録に従う。
//   POST /api/office-login { loginId, password } → { access_token, refresh_token }
import { createHmac } from "crypto";

const SB_URL = process.env.SUPABASE_URL || "https://bikxmzoyhtfttixfvqcx.supabase.co";
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_W8s_dzlopKS51etpAKYkCg_N6eNZvqS";
const REST_URL = process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

// 旧形式(JWT)のキーは Authorization にも付ける。新形式(sb_secret_...)は apikey のみ。
const svc = { apikey: SB_KEY, ...(String(SB_KEY).startsWith("eyJ") ? { Authorization: `Bearer ${SB_KEY}` } : {}), "Content-Type": "application/json" };

async function loadStaff() {
  const r = await fetch(`${REST_URL}/get/${encodeURIComponent("kanri:staff")}`, { headers: { Authorization: `Bearer ${REST_TOKEN}` } });
  if (!r.ok) throw new Error("kv");
  const d = await r.json();
  const v = d.result ? JSON.parse(d.result) : null;
  return Array.isArray(v) ? v : [];
}

// Supabase側のパスワードは、本人が知る必要のない内部用の値(スタッフIDから機械的に作る)。
// 本物の認証は上のスタッフ登録で行うので、パスワード変更もそのまま使える。
const internalPassword = (staffId) => createHmac("sha256", SB_KEY).update(`office-staff:${staffId}`).digest("hex");

async function signIn(email, password) {
  const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  return r.ok ? r.json() : null;
}

async function findUserId(email) {
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(`${SB_URL}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: svc });
    if (!r.ok) return null;
    const d = await r.json();
    const hit = (d.users || []).find((u) => u.email === email);
    if (hit) return hit.id;
    if (!d.users || d.users.length < 200) return null;
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (!SB_KEY) return res.status(503).json({ error: "not-configured" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const loginId = String(body.loginId || "").trim();
    const password = String(body.password || "").trim();
    const staff = (await loadStaff()).find((s) => s.loginId === loginId && s.password === password);
    if (!loginId || !password || !staff) return res.status(401).json({ error: "invalid" });
    // 管理システム(受付表・メッセージ)に入れるのは、管理者と、「オペレーター」にチェックのあるスタッフのみ(ドライバーのみの人は不可)
    const vr = staff.viewRole || "operator";
    const isOp = staff.isOperator !== undefined ? !!staff.isOperator : !(Array.isArray(staff.allowedTabs) && staff.allowedTabs.length === 0);
    if (vr !== "owner" && (vr !== "operator" || !isOp)) return res.status(403).json({ error: "no-access" });

    const email = `staff-${String(staff.id).toLowerCase().replace(/[^a-z0-9]/g, "")}@office.d-system.app`;
    const pw = internalPassword(staff.id);
    let session = await signIn(email, pw);
    if (!session) {
      const c = await fetch(`${SB_URL}/auth/v1/admin/users`, { method: "POST", headers: svc, body: JSON.stringify({ email, password: pw, email_confirm: true }) });
      if (!c.ok) { // すでにあるが内部パスワードが違う場合は合わせ直す
        const id = await findUserId(email);
        if (!id) return res.status(500).json({ error: "create-failed", detail: `${c.status} ${(await c.text()).slice(0, 160)}` });
        await fetch(`${SB_URL}/auth/v1/admin/users/${id}`, { method: "PUT", headers: svc, body: JSON.stringify({ password: pw }) });
      }
      session = await signIn(email, pw);
      if (!session) return res.status(500).json({ error: "signin-failed" });
    }
    // 本部スタッフとして登録(権限はスタッフ登録の権限グループに従う)
    const role = staff.viewRole === "owner" ? "owner" : "operator";
    const u = await fetch(`${SB_URL}/rest/v1/office_staff?on_conflict=user_id`, {
      method: "POST", headers: { ...svc, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ user_id: session.user.id, staff_id: String(staff.id), name: staff.name || loginId, role }),
    });
    if (!u.ok) return res.status(500).json({ error: "register-failed", detail: `${u.status} ${(await u.text()).slice(0, 160)}` });
    return res.status(200).json({ access_token: session.access_token, refresh_token: session.refresh_token });
  } catch (e) {
    return res.status(500).json({ error: "failed", detail: String(e && e.message || e).slice(0, 160) });
  }
}
