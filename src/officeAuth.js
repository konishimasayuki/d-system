import { supabase } from "./supabaseClient.js";

// スタッフ登録のログインID・パスワードで、リアルタイム共有用のログインも行う。
// 戻り値: { ok: true } または { ok: false, code, detail }
export async function officeSignIn(loginId, password) {
  try {
    const r = await fetch("/api/office-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loginId, password }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, code: d.error || `http-${r.status}`, detail: d.detail || "" };
    const { error } = await supabase.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token });
    return error ? { ok: false, code: "session", detail: error.message } : { ok: true };
  } catch (e) { return { ok: false, code: "network", detail: String(e && e.message || e) }; }
}

export async function officeSignOut() {
  try { await supabase.auth.signOut(); } catch (e) {}
}
