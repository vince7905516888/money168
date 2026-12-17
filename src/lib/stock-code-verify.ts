import type { StockDirEntry } from "@/lib/tw-stock-directory";

// AI 從影片整理出來的「股票名稱（代碼）」用台股名單核對，只處理括號裡的代碼：
// - 名稱與代碼相符：不動
// - 代碼存在、名稱只差一個字（例如「創建（2451）」→ 創見）：改成正式名稱
// - 名稱完全符合另一檔、代碼不符：改成該檔代碼，並保留原本的代碼供查證
// - 有任何歧義或兩邊都對不上：標示待確認，不猜

const CODE = /(\*{0,2}\s*[（(]\s*)(\d{4,6}[A-Z]?)(?:\.TWO?)?(?=\s*[）)])/g;
// 影片裡常混用的同音近形字，視為同一個字來比對
const VARIANTS: Record<string, string> = { 臺: "台", 燿: "耀", 綫: "線", 峯: "峰", 羣: "群", 昇: "升" };

export const normStockName = (s: string) =>
  [...s.toUpperCase().replace(/[\s*＊]/g, "").replace(/-(KY|DR|創)$/, "")].map((c) => VARIANTS[c] ?? c).join("");

// 長度相同且剛好差一個字
function offByOne(a: string, b: string): boolean {
  const x = [...a], y = [...b];
  return x.length === y.length && x.length >= 2 && x.filter((c, i) => c !== y[i]).length === 1;
}

export interface VerifyResult {
  text: string;
  checked: number;
  fixed: number;
  pending: number;
}

export function verifyStockCodes(text: string, directory: StockDirEntry[]): VerifyResult {
  const stats = { checked: 0, fixed: 0, pending: 0 };
  if (directory.length === 0) return { text, ...stats };

  const byCode = new Map(directory.map((s) => [s.code, s]));
  const byName = new Map<string, StockDirEntry[]>();
  for (const s of directory) {
    const k = normStockName(s.name);
    if (k) byName.set(k, [...(byName.get(k) ?? []), s]);
  }

  let out = "";
  let last = 0;
  for (const m of text.matchAll(CODE)) {
    const [whole, open, code] = m;
    // 括號前面緊接的文字（到標點或換行為止）就是股票名稱
    const said = text.slice(last, m.index).match(/[A-Za-z0-9一-鿿-]{2,14}$/)?.[0].replace(/^-+/, "");
    if (!said) continue;
    stats.checked++;

    const key = normStockName(said);
    const entry = byCode.get(code);
    const official = entry ? normStockName(entry.name) : "";
    if (entry && key.includes(official)) continue; // 「世界先進」含「世界」也算相符
    const exact = byName.get(key) ?? [];
    const isEtf = code.startsWith("00");
    // ETF 常用簡稱（台灣50、富邦 NASDAQ），代碼存在、名稱又沒有指向別檔時不挑剔
    if (entry && isEtf && exact.length === 0) continue;

    const nameStart = m.index - said.length;
    const close = entry ? offByOne(key, official) : false;
    if (close && exact.length === 0) {
      out += text.slice(last, nameStart) + entry!.name + open + code;
      stats.fixed++;
    } else if (!close && !isEtf && exact.length === 1) {
      out += text.slice(last, m.index) + open + `${exact[0].code}，原辨識為 ${code}`;
      stats.fixed++;
    } else {
      const options = [...(entry ? [entry] : []), ...exact].map((h) => `${h.name} ${h.code}`).join("、");
      out += text.slice(last, m.index) + open + `${code}，代碼待確認${options ? `，可能是 ${options}` : ""}`;
      stats.pending++;
    }
    last = m.index + whole.length;
  }
  return { text: out + text.slice(last), ...stats };
}
