import { prisma } from "@/lib/prisma";
import { BATCH_FIELDS, BATCH_LEGEND, fmtPrice, formatBatchLines, lastBuysByCode, type LastBuy } from "@/lib/batch-status";

// 會員台股、美股每一檔的最後買進；key 為「市場:代碼」
export async function fetchLastBuys(userId: string): Promise<Map<string, LastBuy>> {
  const out = new Map<string, LastBuy>();
  for (const type of ["STOCK", "USSTOCK"] as const) {
    const list = await prisma.investment.findMany({
      where: { userId, type },
      select: { code: true, name: true, quantity: true, price: true, amount: true, action: true, date: true, createdAt: true, note: true },
    });
    for (const [code, buy] of lastBuysByCode(list)) out.set(`${type}:${code}`, buy);
  }
  return out;
}

// 加碼總覽：有填加碼價的台股、美股逐檔列出。虛擬貨幣的加碼價與報價幣別不同，不列入
export async function buildBatchSummary(userId: string): Promise<string> {
  const entries = await prisma.investmentStrategyEntry.findMany({
    where: { userId, stockCode: { not: null }, assetType: { in: ["STOCK", "USSTOCK"] } },
    orderBy: { order: "asc" },
  });
  const lastBuys = await fetchLastBuys(userId);
  const blocks = entries.flatMap((e) => {
    const targets = BATCH_FIELDS.map((f) => e[f]);
    if (targets.every((t) => t == null)) return [];
    const buy = lastBuys.get(`${e.assetType}:${e.stockCode!.trim().toUpperCase()}`);
    return [`${e.stockName || e.stockCode}（${e.stockCode}）現價 ${e.currentPrice == null ? "—" : fmtPrice(e.currentPrice)}\n${formatBatchLines(targets, buy, e.currentPrice)}`];
  });
  return blocks.length > 0 ? `加碼總覽\n${BATCH_LEGEND}\n\n${blocks.join("\n\n")}` : "目前沒有設定加碼價的股票。";
}
