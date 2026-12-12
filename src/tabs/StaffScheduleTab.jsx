import { useEffect, useRef, useState } from "react";
import { COLORS, Card, SectionTitle, isoDate } from "../shared.jsx";
import { usePing, sendPing } from "../realtimePing.js";

// ============================================================
// スタッフスケジュールタブ(旧ドライバースケジュール)
//  スプレッドシートと同じ形式: 縦=スタッフ名 / 横=月〜日(週切替あり) + 右端にメモ
//  上段=昼スタッフ、下段=夜スタッフ(太線で区切り)。各セルは自由入力(例: 8-18 / 休 / 8-17✕→休)
//  データは /api/state?key=driverschedule に保存。保存時は最新を取り直して、変更したセルだけを反映する
//   セル: schedule[スタッフID][日付] = { type, start, end, note, text }  メモ: schedule[スタッフID]["memo:月曜の日付"] = { note }
//   日付見出しの小メモ: schedule["_head"][日付] = { note }
// ============================================================

// 00:00〜29:30まで30分刻みの選択肢
export const HALF_HOURS = (() => {
  const opts = [];
  for (let h = 0; h <= 29; h++) {
    opts.push(`${h}:00`);
    if (h < 29) opts.push(`${h}:30`);
  }
  return opts;
})();
// 終了時刻の選択肢(空欄=未定を先頭に追加)
export const END_TIME_OPTIONS = ["", ...HALF_HOURS];

// weekOffset=0が今週。7日ぶんの日付配列を返す
export function weekDays(weekOffset = 0) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + weekOffset * 7 + i); return d;
  });
}

// デフォルトの空スケジュール: { staffId: { dateStr: { type: "off"|"work", start: "10:00", end: "20:00", note: "" } } }
export function emptySchedule() { return {}; }

export function getCell(schedule, staffId, dateStr) {
  return schedule?.[staffId]?.[dateStr] || { type: "off", start: "10:00", end: "", note: "" };
}

export function setCell(schedule, staffId, dateStr, cell) {
  return {
    ...schedule,
    [staffId]: { ...(schedule[staffId] || {}), [dateStr]: cell },
  };
}

