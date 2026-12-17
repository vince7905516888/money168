import { prisma } from "@/lib/prisma";
import { fetchStockNews } from "@/lib/tw-stock-news";
import { fetchFinMindDaily, type DailyQuote } from "@/lib/tw-stock-quotes";
import { computeMA, computeRSI, computeKDJ, computeMACD, computeBIAS, computeDMI } from "@/lib/technical-indicators";
import { computeStockPrediction } from "@/lib/stock-prediction";
import type { StockDirEntry } from "@/lib/tw-stock-directory";

// 股市預測要附給 GPT 的公開行情資料，智能助理與 Telegram 個股趨勢共用；這裡不放任何會員個人資料
export function fmtNum(n: number, digits = 2): string {
  return n.toLocaleString("zh-TW", { maximumFractionDigits: digits });
}

// 從使用者這句話裡偵測有沒有提到台股股票（代碼或中文名稱），有的話即時抓日線資料算技術指標、
// 跑規則式綜合評分，讓助理可以直接引用真實數字回答，不用每次都反問或提醒去查K線圖。
// 只處理「這一句話」，不是整段對話歷史，避免每輪都重複抓一堆不相干的股票資料。
export async function buildStockPredictionContext(stocks: StockDirEntry[], withRecentPrices = false): Promise<string> {
  if (stocks.length === 0) return "";

  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 1);
  const startDateStr = startDate.toISOString().slice(0, 10);

  const blocks: string[] = [];
  for (const stock of stocks) {
    try {
      const daily = await fetchFinMindDaily(stock.code, startDateStr);
      const clean = (daily ?? []).filter((q) => q.close != null && q.high != null && q.low != null);
      if (clean.length < 30) continue;

      const closes = clean.map((q) => q.close!);
      const candles = clean.map((q) => ({ high: q.high!, low: q.low!, close: q.close! }));
      const ma5 = computeMA(closes, 5);
      const ma20 = computeMA(closes, 20);
      const ma60 = computeMA(closes, 60);
      const rsi = computeRSI(closes);
      const { k, d } = computeKDJ(candles);
      const { dif, dea } = computeMACD(closes);
      const bias6 = computeBIAS(closes, 6);
      const { plusDI, minusDI, adx } = computeDMI(candles);

      const i = closes.length - 1;

      // 外資籌碼背離：直接讀股票頁逛過這檔股票時存下來的快照（stockInstitutionalSnapshot），
      // 不在這裡即時爬證交所（T86要逐日查，爬20天太慢），沒有快照資料就跳過這項，不影響其他指標
      let foreignNetLotsRecent: number[] | null = null;
      let priceChangePctRecent: number | null = null;
      const snapshots = await prisma.stockInstitutionalSnapshot.findMany({
        where: { code: stock.code },
        orderBy: { date: "desc" },
        take: 3,
      });
      if (snapshots.length >= 3) {
        foreignNetLotsRecent = snapshots.map((s) => s.foreignNetLots);
        const startQuote = clean.find((q) => q.date === snapshots[2].date);
        if (startQuote?.close && startQuote.close > 0) {
          priceChangePctRecent = ((closes[i] - startQuote.close) / startQuote.close) * 100;
        }
      }

      const prediction = computeStockPrediction({
        close: closes[i],
        ma5: ma5[i], ma20: ma20[i], ma60: ma60[i],
        rsi: rsi[i],
        k: k[i], d: d[i], prevK: i > 0 ? k[i - 1] : null, prevD: i > 0 ? d[i - 1] : null,
        macdDif: dif[i], macdDea: dea[i],
        bias: bias6[i],
        plusDI: plusDI[i], minusDI: minusDI[i], adx: adx[i],
        foreignNetLotsRecent,
        priceChangePctRecent,
      });

      const verdictLabel = (v: string) => (v === "BULLISH" ? "偏多" : v === "BEARISH" ? "偏空" : "中性");
      const signalLines = prediction.signals.map((s) => `- ${s.name}：${verdictLabel(s.verdict)}，${s.detail}`).join("\n");
      blocks.push(
        `${stock.name}(${stock.code})，最新收盤 ${closes[i]}（${clean[i].date}）\n` +
          `綜合評分：${prediction.label}（${prediction.score > 0 ? "+" : ""}${prediction.score}/${prediction.maxScore}）\n${signalLines}` +
          (withRecentPrices ? `\n${formatRecentPrices(clean)}` : "")
      );
    } catch (e) {
      console.error("assistant stock prediction failed:", stock.code, e);
    }
  }
  if (blocks.length === 0) return "";
  return `\n\n【使用者這句話提到的股票，即時技術面規則式評分（規則式判讀，不是AI/機器學習預測，股市難以預測，僅供參考不構成投資建議）】\n${blocks.join("\n\n")}`;
}

