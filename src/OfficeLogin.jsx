import { useState } from "react";
import { COLORS, Card, SectionTitle } from "./shared.jsx";
import { officeSignIn } from "./officeAuth.js";

// 受付表・メッセージ用のログイン(本部スタッフ)。ログイン情報はこの端末に保存される。
export default function OfficeLogin({ title = "受付表" }) {
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true); setErr("");
    const r = await officeSignIn(loginId.trim(), password.trim());
    if (!r.ok) setErr(r.code === "invalid" ? "ログインIDまたはパスワードが違います。" : `接続の設定でエラーが出ています(${r.code}${r.detail ? ": " + r.detail : ""})。この表示を管理者に伝えてください。`);
    setBusy(false);
  };
  const inp = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 14, marginBottom: 10 };
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <Card style={{ maxWidth: 380, margin: "20px auto", padding: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>もう一度ログインしてください</div>
        <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14, lineHeight: 1.6 }}>
          リアルタイム共有の接続が切れました。スタッフ登録のログインIDとパスワードで入り直してください。
        </div>
        <form onSubmit={submit}>
          <input type="text" autoComplete="username" placeholder="ログインID" value={loginId} onChange={(e) => setLoginId(e.target.value)} style={inp} />
          <input type="password" autoComplete="current-password" placeholder="パスワード" value={password} onChange={(e) => setPassword(e.target.value)} style={inp} />
          {err && <div style={{ color: COLORS.red, fontSize: 12, marginBottom: 8 }}>{err}</div>}
          <button type="submit" disabled={busy || !loginId || !password}
            style={{ width: "100%", padding: "11px 0", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, fontSize: 14, cursor: "pointer", opacity: busy || !loginId || !password ? 0.5 : 1 }}>
            {busy ? "ログイン中…" : "ログイン"}
          </button>
        </form>
      </Card>
    </div>
  );
}
