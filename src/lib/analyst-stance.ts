import { generateWithGemini } from "@/lib/gemini";
import { analystName, extractStocks, stripMarks } from "@/lib/analyst-stocks";
import type { StockDirEntry } from "@/lib/tw-stock-directory";

// 判斷每位分析師對每檔股票的態度，整理成「推薦布局」「多位看好」「看法不同」三份名單。
// 態度由 AI 判斷，但必須附上重點裡的原文；引文不存在、或那一行講的不是這檔股票，就不採用。

const LABEL = { BUY: "可布局", HOLD: "續抱", BULLISH: "看好", NEUTRAL: "中性", CAUTIOUS: "保守" } as const;
type Stance = keyof typeof LABEL;

export interface StanceItem {
  code: string;
  name: string;
  analyst: string;
  stance: Stance;
  quote: string;
}

type Highlight = { title: string | null; content: string };

const SYSTEM = `你會收到幾位台股分析師的影片重點，以及每位提到的股票清單。請判斷每位分析師對清單中每一檔股票的態度。

stance 只能是：
- BUY：明確說這檔可以買、可以布局或加碼（例如「300元以下都可以買」「還能買」「適合逢低布局」）
- HOLD：明確說持有這檔的人可以續抱
- BULLISH：看好、利多、強勢，但沒有說可以買或續抱
- NEUTRAL：只是提到、陳述事實、當作舉例
- CAUTIOUS：提醒風險、拉回、賣壓、建議減碼或避開

規則：
- BUY 與 HOLD 必須是針對這檔股票講的；對整個族群或大盤的建議不算，最多給 BULLISH。
- 股價上漲、漲停、分析師過去曾買進，都不等於 BUY。
- 同一位對同一檔有多種說法時，以操作建議為準；說買進後續抱的給 HOLD。
- quote 從該分析師的重點中一字不差地複製最能代表這個態度的一段，10 到 60 字，不含時間標記，必須來自有寫出這檔股票的那一行，不可改寫或拼接。不要包含行首的股票名稱與代碼，只取後面的說明。
- BUY 與 HOLD 的 quote 必須是叫人買進、布局或續抱的那一句（通常在操作建議段落），不可用「於某價位買進」這種過去紀錄代替。
- 清單中的每一檔都要輸出一筆，不可加入清單以外的股票。`;

const SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      analyst: { type: "STRING" },
      code: { type: "STRING" },
      stance: { type: "STRING", enum: Object.keys(LABEL) },
      quote: { type: "STRING" },
    },
    required: ["analyst", "code", "stance", "quote"],
  },
};

