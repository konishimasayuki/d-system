import { useEffect, useRef } from "react";
import { supabase } from "./supabaseClient.js";

// 「変更があったよ」という合図(ping)だけをリアルタイムで受け取る仕組み。
// データ本体は含まないので、ログインしていないポータル(ドライバー/キャスト)でも安全に使える。
// 合図を受けたら、いつもの方法(API)で最新データを取り直す。合図が届かなくても、ゆっくりした定期更新で補う。
export function usePing(topic, onPing, enabled = true) {
  const cb = useRef(onPing);
  cb.current = onPing;
  useEffect(() => {
    if (!enabled || !topic) return undefined;
    let timer;
    const ch = supabase.channel(topic, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "ping" }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => cb.current && cb.current(), 250); // 連続した合図は1回にまとめる
      })
      .subscribe();
    return () => { clearTimeout(timer); supabase.removeChannel(ch); };
  }, [topic, enabled]);
}

// 合図を送る(本部の画面が保存に成功したときに呼ぶ)。失敗しても本体の動作には影響しない
export async function sendPing(topic) {
  try {
    const ch = supabase.channel(topic);
    await ch.send({ type: "broadcast", event: "ping", payload: {} });
    supabase.removeChannel(ch);
  } catch (e) { /* 合図が届かなくても定期更新で反映される */ }
}
