import { createClient } from "@supabase/supabase-js";

// 公開してよい値(Project URL と publishable キー)。環境変数があればそちらを優先する。
const URL = import.meta.env.VITE_SUPABASE_URL || "https://bikxmzoyhtfttixfvqcx.supabase.co";
const KEY = import.meta.env.VITE_SUPABASE_KEY || "sb_publishable_W8s_dzlopKS51etpAKYkCg_N6eNZvqS";

export const supabase = createClient(URL, KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "dsystem-office-auth" },
  realtime: { params: { eventsPerSecond: 20 } },
});
