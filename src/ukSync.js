// ============================================================
// 受付表の同期ロジック(画面に依存しない純粋関数)
//  ・画面は従来どおり「シート全体(header + rows)」を扱う
//  ・保存時に「前回サーバーと一致していた状態(base)」との差分だけを抽出して送る
//  ・他の人の変更は、自分が未保存の項目を壊さないよう3者マージで取り込む
// 行には _id(DBのid)と _pos(並び順)を持たせる。_ で始まる項目はサーバーに送らない。
// ============================================================

export const uuid = () => (typeof crypto !== "undefined" && crypto.randomUUID
  ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    }));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const dataKeys = (o) => Object.keys(o || {}).filter((k) => !k.startsWith("_"));
export const stripMeta = (row) => Object.fromEntries(dataKeys(row).map((k) => [k, row[k]]));
const stripNulls = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== null));

// DBの行 → 画面の行
export function rowFromDb(dbRow, emptyRow) {
  const d = stripNulls(dbRow.data);
  if (d.styles) d.styles = stripNulls(d.styles);
  return { ...emptyRow(), ...d, _id: dbRow.id, _pos: dbRow.pos };
}

// _id が無い行・重複した行に新しい _id と _pos を与える
export function ensureIds(rows) {
  const seen = new Set();
  let maxPos = rows.reduce((m, r) => Math.max(m, Number(r._pos) || 0), 0);
  return rows.map((r) => {
    if (r._id && !seen.has(r._id)) { seen.add(r._id); return r; }
    const id = uuid();
    seen.add(id);
    maxPos += 1;
    return { ...r, _id: id, _pos: maxPos };
  });
}

// 1行ぶんの差分(prev → next)。変更が無ければ null
export function diffRow(prev, next) {
  const patch = {};
  for (const k of new Set([...dataKeys(prev), ...dataKeys(next)])) {
    if (k === "styles") {
      const ps = prev.styles || {}, ns = next.styles || {};
      const sp = {};
      for (const sk of new Set([...Object.keys(ps), ...Object.keys(ns)])) {
        if (!same(ps[sk], ns[sk])) sp[sk] = ns[sk] === undefined ? null : ns[sk];
      }
      if (Object.keys(sp).length) patch.styles = sp;
    } else if (!same(prev[k], next[k])) {
      patch[k] = next[k] === undefined ? null : next[k];
    }
  }
  return Object.keys(patch).length ? patch : null;
}

// シート全体の差分
export function diffSheet(prev, next) {
  const prevMap = new Map(prev.rows.map((r) => [r._id, r]));
  const nextIds = new Set(next.rows.map((r) => r._id));
  const inserts = next.rows.filter((r) => !prevMap.has(r._id));
  const deletes = prev.rows.filter((r) => !nextIds.has(r._id)).map((r) => r._id);
  const patches = [];
  for (const r of next.rows) {
    const p = prevMap.get(r._id);
    if (!p) continue;
    const patch = diffRow(p, r);
    if (patch) patches.push({ id: r._id, patch });
  }
  const surv = next.rows.filter((r) => prevMap.has(r._id)).map((r) => r._id);
  const prevSurv = prev.rows.filter((r) => nextIds.has(r._id)).map((r) => r._id);
  let order = null;
  const insertsAtEnd = inserts.every((r) => next.rows.indexOf(r) >= next.rows.length - inserts.length);
  if (!same(surv, prevSurv) || !insertsAtEnd) order = next.rows.map((r) => r._id);
  const hp = {};
  for (const k of new Set([...Object.keys(prev.header || {}), ...Object.keys(next.header || {})])) {
    if (!same(prev.header?.[k], next.header?.[k])) hp[k] = next.header?.[k] === undefined ? null : next.header[k];
  }
  const header = Object.keys(hp).length ? hp : null;
  return { patches, inserts, deletes, order, header };
}

export const isEmptyDiff = (d) =>
  !d.patches.length && !d.inserts.length && !d.deletes.length && !d.order && !d.header;

