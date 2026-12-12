import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabaseClient.js";
import OfficeLogin from "../OfficeLogin.jsx";
import { sendPing } from "../realtimePing.js";
import { rowFromDb, ensureIds, diffSheet, isEmptyDiff, applyDiff, invertDiff, toRpcArgs, mergeRow, mergeSnapshot, sortByPos, stripMeta, uuid } from "../ukSync.js";
import { COLORS, Card, Modal, SectionTitle, castFullName, kanaNormalize, castShops, castClass, castClassForShop, castRewardRank, castSalaryCondition, isoDate } from "../shared.jsx";

// ============================================================
// 受付表タブ(スプレッドシート再現・1日1シート)
//  1件の予約 = 2行1セット
//   上段: 時間 / 会員 / 氏名 / TEL / 各種数値
//   下段: 出発・到着次第 / 本指・写指 / ホテル名+部屋番号
// ============================================================

const ROWS = 40; // 初期行数(1セット=予約1件)

// 列幅(スプレッドの見た目に合わせる)
export const W = {
  move: 22,    // 行入れ替えボタン
  bikoL: 130,  // A 備考(左)
  taiki: 46,   // B 待機場
  no: 24,      // C 番号(34×0.7≒24)
  time: 56,    // D/E 時間(62×0.9≒56)
  cast: 62,    // F キャスト
  shimeiN: 26, // G 指名数
  kaiin: 42,   // H 会員/本指
  label: 26,   // I 氏名/TELラベル
  name: 210,   // J 氏名 / ホテル名
  tel: 4,      // K (Jに統合表示)
  kotsu: 46,   // M 交通費
  course: 50,  // N コース
  op: 44,      // O/P OP
  taishutsu: 52, // Q 退出
  otoshi: 56,  // R 落とし(62×0.9≒56)
  joshi: 56,   // S 女子給(62×0.9≒56)
  biko: 66,    // T 控除(1本目の-500＋割引額の合算表示)
  waribiki: 80, // 割引(落としの左。設定の割引一覧から選択)
  okuri: 46,   // U 送り
  mukae: 46,   // V 迎え
  ryoshu: 40,  // W 領収書
  baitai: 70,  // 媒体(備考NG等の右へ移動)
  memoR: 160,  // 備考(自由入力・2段)
  method: 80,  // 予約方法
  net: 70,     // ネット予約
  status: 90,  // 予約状況(2段)
  bikoR: 340,  // Y 備考(NG等)・長文が多いため広め
};

// 同じキャストが上から何本目かを計算(1本目=赤文字、2本目以降=緑背景の判定に使用)
export function computeShimeiCounts(rows) {
  const seen = {};
  return rows.map((r) => {
    if (!r.cast) return 0;
    seen[r.cast] = (seen[r.cast] || 0) + 1;
    return seen[r.cast];
  });
}

const emptyRow = () => ({
  bikoL: "", bikoL2: "", taiki: "", time: "", depart: "", cast: "", shimeiN: "",
  kaiin: "", shimeiType: "F", name: "", tel: "", hotel: "",
  kotsu: "", course: "", op1: "なし", op2: "なし", op3: "なし", op4: "なし",
  taishutsu: "", otoshi: "", joshi: "", biko: "", biko2: "", zappi: "", okuri: "", mukae: "",
  ryoshu: "", baitai: "", bikoR: "", bikoR2: "", memoR: "", memoR2: "", method: "", net: "", status: "", status2: "",
  styles: {}, // { [フィールド名]: { bg, color } } ユーザーが選んだセル色
});

const emptySheet = () => ({
  header: { soumukou: "", zairyou: "寮滞在者：清川【松山0】住吉【】ルネス【】エレガンテ住吉【】ライベ【宇野休・鷹木0・賀川0・浅香0】グリーンヒル博多【安西2】駅前ロマネスク【】ダイナコート【】ライオンズP【】※寮費0=無料 1=1.000円 2=2.000円", ryokin: "", cardTotal: "", tesuryo: "", transportArea: "" },
  rows: Array.from({ length: ROWS }, () => emptyRow()),
});

// ============================================================
// セル選択・右クリックメニュー(コピー/ペースト/削除)。
// 色・太字は上部のツールバーから、選択中セルに対して適用する。
// ============================================================
const BG_SWATCHES = ["", "#FFFF00", "#FFD966", "#F4B183", "#FF7C80", "#A9D18E", "#9DC3E6", "#B4A7D6", "#D9D9D9", "#FF0000", "#00B050"];
const TEXT_SWATCHES = ["", "#000000", "#C00000", "#1F4E9C", "#FFFFFF", "#7F6000"];

// セルをクリックで選択・右クリックでコンテキストメニューを開くためのイベントハンドラを返す
// 他の人が編集中のセル(「行番号:項目」→{name,color})。UketsukeTab が描画のたびに更新する
let PEER_CELLS = {};
const PEER_COLORS = ["#E4572E", "#17A398", "#7B5EA7", "#D4A017", "#2E86AB", "#C44569", "#4C9F38", "#8D6E63"];
const peerColorOf = (key) => { let h = 0; for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PEER_COLORS[h % PEER_COLORS.length]; };
const peerOutline = (cellKey, selected) => {
  if (selected) return `2px solid ${COLORS.accent}`;
  const p = PEER_CELLS[cellKey];
  return p ? `2px solid ${p.color}` : "none";
};
const peerTitle = (cellKey) => (PEER_CELLS[cellKey] ? `${PEER_CELLS[cellKey].name}さんが編集中` : undefined);

function useCellSelect(cellKey, onSelect, onContextMenuOpen) {
  return {
    onClick: () => onSelect(cellKey),
    onContextMenu: (e) => { e.preventDefault(); onSelect(cellKey); onContextMenuOpen(e.clientX, e.clientY); },
  };
}

function CellContextMenu({ x, y, onCopy, onPaste, onDelete, onClose, canPaste }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 200 }}>
      <div onClick={(e) => e.stopPropagation()} style={{
        position: "fixed", left: Math.min(x, window.innerWidth - 160), top: Math.min(y, window.innerHeight - 140),
        background: "#FFF", borderRadius: 10, padding: 6, boxShadow: "0 8px 28px rgba(0,0,0,0.28)", border: "1px solid #D8DEE6", width: 140,
      }}>
        <button onClick={onCopy} style={{ width: "100%", textAlign: "left", padding: "8px 10px", border: "none", background: "none", cursor: "pointer", fontSize: 13, borderRadius: 6 }}>コピー</button>
        <button onClick={onPaste} disabled={!canPaste} style={{ width: "100%", textAlign: "left", padding: "8px 10px", border: "none", background: "none", cursor: canPaste ? "pointer" : "default", fontSize: 13, borderRadius: 6, color: canPaste ? "#1A1F26" : "#B7C2D0" }}>ペースト</button>
        <button onClick={onDelete} style={{ width: "100%", textAlign: "left", padding: "8px 10px", border: "none", background: "none", cursor: "pointer", fontSize: 13, borderRadius: 6, color: "#C0492B" }}>削除</button>
      </div>
    </div>
  );
}

// 汎用セル入力
function Cell({ value, onChange, width, align = "center", bg, color, bold, fontSize = 11.5, placeholder, mono, customStyle, cellKey, selected, onSelect, onOpenMenu }) {
  const finalBg = customStyle?.bg || bg || "transparent";
  const finalColor = customStyle?.color || color || COLORS.textMain;
  const finalBold = customStyle?.bold || bold;
  return (
    <input data-cell={cellKey} title={peerTitle(cellKey)}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      onClick={() => onSelect && onSelect(cellKey)}
      onContextMenu={(e) => { e.preventDefault(); if (onSelect) onSelect(cellKey); if (onOpenMenu) onOpenMenu(e.clientX, e.clientY); }}
      style={{
        width, minWidth: width, maxWidth: width, boxSizing: "border-box",
        padding: "3px 4px", border: "none", borderRight: `1px solid ${COLORS.border}`,
        outline: peerOutline(cellKey, selected), outlineOffset: -2,
        background: finalBg, color: finalColor,
        fontWeight: finalBold ? 700 : 400, fontSize, textAlign: align,
        fontFamily: mono ? "'JetBrains Mono', monospace" : "inherit",
        height: "100%",
      }}
      onFocus={(e) => { if (!customStyle?.bg) e.target.style.background = "#FFF9DB"; }}
      onBlur={(e) => { e.target.style.background = finalBg; }}
    />
  );
}

// 長文が折り返して複数行表示できるセル(スマホでは狭い列幅でも2段以上に自動で伸びる)
function WrapCell({ value, onChange, width, color, fontSize = 10.5, customStyle, minHeight = 26, cellKey, selected, onSelect, onOpenMenu }) {
  const finalBg = customStyle?.bg || "transparent";
  const finalColor = customStyle?.color || color || COLORS.textMain;
  const finalBold = customStyle?.bold;
  return (
    <textarea data-cell={cellKey} title={peerTitle(cellKey)}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      onClick={() => onSelect && onSelect(cellKey)}
      onContextMenu={(e) => { e.preventDefault(); if (onSelect) onSelect(cellKey); if (onOpenMenu) onOpenMenu(e.clientX, e.clientY); }}
      rows={1}
      style={{
        width, minWidth: width, maxWidth: width, height: "100%", boxSizing: "border-box",
        padding: "3px 4px", border: "none", borderRight: `1px solid ${COLORS.border}`,
        outline: peerOutline(cellKey, selected), outlineOffset: -2,
        background: finalBg, color: finalColor,
        fontWeight: finalBold ? 700 : 400, fontSize, textAlign: "left", lineHeight: 1.4,
        fontFamily: "inherit", resize: "none",
        whiteSpace: "pre-wrap", wordBreak: "break-word", overflow: "hidden",
        display: "block",
      }}
      onFocus={(e) => { if (!customStyle?.bg) e.target.style.background = "#FFF9DB"; }}
      onBlur={(e) => { e.target.style.background = finalBg; }}
    />
  );
}

