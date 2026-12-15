import { useEffect, useState } from "react";
import { hasWebAccess, AREAS, COLORS, Card, DRIVER_STATUS, DRIVER_SHIFT, SHOP_OPTIONS, CAST_CLASS_OPTIONS, REWARD_RANK_OPTIONS, INITIAL_VIEW_ROLES, TAB_DEFS, PrimaryButton, SectionTitle, SelectField, TextField, Yen, parseCSV, csvEscape, readCSVFile, INITIAL_STAFF, INITIAL_COURSES, INITIAL_OPTIONS } from "../shared.jsx";
import { geocodeAddress } from "../mapsLoader.js";

// ============================================================
// スタッフ登録(ドライバーもここで管理する)
//  ・「ドライバー」欄にチェックが入っている人がドライバー(事務との兼務もOK)
//  ・権限は3つ: 経営者(ポータルで全員のシフトが見える) / スタッフ(ポータルで自分のシフトだけ) / キャスト(キャストアプリのみ。管理システム・スタッフポータルには入れない)
//  ・管理システム(PC画面)を使うかどうかは「管理システムも使う」で切り替える(オフ=管理画面の閲覧タブなし。ポータルだけ使う人向け)
const ROLE_KEYS = ["owner", "operator", "cast"];
const ROLE_CSV_LABEL = { owner: "経営者", operator: "スタッフ", cast: "キャスト" };
const ROLE_FROM_CSV = { 経営者: "owner", オーナー: "owner", owner: "owner", スタッフ: "operator", オペレーター: "operator", operator: "operator", キャスト: "cast", cast: "cast" };
const STAFF_CSV_HEADER = "name,loginId,password,role,driver,car,shift,web";
const isMark = (v) => ["○", "〇", "◯", "1", "true", "yes", "y", "はい", "ドライバー"].includes(String(v || "").trim().toLowerCase());
const roleName = (k) => INITIAL_VIEW_ROLES[k || "operator"]?.label || "-";
const ROLE_OPTION_LABELS = Object.fromEntries(ROLE_KEYS.map((k) => [k, roleName(k)]));

function ShiftButtons({ value, onChange }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 6, fontWeight: 600 }}>昼夜区分</div>
      <div style={{ display: "flex", gap: 8 }}>
        {Object.entries(DRIVER_SHIFT).map(([key, label]) => (
          <button key={key} type="button" onClick={() => onChange(key)} style={{ flex: 1, padding: "9px 0", borderRadius: 8, border: `2px solid ${value === key ? COLORS.accent : COLORS.border}`, background: value === key ? COLORS.accentBg : "#FFF", color: value === key ? COLORS.accentDark : COLORS.textSub, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            {value === key ? "✓ " : ""}{label}
          </button>
        ))}
      </div>
    </div>
  );
}
function DriverCheck({ checked, onChange }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, margin: "4px 0 14px", fontSize: 13.5, fontWeight: 700, color: COLORS.textMain, cursor: "pointer" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, cursor: "pointer" }} />
      ドライバー(送迎を担当する)
    </label>
  );
}

function WebCheck({ checked, onChange }) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, margin: "0 0 14px", fontSize: 13.5, fontWeight: 700, color: COLORS.textMain, cursor: "pointer" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18, cursor: "pointer" }} />
      管理システム(PC画面)も使う
    </label>
  );
}

function StaffEditModal({ person, isSelf, onClose, onSave, loginIdTaken }) {
  const [f, setF] = useState({ name: person.name || "", viewRole: person.viewRole || "operator", isDriver: !!person.isDriver, car: person.car || "", shift: person.shift || "day", loginId: person.loginId || "", password: person.password || "", web: hasWebAccess(person) });
  const [err, setErr] = useState("");
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const save = () => {
    if (!f.name.trim()) { setErr("氏名を入力してください"); return; }
    if (!f.loginId.trim() || !f.password.trim()) { setErr("ログインID・パスワードを入力してください"); return; }
    if (loginIdTaken(f.loginId.trim(), person.id)) { setErr("このログインIDは他の人がすでに使っています"); return; }
    const isCast = f.viewRole === "cast";
    const out = { ...person, name: f.name.trim(), viewRole: f.viewRole, isDriver: isCast ? false : f.isDriver, car: f.car.trim(), shift: f.shift, loginId: f.loginId.trim(), password: f.password.trim() };
    // 管理システムの利用: オン=閲覧タブを標準のスタッフ設定に(すでに設定済みなら維持)、オフ=閲覧タブなし
    if (f.viewRole === "operator") {
      if (f.web && !hasWebAccess(person)) out.allowedTabs = [...INITIAL_VIEW_ROLES.operator.tabs];
      if (!f.web) out.allowedTabs = [];
    }
    onSave(out);
    onClose();
  };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,35,0.45)", zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#FFF", borderRadius: 16, width: "100%", maxWidth: 420, maxHeight: "92vh", overflowY: "auto", padding: 24, boxShadow: "0 12px 40px rgba(0,0,0,0.25)" }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: COLORS.textMain, marginBottom: 16 }}>スタッフ編集</div>
        <TextField label="氏名" value={f.name} onChange={(v) => set("name", v)} />
        {isSelf ? (
          <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14 }}>権限グループ: <b>{roleName(f.viewRole)}</b>(自分自身の権限は変更できません)</div>
        ) : (
          <SelectField label="権限グループ" value={f.viewRole} onChange={(v) => set("viewRole", v)} options={ROLE_KEYS} optionLabels={ROLE_OPTION_LABELS} />
        )}
        {f.viewRole === "cast" ? (
          <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14 }}>キャストはキャストアプリのみログインできます(管理システム・スタッフポータルには入れません)。</div>
        ) : (
          <>
            <DriverCheck checked={f.isDriver} onChange={(v) => set("isDriver", v)} />
            {f.isDriver && (
              <>
                <ShiftButtons value={f.shift} onChange={(v) => set("shift", v)} />
                <TextField label="車両番号(空欄可)" value={f.car} onChange={(v) => set("car", v)} placeholder="例: 5号車" />
              </>
            )}
            {f.viewRole === "operator" && <WebCheck checked={f.web} onChange={(v) => set("web", v)} />}
          </>
        )}
        <div style={{ fontSize: 11, color: COLORS.textSub, margin: "10px 0 6px", fontWeight: 600 }}>ログイン情報(管理システム・スタッフポータル共通)</div>
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><TextField label="ログインID" value={f.loginId} onChange={(v) => set("loginId", v)} /></div>
          <div style={{ flex: 1 }}><TextField label="パスワード" value={f.password} onChange={(v) => set("password", v)} type="password" /></div>
        </div>
        {err && <div style={{ fontSize: 12, color: COLORS.red, marginBottom: 8 }}>{err}</div>}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: "10px 0", borderRadius: 8, border: `1px solid ${COLORS.border}`, background: "transparent", color: COLORS.textSub, fontWeight: 700, fontSize: 14, cursor: "pointer" }}>キャンセル</button>
          <PrimaryButton onClick={save} style={{ flex: 1 }}>保存する</PrimaryButton>
        </div>
      </div>
    </div>
  );
}

