import { supabase } from "./supabaseClient.js";

// スタッフ登録のログインID・パスワードで、リアルタイム共有用のログインも行う。成功なら true
export async function officeSignIn(loginId, password) {
  try {
    const r = await fetch("/api/office-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ loginId, password }) });
    if (!r.ok) return false;
    const d = await r.json();
    const { error } = await supabase.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token });
    return !error;
  } catch (e) { return false; }
}

export async function officeSignOut() {
  try { await supabase.auth.signOut(); } catch (e) {}
}
