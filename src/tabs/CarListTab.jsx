import { useMemo, useState } from "react";
import { COLORS, Card, SectionTitle } from "../shared.jsx";

// ============================================================
// 社用車早見表
//  車両ごとの名義・自賠責・任意保険・車検期限・使用者などを一覧で確認・編集する。
//  自賠責/車検の期限は、切れていれば赤、60日以内なら橙で目立たせる。
// ============================================================

export const INITIAL_CARS = [
  {
    "id": "car1",
    "group": "company",
    "name": "ムーブ　ピンク2号車",
    "plate": "25-25",
    "owner": "崎山",
    "jibaiseki": "令和8/10/10",
    "nin": "令和8/4/19　三井住友",
    "shaken": "令和8/10/9",
    "user": "趙",
    "ageLimit": "26歳以上",
    "memo": "崎山さん"
  },
  {
    "id": "car2",
    "group": "company",
    "name": "ムーブ　青",
    "plate": "25-25",
    "owner": "崎山",
    "jibaiseki": "令和9/2/16",
    "nin": "令和8/2/26　三井住友",
    "shaken": "令和9/2/15",
    "user": "岩永",
    "ageLimit": "21歳以上",
    "memo": ""
  },
  {
    "id": "car3",
    "group": "company",
    "name": "ムーブ　シルバー1号車",
    "plate": "25-25",
    "owner": "崎山",
    "jibaiseki": "令和8/4/7",
    "nin": "令和7/12/24　三井住友",
    "shaken": "令和10/3/6",
    "user": "阪下　前田",
    "ageLimit": "21歳以上",
    "memo": "4/21タイヤ交換（ノーマル）※冬用タイヤ4本保管"
  },
  {
    "id": "car4",
    "group": "company",
    "name": "崎山タント白",
    "plate": "25-25",
    "owner": "崎山",
    "jibaiseki": "令和9/1/26",
    "nin": "令和8/5/29　三井住友",
    "shaken": "令和8/12/25",
    "user": "馬渡",
    "ageLimit": "30歳以上",
    "memo": ""
  },
  {
    "id": "car5",
    "group": "company",
    "name": "ムーブ　紺",
    "plate": "25-25",
    "owner": "崎山",
    "jibaiseki": "令和9/5/15",
    "nin": "令和8/5/20　三井住友",
    "shaken": "令和9/5/14",
    "user": "福島",
    "ageLimit": "21歳以上",
    "memo": "福島さん変更予定"
  },
  {
    "id": "car6",
    "group": "company",
    "name": "ムーブ　シルバー2号車",
    "plate": "25-25",
    "owner": "田中浩",
    "jibaiseki": "令和10/9/9",
    "nin": "令和10/6/5　あいおいニッセイ",
    "shaken": "令和10/8/16",
    "user": "田中浩",
    "ageLimit": "本人限定",
    "memo": "田中浩"
  },
  {
    "id": "car7",
    "group": "company",
    "name": "MRワゴン",
    "plate": "25-25",
    "owner": "山口雄大",
    "jibaiseki": "令和9/6/15",
    "nin": "令和8/11/1　損保ジャパン",
    "shaken": "令和9/6/14",
    "user": "山口雄",
    "ageLimit": "21歳以上",
    "memo": "山口雄さん"
  },
  {
    "id": "car8",
    "group": "company",
    "name": "新枦タント白",
    "plate": "25-25",
    "owner": "新枦",
    "jibaiseki": "令和9/11/5",
    "nin": "令和7/3/8　三井住友",
    "shaken": "令和9/10/12",
    "user": "",
    "ageLimit": "26歳以上",
    "memo": "新枦さん"
  },
  {
    "id": "car9",
    "group": "company",
    "name": "ワゴンＲ　シルバー",
    "plate": "25-25",
    "owner": "新枦",
    "jibaiseki": "令和9/8/9",
    "nin": "三井住友",
    "shaken": "令和9/7/8",
    "user": "",
    "ageLimit": "26歳以上",
    "memo": "新枦さん"
  },
  {
    "id": "car10",
    "group": "company",
    "name": "ムーブ　シャンパンゴールド",
    "plate": "25-25",
    "owner": "阪下",
    "jibaiseki": "",
    "nin": "",
    "shaken": "令和10/4/6",
    "user": "阪下",
    "ageLimit": "26歳以上",
    "memo": "阪下さん"
  },
  {
    "id": "car11",
    "group": "company",
    "name": "MRワゴン　ピンク",
    "plate": "25-25",
    "owner": "阪下",
    "jibaiseki": "",
    "nin": "",
    "shaken": "",
    "user": "岩永",
    "ageLimit": "26歳以上",
    "memo": "岩永さん"
  },
  {
    "id": "car12",
    "group": "company",
    "name": "フレアワゴン　ピンク",
    "plate": "25-25",
    "owner": "福島",
    "jibaiseki": "",
    "nin": "",
    "shaken": "",
    "user": "",
    "ageLimit": "26歳以上",
    "memo": "福島さん"
  },
  {
    "id": "car13",
    "group": "company",
    "name": "ムーブシルバー　３号車",
    "plate": "25-25",
    "owner": "福島",
    "jibaiseki": "",
    "nin": "",
    "shaken": "",
    "user": "",
    "ageLimit": "26歳以上",
    "memo": "福島さん"
  }
];