const flat = (s: string) => stripMarks(s).replace(/[\s「」『』"“”]/g, "");

// 去掉行首的「精材 (3374)：」與頭尾的引號、標點；只有股票名稱、沒有說明的引文視為空白
function cleanQuote(raw: string): string {
  const text = stripMarks(raw).replace(/^[*\-•・\s]+/, "");
  const head = text.match(/^[^：:]*\d{4,6}[A-Z]?[^：:]*(?:[：:]|$)/)?.[0] ?? "";
  const isHead = /[：:]$/.test(head) || /[）)]$/.test(head);
  return (isHead ? text.slice(head.length) : text).replace(/^[\s「『"“]+|[\s」』"”。，；]+$/g, "");
}

// 只留下引文查證得到的項目；每位分析師對同一檔只留一筆
export function verifyStances(raw: unknown, highlights: Highlight[], directory: StockDirEntry[]): StanceItem[] {
  const mentioned = new Map<string, { name: string; lines: string[] }>();
  for (const h of highlights) {
    const analyst = analystName(h.title);
    const lines = h.content.split("\n").map(flat);
    for (const s of extractStocks(h.content, directory)) {
      const about = lines.filter((l) => l.includes(s.code) || l.includes(flat(s.name)));
      const key = `${analyst}|${s.code}`;
      mentioned.set(key, { name: s.name, lines: [...(mentioned.get(key)?.lines ?? []), ...about] });
    }
  }
  const result = new Map<string, StanceItem>();
  for (const r of Array.isArray(raw) ? raw : []) {
    const key = `${r?.analyst}|${r?.code}`;
    const source = mentioned.get(key);
    const quote = cleanQuote(String(r?.quote ?? ""));
    if (!source || result.has(key) || !Object.hasOwn(LABEL, r.stance) || flat(quote).length < 4) continue;
    if (!source.lines.some((l) => l.includes(flat(quote)))) continue;
    // 引文裡沒有買進／續抱的字眼，就不能算是推薦，降為看好
    const explicit = r.stance === "BUY" ? /買|[布佈]局|加碼|承接|進場/ : r.stance === "HOLD" ? /抱|持有/ : null;
    const stance: Stance = explicit && !explicit.test(quote) ? "BULLISH" : r.stance;
    result.set(key, { code: r.code, name: source.name, analyst: r.analyst, stance, quote });
  }
  return [...result.values()];
}

export function formatStances(items: StanceItem[]): string {
  const byStock = new Map<string, StanceItem[]>();
  for (const i of items) byStock.set(i.code, [...(byStock.get(i.code) ?? []), i]);
  const stocks = [...byStock.values()].sort((a, b) => b.length - a.length);
  const line = (i: StanceItem) => `${i.analyst}：${i.quote}`;
  // bold：推薦布局整段用粗體（網站與 Telegram 都會顯示成粗體）
  const block = (s: StanceItem[], label: boolean, bold = false) => {
    const b = (x: string) => (bold ? `**${x}**` : x);
    return [`・${b(`${s[0].name}（${s[0].code}）`)}`, ...s.map((i) => `　${label ? `［${LABEL[i.stance]}］` : ""}${b(line(i))}`)].join("\n");
  };

  const pick = (stance: Stance) => stocks.map((s) => s.filter((i) => i.stance === stance)).filter((s) => s.length > 0);
  const positive = (i: StanceItem) => i.stance === "BUY" || i.stance === "HOLD" || i.stance === "BULLISH";
  const shared = stocks.filter((s) => s.length >= 2);
  const agreed = shared.filter((s) => s.filter(positive).length >= 2 && !s.some((i) => i.stance === "CAUTIOUS"));
  const mixed = shared.filter((s) => s.some((i) => i.stance === "CAUTIOUS"));

  const section = (title: string, rows: string[]) => `${title}\n${rows.join("\n") || "無"}`;
  return [
    section("【推薦布局的股票】分析師明確說可以買的", pick("BUY").map((s) => block(s, false, true))),
    section("【已持有可續抱的股票】分析師明確說續抱的", pick("HOLD").map((s) => block(s, false))),
    section("【兩位以上都看好的股票】看好不等於建議現在買", agreed.map((s) => block(s.filter(positive), true))),
    section("【看法不同或有人偏保守的股票】", mixed.map((s) => block(s, true))),
  ].join("\n\n");
}

export async function buildStockLists(highlights: Highlight[], directory: StockDirEntry[], userId: string): Promise<{ text: string } | { error: string }> {
  const source = highlights
    .map((h) => {
      const stocks = extractStocks(h.content, directory).map((s) => `${s.code} ${s.name}`).join("、");
      return `＝＝＝ ${analystName(h.title)} ＝＝＝\n股票清單：${stocks}\n\n${h.content}`;
    })
    .join("\n\n");
  const result = await generateWithGemini({ system: SYSTEM, parts: [{ text: source }], userId, feature: "highlight-digest", schema: SCHEMA });
  if (!result.ok) return result;
  let raw: unknown;
  try {
    raw = JSON.parse(result.text);
  } catch {
    return { error: "AI 回傳的股票名單格式不對" };
  }
  const items = verifyStances(raw, highlights, directory);
  const dropped = (Array.isArray(raw) ? raw.length : 0) - items.length;
  if (dropped > 0) console.log(`[digest] 股票態度：採用 ${items.length} 筆，查證不到原文略過 ${dropped} 筆`);
  if (items.length === 0) return { error: "股票名單查證不到原文" };
  return { text: formatStances(items) };
}