// 文字入力で候補が絞り込まれるオートコンプリートセル(ひらがな/カタカナ相互一致)
function AutoCompleteCell({ value, onChange, options, width, bg, color, bold, fontSize = 11.5, customStyle, cellKey, selected, onSelect, onOpenMenu }) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const finalBg = customStyle?.bg || bg || "transparent";
  const finalColor = customStyle?.color || color || COLORS.textMain;
  const finalBold = customStyle?.bold || bold;

  // options は文字列配列、または { label, search } オブジェクト配列(読み等も検索対象にしたい場合)のどちらも受け付ける
  const normalized = options.map((o) => typeof o === "string" ? { label: o, search: o } : o);
  const nq = kanaNormalize(query);
  const filtered = query
    ? normalized.filter((o) => o.label && (kanaNormalize(o.label).includes(nq) || kanaNormalize(o.search || "").includes(nq)))
    : normalized.filter((o) => o.label);

  const startEdit = () => { if (onSelect) onSelect(cellKey); setQuery(""); setEditing(true); };
  const pick = (name) => { onChange(name); setEditing(false); setQuery(""); };

  if (!editing) {
    return (
      <button
        onClick={startEdit}
        onContextMenu={(e) => { e.preventDefault(); if (onSelect) onSelect(cellKey); if (onOpenMenu) onOpenMenu(e.clientX, e.clientY); }}
        style={{
          width, minWidth: width, maxWidth: width, boxSizing: "border-box",
          padding: "2px 3px", border: "none", borderRight: `1px solid ${COLORS.border}`,
          outline: peerOutline(cellKey, selected), outlineOffset: -2,
          background: finalBg, color: value ? finalColor : "#B7C2D0",
          fontWeight: finalBold ? 700 : 400, fontSize, textAlign: "center",
          height: "100%", cursor: "pointer",
          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
        }}>{value || "選択"}</button>
    );
  }

  return (
    <div style={{ position: "relative", width, minWidth: width, maxWidth: width, height: "100%" }}>
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => setTimeout(() => setEditing(false), 150)}
        placeholder="入力して検索"
        style={{
          width: "100%", height: "100%", boxSizing: "border-box",
          padding: "2px 3px", border: `1.5px solid ${COLORS.accent}`,
          background: "#FFF9DB", color: COLORS.textMain, fontWeight: bold ? 700 : 400,
          fontSize, textAlign: "center", outline: "none", zIndex: 5, position: "relative",
        }}
      />
      <div style={{
        position: "absolute", top: "100%", left: 0, minWidth: 150, maxHeight: 220, overflowY: "auto",
        background: "#FFF", border: `1px solid ${COLORS.border}`, borderRadius: 8, boxShadow: "0 8px 20px rgba(0,0,0,0.15)",
        zIndex: 100,
      }}>
        {value && (
          <div onMouseDown={() => pick("")} style={{ padding: "7px 10px", fontSize: 12, color: COLORS.textSub, cursor: "pointer", borderBottom: `1px solid ${COLORS.border}` }}>(クリア)</div>
        )}
        {filtered.length === 0 && <div style={{ padding: "8px 10px", fontSize: 12, color: COLORS.textSub }}>該当なし</div>}
        {filtered.slice(0, 30).map((o) => (
          <div key={o.label} onMouseDown={() => pick(o.label)}
            style={{ padding: "7px 10px", fontSize: 12.5, color: COLORS.textMain, cursor: "pointer", background: o.label === value ? "#EDF3FA" : "#FFF", whiteSpace: "nowrap" }}>
            {o.label}{o.search && o.search !== o.label ? <span style={{ color: COLORS.textSub, fontSize: 10.5, marginLeft: 6 }}>({o.search})</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// セレクト型セル
function SelCell({ value, onChange, options, width, bg, color, bold, fontSize = 11.5, mono, customStyle, cellKey, selected, onSelect, onOpenMenu }) {
  const finalBg = customStyle?.bg || bg || "transparent";
  const finalColor = customStyle?.color || color || COLORS.textMain;
  const finalBold = customStyle?.bold || bold;
  return (
    <select data-cell={cellKey} title={peerTitle(cellKey)}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      onClick={() => onSelect && onSelect(cellKey)}
      onContextMenu={(e) => { e.preventDefault(); if (onSelect) onSelect(cellKey); if (onOpenMenu) onOpenMenu(e.clientX, e.clientY); }}
      style={{
        width, minWidth: width, maxWidth: width, boxSizing: "border-box",
        padding: "2px 2px", border: "none", borderRight: `1px solid ${COLORS.border}`,
        outline: peerOutline(cellKey, selected), outlineOffset: -2,
        background: finalBg, color: finalColor,
        fontWeight: finalBold ? 700 : 400, fontSize, textAlign: "center",
        fontFamily: mono ? "'JetBrains Mono', monospace" : "inherit",
        height: "100%", appearance: "none", cursor: "pointer",
      }}>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

// 見出しセル
export function Th({ children, width, bg = "#EDF3FA" }) {
  return (
    <div style={{
      width, minWidth: width, maxWidth: width, boxSizing: "border-box",
      padding: "5px 3px", fontSize: 10.5, fontWeight: 700, color: COLORS.textSub,
      background: bg, borderRight: `1px solid ${COLORS.border}`, borderBottom: `2px solid ${COLORS.border}`,
      textAlign: "center", whiteSpace: "nowrap", overflow: "hidden",
    }}>{children}</div>
  );
}

export const SHEETS = [
  { key: "hitozuma", label: "人妻専科" },
  { key: "hakata", label: "博多ココ" },
];

// 予約関連のプルダウン選択肢と背景色(文字は全て黒)。管理画面・ドライバーポータル閲覧の両方で使用
const RES_BLUE = "#B7E6F2";
export const METHOD_OPTS = ["", "ネット予約", "電話受付"];
export const METHOD_BG = { "ネット予約": RES_BLUE, "電話受付": "#FFFF00" };
export const NET_OPTS = ["", "上位30名", "入力済", "未入力", "入力なし", "出勤未提出", "確定", "ネット予約リセット済"];
export const NET_BG = { "上位30名": "#FFB347", "入力済": RES_BLUE, "未入力": "#A9D18E", "入力なし": "#FFFFFF", "出勤未提出": "#B4A7D6", "確定": RES_BLUE, "ネット予約リセット済": "#FFFFFF" };
export const MEDIA_OPTS = ["", "ヘブン", "タウン", "OHP", "フーコレ", "ぴゅあらば", "デリじゃ", "風じゃ", "カクブツ", "アソビーノ", "呼べるホテル", "ネット検索", "友人紹介", "ココより", "不明"];
export const STATUS2_OPTS = ["", "メール済み", "電話済み"];
// 以前に自由入力された値が選択肢に無い場合も、消さずに表示できるよう選択肢へ加える
const withLegacy = (opts, v) => (v && !opts.includes(v) ? [...opts, v] : opts);

// Enterキーで移動する順番(Excel感覚の入力用)。最後の退出まで行ったら次の行の時間へ。
const ENTER_NAV_ORDER = ["time", "depart", "cast", "kaiin", "shimeiType", "name", "tel", "hotel", "kotsu", "course", "taishutsu"];
function handleEnterNav(e) {
  if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.nativeEvent?.isComposing || e.keyCode === 229) return; // 日本語変換の確定Enterでは移動しない
  const key = e.target?.getAttribute?.("data-cell");
  if (!key) return;
  const sep = key.indexOf(":");
  const row = Number(key.slice(0, sep)), field = key.slice(sep + 1);
  const pos = ENTER_NAV_ORDER.indexOf(field);
  if (pos < 0) return;
  e.preventDefault();
  const tryFocus = (r, p) => {
    const el = document.querySelector(`[data-cell="${r}:${ENTER_NAV_ORDER[p]}"]`);
    if (el) { el.focus(); if (el.select && el.tagName === "INPUT") el.select(); return true; }
    return false;
  };
  // 次の項目へ(見つからない項目は飛ばす)。最後なら次の行の先頭へ
  for (let p = pos + 1; p < ENTER_NAV_ORDER.length; p++) if (tryFocus(row, p)) return;
  tryFocus(row + 1, 0);
}

// ===== 受付入力モーダル用の入力部品(ファイル直下で定義して、入力中にフォーカスが外れないようにする) =====
const ENTRY_INP = { width: "100%", padding: "8px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 14, boxSizing: "border-box", background: "#FFF", color: COLORS.textMain };
function EntryF({ label, children, wide2 }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, gridColumn: wide2 ? "span 2" : undefined, minWidth: 0 }}>
      <span style={{ fontSize: 11.5, color: COLORS.textSub, fontWeight: 600 }}>{label}</span>
      {children}
    </label>
  );
}
function EntrySel({ d, on, field, options, bg }) {
  return (
    <select value={d[field] ?? ""} onChange={(e) => on({ [field]: e.target.value })} style={{ ...ENTRY_INP, background: bg || "#FFF" }}>
      {options.map((o) => <option key={o} value={o}>{o === "" ? "-" : o}</option>)}
    </select>
  );
}
function EntryTxt({ d, on, field, placeholder, style }) {
  return <input value={d[field] ?? ""} placeholder={placeholder} onChange={(e) => on({ [field]: e.target.value })} style={{ ...ENTRY_INP, ...(style || {}) }} />;
}
function EntrySec({ title, children }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: COLORS.accent, margin: "4px 0 8px", borderLeft: `3px solid ${COLORS.accent}`, paddingLeft: 8 }}>{title}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 10 }}>{children}</div>
    </div>
  );
}

