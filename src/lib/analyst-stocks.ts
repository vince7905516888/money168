import type { StockDirEntry } from "@/lib/tw-stock-directory";
import { normStockName, verifyStockCodes } from "@/lib/stock-code-verify";

// 從影片重點的【提到的股票／標的】段落取出股票。只採用台股名單查得到、名稱也對得上的代碼，
// 標示「代碼待確認」的不採用。

export interface MentionedStock {
  code: string;
  name: string;
  note: string; // 影片重點裡對這檔的說明
}

// 「大仁哥今日分析重點」「大仁哥假日分析重點」「黃宇帆分析師今日重点」→「大仁哥」「大仁哥」「黃宇帆」
export function analystName(title: string | null): string {
  const t = (title ?? "").trim();
  return t.replace(/(分析師|今日|盤後|每日|假日|週[一二三四五六日末]).*$/, "").trim() || t || "未標示";
}

export const stripMarks = (s: string) =>
  s.replace(/\*\*/g, "").replace(/\s*\[[\d:：\s,，、\-–~～]+\]/g, "").trim();

export function extractStocks(content: string, directory: StockDirEntry[]): MentionedStock[] {
  const byCode = new Map(directory.map((s) => [s.code, s]));
  const section = content.match(/【提到的(?:股票|標的)[^】]*】([\s\S]*?)(?=\n\s*【|$)/)?.[1] ?? "";
  const found = new Map<string, MentionedStock>();

  for (const raw of section.split("\n")) {
    if (!/^\s*([*\-•・]|\d+\.)\s*\S/.test(raw)) continue;
    const line = verifyStockCodes(raw.replace(/^\s*([*\-•・]|\d+\.)\s+/, ""), directory).text;
    // 冒號前是股票，冒號後是說明；說明裡順帶提到的代碼不算
    const colon = line.search(/[：:]/);
    const head = (colon >= 0 ? line.slice(0, colon) : line).replace(/\*\*/g, "");
    const note = colon >= 0 ? stripMarks(line.slice(colon + 1)) : "";

    const codes = [...head.matchAll(/[（(]\s*(\d{4,6}[A-Z]?)\s*(?=[）)]|，原辨識)/g)].map((m) => m[1]);
    // 代碼沒有單獨放在括號裡的寫法：「3661 世芯-KY」「0050（元大台灣50）」「航運（長榮 2603、陽明 2609）」，
    // 代碼前面或後面緊接著正式名稱才採用；主動式 ETF 常只寫代碼（00981A），名單有就採用
    for (const m of head.matchAll(/(?<![\d.])(\d{4,6}[A-Z]?)(?![\dA-Z.])/g)) {
      const official = normStockName(byCode.get(m[1])?.name ?? "");
      if (!official || codes.includes(m[1])) continue;
      const before = normStockName(head.slice(0, m.index).split(/[、,，／/（(]/).at(-1) ?? "");
      const after = normStockName(head.slice(m.index + m[0].length).replace(/^[\s（(]+/, "").split(/[、,，／/（()）]/)[0]);
      if (before.endsWith(official) || after.startsWith(official) || /^00\d{3}[A-Z]$/.test(m[1])) codes.push(m[1]);
    }
    for (const code of codes) {
      const entry = byCode.get(code);
      if (entry && !found.has(code)) found.set(code, { code, name: entry.name.replace(/\*$/, ""), note });
    }
  }
  return [...found.values()];
}

export interface AnalystStock {
  code: string;
  name: string;
  analysts: string[];
  mentions: { analyst: string; date: string; note: string }[]; // 新到舊
}

// 多則影片重點合併成一份清單：越多位分析師提到、日期越新的排越前面
export function collectAnalystStocks(
  highlights: { date: Date; title: string | null; content: string }[],
  directory: StockDirEntry[]
): AnalystStock[] {
  const map = new Map<string, AnalystStock>();
  for (const h of [...highlights].sort((a, b) => b.date.getTime() - a.date.getTime())) {
    const analyst = analystName(h.title);
    for (const s of extractStocks(h.content, directory)) {
      const item = map.get(s.code) ?? { code: s.code, name: s.name, analysts: [], mentions: [] };
      if (!item.analysts.includes(analyst)) item.analysts.push(analyst);
      item.mentions.push({ analyst, date: h.date.toISOString().slice(0, 10), note: s.note });
      map.set(s.code, item);
    }
  }
  return [...map.values()].sort(
    (a, b) => b.analysts.length - a.analysts.length || b.mentions[0].date.localeCompare(a.mentions[0].date) || b.mentions.length - a.mentions.length
  );
}
