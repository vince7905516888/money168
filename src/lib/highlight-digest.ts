import { prisma } from "@/lib/prisma";
import { generateWithGemini } from "@/lib/gemini";
import { getStockDirectory } from "@/lib/tw-stock-directory";
import { analystName, collectAnalystStocks } from "@/lib/analyst-stocks";
import { broadcastHighlight, formatHighlight } from "@/lib/highlight-broadcast";
import { billingAdmin, runTime, taipeiDay } from "@/lib/video-auto";

// 分析師總整理：每天晚上 10 點把當天各分析師的影片重點合併成一則，發布到股市要點並同步 Telegram。
const DIGEST_HOUR = 22;
const RETRY_INTERVAL_MS = 15 * 60 * 1000; // 沒成功的，當天午夜前每 15 分鐘再試
const MAX_ATTEMPTS = 5;

const SYSTEM = `你會收到同一天幾位台股分析師的影片重點，請用繁體中文整理成一份總整理，讓讀者一分鐘內看懂他們看法相同與不同的地方。

規則：
- 只能使用提供的內容，不可加入自己的知識、推論或預測。
- 每個看法都要寫明是哪位分析師說的；只有一位提到的，不可寫成共識。結論相同但理由不同時，各自的理由要分開寫明是誰說的。
- 看法有衝突時並列寫出，不要自己下結論誰對。
- 數字照原文寫，並寫清楚是目標價、買進價、支撐或壓力。
- 沒有內容的段落寫「無」。每點一到兩句，不要開場白與結語。

依照以下格式輸出：
【一句話總結】
【大盤看法】每位分析師一點
【共同看好的族群】每個族群一點，逐一寫出每位分析師看好的理由
【看法不同的地方】
【操作建議對照】每位分析師一點
【要注意的風險】`;

// 當天不到兩位分析師時沒有可比較的內容，回傳 null
export async function buildDigest(day: string, userId: string): Promise<{ title: string; content: string } | { error: string } | null> {
  const highlights = await prisma.videoHighlight.findMany({ where: { date: new Date(day), digestDay: null }, orderBy: { createdAt: "asc" } });
  const analysts = [...new Set(highlights.map((h) => analystName(h.title)))];
  if (analysts.length < 2) return null;

  const source = highlights.map((h) => `＝＝＝ ${analystName(h.title)} ＝＝＝\n${h.content}`).join("\n\n");
  const result = await generateWithGemini({ system: SYSTEM, parts: [{ text: source }], userId, feature: "highlight-digest" });
  if (!result.ok) return result;
  if (!result.text.trim()) return { error: "AI 沒有回應內容" };

  // 共同提到的股票由程式比對，不交給 AI 判斷
  const directory = await getStockDirectory().catch(() => []);
  const shared = collectAnalystStocks(highlights, directory).filter((s) => s.analysts.length >= 2);
  const stocks = shared.map((s) => `- **${s.name}（${s.code}）**：${s.analysts.join("、")}`).join("\n");

  return {
    title: analysts.length === 3 ? "三位分析師總整理" : `分析師總整理（${analysts.join("、")}）`,
    content: [
      result.text.trim(),
      ...(directory.length > 0 ? [`【兩位以上都提到的股票】\n${stocks || "無"}`] : []),
      "以上由 AI 依當天影片重點彙整，僅供參考，不構成投資建議。",
    ].join("\n\n"),
  };
}

let running = false;
let lastTry = 0;
let attempts = { day: "", count: 0 };
let publishedDay = ""; // 發布後若在後台刪除，當天不再重新產生

export async function digestTick(now = new Date()): Promise<void> {
  const day = taipeiDay(now);
  const start = runTime(day, DIGEST_HOUR);
  if (running || now.getTime() < start || publishedDay === day) return;
  if (lastTry >= start && now.getTime() - lastTry < RETRY_INTERVAL_MS) return;
  running = true;
  lastTry = now.getTime();
  try {
    if (await prisma.videoHighlight.findUnique({ where: { digestDay: day } })) return void (publishedDay = day);
    if (attempts.day !== day) attempts = { day, count: 0 };
    if (attempts.count >= MAX_ATTEMPTS) return;
    const admin = await billingAdmin();
    if (!admin) return;

    const digest = await buildDigest(day, admin.id);
    if (!digest) return;
    attempts.count++;
    if ("error" in digest) return console.error("[digest] 產生失敗:", digest.error);

    // digestDay 唯一：兩個網站同時執行時只有一個會新增成功並發送
    const { count } = await prisma.videoHighlight.createMany({ data: [{ ...digest, date: new Date(day), digestDay: day }], skipDuplicates: true });
    publishedDay = day;
    if (count === 1) await broadcastHighlight(formatHighlight({ ...digest, date: new Date(day), url: null }));
  } catch (e) {
    console.error("[digest] 執行失敗:", e);
  } finally {
    running = false;
  }
}

export function startHighlightDigest() {
  digestTick();
  setInterval(() => digestTick(), 60 * 1000);
}