const GROUPS = [
  { key: "company", label: "社用車" },
  { key: "personal", label: "個人名義 専用社用車" },
];
const COLS = [
  { key: "name", label: "社用車", w: 170 },
  { key: "plate", label: "ナンバー", w: 80 },
  { key: "owner", label: "名義", w: 90 },
  { key: "jibaiseki", label: "自賠責", w: 110, date: true },
  { key: "nin", label: "任意保険", w: 170 },
  { key: "shaken", label: "車検期限", w: 110, date: true },
  { key: "user", label: "使用者", w: 90 },
  { key: "ageLimit", label: "年齢制限", w: 90 },
  { key: "memo", label: "備考", w: 220 },
];

// 「令和8/10/10」「R8/10/10」「2026/10/10」形式の日付を読み取る(読めなければ null)
function parseJpDate(text) {
  const s = String(text || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[年月]/g, "/").replace(/日/g, "");
  let m = s.match(/(令和|R)\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/i);
  if (m) return new Date(2018 + Number(m[2]), Number(m[3]) - 1, Number(m[4]));
  m = s.match(/(平成|H)\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/i);
  if (m) return new Date(1988 + Number(m[2]), Number(m[3]) - 1, Number(m[4]));
  m = s.match(/(20\d{2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{1,2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return null;
}
function dueStatus(text) {
  const d = parseJpDate(text);
  if (!d) return null;
  const days = Math.floor((d.getTime() - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (days < 0) return "expired";
  if (days <= 60) return "soon";
  return null;
}

export function CarListTab({ cars, setCars }) {
  const [q, setQ] = useState("");
  const [paste, setPaste] = useState(null); // { group, text }
  const list = Array.isArray(cars) ? cars : [];
  const kw = q.trim().toLowerCase();
  const match = (c) => !kw || COLS.some((col) => String(c[col.key] || "").toLowerCase().includes(kw));

  const update = (id, key, val) => setCars(list.map((c) => (c.id === id ? { ...c, [key]: val } : c)));
  const add = (group) => setCars([...list, { id: `car${Date.now()}${Math.floor(Math.random() * 1000)}`, group, name: "", plate: "", owner: "", jibaiseki: "", nin: "", shaken: "", user: "", ageLimit: "", memo: "" }]);
  const remove = (c) => { if (window.confirm(`「${c.name || "(未入力)"}」を削除しますか？`)) setCars(list.filter((x) => x.id !== c.id)); };
  const move = (id, dir) => {
    const i = list.findIndex((c) => c.id === id);
    const g = list[i].group;
    let j = i + dir;
    while (j >= 0 && j < list.length && list[j].group !== g) j += dir;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    setCars(next);
  };
  // 表計算ソフトからコピーした行(タブ区切り)をまとめて取り込む
  const importPaste = () => {
    const lines = paste.text.split(/\r?\n/).filter((l) => l.trim());
    const added = lines.map((l, i) => {
      const f = l.split("\t");
      return { id: `car${Date.now()}${i}`, group: paste.group, name: f[0] || "", plate: f[1] || "", owner: f[2] || "", jibaiseki: f[3] || "", nin: f[4] || "", shaken: f[5] || "", user: f[6] || "", ageLimit: f[7] || "", memo: f[8] || "" };
    }).filter((c) => c.name && c.name !== "社用車");
    if (added.length) setCars([...list, ...added]);
    setPaste(null);
  };

  const inp = { width: "100%", boxSizing: "border-box", padding: "6px 8px", border: `1px solid ${COLORS.border}`, borderRadius: 6, fontSize: 12.5, fontFamily: "inherit", background: "#FFF" };
  const th = { padding: "7px 8px", fontSize: 11.5, fontWeight: 700, color: COLORS.textSub, textAlign: "left", background: "#EDF3FA", whiteSpace: "nowrap", borderBottom: `1px solid ${COLORS.border}` };
  const miniBtn = { border: `1px solid ${COLORS.border}`, background: "#FFF", borderRadius: 6, cursor: "pointer", fontSize: 11, padding: "2px 6px", color: COLORS.textSub };

  return (
    <div>
      <SectionTitle sub="車検・自賠責の期限が切れているものは赤、60日以内は橙で表示します。セルはそのまま編集できます">社用車早見表</SectionTitle>
      <div style={{ marginBottom: 12 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="検索(車名・使用者・名義など)" style={{ ...inp, maxWidth: 320, padding: "8px 12px", fontSize: 13 }} />
      </div>
      {GROUPS.map((g) => {
        const rows = list.filter((c) => (c.group || "company") === g.key);
        const shown = rows.filter(match);
        return (
          <Card key={g.key} style={{ padding: 14, marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.textMain }}>{g.label}<span style={{ fontSize: 12, color: COLORS.textSub, fontWeight: 400, marginLeft: 8 }}>{rows.length}台</span></div>
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={() => setPaste({ group: g.key, text: "" })} style={{ ...miniBtn, padding: "6px 12px", fontSize: 12 }}>表から貼り付け</button>
                <button onClick={() => add(g.key)} style={{ border: "none", background: COLORS.accent, color: "#FFF", borderRadius: 8, cursor: "pointer", fontSize: 12.5, fontWeight: 700, padding: "6px 14px" }}>＋ 車両を追加</button>
              </div>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", minWidth: 1130, width: "100%" }}>
                <thead>
                  <tr>
                    <th style={{ ...th, width: 62 }}></th>
                    {COLS.map((c) => <th key={c.key} style={{ ...th, minWidth: c.w }}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && (
                    <tr><td colSpan={COLS.length + 1} style={{ padding: 18, textAlign: "center", color: COLORS.textSub, fontSize: 12.5 }}>{rows.length === 0 ? "まだ登録がありません" : "該当する車両がありません"}</td></tr>
                  )}
                  {shown.map((c) => (
                    <tr key={c.id} style={{ borderBottom: `1px solid ${COLORS.border}` }}>
                      <td style={{ padding: "4px 4px", whiteSpace: "nowrap" }}>
                        <button onClick={() => move(c.id, -1)} style={miniBtn} title="上へ">↑</button>{" "}
                        <button onClick={() => move(c.id, 1)} style={miniBtn} title="下へ">↓</button>
                      </td>
                      {COLS.map((col) => {
                        const st = col.date ? dueStatus(c[col.key]) : null;
                        return (
                          <td key={col.key} style={{ padding: 3 }}>
                            <input value={c[col.key] || ""} onChange={(e) => update(c.id, col.key, e.target.value)}
                              title={st === "expired" ? "期限切れ" : st === "soon" ? "期限が近づいています" : undefined}
                              style={{ ...inp, ...(st === "expired" ? { background: "#FDE8E8", color: COLORS.red, fontWeight: 700 } : st === "soon" ? { background: "#FFF1DB", color: "#B45309", fontWeight: 700 } : {}) }} />
                          </td>
                        );
                      })}
                      <td style={{ padding: "4px 4px" }}><button onClick={() => remove(c)} style={{ ...miniBtn, color: COLORS.red }} title="削除">×</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}

      {paste && (
        <div onClick={() => setPaste(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: "#FFF", borderRadius: 12, padding: 18, width: "100%", maxWidth: 560 }}>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>表から貼り付け({GROUPS.find((g) => g.key === paste.group).label})</div>
            <div style={{ fontSize: 12, color: COLORS.textSub, marginBottom: 8, lineHeight: 1.6 }}>列の順番「社用車・ナンバー・名義・自賠責・任意保険・車検期限・使用者・年齢制限・備考」で、スプレッドシートからコピーした行を貼り付けてください。</div>
            <textarea value={paste.text} onChange={(e) => setPaste({ ...paste, text: e.target.value })} rows={8} style={{ ...inp, fontSize: 12 }} autoFocus />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button onClick={() => setPaste(null)} style={{ ...miniBtn, padding: "8px 16px", fontSize: 13 }}>キャンセル</button>
              <button onClick={importPaste} style={{ border: "none", background: COLORS.accent, color: "#FFF", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 700, padding: "8px 18px" }}>取り込む</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