// スケジュールをUpstashから読み込む共通フック(管理画面・ドライバーポータル両方で使用)
//  live=true(ポータル用): 本部が変更した合図を受けて自動で最新に更新する(+ 画面に戻った時・1分おきの保険更新)
export function useDriverSchedule(opts = {}) {
  const [schedule, setSchedule] = useState(emptySchedule());
  const [loaded, setLoaded] = useState(false);
  const reload = () => fetch("/api/state?key=driverschedule").then((r) => r.json()).then((d) => {
    if (d && d.value && typeof d.value === "object") setSchedule(d.value);
  }).catch(() => {});
  useEffect(() => { reload().finally(() => setLoaded(true)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  usePing("schedule", reload, !!opts.live);
  useEffect(() => {
    if (!opts.live) return undefined;
    const onVisible = () => { if (document.visibilityState === "visible") reload(); };
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(onVisible, 60000);
    return () => { document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.live]);
  return { schedule, setSchedule, loaded };
}

// セルを1件更新して保存まで行う共通ヘルパー(管理画面・ドライバーポータルで共用)
export function saveScheduleCell(schedule, setSchedule, staffId, dateStr, field, val, onDone) {
  const cur = getCell(schedule, staffId, dateStr);
  const next = setCell(schedule, staffId, dateStr, { ...cur, [field]: val });
  setSchedule(next);
  fetch("/api/state?key=driverschedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: next }) })
    .then(() => onDone && onDone(true))
    .catch(() => onDone && onDone(false));
  return next;
}

// 月曜はじまりの1週間(weekOffset=0が今週)
export function mondayWeek(weekOffset = 0) {
  const base = new Date(); base.setHours(0, 0, 0, 0);
  const dow = (base.getDay() + 6) % 7; // 月=0 ... 日=6
  base.setDate(base.getDate() - dow + weekOffset * 7);
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(base); d.setDate(base.getDate() + i); return d; });
}

const WD = ["日", "月", "火", "水", "木", "金", "土"];
const dateHead = (d) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}(${WD[d.getDay()]})`;

// セルに表示する文字。自由入力(text)があればそれ、無ければ従来の形式(出勤/休み)から作る
export function cellText(schedule, staffId, dateStr) {
  const raw = schedule?.[staffId]?.[dateStr];
  if (!raw) return "";
  if (typeof raw.text === "string") return raw.text;
  if (raw.type === "work") return `${raw.start || ""}-${raw.end || ""}`;
  return "休";
}
// 入力内容から「出勤/休み」を判定(ドライバーポータルの出勤判定などで使う)
const classify = (t) => (!t.trim() || /^休/.test(t.trim()) ? "off" : "work");
const isWorkText = (t) => !!t.trim() && !/^休/.test(t.trim());

const GROUP_STYLE = {
  day: { label: "☀ 昼スタッフ", bg: "#FFF6E9", color: "#B5720A" },
  night: { label: "🌙 夜スタッフ", bg: "#EAF0FC", color: "#3B54A8" },
};

export function DriverScheduleTab({ drivers }) {
  const { schedule, setSchedule, loaded } = useDriverSchedule();
  const [weekOffset, setWeekOffset] = useState(0);
  const [status, setStatus] = useState("");
  const [sel, setSel] = useState(null); // 選択中のセル { staffId, ds, name }
  const pendingRef = useRef({}); // "スタッフID|キー" -> { staffId, key, value } 未保存の変更
  const timerRef = useRef(null);
  const days = mondayWeek(weekOffset);
  const mondayStr = isoDate(days[0]);
  const todayStr = isoDate(new Date());

  // 変更を画面に反映し、少し待ってまとめて保存(その間の入力は1回にまとめる)
  const setEntry = (staffId, key, value) => {
    setSchedule((prev) => ({ ...prev, [staffId]: { ...(prev[staffId] || {}), [key]: value } }));
    pendingRef.current[`${staffId}|${key}`] = { staffId, key, value };
    setStatus("入力中…");
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, 700);
  };
  const applyItems = (base, items) => {
    const out = { ...base };
    for (const it of items) out[it.staffId] = { ...(out[it.staffId] || {}), [it.key]: it.value };
    return out;
  };
  // 保存: 最新のデータを取り直し、自分が変更したセルだけを上書きして保存(他の人の変更を消さない)
  const flush = async () => {
    const items = Object.values(pendingRef.current);
    if (!items.length) return;
    pendingRef.current = {};
    setStatus("保存中…");
    try {
      const r = await fetch("/api/state?key=driverschedule");
      if (!r.ok) throw new Error("load");
      const d = await r.json();
      const base = d && d.value && typeof d.value === "object" ? d.value : {};
      const merged = applyItems(base, items);
      const w = await fetch("/api/state?key=driverschedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: merged }) });
      if (!w.ok) throw new Error("save");
      setSchedule(applyItems(merged, Object.values(pendingRef.current)));
      sendPing("schedule"); // ポータル・他の本部画面に変更を知らせる
      setStatus("保存しました");
      setTimeout(() => setStatus((s) => (s === "保存しました" ? "" : s)), 1500);
    } catch (e) {
      for (const it of items) if (!pendingRef.current[`${it.staffId}|${it.key}`]) pendingRef.current[`${it.staffId}|${it.key}`] = it; // 失敗分は残して再試行
      setStatus("保存に失敗しました。再試行します…");
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, 4000);
    }
  };
  // 最新の状態を取り込む(未保存の変更は残す)
  const refresh = async () => {
    try {
      const r = await fetch("/api/state?key=driverschedule");
      const d = await r.json();
      if (d && d.value && typeof d.value === "object") setSchedule(applyItems(d.value, Object.values(pendingRef.current)));
    } catch (e) { /* そのまま */ }
  };
  usePing("schedule", () => refresh()); // 他の本部スタッフが変更したら反映
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); clearTimeout(timerRef.current); flush(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setText = (staffId, dateStr, text) => {
    const cur = schedule?.[staffId]?.[dateStr] || { type: "off", start: "10:00", end: "", note: "" };
    setEntry(staffId, dateStr, { ...cur, text, type: classify(text) });
  };

  // 選択中のセルの背景色・文字色を変える(空欄でも色だけ付けられる)
  const setColor = (field, val) => {
    if (!sel) return;
    const cur = schedule?.[sel.staffId]?.[sel.ds] || { type: "off", start: "10:00", end: "", note: "" };
    const next = { ...cur, text: cellText(schedule, sel.staffId, sel.ds), type: cur.type || "off" };
    if (val) next[field] = val; else delete next[field];
    setEntry(sel.staffId, sel.ds, next);
  };
  const clearColors = () => {
    if (!sel) return;
    const cur = schedule?.[sel.staffId]?.[sel.ds];
    if (!cur) return;
    const next = { ...cur, text: cellText(schedule, sel.staffId, sel.ds) };
    delete next.bg; delete next.fg;
    setEntry(sel.staffId, sel.ds, next);
  };
  // デモ入力: 表示中の週の空欄だけに、出勤時間の例を入れる
  const fillDemo = () => {
    if (!window.confirm("表示中の週の空欄に、デモの出勤時間を入れます。入力済みのセルは変えません。よろしいですか？")) return;
    const DAYP = ["8-18", "8-17✕", "9-18", "8-16", "10-19", "8-18", "休"];
    const NIGHTP = ["17-3", "18-4", "19-5", "17-2✕", "18-3", "20-6", "休"];
    const memos = ["", "", "↑余裕のある日にお休みにして下さい", "", "新人 研修中", "", ""];
    ordered.forEach((d, i) => {
      const night = (d.shift || "day") === "night";
      const pat = night ? NIGHTP : DAYP;
      const off1 = (i + 2) % 7, off2 = (i * 3 + 5) % 7; // 週に1〜2日お休み
      days.forEach((day, c) => {
        const ds = isoDate(day);
        if (cellText(schedule, d.id, ds)) return;
        const t = c === off1 || (i % 3 === 0 && c === off2) ? "休" : pat[(i + c * 2) % (pat.length - 1)];
        const cur = schedule?.[d.id]?.[ds] || { type: "off", start: "10:00", end: "", note: "" };
        setEntry(d.id, ds, { ...cur, text: t, type: classify(t) });
      });
      const mk = `memo:${mondayStr}`;
      if (memos[i % memos.length] && !schedule?.[d.id]?.[mk]?.note) setEntry(d.id, mk, { note: memos[i % memos.length] });
    });
  };

  const dayDrivers = drivers.filter((d) => (d.shift || "day") === "day");
  const nightDrivers = drivers.filter((d) => (d.shift || "day") === "night");
  const ordered = [...dayDrivers, ...nightDrivers];
  const rowIndex = new Map(ordered.map((d, i) => [d.id, i]));

  // Enter/↑↓で上下のセルへ移動
  const onKey = (e, r, c) => {
    const move = e.key === "Enter" ? (e.shiftKey ? -1 : 1) : e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!move || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const el = document.querySelector(`[data-sc="${r + move}:${c}"]`);
    if (el) { el.focus(); el.select?.(); }
  };

  const OFF_RED = "#D92D20";
  const cellBg = (t, cell) => cell?.bg || (/^休/.test(t.trim()) ? "#F1F3F6" : /[✕✖×]/.test(t) ? "#FFF3E0" : "#FFFFFF");
  const cellFg = (t, cell) => cell?.fg || (/^休/.test(t.trim()) ? OFF_RED : COLORS.textMain);
  const rowLine = "1px solid #C9D1DC"; // スタッフ同士の区切り線
  const BG_COLORS = ["#FFF59D", "#FFD8A8", "#FFC9C9", "#D3F9D8", "#C5E4FF", "#E5DBFF", "#E9ECF0"];
  const FG_COLORS = ["#1F2933", "#D92D20", "#1D4ED8", "#15803D", "#B45309", "#7E22CE"];
  const NAME_W = 118, DAY_W = 106, MEMO_W = 240;
  const inp = { width: "100%", boxSizing: "border-box", padding: "7px 6px", border: "none", outline: "none", background: "transparent", fontSize: 13, fontFamily: "inherit", textAlign: "center", color: COLORS.textMain };
  const bd = `1px solid ${COLORS.border}`;
  const th = { position: "sticky", top: 0, zIndex: 3, padding: "8px 4px", fontSize: 12.5, fontWeight: 700, borderBottom: bd, borderLeft: bd, textAlign: "center", whiteSpace: "nowrap" };

  const countFor = (list, dateStr) => list.filter((d) => isWorkText(cellText(schedule, d.id, dateStr))).length;

  const renderRow = (s) => {
    const r = rowIndex.get(s.id);
    return (
      <tr key={s.id}>
        <td style={{ position: "sticky", left: 0, zIndex: 2, background: "#FAFBFD", borderRight: bd, borderBottom: rowLine, padding: "9px 10px", whiteSpace: "nowrap" }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.textMain }}>{s.name}</div>
        </td>
        {days.map((d, c) => {
          const ds = isoDate(d);
          const t = cellText(schedule, s.id, ds);
          const cell = schedule?.[s.id]?.[ds];
          const isSel = sel && sel.staffId === s.id && sel.ds === ds;
          return (
            <td key={ds} style={{ borderLeft: bd, borderBottom: rowLine, padding: 0, background: cellBg(t, cell), outline: isSel ? `2px solid ${COLORS.accent}` : "none", outlineOffset: -2 }}>
              <input data-sc={`${r}:${c}`} value={t} onFocus={() => setSel({ staffId: s.id, ds, name: s.name })} onChange={(e) => setText(s.id, ds, e.target.value)} onKeyDown={(e) => onKey(e, r, c)} style={{ ...inp, fontWeight: isWorkText(t) || /^休/.test(t.trim()) ? 700 : 400, color: cellFg(t, cell) }} />
            </td>
          );
        })}
        <td style={{ borderLeft: `2px solid ${COLORS.border}`, borderBottom: rowLine, padding: 0 }}>
          <input data-sc={`${r}:7`} value={schedule?.[s.id]?.[`memo:${mondayStr}`]?.note || ""} onChange={(e) => setEntry(s.id, `memo:${mondayStr}`, { note: e.target.value })} onKeyDown={(e) => onKey(e, r, 7)} style={{ ...inp, textAlign: "left", padding: "7px 10px", fontSize: 12.5 }} />
        </td>
      </tr>
    );
  };
  const groupRow = (g, n) => (
    <tr><td colSpan={9} style={{ background: GROUP_STYLE[g].bg, color: GROUP_STYLE[g].color, fontSize: 11.5, fontWeight: 700, padding: "6px 12px", borderTop: g === "night" ? `3px solid ${COLORS.textMain}` : undefined, position: "sticky", left: 0 }}>{GROUP_STYLE[g].label}({n}名)</td></tr>
  );
  const countRow = (label, list, bg) => (
    <tr style={{ background: bg }}>
      <td style={{ position: "sticky", left: 0, background: bg, padding: "7px 10px", fontSize: 12, fontWeight: 700, color: COLORS.textMain, borderRight: bd, whiteSpace: "nowrap" }}>{label}</td>
      {days.map((d) => <td key={isoDate(d)} style={{ textAlign: "center", fontSize: 13, fontWeight: 700, borderLeft: bd, color: COLORS.textMain }}>{countFor(list, isoDate(d))}</td>)}
      <td style={{ borderLeft: `2px solid ${COLORS.border}` }} />
    </tr>
  );

  const rangeLabel = `${days[0].getMonth() + 1}/${days[0].getDate()}(月)〜${days[6].getMonth() + 1}/${days[6].getDate()}(日)`;
  const btn = { padding: "7px 14px", borderRadius: 8, border: `1px solid ${COLORS.border}`, background: "#FFF", color: COLORS.textMain, fontWeight: 700, fontSize: 13, cursor: "pointer" };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
        <SectionTitle sub="月〜日のスケジュール(例: 8-18 / 休 / 8-17✕→休)。セルに直接入力、Enterで下のセルへ。右端はその週のメモ">スタッフスケジュール</SectionTitle>
        <div style={{ fontSize: 12, color: COLORS.accent, padding: "4px 0" }}>{status}</div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <button onClick={() => setWeekOffset((w) => w - 1)} style={btn}>← 前週</button>
        <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.textMain, padding: "6px 14px", background: "#EDF3FA", borderRadius: 8 }}>
          {weekOffset === 0 ? "今週" : weekOffset > 0 ? `${weekOffset}週間後` : `${-weekOffset}週間前`}　{rangeLabel}
        </div>
        <button onClick={() => setWeekOffset((w) => w + 1)} style={btn}>翌週 →</button>
        {weekOffset !== 0 && <button onClick={() => setWeekOffset(0)} style={{ ...btn, border: "none", background: "transparent", color: COLORS.accent }}>今週に戻る</button>}
        <button onClick={fillDemo} style={{ ...btn, marginLeft: "auto" }}>デモ入力(空欄のみ)</button>
        <button onClick={refresh} style={btn}>更新</button>
      </div>

      {/* 色の変更(セルを選んでから色を押す) */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 12, flexWrap: "wrap", fontSize: 12, color: COLORS.textSub }}>
        <span style={{ fontWeight: 700 }}>{sel ? `選択中: ${sel.name} ${sel.ds.slice(5).replace("-", "/")}` : "セルを選ぶと色を変えられます"}</span>
        <span style={{ marginLeft: 8 }}>背景</span>
        {BG_COLORS.map((c) => <button key={c} onMouseDown={(e) => e.preventDefault()} onClick={() => setColor("bg", c)} disabled={!sel} title="背景色" style={{ width: 22, height: 22, borderRadius: 6, border: `1px solid ${COLORS.border}`, background: c, cursor: sel ? "pointer" : "default", opacity: sel ? 1 : 0.4 }} />)}
        <span style={{ marginLeft: 8 }}>文字</span>
        {FG_COLORS.map((c) => <button key={c} onMouseDown={(e) => e.preventDefault()} onClick={() => setColor("fg", c)} disabled={!sel} title="文字色" style={{ width: 22, height: 22, borderRadius: 6, border: `1px solid ${COLORS.border}`, background: "#FFF", color: c, fontWeight: 800, fontSize: 13, cursor: sel ? "pointer" : "default", opacity: sel ? 1 : 0.4, lineHeight: 1 }}>A</button>)}
        <button onMouseDown={(e) => e.preventDefault()} onClick={clearColors} disabled={!sel} style={{ ...btn, padding: "3px 10px", fontSize: 12, marginLeft: 6, opacity: sel ? 1 : 0.4 }}>色をもどす</button>
      </div>

      {!loaded ? (
        <div style={{ textAlign: "center", color: COLORS.textSub, padding: 40 }}>読み込み中…</div>
      ) : (
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ overflow: "auto", maxHeight: "max(360px, calc(100dvh - 250px))", WebkitOverflowScrolling: "touch" }}>
            <table style={{ borderCollapse: "separate", borderSpacing: 0, minWidth: NAME_W + DAY_W * 7 + MEMO_W, width: "100%", tableLayout: "fixed" }}>
              <colgroup>
                <col style={{ width: NAME_W }} />
                {days.map((d) => <col key={isoDate(d)} style={{ width: DAY_W }} />)}
                <col style={{ width: MEMO_W }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={{ ...th, left: 0, zIndex: 4, background: "#EDF3FA", color: COLORS.textSub, borderLeft: "none" }}>スタッフ</th>
                  {days.map((d) => {
                    const today = isoDate(d) === todayStr;
                    const wd = d.getDay();
                    return <th key={isoDate(d)} style={{ ...th, background: today ? COLORS.accent : "#EDF3FA", color: today ? "#FFF" : wd === 0 ? COLORS.red : wd === 6 ? "#2563EB" : COLORS.textMain }}>{dateHead(d)}</th>;
                  })}
                  <th style={{ ...th, background: "#EDF3FA", color: COLORS.textSub, borderLeft: `2px solid ${COLORS.border}` }}>メモ</th>
                </tr>
                {/* 日付ごとの小メモ(ゴミ出しなど) */}
                <tr>
                  <th style={{ position: "sticky", top: 36, left: 0, zIndex: 4, background: "#F6F9FC", borderBottom: bd, fontSize: 10.5, color: COLORS.textSub, fontWeight: 600 }}>日メモ</th>
                  {days.map((d) => (
                    <th key={isoDate(d)} style={{ position: "sticky", top: 36, zIndex: 3, background: "#F6F9FC", borderBottom: bd, borderLeft: bd, padding: 0 }}>
                      <input value={schedule?._head?.[isoDate(d)]?.note || ""} onChange={(e) => setEntry("_head", isoDate(d), { note: e.target.value })} placeholder="ゴミ出し等" style={{ ...inp, fontSize: 11, padding: "4px 4px", color: COLORS.textSub }} />
                    </th>
                  ))}
                  <th style={{ position: "sticky", top: 36, zIndex: 3, background: "#F6F9FC", borderBottom: bd, borderLeft: `2px solid ${COLORS.border}` }} />
                </tr>
              </thead>
              <tbody>
                {groupRow("day", dayDrivers.length)}
                {dayDrivers.map(renderRow)}
                {groupRow("night", nightDrivers.length)}
                {nightDrivers.map(renderRow)}
                <tr><td colSpan={9} style={{ height: 8, background: "#DDE3EA" }} /></tr>
                {countRow("昼 出勤数", dayDrivers, "#FFF6E9")}
                {countRow("夜 出勤数", nightDrivers, "#EAF0FC")}
                {countRow("全体 出勤数", ordered, "#F4F6F9")}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <div style={{ display: "flex", gap: 18, marginTop: 10, flexWrap: "wrap", fontSize: 12, color: COLORS.textSub }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: "#F1F3F6", border: bd }} /><span style={{ color: OFF_RED, fontWeight: 700 }}>休</span>(「休」で始まる入力は赤字)</div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: "#FFF3E0", border: bd }} />✕ = 残業不可(例: 8-17✕ は8時〜17時、残業なし)</div>
        <div>※ 出勤数は「休」以外で入力のあるセルを数えます。ドライバーのポータルには自分の分が表示されます</div>
      </div>
    </div>
  );
}