export function UketsukeTab({ casts, courses, options, drivers, transportFees, myName }) {
  const [sheetKey, setSheetKey] = useState("hitozuma");
  const [dateStr, setDateStr] = useState(isoDate(new Date()));
  const [sheet, setSheetState] = useState(emptySheet());
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState("");
  const [session, setSession] = useState(undefined); // undefined=確認中 / null=未ログイン
  const [peers, setPeers] = useState([]); // 同じ表を開いている他の人 [{key,name,color,cell}]
  const sheetRef = useRef(sheet);   // 画面に表示している最新のシート
  const baseRef = useRef(sheet);    // サーバーと一致していると考えているシート(差分の基準)
  const sidRef = useRef("");        // 開いている表のID 例 "hitozuma:2026-12-10"
  const loadSeq = useRef(0);
  const flushTimer = useRef(null);
  const flushChain = useRef(Promise.resolve());
  const channelRef = useRef(null);
  const clientId = useRef(uuid()).current;
  const by = `${myName || "本部"}|${clientId}`;
  const setSheet = (next) => { sheetRef.current = next; setSheetState(next); };
  // 元に戻す(Undo)/やり直し(Redo)用の履歴。自分の変更の「前/後」を持ち、その差分だけを取り消す(他の人の変更は巻き込まない)。
  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  const [canUndo, setCanUndo] = useState(false);
  const topScrollRef = useRef(null);
  const bodyScrollRef = useRef(null);
  const syncingRef = useRef(false); // 相互onScrollの無限ループ防止
  const syncFromTop = (e) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    if (bodyScrollRef.current) bodyScrollRef.current.scrollLeft = e.target.scrollLeft;
    syncingRef.current = false;
  };
  const syncFromBody = (e) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    if (topScrollRef.current) topScrollRef.current.scrollLeft = e.target.scrollLeft;
    syncingRef.current = false;
  };
  const flash = (t, ms = 1200) => { setMsg(t); setTimeout(() => setMsg(""), ms); };

  // ---- ログイン状態 ----
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s || null));
    return () => sub.subscription.unsubscribe();
  }, []);

  // ---- サーバーから表を取得(createがtrueなら、無い場合は旧データの取り込み or 空の表を作る) ----
  const fetchServerSheet = async (sid, create) => {
    const getRows = () => supabase.from("uketsuke_rows").select("id,pos,data").eq("sheet_key", sid).order("pos");
    let { data: rows, error } = await getRows();
    if (error) throw error;
    if (!rows.length && create) {
      let imported = 0;
      try { // 旧システム(Upstash)に保存されたその日の表があれば取り込む(初回のみ)
        const d = await fetch(`/api/state?key=uketsuke:${sid}`).then((r) => r.json());
        if (d?.value?.rows?.length) {
          const r = await supabase.rpc("uk_import_sheet", { p_sheet_key: sid, p_header: d.value.header || {}, p_rows: d.value.rows.map(stripMeta) });
          if (!r.error) imported = r.data || 0;
        }
      } catch { /* 取り込みできなくても空の表で開く */ }
      if (!imported) {
        const r = await supabase.rpc("uk_init_sheet", { p_sheet_key: sid, p_count: ROWS });
        if (r.error) throw r.error;
      }
      ({ data: rows, error } = await getRows());
      if (error) throw error;
    }
    if (!rows.length) return null;
    const hq = await supabase.from("uketsuke_headers").select("data").eq("sheet_key", sid).maybeSingle();
    let header = hq.data?.data || {};
    if (create && Object.keys(header).length === 0) { // 上部欄の既定値を初回だけ保存する
      header = emptySheet().header;
      await supabase.rpc("uk_patch_header", { p_sheet_key: sid, p_patch: header });
    }
    return { rows: rows.map((r) => rowFromDb(r, emptyRow)), header };
  };

  const loadSheet = async () => {
    const seq = ++loadSeq.current;
    const sid = `${sheetKey}:${dateStr}`;
    setLoaded(false);
    try {
      const sv = await fetchServerSheet(sid, true);
      if (seq !== loadSeq.current) return;
      const sh = { header: { ...emptySheet().header, ...(sv?.header || {}) }, rows: sortByPos(sv?.rows || []) };
      sidRef.current = sid;
      baseRef.current = sh;
      setSheet(sh);
      setLoaded(true);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setMsg("読み込みに失敗しました。更新ボタンを押してください");
      setLoaded(true);
    }
  };
  // 手動更新・再接続時: 自分の未保存の変更は残したまま、サーバーの最新状態を取り込む
  const reloadSheet = async (silent) => {
    const sid = sidRef.current;
    if (!sid) { loadSheet(); return; }
    try {
      const sv = await fetchServerSheet(sid, false);
      if (!sv || sid !== sidRef.current) return;
      const m = mergeSnapshot(sheetRef.current, baseRef.current, sv.rows, { ...emptySheet().header, ...sv.header });
      baseRef.current = m.base;
      setSheet(m.sheet);
      if (silent !== true) flash("最新の状態に更新しました");
    } catch { if (silent !== true) setMsg("更新に失敗しました"); }
  };

  // ---- 保存: 基準(base)との差分だけをまとめて1回で送る ----
  const flushNow = async () => {
    const sid = sidRef.current;
    const snapshot = sheetRef.current, base = baseRef.current;
    if (!sid) return;
    const diff = diffSheet(base, snapshot);
    if (isEmptyDiff(diff)) return;
    const args = toRpcArgs(diff, base.rows);
    const { error } = await supabase.rpc("uk_apply", { p_sheet_key: sid, p_by: by, ...args });
    if (error) {
      setMsg("保存に失敗しました。再試行します…");
      clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(scheduleFlushNow, 3000);
      return;
    }
    if (sid !== sidRef.current) return; // 送信中に別の表へ切り替えた
    // 送信できた内容を基準に反映。サーバーで確定した並び順(_pos)も揃える
    const posOf = new Map();
    diff.inserts.forEach((r, i) => posOf.set(r._id, args.p_inserts[i].pos));
    if (diff.order) diff.order.forEach((id, i) => posOf.set(id, i + 1));
    const fixPos = (sh) => (posOf.size ? { ...sh, rows: sh.rows.map((r) => (posOf.has(r._id) ? { ...r, _pos: posOf.get(r._id) } : r)) } : sh);
    baseRef.current = fixPos(applyDiff(baseRef.current, diff));
    if (posOf.size) setSheet(fixPos(sheetRef.current));
    sendPing(`uk:${sid}`); // ドライバー・キャストのポータルに変更を知らせる
    flash("保存しました");
  };
  const scheduleFlushNow = () => { flushChain.current = flushChain.current.then(flushNow).catch(() => {}); };
  const scheduleFlush = () => {
    clearTimeout(flushTimer.current);
    flushTimer.current = setTimeout(scheduleFlushNow, 350);
  };

  // シート・日付・ログイン状態が変わったら読み込み直し。表を離れるときは未保存の変更を先に送る。
  useEffect(() => {
    if (!session) return undefined;
    loadSheet();
    undoStackRef.current = [];
    redoStackRef.current = [];
    setCanUndo(false);
    return () => { clearTimeout(flushTimer.current); scheduleFlushNow(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetKey, dateStr, session?.user?.id]);

  // ---- リアルタイム受信(他の人の変更を取り込む) + 編集中セルの共有(Presence) ----
  useEffect(() => {
    if (!session || !loaded) return undefined;
    const sid = `${sheetKey}:${dateStr}`;
    if (sid !== sidRef.current) return undefined;
    const apply = (sh, base) => { baseRef.current = base; setSheet(sh); };
    const insertSorted = (rows, row) => {
      const i = rows.findIndex((r) => Number(r._pos) > Number(row._pos));
      return i < 0 ? [...rows, row] : [...rows.slice(0, i), row, ...rows.slice(i)];
    };
    const onRow = (payload) => {
      const cur = sheetRef.current, base = baseRef.current;
      if (payload.eventType === "DELETE") {
        const id = payload.old?.id;
        if (!id || !base.rows.some((r) => r._id === id)) return;
        apply({ ...cur, rows: cur.rows.filter((r) => r._id !== id) }, { ...base, rows: base.rows.filter((r) => r._id !== id) });
        return;
      }
      const nr = payload.new;
      if (!nr || nr.sheet_key !== sid) return;
      const remote = rowFromDb(nr, emptyRow);
      const brow = base.rows.find((r) => r._id === remote._id);
      const lrow = cur.rows.find((r) => r._id === remote._id);
      if (!brow) { // 他の人が追加した行(自分の追加の反射は lrow があるので base にだけ入れる)
        apply(lrow ? cur : { ...cur, rows: insertSorted(cur.rows, remote) }, { ...base, rows: insertSorted(base.rows, remote) });
        return;
      }
      const posChanged = Number(remote._pos) !== Number(brow._pos);
      if (!posChanged && nr.updated_by === by) return; // 自分の保存の反射は無視
      const merged = lrow ? mergeRow(lrow, brow, remote) : remote;
      let sRows = cur.rows.map((r) => (r._id === remote._id ? merged : r));
      let bRows = base.rows.map((r) => (r._id === remote._id ? remote : r));
      if (posChanged) { sRows = sortByPos(sRows); bRows = sortByPos(bRows); }
      apply({ ...cur, rows: sRows }, { ...base, rows: bRows });
    };
    const onHeader = (payload) => {
      const nd = payload.new?.data;
      if (!nd || payload.new.sheet_key !== sid) return;
      const cur = sheetRef.current, base = baseRef.current;
      const header = { ...nd };
      for (const k of new Set([...Object.keys(cur.header || {}), ...Object.keys(base.header || {})])) {
        if (JSON.stringify(cur.header?.[k]) !== JSON.stringify(base.header?.[k])) { if (cur.header?.[k] === undefined) delete header[k]; else header[k] = cur.header[k]; }
      }
      apply({ ...cur, header }, { ...base, header: { ...nd } });
    };
    let first = true;
    const ch = supabase.channel(`uk:${sid}`, { config: { presence: { key: clientId } } })
      .on("postgres_changes", { event: "*", schema: "public", table: "uketsuke_rows", filter: `sheet_key=eq.${sid}` }, onRow)
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "uketsuke_rows" }, onRow)
      .on("postgres_changes", { event: "*", schema: "public", table: "uketsuke_headers", filter: `sheet_key=eq.${sid}` }, onHeader)
      .on("presence", { event: "sync" }, () => {
        const st = ch.presenceState();
        setPeers(Object.entries(st).filter(([k]) => k !== clientId).map(([k, v]) => ({ key: k, ...(v[v.length - 1] || {}) })));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          ch.track({ name: myName || "本部", color: peerColorOf(myName || clientId), cell: null });
          if (!first) reloadSheet(true); // 接続が切れて復帰したときは取りこぼしを補う
          first = false;
        }
      });
    channelRef.current = ch;
    const onVisible = () => { if (document.visibilityState === "visible") reloadSheet(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      channelRef.current = null;
      setPeers([]);
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, session?.user?.id, sheetKey, dateStr]);

  // 変更を反映して保存予約(履歴には「変更前/変更後」を積む)
  const save = (next) => {
    const withIds = { ...next, rows: ensureIds(next.rows) };
    const cur = sheetRef.current;
    if (isEmptyDiff(diffSheet(cur, withIds))) { setSheet(withIds); return; }
    undoStackRef.current = [...undoStackRef.current, { before: cur, after: withIds }].slice(-30);
    redoStackRef.current = [];
    setCanUndo(true);
    setSheet(withIds);
    scheduleFlush();
  };

  // 元に戻す: 自分の直前の変更だけを取り消す(その後に他の人が変更した内容は残る)
  const undoLastChange = () => {
    const stack = undoStackRef.current;
    const e = stack[stack.length - 1];
    if (!e) { flash("元に戻せる自分の変更がありません", 1500); return; }
    undoStackRef.current = stack.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, e].slice(-30);
    setCanUndo(undoStackRef.current.length > 0);
    setSheet(applyDiff(sheetRef.current, invertDiff(e.before, e.after)));
    scheduleFlush();
    flash("元に戻しました");
  };

  const setRow = (i, key, val) => {
    const rows = sheet.rows.map((r, idx) => idx === i ? { ...r, [key]: val } : r);
    save({ ...sheet, rows });
  };
  // キャストを選んだら、そのキャストの設定済み待機場・備考1/2も自動で入れる(既に入力済みの内容は上書きしない)
  // キャスト名(手入力)と一覧のキャスト名を、前後の空白を無視して照合する
  const findCastByName = (name) => {
    const n = String(name || "").trim();
    if (!n) return undefined;
    return casts.find((c) => castFullName(c).trim() === n);
  };
  const setCastForRow = (i, castName) => {
    // キャスト名を空にした場合は、そのキャストに紐づいて自動入力されていた待機場・備考(左右)もまとめてクリアする
    if (!castName) {
      const rows = sheet.rows.map((r, idx) => idx === i ? {
        ...r, cast: "", taiki: "", bikoR: "", bikoR2: "",
      } : r);
      save({ ...sheet, rows });
      return;
    }
    const matched = findCastByName(castName);
    const rows = sheet.rows.map((r, idx) => idx === i ? {
      ...r, cast: castName,
      taiki: matched?.taikiba || r.taiki,
      bikoR: r.bikoR || matched?.biko1 || "",
      bikoR2: r.bikoR2 || matched?.biko2 || "",
    } : r);
    save({ ...sheet, rows });
  };
  const setRowStyle = (i, key, styleObj) => {
    const rows = sheet.rows.map((r, idx) => idx === i ? { ...r, styles: { ...(r.styles || {}), [key]: styleObj } } : r);
    save({ ...sheet, rows });
  };

  // ============================================================
  // セル選択・上部ツールバー(太字/背景色/文字色)・右クリックメニュー(コピー/ペースト/削除)
  // ============================================================
  const [selectedCell, setSelectedCell] = useState(null); // "rowIdx:field"
  const [clipboard, setClipboard] = useState(null); // { value, styles }
  const [menu, setMenu] = useState(null); // { x, y, rowIdx, field }
  // 自分が選んでいるセルを他の人に共有(色枠で見える)
  useEffect(() => {
    const ch = channelRef.current;
    if (!ch) return;
    const idx = selectedCell ? selectedCell.indexOf(":") : -1;
    const row = idx > 0 ? sheetRef.current.rows[Number(selectedCell.slice(0, idx))] : null;
    ch.track({ name: myName || "本部", color: peerColorOf(myName || clientId), cell: row ? `${row._id}:${selectedCell.slice(idx + 1)}` : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCell]);
  // 他の人の編集中セルを「行番号:項目」に変換(行が並び替えられても追従する)
  PEER_CELLS = {};
  for (const p of peers) {
    if (!p.cell) continue;
    const k = p.cell.indexOf(":");
    const ri = sheet.rows.findIndex((r) => r._id === p.cell.slice(0, k));
    if (ri >= 0) PEER_CELLS[`${ri}:${p.cell.slice(k + 1)}`] = { name: p.name, color: p.color };
  }

  const selectCell = (cellKey) => setSelectedCell(cellKey);
  const openCellMenu = (rowIdx, field, x, y) => setMenu({ x, y, rowIdx, field });
  const closeMenu = () => setMenu(null);

  const parseCellKey = (key) => {
    if (!key) return null;
    const idx = key.indexOf(":");
    return { rowIdx: Number(key.slice(0, idx)), field: key.slice(idx + 1) };
  };

  // 選択中セルの現在のスタイルを更新(上部ツールバーから呼ぶ)
  const applyStyleToSelected = (patch) => {
    const cell = parseCellKey(selectedCell);
    if (!cell) return;
    const row = sheet.rows[cell.rowIdx];
    const cur = row?.styles?.[cell.field] || {};
    setRowStyle(cell.rowIdx, cell.field, { ...cur, ...patch });
  };
  const currentSelectedStyle = () => {
    const cell = parseCellKey(selectedCell);
    if (!cell) return {};
    const row = sheet.rows[cell.rowIdx];
    return row?.styles?.[cell.field] || {};
  };

  const copySelected = () => {
    const cell = parseCellKey(menu ? `${menu.rowIdx}:${menu.field}` : selectedCell);
    if (!cell) { closeMenu(); return; }
    const row = sheet.rows[cell.rowIdx];
    setClipboard({ value: row?.[cell.field] ?? "", styles: row?.styles?.[cell.field] || null });
    try { navigator.clipboard?.writeText(String(row?.[cell.field] ?? "")); } catch (e) {}
    closeMenu();
  };
  // 値だけをセルに書き込む(色は変えない)。外部(Excel・メモ帳等)からの貼り付け用。
  const pasteValueToCell = (rowIdx, field, value) => {
    const rows = sheet.rows.map((r, idx) => idx === rowIdx ? { ...r, [field]: value } : r);
    save({ ...sheet, rows });
  };
  const pasteToSelected = async () => {
    const cell = parseCellKey(menu ? `${menu.rowIdx}:${menu.field}` : selectedCell);
    if (!cell) { closeMenu(); return; }
    if (clipboard) {
      // このシステム内でコピーした内容があれば、値と色をまとめて貼り付ける(従来通り)
      const rows = sheet.rows.map((r, idx) => idx === cell.rowIdx ? {
        ...r, [cell.field]: clipboard.value,
        styles: { ...(r.styles || {}), [cell.field]: clipboard.styles },
      } : r);
      save({ ...sheet, rows });
      closeMenu();
      return;
    }
    // システム内クリップボードが空の場合、OS標準のクリップボード(Excel・メモ帳等からコピーした文字列)を読んで貼り付ける
    try {
      const text = await navigator.clipboard.readText();
      if (text) pasteValueToCell(cell.rowIdx, cell.field, text.trim());
    } catch (e) {
      setMsg("貼り付けできませんでした(ブラウザのクリップボード許可をご確認ください)");
      setTimeout(() => setMsg(""), 2000);
    }
    closeMenu();
  };
  const deleteSelected = () => {
    const cell = parseCellKey(menu ? `${menu.rowIdx}:${menu.field}` : selectedCell);
    if (!cell) { closeMenu(); return; }
    const rows = sheet.rows.map((r, idx) => idx === cell.rowIdx ? { ...r, [cell.field]: "" } : r);
    save({ ...sheet, rows });
    closeMenu();
  };

  // ===== 基本のショートカットキー(Excel・スプレッドシートと同じ感覚) =====
  // Ctrl+C / Ctrl+X / Ctrl+V : セル単位でコピー・切り取り・貼り付け(他のアプリとの間でも可)。
  //   文字の一部を選択している時や、他アプリからの文字貼り付けは通常どおりの動き。
  // Ctrl+Z : 元に戻す / Ctrl+Y・Ctrl+Shift+Z : やり直し / Ctrl+B : 太字 / Ctrl+S : 保存(自動保存の表示)
  // (Ctrl+A全選択・Ctrl+F検索などはブラウザの標準のまま)
  const redoLastChange = () => {
    const e = redoStackRef.current[redoStackRef.current.length - 1];
    if (!e) { flash("やり直せる操作がありません", 1500); return; }
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current, e].slice(-30);
    setCanUndo(true);
    setSheet(applyDiff(sheetRef.current, diffSheet(e.before, e.after)));
    scheduleFlush();
    flash("やり直しました");
  };
  useEffect(() => {
    const cellKeyOf = (el) => (el && el.getAttribute && el.getAttribute("data-cell")) || null;
    const hasPartialTextSelection = (el) => {
      if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) return false;
      try {
        const s = el.selectionStart, t = el.selectionEnd;
        return s != null && t != null && s !== t && !(s === 0 && t === String(el.value).length);
      } catch (err) { return false; }
    };
    const cellValue = (cell) => String(sheet.rows[cell.rowIdx]?.[cell.field] ?? "");
    const copyCell = (cell, isCut, clipboardData) => {
      const value = cellValue(cell);
      if (clipboardData) clipboardData.setData("text/plain", value);
      else { try { navigator.clipboard?.writeText(value); } catch (err) {} }
      setClipboard({ value, styles: sheet.rows[cell.rowIdx]?.styles?.[cell.field] || null });
      if (isCut) save({ ...sheet, rows: sheet.rows.map((r, idx) => (idx === cell.rowIdx ? { ...r, [cell.field]: "" } : r)) });
    };
    const pasteInternal = (cell) => {
      save({ ...sheet, rows: sheet.rows.map((r, idx) => (idx === cell.rowIdx ? { ...r, [cell.field]: clipboard.value, styles: { ...(r.styles || {}), [cell.field]: clipboard.styles } } : r)) });
    };
    // 文字入力欄でのコピー・切り取り・貼り付け
    const onCopyOrCut = (e, isCut) => {
      const el = document.activeElement;
      const key = cellKeyOf(el);
      if (!key || el.tagName === "SELECT" || hasPartialTextSelection(el)) return; // 一部選択は通常の文字コピー
      e.preventDefault();
      copyCell(parseCellKey(key), isCut, e.clipboardData);
    };
    const onCopy = (e) => onCopyOrCut(e, false);
    const onCut = (e) => onCopyOrCut(e, true);
    const onPaste = (e) => {
      const el = document.activeElement;
      const key = cellKeyOf(el);
      if (!key || el.tagName === "SELECT") return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (clipboard && text === clipboard.value) { e.preventDefault(); pasteInternal(parseCellKey(key)); } // このシステム内のセルは色ごと貼る
      // それ以外(他アプリの文字)は通常どおりカーソル位置に貼り付け
    };
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (document.activeElement?.closest?.("[data-entry-modal]")) return; // 入力モーダル内は通常の動き
      const k = e.key.toLowerCase();
      const el = document.activeElement;
      const key = cellKeyOf(el);
      if (k === "z" && !e.shiftKey) { e.preventDefault(); undoLastChange(); }
      else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redoLastChange(); }
      else if (k === "b") {
        const target = key || selectedCell;
        if (!target) return;
        e.preventDefault();
        const cell = parseCellKey(target);
        const cur = sheet.rows[cell.rowIdx]?.styles?.[cell.field] || {};
        setRowStyle(cell.rowIdx, cell.field, { ...cur, bold: !cur.bold });
      }
      else if (k === "s") { e.preventDefault(); setMsg("自動で保存されています"); setTimeout(() => setMsg(""), 1500); }
      else if (key && el.tagName === "SELECT" && (k === "c" || k === "x")) { e.preventDefault(); copyCell(parseCellKey(key), k === "x", null); }
      else if (key && el.tagName === "SELECT" && k === "v") {
        e.preventDefault();
        const cell = parseCellKey(key);
        if (clipboard) pasteInternal(cell);
        else navigator.clipboard?.readText?.().then((t) => { if (t) pasteValueToCell(cell.rowIdx, cell.field, t.trim()); }).catch(() => {});
      }
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("keydown", onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCell, clipboard, sheet]);

  // 行の並び替え(ドラッグ&ドロップ)：fromIdxの行をtoIdxの位置へ移動
  const moveRow = (fromIdx, toIdx) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= sheet.rows.length || toIdx >= sheet.rows.length) return;
    const rows = [...sheet.rows];
    const [moved] = rows.splice(fromIdx, 1);
    rows.splice(toIdx, 0, moved);
    save({ ...sheet, rows });
  };
  // 行の削除(内容をクリアするのではなく、行自体を配列から取り除く。末尾に空行を1件補充して行数を維持)
  const deleteRow = (i) => {
    if (!window.confirm("この行のデータを削除します。よろしいですか？")) return;
    const rows = [...sheet.rows];
    rows.splice(i, 1);
    rows.push(emptyRow());
    save({ ...sheet, rows });
  };
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const rowRefs = useRef([]); // 各行のDOM要素(ドラッグ中に現在位置がどの行にあるか判定するため)

  // PC(マウス)・スマホ(タッチ)両対応のドラッグ処理。PointerEventで統一する(HTML5 D&DはiOS Safariで動かないため)
  const handlePointerMove = (clientY) => {
    const idx = rowRefs.current.findIndex((el) => {
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return clientY >= rect.top && clientY <= rect.bottom;
    });
    if (idx >= 0) setDragOverIdx(idx);
  };
  const draggingRef = useRef(false);
  const startDrag = (i) => (e) => {
    e.preventDefault();
    if (draggingRef.current) return; // タッチ+ポインタの二重発火防止
    draggingRef.current = true;
    setDragIdx(i);
    setDragOverIdx(i);
    const onMove = (ev) => {
      const y = ev.touches ? ev.touches[0].clientY : ev.clientY;
      handlePointerMove(y);
    };
    const onUp = () => {
      setDragIdx((curFrom) => {
        setDragOverIdx((curTo) => {
          if (curFrom != null && curTo != null) moveRow(curFrom, curTo);
          return null;
        });
        return null;
      });
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onUp);
      draggingRef.current = false;
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onUp);
  };
  const setHeader = (key, val) => save({ ...sheet, header: { ...sheet.header, [key]: val } });

  // 落とし・女子給を自動計算：落とし = コース料金 + 交通費 + 指名料(Fの選択に応じ) + オプション(未実装分は0)
  //  ※手動で上書きした値は、コース・指名種別・交通費のいずれかを再度変更するまで保持される
  // 行のキャストが対応可能なオプション名一覧(所属店舗×クラスに応じたもの。OP欄のプルダウン用)
  const optionsForRowCast = (castName) => {
    const cast = findCastByName(castName);
    if (!cast) return [""];
    const allowed = cast.allowedOptions || [];
    const matched = options.filter((o) => o.type === "extra" && allowed.includes(o.id));
    return ["", ...matched.map((o) => o.name)];
  };
  const optionPriceByName = (name) => {
    const found = options.find((o) => o.type === "extra" && o.name === name);
    return found ? found.price : 0;
  };
  // 指名料:今のシートの店舗×そのキャストのクラスの設定を使う(4種類それぞれ独立)。旧データ(共通)にも対応
  const findShimeiOpt = (row, kw) => {
    if (options.some((o) => o.type === "shimei")) {
      const cast = findCastByName(row.cast);
      const cls = cast ? castClassForShop(cast, sheetKey) : "standard";
      return options.find((o) => o.type === "shimei" && o.shop === sheetKey && o.castClass === cls && o.name.includes(kw));
    }
    return options.find((o) => !o.type && o.name.includes(kw));
  };
  const recalcRow = (row, idx, countsOverride) => {
    const counts = countsOverride || shimeiCounts; // モーダル入力時は下書きを含めた本数で判定
    const info = courseInfo(row.course, row.cast);
    const shimeiOpt = row.shimeiType === "写指" ? findShimeiOpt(row, "写指")
      : row.shimeiType === "本指" ? findShimeiOpt(row, "本指")
      : null;
    // 写指は落としに加算(設定の写指料金。未登録なら1,100円)。女子給には加算しない
    const shimeiPrice = row.shimeiType === "写指" ? (shimeiOpt ? Number(shimeiOpt.price) || 0 : 1100) : (Number(shimeiOpt?.price) || 0);
    const kotsu = Number(String(row.kotsu).replace(/[^0-9.-]/g, "")) || 0;
    const opTotal = [row.op1, row.op2, row.op3, row.op4].filter((n) => n && n !== "なし").reduce((sum, n) => sum + optionPriceByName(n), 0);
    // コース未選択でもOP・交通費・指名料だけで計算する(コース料金分は0として扱う)。
    // コースを選んでいれば従来通りコース料金+交通費+指名料+OPを合算する。
    const coursePrice = info ? info.price : 0;
    // 備考下段で選んだ割引(設定の割引一覧)の金額。落としから引く(女子給からは引かない)
    const dcAmt = row.biko2 ? Math.abs(Number(discountsForRowCast(row.cast).find((o) => o.name === row.biko2)?.price) || 0) : 0;
    const otoshi = coursePrice + kotsu + shimeiPrice + opTotal - dcAmt;
    // 女子給：博多ココ・スタンダードは報酬ランク別、それ以外は通常の女子給(コース未選択ならOPのみ加算)
    let baseJoshi = 0;
    if (info) {
      baseJoshi = info.joshi;
      if (info.joshiByRank) {
        const cast = findCastByName(row.cast);
        const rank = cast ? castRewardRank(cast) : "base";
        baseJoshi = info.joshiByRank[rank] ?? info.joshiByRank.base ?? 0;
      }
    }
    // 本日1本目(備考欄の自動-500表示)は、女子給からも雑費500円を控除する
    const bikoValue = row.biko || (idx != null && counts[idx] === 1 ? "-500" : "");
    let bikoDeduction = Number(String(bikoValue).replace(/[^0-9.-]/g, "")) || 0; // マイナス値としてそのまま加算(控除)
    // 備考下段の割引は上段に合算表示するが、女子給からは引かない(1本目の-500などの分だけ引く)
    if (dcAmt > 0) bikoDeduction = Math.min(0, bikoDeduction + dcAmt);
    // 人妻専科で指名の下欄が「本指」の場合、給与条件に応じて女子給に加算(クリア+2000円/新クリア+3000円)
    let honshimeiBonus = 0;
    if (sheetKey === "hitozuma" && row.shimeiType === "本指") {
      const cast = findCastByName(row.cast);
      if (cast) honshimeiBonus = castSalaryCondition(cast) === "shinclear" ? 3000 : 2000;
    }
    // 博多ココは指名の下欄が「本指」なら全員一律+2000円(キャスト未入力でも加算)
    if (sheetKey === "hakata" && row.shimeiType === "本指") honshimeiBonus = 2000;
    // 控除の下段(雑費などの自由入力)も女子給から引く(「1000」「-1000」どちらで入力しても1000円引く)
    const zappiAmt = Math.abs(Number(String(row.zappi || "").replace(/[^0-9.-]/g, "")) || 0);
    const joshi = baseJoshi + opTotal + bikoDeduction + honshimeiBonus - zappiAmt;
    return { ...row, otoshi: String(otoshi), joshi: String(joshi) };
  };
  // ---- 割引:備考(T列)の下段でプルダウン選択。割引額は上段(1本目なら-500)に合算し、女子給からも引く ----
  const discountsForRowCast = (castName) => {
    const cast = findCastByName(castName);
    return options.filter((o) => o.type === "discount" && o.shop === sheetKey && (!cast || o.castClass === castClassForShop(cast, sheetKey)));
  };
  const discountOptionsForRow = (row) => {
    const list = ["", ...new Set(discountsForRowCast(row.cast).map((o) => o.name))];
    if (row.biko2 && !list.includes(row.biko2)) list.push(row.biko2); // 以前の自由入力の値もそのまま表示
    return list;
  };
  const setDiscountForRow = (i, name) => {
    const rows = sheet.rows.map((r, idx) => {
      if (idx !== i) return r;
      const amt = name ? (discountsForRowCast(r.cast).find((o) => o.name === name)?.price || 0) : 0;
      const total = (shimeiCounts[idx] === 1 ? 500 : 0) + Math.abs(Number(amt) || 0); // 1本目の-500に割引額を合算
      return recalcRow({ ...r, biko2: name, biko: name && total > 0 ? `-${total}` : "" }, idx);
    });
    save({ ...sheet, rows });
  };
  // ===== 受付入力モーダル(新規受付・行番号クリックで編集)。項目は受付表と同じ =====
  const [entry, setEntry] = useState(null); // { idx, isNew, draft, dirty }
  const countsWithDraft = (draft, idx) => {
    const rows = [...sheet.rows];
    rows[idx] = draft;
    return computeShimeiCounts(rows);
  };
  const openNewEntry = () => {
    let idx = sheet.rows.findIndex((r) => !(r.cast || r.name || r.hotel || r.time || r.tel));
    if (idx < 0) idx = sheet.rows.length; // 空き行が無ければ最後に追加
    setEntry({ idx, isNew: true, draft: emptyRow(), dirty: false });
  };
  const openEntryModal = (i) => setEntry({ idx: i, isNew: false, draft: { ...emptyRow(), ...sheet.rows[i] }, dirty: false });
  const closeEntry = () => {
    if (entry?.dirty && !window.confirm("入力した内容を保存せずに閉じますか？")) return;
    setEntry(null);
  };
  // 料金に関わる項目は受付表と同じ計算(落とし・女子給・控除)をやり直す
  const PRICE_FIELDS = ["cast", "course", "kotsu", "shimeiType", "op1", "op2", "op3", "op4", "biko2", "zappi"];
  const updateDraft = (patch) => setEntry((e) => {
    let d = { ...e.draft, ...patch };
    if ("cast" in patch) {
      const name = String(patch.cast || "");
      if (!name.trim()) d = { ...d, taiki: "", bikoR: "", bikoR2: "" };
      else {
        const m = findCastByName(name);
        if (m) d = { ...d, taiki: m.taikiba || d.taiki, bikoR: d.bikoR || m.biko1 || "", bikoR2: d.bikoR2 || m.biko2 || "" };
      }
    }
    const counts = countsWithDraft(d, e.idx);
    if ("biko2" in patch || "cast" in patch) {
      const amt = d.biko2 ? Math.abs(Number(discountsForRowCast(d.cast).find((o) => o.name === d.biko2)?.price) || 0) : 0;
      const total = (counts[e.idx] === 1 ? 500 : 0) + amt;
      if ("biko2" in patch) d = { ...d, biko: d.biko2 && total > 0 ? `-${total}` : "" };
    }
    if (Object.keys(patch).some((k) => PRICE_FIELDS.includes(k))) d = recalcRow(d, e.idx, counts);
    return { ...e, draft: d, dirty: true };
  });
  const commitEntry = () => {
    const rows = [...sheet.rows];
    rows[entry.idx] = entry.draft;
    save({ ...sheet, rows });
    setMsg(entry.isNew ? `${entry.idx + 1}番に登録しました` : `${entry.idx + 1}番を更新しました`);
    setTimeout(() => setMsg(""), 1800);
    setEntry(null);
  };

  const setOpForRow = (i, field, val) => {
    const rows = sheet.rows.map((r, idx) => idx === i ? recalcRow({ ...r, [field]: val }, idx) : r);
    save({ ...sheet, rows });
  };
  const setCourseForRow = (i, code) => {
    const rows = sheet.rows.map((r, idx) => idx === i ? recalcRow({ ...r, course: code }, idx) : r);
    save({ ...sheet, rows });
  };
  const setShimeiTypeForRow = (i, val) => {
    const rows = sheet.rows.map((r, idx) => idx === i ? recalcRow({ ...r, shimeiType: val }, idx) : r);
    save({ ...sheet, rows });
  };
  const setKotsuForRow = (i, val) => {
    const rows = sheet.rows.map((r, idx) => idx === i ? recalcRow({ ...r, kotsu: val }, idx) : r);
    save({ ...sheet, rows });
  };

  const addRows = () => save({ ...sheet, rows: [...sheet.rows, ...Array.from({ length: 10 }, () => emptyRow())] });
  // 時間順ソート(入力済み行のみ対象。空行は末尾にまとめる。時間は"8:30"のような文字列を分換算して比較)
  const timeToMinutes = (t) => {
    // 全角数字・全角コロンで入力されるケースがあるため、半角に正規化してから時刻として解釈する
    const normalized = String(t || "").replace(/[０-９：]/g, (ch) => {
      if (ch === "：") return ":";
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); // 全角数字→半角数字
    });
    const m = normalized.match(/(\d{1,2}):(\d{2})/);
    if (!m) return null;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  };
  const sortByTime = () => {
    if (!window.confirm(`本日(${dateStr})の受付表を時間順にソートします。よろしいですか？`)) return;
    const filled = sheet.rows.filter((r) => r.cast || r.name || r.hotel || r.time);
    const empty = sheet.rows.filter((r) => !(r.cast || r.name || r.hotel || r.time));
    const sorted = [...filled].sort((a, b) => {
      const ma = timeToMinutes(a.time);
      const mb = timeToMinutes(b.time);
      if (ma == null && mb == null) return 0;
      if (ma == null) return 1;
      if (mb == null) return -1;
      return ma - mb;
    });
    save({ ...sheet, rows: [...sorted, ...empty] });
  };

  // 集計(落とし・女子給の合計)
  const totals = useMemo(() => {
    const num = (v) => { const n = Number(String(v).replace(/[^0-9.-]/g, "")); return isNaN(n) ? 0 : n; };
    return sheet.rows.reduce((a, r) => ({
      otoshi: a.otoshi + num(r.otoshi),
      joshi: a.joshi + num(r.joshi),
      count: a.count + (r.name || r.cast ? 1 : 0),
    }), { otoshi: 0, joshi: 0, count: 0 });
  }, [sheet.rows]);

  // 料金からカード総額(1.15倍)・手数料(差額=15%分)を自動計算
  const ryokinNum = Number(String(sheet.header.ryokin).replace(/[^0-9.-]/g, "")) || 0;
  const cardTotal = Math.round(ryokinNum * 1.15);
  const tesuryo = cardTotal - ryokinNum;

  // 指名数：同じキャストが上から何本目かを自動カウント(1本目=赤文字、2本目以降=緑背景+黒文字)
  const shimeiCounts = useMemo(() => computeShimeiCounts(sheet.rows), [sheet.rows]);

  const d = new Date(dateStr);
  const youbi = ["日", "月", "火", "水", "木", "金", "土"][d.getDay()];
  const wareki = d.getFullYear() - 2018; // 令和

  const castNames = ["", ...casts.filter((c) => castShops(c).includes(sheetKey)).map((c) => castFullName(c))];
  // 交通費の選択肢(店舗ごとに金額が異なる。1000円以上は選択後に黄色背景・赤文字で強調)
  const kotsuOptions = sheetKey === "hitozuma" ? ["0", "1100", "2200", "3300", "4400", "5500"] : ["0", "1000", "2000", "3000", "4000", "5000"];
  // 送迎交通費確認：地区名(区+地名/ホテル名)の選択肢と、選んだ地区に対応する金額
  const transportAreaLabels = [{ label: "", search: "" }, ...(transportFees || []).map((t) => ({ label: `${t.area} ${t.name}`, search: t.reading || "" }))];
  const transportFeeValue = (() => {
    const label = sheet.header.transportArea;
    if (!label) return null;
    const match = (transportFees || []).find((t) => `${t.area} ${t.name}` === label);
    return match ? match.price : null;
  })();
  const driverNames = ["", ...drivers.map((dr) => dr.name)];

  // 指定したキャスト名の所属店舗・クラスに応じたコース記号の選択肢を返す(未選択時は全件)
  const FREE_COURSE = "自由入力"; // コース選択の一番下：無料やカスタマイズ対応用の自由記述
  const coursesForCastName = (castName) => {
    const cast = findCastByName(castName);
    if (!cast) return ["", ...courses.map((c) => c.code), FREE_COURSE];
    // 今開いているシート(sheetKey=人妻専科/博多ココ)における、このキャストのクラスだけを見る。
    // 以前は店舗共通のcastClassだけで判定していたため、2店舗所属で店舗ごとにクラスが違うキャストの場合、
    // 両店舗ぶんのコースが混ざって出てしまうことがあった。
    const cls = castClassForShop(cast, sheetKey);
    if (!castShops(cast).includes(sheetKey)) return ["", ...courses.filter((c) => !cast.inboundNg || !String(c.code || "").toUpperCase().startsWith("I")).map((c) => c.code), FREE_COURSE];
    // インバウンド不可(キャスト一覧でチェックを外した)のキャストには「I」から始まるコース(インバウンド料金)を出さない
    const matched = courses.filter((c) => c.castClass === cls && c.shop === sheetKey && (!cast.inboundNg || !String(c.code || "").toUpperCase().startsWith("I")));
    return ["", ...matched.map((c) => c.code), FREE_COURSE];
  };
  // コース記号(code)は店舗・クラスをまたいで重複しうる(例:人妻専科と博多ココの両方に"60"がある)ため、
  // キャスト名から所属店舗・クラスを特定し、その範囲内で検索する(見つからなければ記号のみで検索するフォールバック)
  const courseInfo = (code, castName) => {
    const cast = castName ? findCastByName(castName) : null;
    if (cast) {
      // 今開いているシート(sheetKey)における、このキャストのクラス・店舗だけに絞って検索する
      const cls = castClassForShop(cast, sheetKey);
      const scoped = courses.find((c) => c.code === code && c.castClass === cls && c.shop === sheetKey);
      if (scoped) return scoped;
    }
    return courses.find((c) => c.code === code);
  };

  // 1セットの高さ
  const ROW_H = 26;

  if (session === undefined) return <div style={{ textAlign: "center", color: COLORS.textSub, padding: 40 }}>読み込み中…</div>;
  if (!session) return <OfficeLogin title="受付表" />;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
        <SectionTitle>受付表</SectionTitle>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, color: COLORS.accent }}>{msg}</span>
          {peers.map((p) => (
            <span key={p.key} title={`${p.name}さんがこの表を開いています`} style={{ fontSize: 11, fontWeight: 700, color: p.color, whiteSpace: "nowrap" }}>● {p.name}</span>
          ))}
          <button onClick={openNewEntry} style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}>＋ 新規受付</button>
          <button onClick={reloadSheet} style={{ padding: "7px 12px", borderRadius: 8, border: `1px solid ${COLORS.accent}`, background: "transparent", color: COLORS.accent, fontWeight: 700, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}>🔄 更新</button>
          <button onClick={undoLastChange} disabled={!canUndo} title="自分が行った直前の変更を取り消します(Ctrl+Z)"
            style={{ padding: "7px 12px", borderRadius: 8, border: `1px solid ${canUndo ? COLORS.red : COLORS.border}`, background: "transparent", color: canUndo ? COLORS.red : "#C7CFD8", fontWeight: 700, fontSize: 12.5, cursor: canUndo ? "pointer" : "default", whiteSpace: "nowrap" }}>↩ 元に戻す</button>
          <button onClick={sortByTime} style={{ padding: "7px 12px", borderRadius: 8, border: `1px solid ${COLORS.accent}`, background: "transparent", color: COLORS.accent, fontWeight: 700, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}>⏱ 時間順にソート</button>
          <input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)}
            style={{ padding: "7px 10px", borderRadius: 8, border: `1px solid ${COLORS.border}`, fontSize: 13, fontWeight: 700, color: COLORS.textMain, background: "#FFF" }} />
        </div>
      </div>

      {/* カラーツールバー：太字・背景色・文字色(選択中セルに適用) */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 10px", background: "#F4F6F9", borderRadius: 8, marginTop: 8, marginBottom: 4 }}>
        <button onClick={() => applyStyleToSelected({ bold: !currentSelectedStyle().bold })} disabled={!selectedCell}
          style={{ width: 30, height: 26, borderRadius: 6, border: `1.5px solid ${currentSelectedStyle().bold ? COLORS.accent : COLORS.border}`, background: currentSelectedStyle().bold ? COLORS.accentBg : "#FFF", fontWeight: 700, fontSize: 13, cursor: selectedCell ? "pointer" : "default", opacity: selectedCell ? 1 : 0.4 }}>B</button>
        <div style={{ width: 1, height: 20, background: COLORS.border }} />
        <span style={{ fontSize: 10.5, color: COLORS.textSub, fontWeight: 600 }}>背景</span>
        {BG_SWATCHES.map((c) => (
          <button key={c || "none"} onClick={() => applyStyleToSelected({ bg: c })} disabled={!selectedCell} title={c || "なし"}
            style={{ width: 20, height: 20, borderRadius: 4, cursor: selectedCell ? "pointer" : "default", opacity: selectedCell ? 1 : 0.4,
              background: c || "repeating-conic-gradient(#eee 0% 25%, #fff 0% 50%) 50% / 6px 6px",
              border: c === currentSelectedStyle().bg ? `2px solid ${COLORS.accent}` : "1px solid #D8DEE6" }} />
        ))}
        <div style={{ width: 1, height: 20, background: COLORS.border }} />
        <span style={{ fontSize: 10.5, color: COLORS.textSub, fontWeight: 600 }}>文字</span>
        {TEXT_SWATCHES.map((c) => (
          <button key={c || "none"} onClick={() => applyStyleToSelected({ color: c })} disabled={!selectedCell} title={c || "既定"}
            style={{ width: 20, height: 20, borderRadius: 4, cursor: selectedCell ? "pointer" : "default", opacity: selectedCell ? 1 : 0.4,
              background: c || "repeating-conic-gradient(#eee 0% 25%, #fff 0% 50%) 50% / 6px 6px",
              border: c === currentSelectedStyle().color ? `2px solid ${COLORS.accent}` : "1px solid #D8DEE6",
              color: c || "#000", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>{c ? "A" : ""}</button>
        ))}
        {!selectedCell && <span style={{ fontSize: 11, color: COLORS.textSub }}>※セルをクリックすると色を変更できます</span>}
      </div>

      {/* シート(店舗)切り替え */}
      <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
        {SHEETS.map((s) => (
          <button key={s.key} onClick={() => setSheetKey(s.key)}
            style={{
              padding: "8px 20px", borderRadius: "8px 8px 0 0", border: `1px solid ${COLORS.border}`,
              borderBottom: sheetKey === s.key ? "none" : `1px solid ${COLORS.border}`,
              background: sheetKey === s.key ? "#FFF" : "#EDF3FA",
              color: sheetKey === s.key ? COLORS.accent : COLORS.textSub,
              fontWeight: 700, fontSize: 13, cursor: "pointer", position: "relative", top: 1,
            }}>{s.label}</button>
        ))}
      </div>

      {!loaded ? (
        <div style={{ textAlign: "center", color: COLORS.textSub, padding: 40 }}>読み込み中…</div>
      ) : (
      <Card style={{ padding: 0, overflow: "hidden" }}>
        {/* 上側スクロールバー(PC版で横スクロールしやすいように・下側と連動) */}
        <div className="top-scrollbar-pc" ref={topScrollRef} onScroll={syncFromTop} style={{ overflowX: "auto", overflowY: "hidden", height: 16 }}>
          <div style={{ minWidth: 2226, height: 1 }} />
        </div>
        <div className="table-scroll" ref={bodyScrollRef} onScroll={syncFromBody} onKeyDown={handleEnterNav}
          style={{ overflowX: "auto", overflowY: "auto", maxHeight: "max(360px, calc(100dvh - 190px))" }}>
          {/* 表の中だけで上下スクロールさせ、横スクロールバーを常に画面内に表示する。見出し行は上に固定(スプレッドシートと同じ) */}
          <div style={{ minWidth: 2226 }}>

            {/* ===== ヘッダー部(1〜3行目) ===== */}
            <div style={{ display: "flex", borderBottom: `1px solid ${COLORS.border}`, background: "#FFF" }}>
              {/* A: 総務項目欄(待機場の左) */}
              <div style={{ width: W.bikoL, minWidth: W.bikoL, background: "#FFFFFF", borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Cell value={sheet.header.soumukou} onChange={(v) => setHeader("soumukou", v)} width={W.bikoL - 2} bg="#FFFFFF" bold />
              </div>
              {/* 待機場ラベル */}
              <div style={{ width: W.taiki, minWidth: W.taiki, fontSize: 10, fontWeight: 700, color: COLORS.textSub, display: "flex", alignItems: "center", justifyContent: "center", borderRight: `1px solid ${COLORS.border}`, background: "#F4F6F9" }}>待機場</div>
              {/* 送迎交通費確認 */}
              <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
                <div style={{ display: "flex", borderBottom: `1px solid ${COLORS.border}`, minHeight: 26, alignItems: "center" }}>
                  <div style={{ width: 300, fontSize: 11, fontWeight: 700, color: "#1F4E9C", background: "#DEEAF6", padding: "4px 8px", borderRight: `1px solid ${COLORS.border}` }}>送迎交通費確認→</div>
                  <div style={{ width: 180, borderRight: `1px solid ${COLORS.border}` }}>
                    <AutoCompleteCell
                      value={sheet.header.transportArea}
                      onChange={(v) => setHeader("transportArea", v)}
                      options={transportAreaLabels}
                      width={178} fontSize={11}
                    />
                  </div>
                  <div style={{ width: 90, fontSize: 11, fontWeight: 700, color: transportFeeValue != null ? "#1F4E9C" : COLORS.textSub, textAlign: "center", borderRight: `1px solid ${COLORS.border}` }}>
                    {transportFeeValue != null ? `¥${transportFeeValue.toLocaleString()}` : "#N/A"}
                  </div>
                  {/* 日付 */}
                  <div style={{ display: "flex", alignItems: "center", gap: 2, padding: "0 10px", borderRight: `1px solid ${COLORS.border}` }}>
                    <span style={{ fontSize: 15, fontWeight: 700, color: COLORS.textMain }}>令和{wareki}年</span>
                    <span style={{ fontSize: 15, fontWeight: 700, marginLeft: 10 }}>{d.getMonth() + 1}月</span>
                    <span style={{ fontSize: 15, fontWeight: 700 }}>{d.getDate()}日</span>
                    <span style={{ fontSize: 14, fontWeight: 700, marginLeft: 6, color: COLORS.textSub }}>({youbi})</span>
                  </div>
                  {/* 集計(料金を入力するとカード総額・手数料が自動計算) */}
                  <div style={{ display: "flex", alignItems: "center" }}>
                    <div style={{ fontSize: 11, fontWeight: 700, background: "#FFFF00", padding: "5px 10px", borderRight: `1px solid ${COLORS.border}` }}>料金</div>
                    <Cell value={sheet.header.ryokin} onChange={(v) => setHeader("ryokin", v)} width={90} bg="#FFFF00" bold color="#C00000" placeholder="¥0" mono />
                    <div style={{ fontSize: 11, fontWeight: 700, background: "#FFFF00", padding: "5px 10px", borderRight: `1px solid ${COLORS.border}` }}>カード総額</div>
                    <div style={{ width: 90, padding: "5px 6px", background: "#FFFF00", color: "#C00000", fontWeight: 700, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", textAlign: "center", borderRight: `1px solid ${COLORS.border}` }}>¥{cardTotal.toLocaleString()}</div>
                    <div style={{ fontSize: 9.5, fontWeight: 700, background: "#FFFF00", padding: "5px 6px", borderRight: `1px solid ${COLORS.border}`, lineHeight: 1.1, textAlign: "center" }}>手数料<br />(15%)</div>
                    <div style={{ width: 80, padding: "5px 6px", background: "#FFFF00", color: COLORS.textMain, fontWeight: 700, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", textAlign: "center" }}>¥{tesuryo.toLocaleString()}</div>
                  </div>
                </div>
                {/* 寮滞在者 */}
                <div style={{ display: "flex", minHeight: 34, alignItems: "center" }}>
                  <input value={sheet.header.zairyou} onChange={(e) => setHeader("zairyou", e.target.value)}
                    placeholder="寮滞在者：〇〇【】〇〇【】 ※寮費0=無料 1=1,000円 2=2,000円"
                    style={{ width: "100%", padding: "5px 8px", border: "none", outline: "none", fontSize: 11.5, fontWeight: 700, color: "#1F4E9C", background: "transparent" }} />
                </div>
              </div>
            </div>

            {/* ===== 見出し行(4行目) ===== */}
            <div style={{ display: "flex", position: "sticky", top: 0, zIndex: 2 }}>
              <Th width={W.move} />
              <Th width={W.bikoL} />
              <Th width={W.taiki}>待機場</Th>
              <Th width={W.no}>番</Th>
              <Th width={W.time}>時間</Th>
              <Th width={W.cast}>キャスト</Th>
              <Th width={W.shimeiN} />
              <Th width={W.kaiin}>指名</Th>
              <Th width={W.name}>連絡先</Th>
              <Th width={W.kotsu}>交通費</Th>
              <Th width={W.course}>コース</Th>
              <Th width={W.op * 2}>OP</Th>
              <Th width={W.taishutsu}>退出</Th>
              <Th width={W.waribiki}>割引</Th>
              <Th width={W.otoshi}>落とし</Th>
              <Th width={W.joshi}>女子給</Th>
              <Th width={W.biko}>控除</Th>
              <Th width={W.okuri}>送り</Th>
              <Th width={W.mukae}>迎え</Th>
              <Th width={W.ryoshu}>領収書</Th>
              <Th width={W.bikoR}>NGデータ</Th>
              <Th width={W.memoR}>備考</Th>
              <Th width={W.method}>予約方法</Th>
              <Th width={W.net}>ネット予約</Th>
              <Th width={W.baitai}>媒体</Th>
              <Th width={W.status}>予約状況</Th>
            </div>

            {/* ===== 明細(2行1セット) ===== */}
            {sheet.rows.map((r, i) => (
              <div key={i}
                ref={(el) => { rowRefs.current[i] = el; }}
                style={{ display: "flex", borderBottom: `2px solid ${COLORS.border}`, background: dragIdx != null && dragOverIdx === i ? "#EAF3FF" : undefined, opacity: dragIdx === i ? 0.5 : 1 }}>
                {/* ドラッグハンドル(上)+削除ボタン(下) */}
                <div style={{ width: W.move, minWidth: W.move, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column", background: "#F4F6F9" }}>
                  <div
                    onPointerDown={startDrag(i)}
                    onTouchStart={startDrag(i)}
                    title="ドラッグで並び替え"
                    style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", cursor: "grab", color: COLORS.textSub, fontSize: 12, userSelect: "none", touchAction: "none" }}>⋮⋮</div>
                  <button onClick={() => deleteRow(i)} title="この行を削除"
                    style={{ flex: 1, border: "none", background: "none", cursor: "pointer", color: COLORS.red, fontSize: 12, padding: 0, borderTop: `1px solid ${COLORS.border}` }}>🗑</button>
                </div>
                {/* A 備考(左)・上下2段 */}
                <div style={{ width: W.bikoL, minWidth: W.bikoL, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                    {(() => {
                      // 左上の欄:プルダウン(お客様降ろし=黄色背景)+「自由入力」を選ぶとテキスト入力(白背景)に切り替わる
                      const v = r.bikoL || "";
                      const isDrop = v.trim() === "お客様降ろし";
                      const freeMode = v === "自由入力" || (v !== "" && !isDrop);
                      if (freeMode) return <Cell value={v === "自由入力" ? "" : v} onChange={(nv) => setRow(i, "bikoL", nv)} width={W.bikoL - 2} align="center" fontSize={11} placeholder="自由入力" bg="#FFFFFF" customStyle={r.styles?.["bikoL"]} cellKey={`${i}:bikoL`} selected={selectedCell === `${i}:bikoL`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "bikoL", x, y)} />;
                      return <SelCell value={v} onChange={(nv) => setRow(i, "bikoL", nv)} options={["", "お客様降ろし", "自由入力"]} width={W.bikoL - 2} fontSize={11} bg={isDrop ? "#FFFF00" : undefined} color="#000000" customStyle={r.styles?.["bikoL"]} cellKey={`${i}:bikoL`} selected={selectedCell === `${i}:bikoL`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "bikoL", x, y)} />;
                    })()}
                  </div>
                  <div style={{ height: ROW_H, display: "flex", alignItems: "center" }}>
                    {r.ryoshu === "発行" ? (
                      <div style={{ width: W.bikoL - 2, height: "100%", background: "#FF0000", color: "#000000", fontWeight: 700, fontSize: 11, display: "flex", alignItems: "center", justifyContent: "center" }}>発行</div>
                    ) : (
                      <Cell value={r.bikoL2} onChange={(v) => setRow(i, "bikoL2", v)} width={W.bikoL - 2} align="left" fontSize={11} customStyle={r.styles?.["bikoL2"]} cellKey={`${i}:bikoL2`} selected={selectedCell === `${i}:bikoL2`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "bikoL2", x, y)} />
                    )}
                  </div>
                </div>
                {/* B 待機場 */}
                <div style={{ width: W.taiki, minWidth: W.taiki, borderRight: `1px solid ${COLORS.border}`, background: "#FFFFFF", display: "flex", alignItems: "center" }}>
                  <Cell value={r.taiki} onChange={(v) => setRow(i, "taiki", v)} width={W.taiki - 2} bg="#FFFFFF" fontSize={10.5} bold customStyle={r.styles?.["taiki"]} cellKey={`${i}:taiki`} selected={selectedCell === `${i}:taiki`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "taiki", x, y)} />
                </div>
                {/* C 番号(クリックで入力画面を開く) */}
                <div onClick={() => openEntryModal(i)} title="クリックで入力画面を開く" style={{ cursor: "pointer", textDecoration: r.name || r.cast ? "underline" : "none", width: W.no, minWidth: W.no, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: COLORS.textMain }}>
                  {r.name || r.cast ? i + 1 : ""}
                </div>

                {/* D/E 時間(上下2段) */}
                <div style={{ width: W.time, minWidth: W.time, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                    <Cell value={r.time} onChange={(v) => setRow(i, "time", v)} width={W.time - 2} bold placeholder="8:30" mono fontSize={12}  customStyle={r.styles?.["time"]} cellKey={`${i}:time`} selected={selectedCell === `${i}:time`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "time", x, y)}/>
                  </div>
                  <div style={{ height: ROW_H, display: "flex", alignItems: "center" }}>
                    <SelCell value={r.depart} onChange={(v) => setRow(i, "depart", v)} options={["", "出発", "到着", "指定", "到着次第", "以降", "ごろ", "入室後出発"]} width={W.time - 2} fontSize={10} customStyle={r.styles?.["depart"]} cellKey={`${i}:depart`} selected={selectedCell === `${i}:depart`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "depart", x, y)} />
                  </div>
                </div>

                {/* F キャスト(結合・ダイヤモンドクラスは赤字) */}
                <div style={{ width: W.cast, minWidth: W.cast, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center", background: "#FFF" }}>
                  {(() => {
                    const castObj = casts.find((c) => castFullName(c).trim() === String(r.cast || "").trim());
                    const isDiamond = castObj && castClass(castObj) === "diamond";
                    return <Cell value={r.cast} onChange={(v) => setCastForRow(i, v)} placeholder="キャスト名" width={W.cast - 2} bold fontSize={10.5} color={isDiamond ? "#C00000" : undefined} customStyle={r.styles?.["cast"]} cellKey={`${i}:cast`} selected={selectedCell === `${i}:cast`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "cast", x, y)} />;
                  })()}
                </div>

                {/* G 指名数：同じキャストが本日何本目かを自動表示(1本目=赤文字/白背景、2本目以降=黒文字/緑背景) */}
                <div style={{ width: W.shimeiN, minWidth: W.shimeiN, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  {(() => {
                    const n = shimeiCounts[i];
                    const isFirst = n === 1;
                    const bg = n === 0 ? "#FFFFFF" : (isFirst ? "#FFFFFF" : "#A9D18E");
                    const color = n === 0 ? COLORS.textMain : (isFirst ? "#FF0000" : "#000000");
                    return (
                      <>
                        <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, background: bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <span style={{ fontWeight: 700, fontSize: 13, color }}>{n > 0 ? n : ""}</span>
                        </div>
                        <div style={{ height: ROW_H, background: "#FFFFFF" }} />
                      </>
                    );
                  })()}
                </div>

                {/* H 会員 / 本指・写指 */}
                <div style={{ width: W.kaiin, minWidth: W.kaiin, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, background: "#FFFFFF", display: "flex", alignItems: "center" }}>
                    <SelCell value={r.kaiin} onChange={(v) => setRow(i, "kaiin", v)} options={["", "新規", "会員"]} width={W.kaiin - 2} bg="#FFFFFF" bold fontSize={10} customStyle={r.styles?.["kaiin"]} cellKey={`${i}:kaiin`} selected={selectedCell === `${i}:kaiin`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "kaiin", x, y)} />
                  </div>
                  <div style={{ height: ROW_H, background: "#FFFFFF", display: "flex", alignItems: "center" }}>
                    <SelCell value={r.shimeiType} onChange={(v) => setShimeiTypeForRow(i, v)} options={["F", "写指", "本指"]} width={W.kaiin - 2} bg="#FFFFFF" bold fontSize={10} customStyle={r.styles?.["shimeiType"]} cellKey={`${i}:shimeiType`} selected={selectedCell === `${i}:shimeiType`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "shimeiType", x, y)} />
                  </div>
                </div>

                {/* J 氏名+電話番号 / ホテル名 */}
                <div style={{ width: W.name, minWidth: W.name, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                    <Cell value={r.name} onChange={(v) => setRow(i, "name", v)} width={100} align="center" bold fontSize={12} placeholder="やまもと" customStyle={r.styles?.["name"]} cellKey={`${i}:name`} selected={selectedCell === `${i}:name`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "name", x, y)} />
                    <Cell value={r.tel} onChange={(v) => setRow(i, "tel", v)} width={W.name - 102} align="center" mono fontSize={11.5} placeholder="09000000000" customStyle={r.styles?.["tel"]} cellKey={`${i}:tel`} selected={selectedCell === `${i}:tel`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "tel", x, y)} />
                  </div>
                  <div style={{ height: ROW_H, display: "flex", alignItems: "center" }}>
                    <Cell value={r.hotel} onChange={(v) => setRow(i, "hotel", v)} width={W.name - 2} bold fontSize={11.5} placeholder="ホテル名　部屋番号" color={String(r.hotel || "").includes("※") ? "#C00000" : undefined} customStyle={r.styles?.["hotel"]} cellKey={`${i}:hotel`} selected={selectedCell === `${i}:hotel`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "hotel", x, y)}/>
                  </div>
                </div>

                {/* M 交通費(結合・店舗別プルダウン。1000円以上は黄色背景+赤文字) */}
                <div style={{ width: W.kotsu, minWidth: W.kotsu, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  {(() => {
                    const kotsuNum = Number(String(r.kotsu).replace(/[^0-9.-]/g, "")) || 0;
                    const highlight = kotsuNum >= 1000;
                    return (
                      <SelCell value={r.kotsu || "0"} onChange={(v) => setKotsuForRow(i, v)} options={kotsuOptions} width={W.kotsu - 2} mono bold={highlight}
                        bg={highlight ? "#FFFF00" : undefined} color={highlight ? "#C00000" : undefined}
                        customStyle={r.styles?.["kotsu"]} cellKey={`${i}:kotsu`} selected={selectedCell === `${i}:kotsu`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "kotsu", x, y)} />
                    );
                  })()}
                </div>

                {/* N コース(結合・キャストの所属店舗/クラスに応じた選択肢。自由入力にも対応) */}
                <div style={{ width: W.course, minWidth: W.course, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  {(() => {
                    const opts = coursesForCastName(r.cast);
                    const isFreeMode = r.course === FREE_COURSE || (r.course && !opts.includes(r.course));
                    if (isFreeMode) {
                      return (
                        <Cell value={r.course === FREE_COURSE ? "" : r.course} onChange={(v) => setRow(i, "course", v)} width={W.course - 2} bold fontSize={11} placeholder="自由記述" customStyle={r.styles?.["course"]} cellKey={`${i}:course`} selected={selectedCell === `${i}:course`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "course", x, y)} />
                      );
                    }
                    return (
                      <SelCell value={r.course} onChange={(v) => setCourseForRow(i, v)} options={opts} width={W.course - 2} bold fontSize={12} customStyle={r.styles?.["course"]} cellKey={`${i}:course`} selected={selectedCell === `${i}:course`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "course", x, y)} />
                    );
                  })()}
                </div>

                {/* O/P OP(上下2段×2列) */}
                <div style={{ width: W.op * 2, minWidth: W.op * 2, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex" }}>
                    <SelCell value={r.op1 || "なし"} onChange={(v) => setOpForRow(i, "op1", v)} options={["なし", ...optionsForRowCast(r.cast).filter(Boolean)]} width={W.op} fontSize={10} bg={r.op1 && r.op1 !== "なし" ? "#FFFF00" : undefined} customStyle={r.styles?.["op1"]} cellKey={`${i}:op1`} selected={selectedCell === `${i}:op1`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "op1", x, y)} />
                    <SelCell value={r.op2 || "なし"} onChange={(v) => setOpForRow(i, "op2", v)} options={["なし", ...optionsForRowCast(r.cast).filter(Boolean)]} width={W.op} fontSize={10} bg={r.op2 && r.op2 !== "なし" ? "#FFFF00" : undefined} customStyle={r.styles?.["op2"]} cellKey={`${i}:op2`} selected={selectedCell === `${i}:op2`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "op2", x, y)} />
                  </div>
                  <div style={{ height: ROW_H, display: "flex" }}>
                    <SelCell value={r.op3 || "なし"} onChange={(v) => setOpForRow(i, "op3", v)} options={["なし", ...optionsForRowCast(r.cast).filter(Boolean)]} width={W.op} fontSize={10} bg={r.op3 && r.op3 !== "なし" ? "#FFFF00" : undefined} customStyle={r.styles?.["op3"]} cellKey={`${i}:op3`} selected={selectedCell === `${i}:op3`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "op3", x, y)} />
                    <SelCell value={r.op4 || "なし"} onChange={(v) => setOpForRow(i, "op4", v)} options={["なし", ...optionsForRowCast(r.cast).filter(Boolean)]} width={W.op} fontSize={10} bg={r.op4 && r.op4 !== "なし" ? "#FFFF00" : undefined} customStyle={r.styles?.["op4"]} cellKey={`${i}:op4`} selected={selectedCell === `${i}:op4`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "op4", x, y)} />
                  </div>
                </div>

                {/* Q 退出(結合) */}
                <div style={{ width: W.taishutsu, minWidth: W.taishutsu, borderRight: `1px solid ${COLORS.border}`, background: "#FFFFFF", display: "flex", alignItems: "center" }}>
                  <Cell value={r.taishutsu} onChange={(v) => setRow(i, "taishutsu", v)} width={W.taishutsu - 2} bg="#FFFFFF" color={COLORS.textMain} bold mono fontSize={12} placeholder="9:54" customStyle={r.styles?.["taishutsu"]} cellKey={`${i}:taishutsu`} selected={selectedCell === `${i}:taishutsu`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "taishutsu", x, y)} />
                </div>

                {/* 割引(結合)。設定の割引一覧から選択。割引額は落としから引き、控除欄に合算表示(女子給からは引かない) */}
                <div style={{ width: W.waribiki, minWidth: W.waribiki, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.biko2 || ""} onChange={(v) => setDiscountForRow(i, v)} options={discountOptionsForRow(r)} width={W.waribiki - 2} bold mono fontSize={10} bg={r.biko2 ? "#FFFF00" : undefined} color={r.biko2 ? "#000000" : undefined} customStyle={r.styles?.["biko2"]} cellKey={`${i}:biko2`} selected={selectedCell === `${i}:biko2`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "biko2", x, y)} />
                </div>

                {/* R 落とし(結合) */}
                <div style={{ width: W.otoshi, minWidth: W.otoshi, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <Cell value={r.otoshi} onChange={(v) => setRow(i, "otoshi", v)} width={W.otoshi - 2} mono bold fontSize={12}  customStyle={r.styles?.["otoshi"]} cellKey={`${i}:otoshi`} selected={selectedCell === `${i}:otoshi`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "otoshi", x, y)}/>
                </div>

                {/* S 女子給(結合) */}
                <div style={{ width: W.joshi, minWidth: W.joshi, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <Cell value={r.joshi} onChange={(v) => setRow(i, "joshi", v)} width={W.joshi - 2} mono bold fontSize={12}  customStyle={r.styles?.["joshi"]} cellKey={`${i}:joshi`} selected={selectedCell === `${i}:joshi`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "joshi", x, y)}/>
                </div>

                {/* T 控除(上下2段)。上段:1本目は自動で-500、割引を選ぶと割引額を合算。下段:雑費などを自由入力(女子給から引く) */}
                <div style={{ width: W.biko, minWidth: W.biko, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                    <Cell value={r.biko || (shimeiCounts[i] === 1 ? "-500" : "")} onChange={(v) => setRow(i, "biko", v)} width={W.biko - 2} color="#C00000" bold mono fontSize={11} customStyle={r.styles?.["biko"]} cellKey={`${i}:biko`} selected={selectedCell === `${i}:biko`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "biko", x, y)} />
                  </div>
                  <div style={{ height: ROW_H, display: "flex", alignItems: "center" }}>
                    <Cell value={r.zappi} onChange={(v) => setOpForRow(i, "zappi", v)} width={W.biko - 2} color="#C00000" bold mono fontSize={11} placeholder="雑費" customStyle={r.styles?.["zappi"]} cellKey={`${i}:zappi`} selected={selectedCell === `${i}:zappi`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "zappi", x, y)} />
                  </div>
                </div>

                {/* U 送り(結合) */}
                <div style={{ width: W.okuri, minWidth: W.okuri, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.okuri} onChange={(v) => setRow(i, "okuri", v)} options={driverNames} width={W.okuri - 2} fontSize={10.5}  customStyle={r.styles?.["okuri"]} cellKey={`${i}:okuri`} selected={selectedCell === `${i}:okuri`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "okuri", x, y)}/>
                </div>

                {/* V 迎え(結合) */}
                <div style={{ width: W.mukae, minWidth: W.mukae, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.mukae} onChange={(v) => setRow(i, "mukae", v)} options={driverNames} width={W.mukae - 2} fontSize={10.5}  customStyle={r.styles?.["mukae"]} cellKey={`${i}:mukae`} selected={selectedCell === `${i}:mukae`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "mukae", x, y)}/>
                </div>

                {/* W 領収書(発行時は水色背景・左欄下段に発行マーク) */}
                <div style={{ width: W.ryoshu, minWidth: W.ryoshu, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.ryoshu || "未選択"} onChange={(v) => setRow(i, "ryoshu", v)} options={["未選択", "発行"]} width={W.ryoshu - 2} fontSize={10}
                    bg={r.ryoshu === "発行" ? "#B7E6F2" : undefined} color={r.ryoshu === "発行" ? "#000000" : undefined}
                    customStyle={r.styles?.["ryoshu"]} cellKey={`${i}:ryoshu`} selected={selectedCell === `${i}:ryoshu`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "ryoshu", x, y)} />
                </div>

                {/* Y 備考(NG等・赤文字)・上下2段・長文は折り返して複数行表示 */}
                <div style={{ width: W.bikoR, minWidth: W.bikoR, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ minHeight: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                    <WrapCell value={r.bikoR} onChange={(v) => setRow(i, "bikoR", v)} width={W.bikoR - 2} color="#C00000" fontSize={10.5} minHeight={ROW_H} customStyle={r.styles?.["bikoR"]} cellKey={`${i}:bikoR`} selected={selectedCell === `${i}:bikoR`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "bikoR", x, y)} />
                  </div>
                  <div style={{ minHeight: ROW_H, display: "flex", alignItems: "center" }}>
                    <WrapCell value={r.bikoR2} onChange={(v) => setRow(i, "bikoR2", v)} width={W.bikoR - 2} color="#C00000" fontSize={10.5} minHeight={ROW_H} customStyle={r.styles?.["bikoR2"]} cellKey={`${i}:bikoR2`} selected={selectedCell === `${i}:bikoR2`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "bikoR2", x, y)} />
                  </div>
                </div>
                {/* 備考(自由入力・2段) */}
                <div style={{ width: W.memoR, minWidth: W.memoR, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}><Cell value={r.memoR} onChange={(v) => setRow(i, "memoR", v)} width={W.memoR - 2} fontSize={10.5} customStyle={r.styles?.["memoR"]} cellKey={`${i}:memoR`} selected={selectedCell === `${i}:memoR`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "memoR", x, y)} align="left" /></div>
                  <div style={{ height: ROW_H, display: "flex", alignItems: "center" }}><Cell value={r.memoR2} onChange={(v) => setRow(i, "memoR2", v)} width={W.memoR - 2} fontSize={10.5} customStyle={r.styles?.["memoR2"]} cellKey={`${i}:memoR2`} selected={selectedCell === `${i}:memoR2`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "memoR2", x, y)} align="left" /></div>
                </div>
                {/* 予約方法 / ネット予約 / 媒体(各1段) */}
                <div style={{ width: W.method, minWidth: W.method, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.method || ""} onChange={(v) => setRow(i, "method", v)} options={withLegacy(METHOD_OPTS, r.method)} width={W.method - 2} fontSize={10.5} bg={METHOD_BG[r.method] || (r.method ? "#FFFFFF" : undefined)} color="#000000" customStyle={r.styles?.["method"]} cellKey={`${i}:method`} selected={selectedCell === `${i}:method`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "method", x, y)} />
                </div>
                <div style={{ width: W.net, minWidth: W.net, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.net || ""} onChange={(v) => setRow(i, "net", v)} options={withLegacy(NET_OPTS, r.net)} width={W.net - 2} fontSize={10.5} bg={NET_BG[r.net] || (r.net ? "#FFFFFF" : undefined)} color="#000000" customStyle={r.styles?.["net"]} cellKey={`${i}:net`} selected={selectedCell === `${i}:net`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "net", x, y)} />
                </div>
                <div style={{ width: W.baitai, minWidth: W.baitai, borderRight: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}>
                  <SelCell value={r.baitai || ""} onChange={(v) => setRow(i, "baitai", v)} options={withLegacy(MEDIA_OPTS, r.baitai)} width={W.baitai - 2} fontSize={10.5} bg={{}[r.baitai] || (r.baitai ? "#FFFFFF" : undefined)} color="#000000" customStyle={r.styles?.["baitai"]} cellKey={`${i}:baitai`} selected={selectedCell === `${i}:baitai`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "baitai", x, y)} />
                </div>
                {/* 予約状況(2段) */}
                <div style={{ width: W.status, minWidth: W.status, borderRight: `1px solid ${COLORS.border}`, display: "flex", flexDirection: "column" }}>
                  <div style={{ height: ROW_H, borderBottom: `1px solid ${COLORS.border}`, display: "flex", alignItems: "center" }}><Cell value={r.status} onChange={(v) => setRow(i, "status", v)} width={W.status - 2} fontSize={10.5} customStyle={r.styles?.["status"]} cellKey={`${i}:status`} selected={selectedCell === `${i}:status`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "status", x, y)} /></div>
                  <div style={{ height: ROW_H, display: "flex", alignItems: "center" }}><SelCell value={r.status2 || ""} onChange={(v) => setRow(i, "status2", v)} options={withLegacy(STATUS2_OPTS, r.status2)} width={W.status - 2} fontSize={10.5} bg={{}[r.status2] || (r.status2 ? "#FFFFFF" : undefined)} color="#000000" customStyle={r.styles?.["status2"]} cellKey={`${i}:status2`} selected={selectedCell === `${i}:status2`} onSelect={selectCell} onOpenMenu={(x, y) => openCellMenu(i, "status2", x, y)} /></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>
      )}

      {/* フッター：行追加と集計 */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, flexWrap: "wrap", gap: 10 }}>
        <button onClick={addRows} style={{ padding: "8px 16px", borderRadius: 8, border: `1px solid ${COLORS.accent}`, background: "transparent", color: COLORS.accent, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>＋ 10行追加</button>
        <div style={{ display: "flex", gap: 18, fontSize: 13, color: COLORS.textMain, flexWrap: "wrap" }}>
          <span>本数: <strong>{totals.count}</strong></span>
          <span>落とし合計: <strong style={{ fontFamily: "'JetBrains Mono', monospace" }}>{totals.otoshi.toLocaleString()}</strong></span>
          <span>女子給合計: <strong style={{ fontFamily: "'JetBrains Mono', monospace" }}>{totals.joshi.toLocaleString()}</strong></span>
        </div>
      </div>

      {entry && (() => {
        const d = entry.draft;
        const inp = ENTRY_INP;
        const courseOpts = coursesForCastName(d.cast);
        const courseFree = d.course === FREE_COURSE || (d.course && !courseOpts.includes(d.course));
        const bikoLFree = d.bikoL === "自由入力" || (d.bikoL && d.bikoL.trim() !== "お客様降ろし");
        const counts = countsWithDraft(d, entry.idx);
        const koujoTop = d.biko || (counts[entry.idx] === 1 ? "-500" : "");
        const opOpts = ["なし", ...optionsForRowCast(d.cast).filter(Boolean)];
        return (
          <Modal title={entry.isNew ? `新規受付(${entry.idx + 1}番に登録)` : `${entry.idx + 1}番の受付を編集`} onClose={closeEntry} maxwidth={920}>
            <div data-entry-modal="1" style={{ padding: "4px 2px" }}>
              <datalist id="uketsuke-cast-list">{castNames.filter(Boolean).map((n) => <option key={n} value={n} />)}</datalist>
              <EntrySec title="受付">
                <EntryF label="左上(お客様降ろし等)">
                  {bikoLFree
                    ? <input value={d.bikoL === "自由入力" ? "" : d.bikoL} placeholder="自由入力" onChange={(e) => updateDraft({ bikoL: e.target.value })} style={inp} />
                    : <EntrySel d={d} on={updateDraft} field="bikoL" options={["", "お客様降ろし", "自由入力"]} bg={d.bikoL === "お客様降ろし" ? "#FFFF00" : undefined} />}
                </EntryF>
                <EntryF label="左下"><EntryTxt d={d} on={updateDraft} field="bikoL2" /></EntryF>
                <EntryF label="待機場"><EntryTxt d={d} on={updateDraft} field="taiki" /></EntryF>
                <EntryF label="時間"><EntryTxt d={d} on={updateDraft} field="time" placeholder="20:20" /></EntryF>
                <EntryF label="時間(下)"><EntrySel d={d} on={updateDraft} field="depart" options={["", "出発", "到着", "指定", "到着次第", "以降", "ごろ", "入室後出発"]} /></EntryF>
                <EntryF label="キャスト"><input list="uketsuke-cast-list" value={d.cast ?? ""} placeholder="キャスト名" onChange={(e) => updateDraft({ cast: e.target.value })} style={{ ...inp, fontWeight: 700 }} /></EntryF>
                <EntryF label="指名(上)"><EntrySel d={d} on={updateDraft} field="kaiin" options={["", "新規", "会員"]} /></EntryF>
                <EntryF label="指名(下)"><EntrySel d={d} on={updateDraft} field="shimeiType" options={["F", "写指", "本指"]} /></EntryF>
              </EntrySec>
              <EntrySec title="連絡先">
                <EntryF label="氏名"><EntryTxt d={d} on={updateDraft} field="name" /></EntryF>
                <EntryF label="電話番号"><EntryTxt d={d} on={updateDraft} field="tel" placeholder="090-0000-0000" /></EntryF>
                <EntryF label="ホテル名 部屋番号" wide2><EntryTxt d={d} on={updateDraft} field="hotel" placeholder="ホテル名　部屋番号" style={{ color: String(d.hotel || "").includes("※") ? "#C00000" : COLORS.textMain }} /></EntryF>
              </EntrySec>
              <EntrySec title="料金">
                <EntryF label="交通費"><EntrySel d={d} on={updateDraft} field="kotsu" options={kotsuOptions} bg={(Number(d.kotsu) || 0) >= 1000 ? "#FFFF00" : undefined} /></EntryF>
                <EntryF label="コース">
                  {courseFree
                    ? <div style={{ display: "flex", gap: 4 }}><input value={d.course === FREE_COURSE ? "" : d.course} placeholder="自由入力" onChange={(e) => updateDraft({ course: e.target.value })} style={inp} /><button type="button" onClick={() => updateDraft({ course: "" })} style={{ border: `1px solid ${COLORS.border}`, borderRadius: 8, background: "#FFF", fontSize: 11, cursor: "pointer", whiteSpace: "nowrap" }}>選択へ</button></div>
                    : <EntrySel d={d} on={updateDraft} field="course" options={courseOpts} />}
                </EntryF>
                {["op1", "op2", "op3", "op4"].map((f, n) => (
                  <EntryF key={f} label={`オプション${n + 1}`}><EntrySel d={d} on={updateDraft} field={f} options={opOpts} bg={d[f] && d[f] !== "なし" ? "#FFFF00" : undefined} /></EntryF>
                ))}
                <EntryF label="退出"><EntryTxt d={d} on={updateDraft} field="taishutsu" /></EntryF>
                <EntryF label="割引"><EntrySel d={d} on={updateDraft} field="biko2" options={discountOptionsForRow(d)} bg={d.biko2 ? "#FFFF00" : undefined} /></EntryF>
                <EntryF label="落とし(自動計算・修正可)"><EntryTxt d={d} on={updateDraft} field="otoshi" style={{ fontWeight: 700 }} /></EntryF>
                <EntryF label="女子給(自動計算・修正可)"><EntryTxt d={d} on={updateDraft} field="joshi" style={{ fontWeight: 700 }} /></EntryF>
                <EntryF label="控除(上段・自動)"><input value={koujoTop} onChange={(e) => updateDraft({ biko: e.target.value })} style={{ ...inp, color: "#C00000", fontWeight: 700 }} /></EntryF>
                <EntryF label="控除(下段・雑費)"><EntryTxt d={d} on={updateDraft} field="zappi" placeholder="雑費" style={{ color: "#C00000", fontWeight: 700 }} /></EntryF>
              </EntrySec>
              <EntrySec title="送迎・領収書">
                <EntryF label="送り"><EntrySel d={d} on={updateDraft} field="okuri" options={driverNames} /></EntryF>
                <EntryF label="迎え"><EntrySel d={d} on={updateDraft} field="mukae" options={driverNames} /></EntryF>
                <EntryF label="領収書"><EntrySel d={d} on={updateDraft} field="ryoshu" options={["", "発行"]} bg={d.ryoshu === "発行" ? "#B7E6F2" : undefined} /></EntryF>
              </EntrySec>
              <EntrySec title="NGデータ・備考">
                <EntryF label="NGデータ(上)" wide2><EntryTxt d={d} on={updateDraft} field="bikoR" style={{ color: "#C00000" }} /></EntryF>
                <EntryF label="NGデータ(下)" wide2><EntryTxt d={d} on={updateDraft} field="bikoR2" style={{ color: "#C00000" }} /></EntryF>
                <EntryF label="備考(上)" wide2><EntryTxt d={d} on={updateDraft} field="memoR" /></EntryF>
                <EntryF label="備考(下)" wide2><EntryTxt d={d} on={updateDraft} field="memoR2" /></EntryF>
              </EntrySec>
              <EntrySec title="予約">
                <EntryF label="予約方法"><EntrySel d={d} on={updateDraft} field="method" options={withLegacy(METHOD_OPTS, d.method)} bg={METHOD_BG[d.method]} /></EntryF>
                <EntryF label="ネット予約"><EntrySel d={d} on={updateDraft} field="net" options={withLegacy(NET_OPTS, d.net)} bg={NET_BG[d.net]} /></EntryF>
                <EntryF label="媒体"><EntrySel d={d} on={updateDraft} field="baitai" options={withLegacy(MEDIA_OPTS, d.baitai)} /></EntryF>
                <EntryF label="予約状況(上)"><EntryTxt d={d} on={updateDraft} field="status" /></EntryF>
                <EntryF label="予約状況(下)"><EntrySel d={d} on={updateDraft} field="status2" options={withLegacy(STATUS2_OPTS, d.status2)} /></EntryF>
              </EntrySec>
              <div style={{ position: "sticky", bottom: 0, background: "#FFF", borderTop: `1px solid ${COLORS.border}`, padding: "12px 0 4px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", gap: 14, flex: 1, flexWrap: "wrap", fontSize: 13 }}>
                  <span>落とし <b style={{ fontSize: 17, color: COLORS.textMain }}>¥{(Number(d.otoshi) || 0).toLocaleString()}</b></span>
                  <span>女子給 <b style={{ fontSize: 17, color: COLORS.accent }}>¥{(Number(d.joshi) || 0).toLocaleString()}</b></span>
                </div>
                <button type="button" onClick={closeEntry} style={{ padding: "10px 18px", borderRadius: 10, border: `1px solid ${COLORS.border}`, background: "#FFF", fontWeight: 700, cursor: "pointer" }}>キャンセル</button>
                <button type="button" onClick={commitEntry} style={{ padding: "10px 24px", borderRadius: 10, border: "none", background: COLORS.accent, color: "#FFF", fontWeight: 700, cursor: "pointer" }}>{entry.isNew ? "登録" : "保存"}</button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {menu && (
        <CellContextMenu x={menu.x} y={menu.y} canPaste={!!clipboard}
          onCopy={copySelected} onPaste={pasteToSelected} onDelete={deleteSelected} onClose={closeMenu} />
      )}
    </div>
  );
}
