import { useState } from "react";
import { COLORS, Card, SectionTitle } from "./shared.jsx";
import { supabase } from "./supabaseClient.js";

// 受付表・メッセージ用のログイン(本部スタッフ)。ログイン情報はこの端末に保存される。
export default function OfficeLogin({ title = "受付表" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true); setErr("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setErr("ログインできませんでした。メールアドレスとパスワードを確認してください。");
    setBusy(false);
  };
  const inp = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 14, marginBottom: 10 };
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <Card style={{ maxWidth: 380, margin: "20px auto", padding: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>本部ログイン</div>
        <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14, lineHeight: 1.6 }}>
          リアルタイム共有のため、受付表とメッセージはログインが必要です。(この端末では次回から自動でログインされます)
        </div>
        <form onSubmit={submit}>
          <input type="email" autoComplete="username" placeholder="メールアドレス" value={email} onChange={(e) => setEmail(e.target.value)} style={inp} />
          <input type="password" autoComplete="current-password" placeholder="パスワード" value={password} onChange={(e) => setPassword(e.target.value)} style={inp} />
          {err && <div style={{ color: COLORS.red, fontSize: 12, marginBottom: 8 }}>{err}</div>}
          <button type="submit" disabled={busy || !email || !password}
            style={{ width: "100%", padding: "11px 0", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, fontSize: 14, cursor: "pointer", opacity: busy || !email || !password ? 0.5 : 1 }}>
            {busy ? "ログイン中…" : "ログイン"}
          </button>
        </form>
      </Card>
    </div>
  );
}