export function StaffRegisterForm({ staff, setStaff, isOwner, myStaffId }) {
  const [name, setName] = useState("");
  const [viewRole, setViewRoleField] = useState("operator");
  const [isDriver, setIsDriver] = useState(false); const [shift, setShift] = useState("day"); const [car, setCar] = useState("");
  const [web, setWeb] = useState(true);
  const [loginId, setLoginId] = useState(""); const [password, setPassword] = useState("");
  const [msg, setMsg] = useState(""); const [msgErr, setMsgErr] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [csvMsg, setCsvMsg] = useState(""); const [csvBusy, setCsvBusy] = useState(false);
  const flash = (t, err = false) => { setMsg(t); setMsgErr(err); };
  const loginIdTaken = (lid, exceptId) => staff.some((s) => s.id !== exceptId && s.loginId && s.loginId === lid);
  const driverCount = staff.filter((s) => s.isDriver).length;

  const add = () => {
    if (!isOwner) { flash("スタッフの追加は経営者のみ行えます。", true); return; }
    if (!name.trim()) { flash("氏名を入力してください", true); return; }
    if (!loginId.trim() || !password.trim()) { flash("ログインID・パスワードを入力してください(管理システム・ドライバーアプリのログインに使用します)", true); return; }
    if (loginIdTaken(loginId.trim())) { flash("このログインIDはすでに使われています", true); return; }
    const isCast = viewRole === "cast";
    const person = { id: `s${Date.now()}`, name: name.trim(), viewRole, isDriver: isCast ? false : isDriver, car: car.trim(), shift, loginId: loginId.trim(), password: password.trim() };
    if (viewRole === "operator" && !web) person.allowedTabs = []; // 管理システムは使わない(ポータルだけ)
    setStaff((prev) => [...prev, person]);
    flash(`${name.trim()}を登録しました`);
    setName(""); setLoginId(""); setPassword(""); setIsDriver(false); setCar(""); setShift("day"); setViewRoleField("operator"); setWeb(true);
  };
  const remove = (id) => {
    if (!isOwner) { flash("スタッフの削除は経営者のみ行えます。", true); return; }
    if (id === myStaffId) { flash("自分自身は削除できません。", true); return; }
    if (!window.confirm("このスタッフを削除しますか？")) return;
    setStaff((prev) => prev.filter((s) => s.id !== id));
  };
  const toggleDriver = (id) => {
    if (!isOwner) return;
    setStaff((prev) => prev.map((s) => s.id === id ? { ...s, isDriver: !s.isDriver } : s));
  };
  const move = (id, dir) => {
    if (!isOwner) return;
    setStaff((prev) => {
      const i = prev.findIndex((s) => s.id === id); const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev]; [next[i], next[j]] = [next[j], next[i]]; return next;
    });
  };
  const fmtLastLogin = (iso) => {
    if (!iso) return "-";
    const d = new Date(iso); if (isNaN(d.getTime())) return "-";
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  // CSV(差分はログインIDで判定：同IDは上書き・新規IDは追加・CSVに無い既存は保持)
  const exportCSV = () => {
    const body = staff.map((s) => [s.name, s.loginId || "", s.password || "", ROLE_CSV_LABEL[s.viewRole || "operator"] || "", s.isDriver ? "○" : "", s.car || "", DRIVER_SHIFT[s.shift || "day"], hasWebAccess(s) ? "○" : ""].map(csvEscape).join(",")).join("\n");
    const blob = new Blob(["﻿" + STAFF_CSV_HEADER + "\n" + body], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "staff.csv"; a.click();
  };
  const importCSV = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    setCsvBusy(true);
    const text = await readCSVFile(file);
    const rowsRaw = parseCSV(text);
    let start = 0;
    if (rowsRaw[0] && (rowsRaw[0][0] || "").trim().toLowerCase() === "name") start = 1;
    const shiftMap = { 昼: "day", 夜: "night", day: "day", night: "night" };
    const incoming = rowsRaw.slice(start).map((r) => {
      const roleRaw = (r[3] || "").trim();
      return {
        name: (r[0] || "").trim(), loginId: (r[1] || "").trim(), password: (r[2] || "").trim(),
        role: ROLE_FROM_CSV[roleRaw] || ROLE_FROM_CSV[roleRaw.toLowerCase()] || "",
        driver: isMark(r[4]), car: (r[5] || "").trim(), shift: shiftMap[(r[6] || "").trim()] || "day",
        web: r.length > 7 && (r[7] || "").trim() !== "" ? isMark(r[7]) : (r.length > 7 ? false : null), // null=列なし(変更しない/新規は自動)
      };
    }).filter((r) => r.name && r.loginId);
    if (incoming.length === 0) { setCsvMsg(`取り込める行がありませんでした。1行目はヘッダー(${STAFF_CSV_HEADER})にしてください。`); setCsvBusy(false); e.target.value = ""; return; }
    const byLogin = new Map(staff.map((s) => [s.loginId, s]));
    let updated = 0, added = 0;
    incoming.forEach((inc, i) => {
      const ex = byLogin.get(inc.loginId);
      if (ex) {
        const keepRole = ex.id === myStaffId || !inc.role; // 自分の権限は変えない
        const role = keepRole ? (ex.viewRole || "operator") : inc.role;
        const row = { ...ex, name: inc.name, password: inc.password || ex.password, viewRole: role, isDriver: role === "cast" ? false : inc.driver, car: inc.car, shift: inc.shift };
        if (role === "operator" && inc.web !== null) {
          if (inc.web && !hasWebAccess(ex)) row.allowedTabs = [...INITIAL_VIEW_ROLES.operator.tabs];
          if (!inc.web) row.allowedTabs = [];
        }
        byLogin.set(inc.loginId, row);
        updated++;
      } else {
        const role = inc.role || "operator";
        const row = { id: `s${Date.now()}${i}`, name: inc.name, loginId: inc.loginId, password: inc.password || "pass1234", viewRole: role, isDriver: role === "cast" ? false : inc.driver, car: inc.car, shift: inc.shift };
        const web = inc.web !== null ? inc.web : !inc.driver; // 列が無ければ、ドライバーの人は管理システムなし・それ以外はあり
        if (role === "operator" && !web) row.allowedTabs = [];
        byLogin.set(inc.loginId, row);
        added++;
      }
    });
    setStaff(Array.from(byLogin.values()));
    setCsvBusy(false);
    setCsvMsg(`取り込み完了：更新${updated}件・新規追加${added}件(差分はログインIDで判定)。`);
    e.target.value = "";
  };

  const btnSm = (color) => ({ padding: "4px 10px", borderRadius: 6, border: `1px solid ${color}`, background: "transparent", color, fontSize: 11, fontWeight: 600, cursor: "pointer" });
  return (
    <div>
      <Card style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, flexWrap: "wrap", gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain }}>スタッフ一覧(全{staff.length}名 ／ うちドライバー{driverCount}名)</div>
          {isOwner && (
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={exportCSV} style={{ padding: "7px 14px", borderRadius: 8, border: `1px solid ${COLORS.accent}`, background: "transparent", color: COLORS.accent, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>CSVエクスポート</button>
              <label style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: csvBusy ? "#C7D0DB" : COLORS.accent, color: "#FFF", fontSize: 12, fontWeight: 700, cursor: csvBusy ? "default" : "pointer" }}>
                {csvBusy ? "取込中…" : "CSVインポート"}
                <input type="file" accept=".csv,text/csv" onChange={importCSV} disabled={csvBusy} style={{ display: "none" }} />
              </label>
            </div>
          )}
        </div>
        {!isOwner && <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 8 }}>※スタッフの追加・削除・編集は経営者のみ行えます。</div>}
        {csvMsg && <div style={{ marginBottom: 10, fontSize: 12, color: COLORS.accent, background: "#EDF3FA", padding: "8px 12px", borderRadius: 8 }}>{csvMsg}</div>}
        {isOwner && <div style={{ fontSize: 11, color: COLORS.textSub, marginBottom: 10 }}>CSV列：{STAFF_CSV_HEADER}(roleは「経営者」「スタッフ」「キャスト」、driverはドライバーなら「○」、shiftは「昼」「夜」、webは管理システムを使うなら「○」) ／ 差分は<strong>ログインID</strong>で判定</div>}
        <div className="table-scroll" style={{ maxHeight: 420, overflowY: "auto", border: `1px solid ${COLORS.border}`, borderRadius: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
            <thead><tr style={{ background: "#EDF3FA" }}>{["", "氏名", "権限", "ドライバー", "昼夜", "車両", "管理画面", "ログインID", "最終ログイン", ""].map((h, i) => <th key={i} style={{ textAlign: "left", padding: "8px 10px", fontSize: 11, color: COLORS.textSub, fontWeight: 600, whiteSpace: "nowrap", position: "sticky", top: 0, background: "#EDF3FA" }}>{h}</th>)}</tr></thead>
            <tbody>
              {staff.map((s, idx) => (
                <tr key={s.id} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                  <td style={{ padding: "8px 6px" }}>
                    {isOwner && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                        <button onClick={() => move(s.id, -1)} disabled={idx === 0} style={{ border: "none", background: "none", cursor: idx === 0 ? "default" : "pointer", color: idx === 0 ? "#CBD3DB" : COLORS.textSub, fontSize: 11, padding: 0, lineHeight: 1 }}>▲</button>
                        <button onClick={() => move(s.id, 1)} disabled={idx === staff.length - 1} style={{ border: "none", background: "none", cursor: idx === staff.length - 1 ? "default" : "pointer", color: idx === staff.length - 1 ? "#CBD3DB" : COLORS.textSub, fontSize: 11, padding: 0, lineHeight: 1 }}>▼</button>
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "8px 10px", fontSize: 13, color: COLORS.textMain, whiteSpace: "nowrap", fontWeight: 600 }}>{s.name}{s.id === myStaffId ? <span style={{ fontWeight: 400, color: COLORS.textSub }}>(自分)</span> : ""}</td>
                  <td style={{ padding: "8px 10px", fontSize: 11.5, whiteSpace: "nowrap", fontWeight: 700, color: s.viewRole === "owner" ? COLORS.accent : COLORS.textMain }}>{roleName(s.viewRole)}</td>
                  <td style={{ padding: "8px 10px", textAlign: "center" }}>
                    <input type="checkbox" checked={!!s.isDriver} disabled={!isOwner || s.viewRole === "cast"} onChange={() => toggleDriver(s.id)} style={{ width: 17, height: 17, cursor: isOwner ? "pointer" : "default" }} />
                  </td>
                  <td style={{ padding: "8px 10px", fontSize: 11 }}>{s.isDriver ? <span style={{ fontWeight: 700, color: (s.shift || "day") === "night" ? "#5C6BC0" : "#E08A1E" }}>{DRIVER_SHIFT[s.shift || "day"]}</span> : <span style={{ color: COLORS.textSub }}>-</span>}</td>
                  <td style={{ padding: "8px 10px", fontSize: 12.5, color: COLORS.textMain, whiteSpace: "nowrap" }}>{s.isDriver ? (s.car || "-") : "-"}</td>
                  <td style={{ padding: "8px 10px", fontSize: 12, textAlign: "center", color: hasWebAccess(s) ? COLORS.green : COLORS.textSub, fontWeight: 700 }}>{hasWebAccess(s) ? "✓" : "-"}</td>
                  <td style={{ padding: "8px 10px", fontSize: 12, color: COLORS.textSub, fontFamily: "'JetBrains Mono', monospace" }}>{s.loginId || "-"}</td>
                  <td style={{ padding: "8px 10px", fontSize: 11.5, color: COLORS.textSub, whiteSpace: "nowrap" }}>{s.isDriver ? fmtLastLogin(s.lastLoginAt) : "-"}</td>
                  <td style={{ padding: "8px 10px", whiteSpace: "nowrap" }}>
                    {isOwner && <button onClick={() => setEditTarget(s)} style={{ ...btnSm(COLORS.accent), marginRight: 6 }}>編集</button>}
                    {isOwner && s.id !== myStaffId && <button onClick={() => remove(s.id)} style={btnSm(COLORS.red)}>削除</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {isOwner && (
        <Card>
          <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain, marginBottom: 14 }}>スタッフ登録</div>
          <TextField label="氏名" value={name} onChange={setName} placeholder="例: 田中" />
          <SelectField label="権限グループ" value={viewRole} onChange={setViewRoleField} options={ROLE_KEYS} optionLabels={ROLE_OPTION_LABELS} />
          {viewRole === "cast" ? (
            <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14 }}>キャストはキャストアプリのみログインできます(管理システム・スタッフポータルには入れません)。</div>
          ) : (
            <>
              <DriverCheck checked={isDriver} onChange={(v) => { setIsDriver(v); setWeb(!v); }} />
              {isDriver && (
                <>
                  <ShiftButtons value={shift} onChange={setShift} />
                  <TextField label="車両番号(空欄可)" value={car} onChange={setCar} placeholder="例: 5号車" />
                </>
              )}
              {viewRole === "operator" && <WebCheck checked={web} onChange={setWeb} />}
            </>
          )}
          <div style={{ fontSize: 11, color: COLORS.textSub, margin: "10px 0 6px", fontWeight: 600 }}>ログイン情報(管理システム・スタッフポータル共通)</div>
          <div style={{ display: "flex", gap: 10 }}>
            <div style={{ flex: 1 }}><TextField label="ログインID" value={loginId} onChange={setLoginId} placeholder="例: tanaka" /></div>
            <div style={{ flex: 1 }}><TextField label="パスワード" value={password} onChange={setPassword} placeholder="半角英数字" type="password" /></div>
          </div>
          <PrimaryButton onClick={add}>スタッフを追加</PrimaryButton>
          <div style={{ fontSize: 11, color: COLORS.textSub, marginTop: 8 }}>※権限: 経営者=ポータルで全員のシフトが見える／スタッフ=ポータルで自分のシフトだけ／キャスト=キャストアプリのみ。ドライバーにチェックした人は、標準では「管理システム(PC画面)も使う」がオフになります(必要ならオンにしてください)。</div>
        </Card>
      )}
      {msg && <div style={{ marginTop: 10, fontSize: 12, color: msgErr ? COLORS.red : COLORS.green }}>{msg}</div>}

      {editTarget && (
        <StaffEditModal person={editTarget} isSelf={editTarget.id === myStaffId} loginIdTaken={loginIdTaken} onClose={() => setEditTarget(null)}
          onSave={(updated) => setStaff((prev) => prev.map((s) => s.id === updated.id ? updated : s))} />
      )}
    </div>
  );
}
export function MasterForm({ courses, setCourses, options, setOptions }) {
  const [shop, setShop] = useState("hitozuma");
  const [cls, setCls] = useState("standard");
  const [oName, setOName] = useState(""); const [oPrice, setOPrice] = useState("");
  const [exName, setExName] = useState(""); const [exPrice, setExPrice] = useState("");

  const filtered = courses.filter((c) => c.shop === shop && c.castClass === cls);
  const isHakataStandard = shop === "hakata" && cls === "standard";

  const updateCourseField = (id, field, val) => {
    setCourses((prev) => prev.map((c) => c.id === id ? { ...c, [field]: field === "code" || field === "label" ? val : (Number(val) || 0) } : c));
  };
  const updateJoshiByRank = (id, rankKey, val) => {
    setCourses((prev) => prev.map((c) => c.id === id ? { ...c, joshiByRank: { ...(c.joshiByRank || {}), [rankKey]: Number(val) || 0 } } : c));
  };
  const removeCourse = (id) => setCourses((prev) => prev.filter((c) => c.id !== id));
  const addCourse = () => {
    const prefix = cls === "diamond" ? "D" : "";
    if (isHakataStandard) {
      setCourses((prev) => [...prev, {
        id: `co_hakata_standard_new${Date.now()}`, shop: "hakata", castClass: "standard",
        code: "0", label: "新コース", price: 0,
        joshiByRank: Object.fromEntries(REWARD_RANK_OPTIONS.map((r) => [r.key, 0])),
      }]);
      return;
    }
    setCourses((prev) => [...prev, {
      id: `co_${shop}_${cls}_new${Date.now()}`, shop, castClass: cls,
      code: `${prefix}0`, label: "新コース", price: 0, joshi: 0,
    }]);
  };

  const addOption = () => { if (!oName.trim()) return; setOptions((p) => [...p, { id: `op${Date.now()}`, name: oName.trim(), price: Number(oPrice) || 0, type: "shimei", shop, castClass: cls }]); setOName(""); setOPrice(""); };
  const removeOption = (id) => setOptions((prev) => prev.filter((o) => o.id !== id));
  const updateOptionPrice = (id, price) => setOptions((prev) => prev.map((o) => o.id === id ? { ...o, price: Number(price) || 0 } : o));
  const addExtraOption = () => { if (!exName.trim()) return; setOptions((p) => [...p, { id: `exop${Date.now()}`, name: exName.trim(), price: Number(exPrice) || 0, type: "extra", shop, castClass: cls }]); setExName(""); setExPrice(""); };
  const removeExtraOption = (id) => setOptions((prev) => prev.filter((o) => o.id !== id));
  const updateExtraPrice = (id, price) => setOptions((prev) => prev.map((o) => o.id === id ? { ...o, price: Number(price) || 0 } : o));
  // オプションの並び替え(↑↓)。表示中の一覧(extraOptions=同じ店舗・クラスのものだけ)での前後関係で入れ替える。
  // options配列全体には他の店舗・クラスのオプションも混ざっているため、対象2件のoptions配列内での位置を
  // 直接入れ替えることで、表示順(=extraOptionsの並び)を正しく前後させる。
  const moveExtraOption = (id, dir) => {
    const visibleIdx = extraOptions.findIndex((o) => o.id === id);
    const targetVisibleIdx = visibleIdx + dir;
    if (visibleIdx < 0 || targetVisibleIdx < 0 || targetVisibleIdx >= extraOptions.length) return;
    const targetId = extraOptions[targetVisibleIdx].id;
    setOptions((prev) => {
      const i = prev.findIndex((o) => o.id === id);
      const j = prev.findIndex((o) => o.id === targetId);
      if (i < 0 || j < 0) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };
  const extraOptions = options.filter((o) => o.type === "extra" && o.shop === shop && o.castClass === cls);

  // ---- 割引(店舗×クラスごと。受付表の備考下段でプルダウン選択し、割引額が備考上段・女子給から引かれる) ----
  const [dcName, setDcName] = useState(""); const [dcPrice, setDcPrice] = useState("");
  const discounts = options.filter((o) => o.type === "discount" && o.shop === shop && o.castClass === cls);
  const addDiscount = () => {
    if (!dcName.trim()) return;
    setOptions((p) => [...p, { id: `dc${Date.now()}`, name: dcName.trim(), price: Math.abs(Number(dcPrice) || 0), type: "discount", shop, castClass: cls }]);
    setDcName(""); setDcPrice("");
  };
  const moveDiscount = (id, dir) => {
    const vi = discounts.findIndex((o) => o.id === id);
    const target = discounts[vi + dir];
    if (vi < 0 || !target) return;
    setOptions((prev) => {
      const i = prev.findIndex((o) => o.id === id); const j = prev.findIndex((o) => o.id === target.id);
      if (i < 0 || j < 0) return prev;
      const next = [...prev]; [next[i], next[j]] = [next[j], next[i]]; return next;
    });
  };

  const resetPricing = () => {
    if (!window.confirm("コース料金・指名料を初期値に戻します(現在の入力内容は失われます)。よろしいですか？")) return;
    setCourses(INITIAL_COURSES);
    setOptions(INITIAL_OPTIONS);
  };

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain }}>項目登録(コース料金・指名料)</div>
        <button onClick={resetPricing} style={{ border: "none", background: "none", color: COLORS.textSub, fontSize: 11, textDecoration: "underline", cursor: "pointer", whiteSpace: "nowrap" }}>初期料金に戻す</button>
      </div>
      <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14 }}>店舗・クラスごとに料金表を管理できます。受付表でキャストを選ぶと、そのキャストの所属店舗・クラスに応じたコースが選べます。</div>

      {/* 店舗・クラス切り替え */}
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {SHOP_OPTIONS.map((s) => (
          <button key={s.key} onClick={() => setShop(s.key)} style={{ flex: 1, padding: "8px 0", borderRadius: 8, border: `1.5px solid ${shop === s.key ? COLORS.accent : COLORS.border}`, background: shop === s.key ? COLORS.accent : "#FFF", color: shop === s.key ? "#FFF" : COLORS.textSub, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>{s.label}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {CAST_CLASS_OPTIONS.map((c) => (
          <button key={c.key} onClick={() => setCls(c.key)} style={{ flex: 1, padding: "8px 0", borderRadius: 8, border: `1.5px solid ${cls === c.key ? c.color : COLORS.border}`, background: cls === c.key ? c.color : "#FFF", color: cls === c.key ? "#FFF" : COLORS.textSub, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>{c.label}</button>
        ))}
      </div>

      {/* コース料金表(編集可能) */}
      <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.textMain, marginBottom: 8 }}>
        {SHOP_OPTIONS.find((s) => s.key === shop)?.label} ・ {CAST_CLASS_OPTIONS.find((c) => c.key === cls)?.label} のコース
      </div>
      <div style={{ overflowX: "auto", marginBottom: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: isHakataStandard ? 56 + 70 + 100 + 5 * 84 + 26 + 6 * 8 : 480 }}>
          <div style={{ display: "flex", gap: 6, fontSize: 11, color: COLORS.textSub, padding: "0 4px" }}>
            <div style={{ width: 56 }}>記号</div><div style={{ width: 70 }}>表示名</div><div style={{ width: 100 }}>落とし(円)</div>
            {isHakataStandard ? (
              REWARD_RANK_OPTIONS.map((r) => <div key={r.key} style={{ width: 84 }}>女子給({r.label})</div>)
            ) : (
              <div style={{ width: 100 }}>女子給(円)</div>
            )}
            <div style={{ width: 26 }} />
          </div>
          {filtered.map((c) => (
            <div key={c.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input value={c.code} onChange={(e) => updateCourseField(c.id, "code", e.target.value)} style={{ width: 56, padding: "6px 6px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", boxSizing: "border-box" }} />
              <input value={c.label} onChange={(e) => updateCourseField(c.id, "label", e.target.value)} style={{ width: 70, padding: "6px 6px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, boxSizing: "border-box" }} />
              <input value={c.price} onChange={(e) => updateCourseField(c.id, "price", e.target.value)} type="number" style={{ width: 100, padding: "6px 6px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, boxSizing: "border-box" }} />
              {isHakataStandard ? (
                REWARD_RANK_OPTIONS.map((r) => (
                  <input key={r.key} value={c.joshiByRank?.[r.key] ?? 0} onChange={(e) => updateJoshiByRank(c.id, r.key, e.target.value)} type="number" style={{ width: 84, padding: "6px 6px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, boxSizing: "border-box" }} />
                ))
              ) : (
                <input value={c.joshi} onChange={(e) => updateCourseField(c.id, "joshi", e.target.value)} type="number" style={{ width: 100, padding: "6px 6px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, boxSizing: "border-box" }} />
              )}
              <button onClick={() => removeCourse(c.id)} style={{ width: 26, flexShrink: 0, border: "none", background: "none", color: COLORS.red, cursor: "pointer", fontSize: 15 }}>×</button>
            </div>
          ))}
          {filtered.length === 0 && <div style={{ fontSize: 12, color: COLORS.textSub, padding: "8px 4px" }}>コースがまだ登録されていません。</div>}
        </div>
      </div>
      {isHakataStandard && <div style={{ fontSize: 11, color: COLORS.textSub, marginBottom: 8 }}>※博多ココ・スタンダードは報酬ランク(ベース/C/B/A/S)ごとに女子給が異なります。落としの金額は共通です。</div>}
      <button onClick={addCourse} style={{ padding: "8px 16px", borderRadius: 8, border: `1px dashed ${COLORS.accent}`, background: "transparent", color: COLORS.accent, fontWeight: 700, fontSize: 12.5, cursor: "pointer", marginBottom: 22 }}>＋ コースを追加</button>

      <div style={{ fontSize: 11, color: COLORS.textSub, marginBottom: 18, lineHeight: 1.7 }}>
        ※記号のルール：通常コースは分数のみ(60・90など)／インバウンド料金は「I」+分数(I50・I60など)／ダイヤモンドクラスは「D」+分数(D60・D90など)
      </div>

      {/* 指名料 */}
      <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.textMain, marginBottom: 8 }}>指名料({SHOP_OPTIONS.find((s) => s.key === shop)?.label} ・ {CAST_CLASS_OPTIONS.find((c) => c.key === cls)?.label})</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
        {options.filter((o) => o.type === "shimei" && o.shop === shop && o.castClass === cls).map((o) => (
          <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: COLORS.textMain, padding: "6px 10px", background: "#EDF3FA", borderRadius: 8 }}>
            <span style={{ flex: 1 }}>{o.name}</span>
            <input value={o.price} onChange={(e) => updateOptionPrice(o.id, e.target.value)} type="number" style={{ width: 90, padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, textAlign: "right" }} />
            <button onClick={() => removeOption(o.id)} style={{ border: "none", background: "none", color: COLORS.red, cursor: "pointer", fontSize: 15 }}>×</button>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={oName} onChange={(e) => setOName(e.target.value)} placeholder="名称" style={{ flex: "2 1 120px", minWidth: 0, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, boxSizing: "border-box" }} />
        <input value={oPrice} onChange={(e) => setOPrice(e.target.value)} placeholder="料金" type="number" style={{ flex: "1 1 80px", minWidth: 0, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, boxSizing: "border-box" }} />
        <button onClick={addOption} style={{ flexShrink: 0, padding: "0 14px", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, cursor: "pointer" }}>＋</button>
      </div>

      {/* オプション(店舗・クラスごとに登録。受付表のOP欄・キャスト設定で対応可否を選択) */}
      <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.textMain, margin: "20px 0 8px" }}>
        オプション({SHOP_OPTIONS.find((s) => s.key === shop)?.label} ・ {CAST_CLASS_OPTIONS.find((c) => c.key === cls)?.label})
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
        {extraOptions.map((o, idx) => (
          <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: COLORS.textMain, padding: "6px 10px", background: "#EDF3FA", borderRadius: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <button onClick={() => moveExtraOption(o.id, -1)} disabled={idx === 0} style={{ border: "none", background: "none", cursor: idx === 0 ? "default" : "pointer", color: idx === 0 ? "#CBD3DB" : COLORS.textSub, fontSize: 11, padding: 0, lineHeight: 1 }}>▲</button>
              <button onClick={() => moveExtraOption(o.id, 1)} disabled={idx === extraOptions.length - 1} style={{ border: "none", background: "none", cursor: idx === extraOptions.length - 1 ? "default" : "pointer", color: idx === extraOptions.length - 1 ? "#CBD3DB" : COLORS.textSub, fontSize: 11, padding: 0, lineHeight: 1 }}>▼</button>
            </div>
            <span style={{ flex: 1 }}>{o.name}</span>
            <input value={o.price} onChange={(e) => updateExtraPrice(o.id, e.target.value)} type="number" style={{ width: 90, padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, textAlign: "right" }} />
            <button onClick={() => removeExtraOption(o.id)} style={{ border: "none", background: "none", color: COLORS.red, cursor: "pointer", fontSize: 15 }}>×</button>
          </div>
        ))}
        {extraOptions.length === 0 && <div style={{ fontSize: 12, color: COLORS.textSub, padding: "4px 2px" }}>オプションはまだ登録されていません。</div>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={exName} onChange={(e) => setExName(e.target.value)} placeholder="名称" style={{ flex: "2 1 120px", minWidth: 0, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, boxSizing: "border-box" }} />
        <input value={exPrice} onChange={(e) => setExPrice(e.target.value)} placeholder="料金" type="number" style={{ flex: "1 1 80px", minWidth: 0, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, boxSizing: "border-box" }} />
        <button onClick={addExtraOption} style={{ flexShrink: 0, padding: "0 14px", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, cursor: "pointer" }}>＋</button>
      </div>

      {/* 割引(受付表の備考下段で選択) */}
      <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.textMain, margin: "20px 0 8px" }}>
        割引({SHOP_OPTIONS.find((s) => s.key === shop)?.label} ・ {CAST_CLASS_OPTIONS.find((c) => c.key === cls)?.label})
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
        {discounts.map((o, idx) => (
          <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: COLORS.textMain, padding: "6px 10px", background: "#EDF3FA", borderRadius: 8 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <button onClick={() => moveDiscount(o.id, -1)} disabled={idx === 0} style={{ border: "none", background: "none", cursor: idx === 0 ? "default" : "pointer", color: idx === 0 ? "#CBD3DB" : COLORS.textSub, fontSize: 11, padding: 0, lineHeight: 1 }}>▲</button>
              <button onClick={() => moveDiscount(o.id, 1)} disabled={idx === discounts.length - 1} style={{ border: "none", background: "none", cursor: idx === discounts.length - 1 ? "default" : "pointer", color: idx === discounts.length - 1 ? "#CBD3DB" : COLORS.textSub, fontSize: 11, padding: 0, lineHeight: 1 }}>▼</button>
            </div>
            <span style={{ flex: 1 }}>{o.name}</span>
            <span style={{ fontSize: 11, color: COLORS.textSub }}>-</span>
            <input value={o.price} onChange={(e) => updateExtraPrice(o.id, e.target.value)} type="number" style={{ width: 90, padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12, textAlign: "right" }} />
            <button onClick={() => removeExtraOption(o.id)} style={{ border: "none", background: "none", color: COLORS.red, cursor: "pointer", fontSize: 15 }}>×</button>
          </div>
        ))}
        {discounts.length === 0 && <div style={{ fontSize: 12, color: COLORS.textSub, padding: "4px 2px" }}>割引はまだ登録されていません。</div>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input value={dcName} onChange={(e) => setDcName(e.target.value)} placeholder="割引名" style={{ flex: "2 1 120px", minWidth: 0, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, boxSizing: "border-box" }} />
        <input value={dcPrice} onChange={(e) => setDcPrice(e.target.value)} placeholder="割引金額" type="number" style={{ flex: "1 1 80px", minWidth: 0, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, boxSizing: "border-box" }} />
        <button onClick={addDiscount} style={{ flexShrink: 0, padding: "0 14px", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, cursor: "pointer" }}>＋</button>
      </div>
    </Card>
  );
}
// 交通費設定(区・地名・ホテル別。福岡市内453件)
export function TransportFeeForm({ transportFees, setTransportFees }) {
  const [query, setQuery] = useState("");
  const [areaFilter, setAreaFilter] = useState("すべて");

  const areas = ["すべて", ...Array.from(new Set(transportFees.map((t) => t.area)))];
  const filtered = transportFees.filter((t) =>
    (areaFilter === "すべて" || t.area === areaFilter) &&
    (query.trim() === "" || t.name.includes(query.trim()) || (t.reading || "").includes(query.trim()))
  );

  const updatePrice = (id, price) => setTransportFees((prev) => prev.map((t) => t.id === id ? { ...t, price: Number(price) || 0 } : t));
  const updateReading = (id, reading) => setTransportFees((prev) => prev.map((t) => t.id === id ? { ...t, reading } : t));
  const removeEntry = (id) => setTransportFees((prev) => prev.filter((t) => t.id !== id));
  const addEntry = () => {
    const area = areaFilter === "すべて" ? (areas[1] || "博多区") : areaFilter;
    setTransportFees((prev) => [...prev, { id: `tf_new${Date.now()}`, area, name: "新規地名", reading: "", price: 0 }]);
  };

  return (
    <Card>
      <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain, marginBottom: 6 }}>交通費設定(区・地名・ホテル別)</div>
      <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14 }}>全{transportFees.length}件。読みを登録しておくと検索しやすくなります。受付表の交通費欄の参考にする金額を管理できます。</div>

      <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} style={{ padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13 }}>
          {areas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="地名・ホテル名・読みで検索" style={{ flex: 1, minWidth: 160, padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13 }} />
        <button onClick={addEntry} style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}>＋ 追加</button>
      </div>

      <div style={{ maxHeight: 480, overflowY: "auto", border: `1px solid ${COLORS.border}`, borderRadius: 10 }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr style={{ background: "#EDF3FA", position: "sticky", top: 0 }}>
            <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 11.5, color: COLORS.textSub }}>区</th>
            <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 11.5, color: COLORS.textSub }}>地名・ホテル名</th>
            <th style={{ textAlign: "left", padding: "8px 12px", fontSize: 11.5, color: COLORS.textSub }}>読み</th>
            <th style={{ textAlign: "right", padding: "8px 12px", fontSize: 11.5, color: COLORS.textSub }}>交通費(円)</th>
            <th style={{ width: 34 }} />
          </tr></thead>
          <tbody>
            {filtered.map((t) => (
              <tr key={t.id} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                <td style={{ padding: "6px 12px", fontSize: 12.5, color: COLORS.textSub, whiteSpace: "nowrap" }}>{t.area}</td>
                <td style={{ padding: "6px 12px", fontSize: 13, color: COLORS.textMain }}>{t.name}</td>
                <td style={{ padding: "6px 12px" }}>
                  <input value={t.reading || ""} onChange={(e) => updateReading(t.id, e.target.value)} placeholder="よみ" style={{ width: 110, padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12.5 }} />
                </td>
                <td style={{ padding: "6px 12px", textAlign: "right" }}>
                  <input value={t.price} onChange={(e) => updatePrice(t.id, e.target.value)} type="number" style={{ width: 90, padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12.5, textAlign: "right" }} />
                </td>
                <td style={{ padding: "6px 8px", textAlign: "center" }}>
                  <button onClick={() => removeEntry(t.id)} style={{ border: "none", background: "none", color: COLORS.red, cursor: "pointer", fontSize: 15 }}>×</button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={4} style={{ padding: 20, textAlign: "center", color: COLORS.textSub, fontSize: 12.5 }}>該当する地名がありません。</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function SecurityToggle({ label, desc, on, set }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0", borderBottom: `1px solid ${COLORS.border}` }}>
      <div><div style={{ fontSize: 14, color: COLORS.textMain }}>{label}</div><div style={{ fontSize: 12, color: COLORS.textSub }}>{desc}</div></div>
      <button onClick={() => set(!on)} style={{ width: 46, height: 26, borderRadius: 999, border: "none", background: on ? COLORS.accent : "#C7D0DB", position: "relative", cursor: "pointer", flexShrink: 0 }}>
        <span style={{ position: "absolute", top: 3, left: on ? 23 : 3, width: 20, height: 20, borderRadius: "50%", background: "#FFF", transition: "left 0.15s" }} />
      </button>
    </div>
  );
}
export function SecurityForm() {
  const [ipLimit, setIpLimit] = useState(true);
  const [loginReport, setLoginReport] = useState(true);
  const [opLimit, setOpLimit] = useState(false);
  return (
    <Card>
      <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain, marginBottom: 8 }}>セキュリティ設定</div>
      <SecurityToggle label="IPアドレス制限" desc="指定IP以外からのアクセスを遮断" on={ipLimit} set={setIpLimit} />
      <SecurityToggle label="ログインレポート通知" desc="ログイン履歴をメールで送付" on={loginReport} set={setLoginReport} />
      <SecurityToggle label="スタッフ操作制限" desc="役職ごとに操作範囲を制限" on={opLimit} set={setOpLimit} />
      <PrimaryButton style={{ marginTop: 16, width: "100%" }}>データバックアップを出力(デモ)</PrimaryButton>
    </Card>
  );
}

// 権限グループごとのタブ閲覧可否を管理(経営者のみ編集可能)
export function ViewRolePermissionForm({ staff: allStaff, setStaff, isOwner }) {
  const staff = allStaff.filter((s) => hasWebAccess(s)); // 管理システムを使う人だけ表に出す(キャスト・ポータルだけの人は除く)
  if (!isOwner) {
    return (
      <Card>
        <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain, marginBottom: 8 }}>権限管理</div>
        <div style={{ fontSize: 13, color: COLORS.textSub }}>スタッフごとの閲覧権限の変更は経営者のみ行えます。</div>
      </Card>
    );
  }
  const toggle = (staffId, tabKey) => {
    setStaff((prev) => prev.map((s) => {
      if (s.id !== staffId) return s;
      const cur = Array.isArray(s.allowedTabs) ? s.allowedTabs : INITIAL_VIEW_ROLES.operator.tabs;
      const has = cur.includes(tabKey);
      const next = has ? cur.filter((t) => t !== tabKey) : [...cur, tabKey];
      return { ...s, allowedTabs: next };
    }));
  };
  return (
    <Card>
      <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain, marginBottom: 6 }}>権限管理(経営者のみ変更可)</div>
      <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 14 }}>スタッフ一人ひとりごとに、どのタブを閲覧できるか設定できます。経営者は常に全タブ閲覧可能です。管理システムを使う人だけが表に出ます(全部外すとログインできなくなり、この表から消えます。戻すときはスタッフ登録の編集で「管理システムも使う」にチェック)。</div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#EDF3FA" }}>
              <th style={{ position: "sticky", left: 0, background: "#EDF3FA", textAlign: "left", padding: "8px 10px", fontSize: 11.5, color: COLORS.textSub, whiteSpace: "nowrap", minWidth: 100 }}>タブ</th>
              {staff.map((s) => (
                <th key={s.id} style={{ textAlign: "center", padding: "8px 6px", fontSize: 11, color: COLORS.textSub, whiteSpace: "nowrap", minWidth: 64 }}>
                  {s.name}
                  <div style={{ fontSize: 9.5, color: s.viewRole === "owner" ? COLORS.accent : COLORS.textSub, fontWeight: 700 }}>{s.viewRole === "owner" ? "経営者" : "スタッフ"}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {TAB_DEFS.map((t) => (
              <tr key={t.key} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                <td style={{ position: "sticky", left: 0, background: "#FFF", padding: "7px 10px", fontSize: 13, color: COLORS.textMain, whiteSpace: "nowrap" }}>{t.label}{t.restricted ? <span style={{ fontSize: 10, color: COLORS.red, marginLeft: 4 }}>🔒</span> : null}</td>
                {staff.map((s) => {
                  const isOwnerRow = s.viewRole === "owner";
                  const checked = isOwnerRow ? true : (Array.isArray(s.allowedTabs) ? s.allowedTabs.includes(t.key) : INITIAL_VIEW_ROLES.operator.tabs.includes(t.key));
                  return (
                    <td key={s.id} style={{ textAlign: "center", padding: "7px 6px" }}>
                      <input type="checkbox" checked={checked} disabled={isOwnerRow} onChange={() => toggle(s.id, t.key)} style={{ width: 16, height: 16, cursor: isOwnerRow ? "default" : "pointer", opacity: isOwnerRow ? 0.5 : 1 }} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ fontSize: 11, color: COLORS.textSub, marginTop: 12 }}>🔒 のついたタブは、権限があってもパスワード(2911)を入力しないと開けません。</div>
    </Card>
  );
}

// ---- CSVユーティリティ ----
export function nextHotelId(hotels) { let max = 0; hotels.forEach((h) => { const n = parseInt(h.id, 10); if (!isNaN(n) && n > max) max = n; }); return String(max + 1).padStart(4, "0"); }

// ホテルの◯✖️△マーク(ID と ホテル名 の間に表示)
const HOTEL_MARKS = ["", "◯", "✖️", "△"];
const HOTEL_MARK_COLOR = { "◯": "#1E8E5A", "✖️": "#C0392B", "△": "#D98A00" };
const HOTEL_MARK_RANK = { "◯": 0, "△": 1, "✖️": 2, "": 3 };

// 一覧で直接編集できる入力欄(入力中は保存せず、確定(フォーカスを外す/Enter)した時だけ保存して通信を減らす)
function HotelEditInput({ value, onCommit, style, required }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => { setV(value ?? ""); }, [value]);
  const commit = () => {
    if (v === (value ?? "")) return;
    if (required && !v.trim()) { setV(value ?? ""); return; }
    onCommit(v.trim());
  };
  return <input value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} style={style} />;
}

export function HotelForm({ hotels, setHotels, office, setOffice }) {
  const [name, setName] = useState(""); const [area, setArea] = useState(AREAS[0]); const [address, setAddress] = useState("");
  const [offAddr, setOffAddr] = useState(office.address);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const [geocoding, setGeocoding] = useState(false);
  const [mark, setMark] = useState(""); // 追加時の◯✖️△
  const [sortKey, setSortKey] = useState(null); // 見出しクリックで並び替え
  const [sortDir, setSortDir] = useState(1);
  const SORTERS = {
    "ID": (h) => h.id, "マーク": (h) => HOTEL_MARK_RANK[h.mark || ""] ?? 3, "ホテル名": (h) => h.name || "",
    "エリア": (h) => h.area || "", "住所": (h) => h.address || "", "座標": (h) => (h.lat != null ? 0 : 1),
  };
  const toggleSort = (h) => { if (!SORTERS[h]) return; if (sortKey === h) setSortDir((d) => -d); else { setSortKey(h); setSortDir(1); } };
  const shownHotels = sortKey ? [...hotels].sort((a, b) => {
    const va = SORTERS[sortKey](a), vb = SORTERS[sortKey](b);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * sortDir;
    return String(va).localeCompare(String(vb), "ja") * sortDir;
  }) : hotels;
  const updateHotel = (id, patch) => setHotels((p) => p.map((h) => (h.id === id ? { ...h, ...patch } : h)));

  const missingCount = hotels.filter((h) => h.lat == null && h.address).length;

  // 未取得ホテルの座標をまとめて取得(少しずつ・進捗表示・途中保存)
  const geocodeMissing = async () => {
    const targets = hotels.filter((h) => h.lat == null && h.address);
    if (targets.length === 0) { setMsg("未取得のホテルはありません。"); return; }
    setGeocoding(true);
    let done = 0, ok = 0, fail = 0;
    // 現在のホテル配列をコピーして、随時更新していく
    let working = hotels.map((h) => ({ ...h }));
    for (const t of targets) {
      try {
        const c = await geocodeAddress(t.address);
        const idx = working.findIndex((x) => x.id === t.id);
        if (idx >= 0) { working[idx] = { ...working[idx], lat: c.lat, lng: c.lng }; ok++; }
      } catch (e) { fail++; }
      done++;
      // 10件ごと、または最後に画面へ反映(こまめに保存され、途中で閉じても進捗が残る)
      if (done % 10 === 0 || done === targets.length) {
        setHotels(working.map((h) => ({ ...h })));
        setMsg(`座標取得中… ${done}/${targets.length}件(成功${ok}・失敗${fail})`);
        await new Promise((r) => setTimeout(r, 60)); // API負荷を抑えるため少し待つ
      }
    }
    setGeocoding(false);
    setMsg(`座標取得が完了しました。成功${ok}件・失敗${fail}件(失敗は住所をご確認ください)。実ホテルでデモ予約も作り直すには、設定右上の「リセット」を押してください。`);
  };

  const saveOffice = async () => {
    if (!offAddr.trim()) return;
    setBusy(true); setMsg("営業所の座標を取得中…");
    try { const c = await geocodeAddress(offAddr.trim()); setOffice({ address: offAddr.trim(), lat: c.lat, lng: c.lng }); setMsg("営業所を更新しました。"); }
    catch (e) { setMsg("座標の取得に失敗しました。住所をご確認ください。"); }
    setBusy(false);
  };

  const addHotel = async () => {
    if (!name.trim() || !address.trim()) { setMsg("ホテル名と住所を入力してください。"); return; }
    const id = nextHotelId(hotels);
    setBusy(true); setMsg("座標を取得中…");
    try {
      const c = await geocodeAddress(address.trim());
      setHotels((p) => [...p, { id, name: name.trim(), area, address: address.trim(), mark, lat: c.lat, lng: c.lng }]);
      setMsg(`${name}(ID:${id})を追加しました。`);
    } catch (e) {
      setHotels((p) => [...p, { id, name: name.trim(), area, address: address.trim(), mark, lat: null, lng: null }]);
      setMsg(`${name}(ID:${id})を追加しましたが、座標取得に失敗しました。住所をご確認ください。`);
    }
    setBusy(false); setName(""); setAddress(""); setMark("");
  };

  const del = (id) => setHotels((p) => p.filter((h) => h.id !== id));

  const exportCSV = () => {
    const header = "id,name,area,address,mark";
    const body = hotels.map((h) => [h.id, h.name, h.area, h.address, h.mark || ""].map(csvEscape).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + header + "\n" + body], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "hotels.csv"; a.click();
  };

  const importCSV = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const text = await readCSVFile(file);
    const rows = parseCSV(text);
    let start = 0;
    if (rows[0] && (rows[0][0] || "").trim().toLowerCase() === "id") start = 1;
    const incoming = rows.slice(start).map((r) => ({ id: (r[0] || "").trim(), name: (r[1] || "").trim(), area: (r[2] || "").trim(), address: (r[3] || "").trim(), mark: r.length > 4 ? (r[4] || "").trim() : undefined })).filter((r) => r.id && r.name);
    if (incoming.length === 0) { setMsg("取り込める行がありませんでした。"); e.target.value = ""; return; }
    const map = new Map(hotels.map((h) => [h.id, h]));
    const toGeocode = [];
    incoming.forEach((inc) => {
      const ex = map.get(inc.id);
      if (ex) { const changed = ex.address !== inc.address; map.set(inc.id, { ...ex, ...Object.fromEntries(Object.entries(inc).filter(([, v]) => v !== undefined)), lat: changed ? null : ex.lat, lng: changed ? null : ex.lng }); if (changed) toGeocode.push(inc.id); }
      else { map.set(inc.id, { ...inc, lat: null, lng: null }); toGeocode.push(inc.id); }
    });
    const merged = Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
    setHotels(merged);
    setBusy(true); setMsg(`${incoming.length}件を取り込みました。座標を取得中…(${toGeocode.length}件)`);
    for (const id of toGeocode) {
      const h = merged.find((x) => x.id === id); if (!h || !h.address) continue;
      try { const c = await geocodeAddress(h.address); h.lat = c.lat; h.lng = c.lng; } catch (err) {}
    }
    setHotels([...merged]); setBusy(false);
    setMsg(`取り込み完了：${incoming.length}件(差分はホテルIDで判定)。`);
    e.target.value = "";
  };

  return (
    <div>
      <Card style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain, marginBottom: 4 }}>営業所(出発・戻りポイント)</div>
        <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 12 }}>ドライバーの出発地・戻り先。配車マップの基準になります。</div>
        <TextField label="住所" value={offAddr} onChange={setOffAddr} placeholder="福岡市博多区美野島2-18-10" />
        <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 10 }}>現在の座標：{office.lat != null ? `${office.lat.toFixed(5)}, ${office.lng.toFixed(5)}` : "未取得"}</div>
        <PrimaryButton onClick={saveOffice} disabled={busy}>住所から座標を更新</PrimaryButton>
      </Card>

      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4, flexWrap: "wrap", gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain }}>ホテル登録(全{hotels.length}件)</div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={exportCSV} style={{ padding: "7px 12px", borderRadius: 8, border: `1px solid ${COLORS.accent}`, background: "transparent", color: COLORS.accent, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>CSVエクスポート</button>
            <label style={{ padding: "7px 12px", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
              CSVインポート
              <input type="file" accept=".csv,text/csv" onChange={importCSV} style={{ display: "none" }} />
            </label>
          </div>
        </div>
        <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 12 }}>CSV列：id,name,area,address,mark(◯/✖️/△) ／ 差分はホテルIDで判定(同一IDは上書き・新規IDは追加・CSVに無い既存は保持) ／ 一覧の名前・エリア・住所・マークはそのまま編集できます(住所を変えると座標は未取得に戻ります) ／ 変更は自動的に保存されます</div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 12px", borderRadius: 10, marginBottom: 12, background: missingCount > 0 ? "#FBF3E6" : "#EAF6EF", border: `1px solid ${missingCount > 0 ? "#E7C983" : "#BFE3CE"}` }}>
          <div style={{ fontSize: 12.5, color: COLORS.textMain, fontWeight: 600 }}>
            {missingCount > 0
              ? `座標が未取得のホテルが ${missingCount} 件あります。ルート表示にはホテルの座標が必要です。`
              : "すべてのホテルの座標が取得済みです。"}
          </div>
          <button onClick={geocodeMissing} disabled={geocoding || missingCount === 0}
            style={{ padding: "8px 14px", borderRadius: 8, border: "none", background: (geocoding || missingCount === 0) ? "#C7D0DB" : COLORS.accent, color: "#FFF", fontSize: 12.5, fontWeight: 700, cursor: (geocoding || missingCount === 0) ? "default" : "pointer", whiteSpace: "nowrap" }}>
            {geocoding ? "取得中…" : `未取得の座標をまとめて取得(${missingCount}件)`}
          </button>
        </div>

        <div className="table-scroll" style={{ maxHeight: 320, overflowY: "auto", border: `1px solid ${COLORS.border}`, borderRadius: 10, marginBottom: 16 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 820 }}>
            <thead><tr style={{ background: "#EDF3FA" }}>{["ID", "マーク", "ホテル名", "エリア", "住所", "座標", ""].map((h) => <th key={h} onClick={() => toggleSort(h)} style={{ textAlign: "left", padding: "8px 10px", fontSize: 11, color: sortKey === h ? COLORS.accent : COLORS.textSub, fontWeight: 600, whiteSpace: "nowrap", position: "sticky", top: 0, background: "#EDF3FA", cursor: SORTERS[h] ? "pointer" : "default", userSelect: "none" }}>{h}{SORTERS[h] ? (sortKey === h ? (sortDir === 1 ? " ▲" : " ▼") : " ⇅") : ""}</th>)}</tr></thead>
            <tbody>
              {shownHotels.map((h) => (
                <tr key={h.id} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                  <td style={{ padding: "6px 10px", fontSize: 12, fontFamily: "'JetBrains Mono', monospace", color: COLORS.textMain }}>{h.id}</td>
                  <td style={{ padding: "6px 6px" }}>
                    <select value={h.mark || ""} onChange={(e) => updateHotel(h.id, { mark: e.target.value })} style={{ width: 64, padding: "5px 4px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 14, fontWeight: 700, textAlign: "center", background: "#FFF", color: HOTEL_MARK_COLOR[h.mark] || COLORS.textSub }}>
                      {HOTEL_MARKS.map((m) => <option key={m || "none"} value={m}>{m || "-"}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: "6px 6px" }}><HotelEditInput required value={h.name} onCommit={(v) => updateHotel(h.id, { name: v })} style={{ ...{ padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12.5, boxSizing: "border-box", background: "#FFF", color: COLORS.textMain }, width: 190, fontWeight: 600 }} /></td>
                  <td style={{ padding: "6px 6px" }}>
                    <select value={h.area || ""} onChange={(e) => updateHotel(h.id, { area: e.target.value })} style={{ ...{ padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12.5, boxSizing: "border-box", background: "#FFF", color: COLORS.textMain }, width: 110 }}>
                      {(AREAS.includes(h.area) ? AREAS : [...AREAS, h.area]).map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: "6px 6px" }}><HotelEditInput value={h.address} onCommit={(v) => updateHotel(h.id, { address: v, lat: null, lng: null })} style={{ ...{ padding: "5px 8px", borderRadius: 6, border: `1px solid ${COLORS.border}`, fontSize: 12.5, boxSizing: "border-box", background: "#FFF", color: COLORS.textMain }, width: 260 }} /></td>
                  <td style={{ padding: "6px 10px", fontSize: 11 }}><span style={{ color: h.lat != null ? COLORS.green : COLORS.red, fontWeight: 700 }}>{h.lat != null ? "取得済" : "未取得"}</span></td>
                  <td style={{ padding: "6px 10px" }}><button onClick={() => del(h.id)} style={{ padding: "4px 10px", borderRadius: 6, border: `1px solid ${COLORS.red}`, background: "transparent", color: COLORS.red, fontSize: 11, fontWeight: 600, cursor: "pointer" }}>削除</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.textMain, marginBottom: 8 }}>ホテルを追加</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
          <div style={{ flex: "0 0 84px" }}><SelectField label="マーク" value={mark} onChange={setMark} options={HOTEL_MARKS} optionLabels={{ "": "-" }} /></div>
          <div style={{ flex: 2 }}><TextField label="ホテル名" value={name} onChange={setName} placeholder="例: 博多〇〇ホテル" /></div>
          <div style={{ flex: 1 }}><SelectField label="エリア" value={area} onChange={setArea} options={AREAS} /></div>
        </div>
        <TextField label="住所" value={address} onChange={setAddress} placeholder="福岡市博多区〇〇1-2-3" />
        <PrimaryButton onClick={addHotel} disabled={busy}>住所から座標を取得して追加</PrimaryButton>
        {msg && <div style={{ marginTop: 10, fontSize: 12, color: busy ? COLORS.textSub : COLORS.accent }}>{msg}</div>}
      </Card>
    </div>
  );
}

export const SETTINGS_SUBTABS = [
  { key: "staff", label: "スタッフ登録" }, { key: "master", label: "料金設定" }, { key: "transport", label: "交通費設定" }, { key: "permissions", label: "権限管理" }, { key: "security", label: "セキュリティ" },
];
export function SettingsTab({ setCasts, hotels, setHotels, office, setOffice, staff, setStaff, courses, setCourses, options, setOptions, transportFees, setTransportFees, setReservations, syncMsg, viewRoles, setViewRoles, isOwner, myStaffId }) {
  const [sub, setSub] = useState("staff");
  return (
    <div>
      <SectionTitle sub="スタッフ(ドライバー兼務含む)・ホテル・項目・セキュリティの管理。キャスト登録はキャスト一覧から行います">設定</SectionTitle>
      {syncMsg && <div style={{ marginBottom: 12, fontSize: 12, color: COLORS.red, background: "#FBEAE5", padding: "8px 12px", borderRadius: 8 }}>{syncMsg}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        {SETTINGS_SUBTABS.map((t) => <button key={t.key} onClick={() => setSub(t.key)} style={{ padding: "8px 16px", borderRadius: 8, border: `1px solid ${sub === t.key ? COLORS.accent : COLORS.border}`, background: sub === t.key ? COLORS.accent : "#FFF", color: sub === t.key ? "#FFF" : COLORS.textMain, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{t.label}</button>)}
      </div>
      {sub === "staff" && <StaffRegisterForm staff={staff} setStaff={setStaff} isOwner={isOwner} myStaffId={myStaffId} />}
      {sub === "master" && <MasterForm courses={courses} setCourses={setCourses} options={options} setOptions={setOptions} />}
      {sub === "transport" && <TransportFeeForm transportFees={transportFees} setTransportFees={setTransportFees} />}
      {sub === "permissions" && <ViewRolePermissionForm staff={staff} setStaff={setStaff} isOwner={isOwner} />}
      {sub === "security" && <SecurityForm />}
    </div>
  );
}