// 差分を適用した新しいシートを返す(Undo/Redo、送信成功後のbase更新で共用)
export function applyDiff(sheet, diff) {
  let rows = sheet.rows.filter((r) => !diff.deletes.includes(r._id));
  const have = new Set(rows.map((r) => r._id));
  for (const r of diff.inserts) if (!have.has(r._id)) rows.push(r);
  const pm = new Map(diff.patches.map((p) => [p.id, p.patch]));
  rows = rows.map((r) => {
    const patch = pm.get(r._id);
    if (!patch) return r;
    const out = { ...r };
    for (const [k, v] of Object.entries(patch)) {
      if (k === "styles") {
        const st = { ...(out.styles || {}) };
        for (const [sk, sv] of Object.entries(v)) { if (sv === null) delete st[sk]; else st[sk] = sv; }
        out.styles = st;
      } else if (v === null) delete out[k];
      else out[k] = v;
    }
    return out;
  });
  if (diff.order) {
    const idx = new Map(diff.order.map((id, i) => [id, i]));
    const inOrder = rows.filter((r) => idx.has(r._id)).sort((a, b) => idx.get(a._id) - idx.get(b._id));
    rows = [...inOrder, ...rows.filter((r) => !idx.has(r._id))];
  }
  const header = { ...(sheet.header || {}) };
  for (const [k, v] of Object.entries(diff.header || {})) { if (v === null) delete header[k]; else header[k] = v; }
  return { ...sheet, header, rows };
}

// 逆方向の差分(Undo用): after → before
export const invertDiff = (before, after) => diffSheet(after, before);

// サーバー送信用のペイロードに変換(posの割り当てを含む)
export function toRpcArgs(diff, baseRows) {
  const maxPos = baseRows.reduce((m, r) => Math.max(m, Number(r._pos) || 0), 0);
  let n = 0;
  return {
    p_patches: diff.patches,
    p_inserts: diff.inserts.map((r) => ({ id: r._id, pos: Number(r._pos) > maxPos ? r._pos : maxPos + (++n), data: stripMeta(r) })),
    p_deletes: diff.deletes,
    p_order: diff.order,
    p_header: diff.header,
  };
}

// 他の人の変更を取り込む(3者マージ)
//  local: 画面の行 / base: サーバーと一致していると考える行 / remote: サーバーの新しい行
//  自分が未保存の項目(local≠base)は残し、それ以外はremoteを採用する
export function mergeRow(local, base, remote) {
  const out = { ...remote };
  for (const k of new Set([...dataKeys(local), ...dataKeys(base), ...dataKeys(remote)])) {
    if (k === "styles") {
      const ls = local.styles || {}, bs = base.styles || {}, rs = remote.styles || {};
      const st = { ...rs };
      for (const sk of new Set([...Object.keys(ls), ...Object.keys(bs)])) {
        if (!same(ls[sk], bs[sk])) { if (ls[sk] === undefined) delete st[sk]; else st[sk] = ls[sk]; }
      }
      out.styles = st;
    } else if (!same(local[k], base[k])) {
      if (local[k] === undefined) delete out[k]; else out[k] = local[k];
    }
  }
  out._id = remote._id;
  out._pos = remote._pos;
  return out;
}

// サーバーの全データと突き合わせる(再接続・手動更新時)。{sheet, base} を返す
export function mergeSnapshot(sheet, base, serverRows, serverHeader) {
  const lMap = new Map(sheet.rows.map((r) => [r._id, r]));
  const bMap = new Map(base.rows.map((r) => [r._id, r]));
  const sIds = new Set(serverRows.map((r) => r._id));
  const sheetRows = [], baseRows = [];
  for (const sr of serverRows) {
    const l = lMap.get(sr._id), b = bMap.get(sr._id);
    baseRows.push(sr);
    sheetRows.push(l && b ? mergeRow(l, b, sr) : sr);
  }
  // 画面にだけある新規行(まだ送信していないもの)は残す
  for (const l of sheet.rows) if (!sIds.has(l._id) && !bMap.has(l._id)) sheetRows.push(l);
  const lh = sheet.header || {}, bh = base.header || {};
  const header = { ...serverHeader };
  for (const k of new Set([...Object.keys(lh), ...Object.keys(bh)])) {
    if (!same(lh[k], bh[k])) { if (lh[k] === undefined) delete header[k]; else header[k] = lh[k]; }
  }
  return { sheet: { ...sheet, header, rows: sheetRows }, base: { ...base, header: { ...serverHeader }, rows: baseRows } };
}

// 並びが変わったとき用: _pos 順に並べ直す(同順位は元の順)
export const sortByPos = (rows) =>
  rows.map((r, i) => [r, i]).sort((a, b) => (Number(a[0]._pos) - Number(b[0]._pos)) || (a[1] - b[1])).map(([r]) => r);