// 均線等指標先算好（讓 GPT 自己從股價推算會算錯），再附近 20 個交易日的收盤與高低、近一年區間，
// 判斷支撐壓力時有真實價位可用
export function formatRecentPrices(daily: DailyQuote[]): string {
  const closes = daily.map((q) => q.close!);
  const i = closes.length - 1;
  const maText = [5, 10, 20, 60, 120]
    .map((n) => { const v = computeMA(closes, n)[i]; return v != null ? `${n}日均線 ${fmtNum(v)}` : null; })
    .filter(Boolean)
    .join("、");
  const rsi = computeRSI(closes)[i];
  const { k, d } = computeKDJ(daily.map((q) => ({ high: q.high!, low: q.low!, close: q.close! })));
  const { dif, dea } = computeMACD(closes);
  const others = [
    rsi != null ? `RSI ${fmtNum(rsi, 1)}` : null,
    k[i] != null && d[i] != null ? `K ${fmtNum(k[i]!, 1)}、D ${fmtNum(d[i]!, 1)}` : null,
    dif[i] != null && dea[i] != null ? `MACD DIF ${fmtNum(dif[i]!)}、訊號線 ${fmtNum(dea[i]!)}` : null,
  ].filter(Boolean).join("、");
  const prev = closes[i - 1];
  const change = prev ? `當日漲跌 ${fmtNum(closes[i] - prev)}（${fmtNum(((closes[i] - prev) / prev) * 100)}%）\n` : "";
  const rows = daily.slice(-20).map((q) => `${q.date} 收${q.close} 高${q.high} 低${q.low}`).join("；");
  const high = Math.max(...daily.map((q) => q.high!));
  const low = Math.min(...daily.map((q) => q.low!));
  return `${change}系統算好的指標（${daily[i].date} 收盤）：${[maText, others].filter(Boolean).join("、")}\n近一年最高 ${high}、最低 ${low}\n近20個交易日：${rows}`;
}

// FinMind 免費額度的新聞一次只回傳起始日當天，所以最近幾天要逐日抓再合併
async function fetchRecentNews(code: string, limit = 10) {
  const days = await Promise.all([0, 1, 2, 3].map((d) => fetchStockNews(code, d, limit).catch(() => [])));
  const byLink = new Map(days.flat().map((n) => [n.link, n]));
  return [...byLink.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

// 今天日期、加權指數、個股指標與近期股價、近幾日新聞
export async function buildMarketContext(stocks: StockDirEntry[], withIndex: boolean): Promise<string[]> {
  const start = new Date();
  start.setFullYear(start.getFullYear() - 1);
  const safe = <T,>(p: Promise<T>, fallback: T) => p.catch((e) => { console.error("forecast context failed:", e); return fallback; });

  const [stockBlock, indexDaily, news] = await Promise.all([
    safe(buildStockPredictionContext(stocks, true), ""),
    withIndex ? safe(fetchFinMindDaily("TAIEX", start.toISOString().slice(0, 10)), null) : null,
    Promise.all(stocks.map(async (s) => ({ stock: s, items: await fetchRecentNews(s.code) }))),
  ]);

  const parts = [todayLine()];
  const index = (indexDaily ?? []).filter((q) => q.close != null && q.high != null && q.low != null);
  if (index.length > 0) parts.push(`【加權指數】最新收盤 ${index[index.length - 1].close}（${index[index.length - 1].date}）\n${formatRecentPrices(index)}`);
  if (stockBlock) parts.push(stockBlock.trim());
  for (const { stock, items } of news) {
    if (items.length > 0) parts.push(`【${stock.name}(${stock.code}) 近幾日新聞標題】\n${items.map((n) => `- ${n.date.slice(0, 10)} ${n.source}：${n.title}`).join("\n")}`);
  }
  return parts;
}

export function todayLine(): string {
  const today = new Date().toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
  return `【今天日期】${today}（台灣時間）`;
}
