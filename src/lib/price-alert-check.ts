import { prisma } from "@/lib/prisma";
import { fetchLiveStockAndCryptoPrices } from "@/lib/strategy-live-prices";
import { fetchUsStockChart } from "@/lib/us-stock";
import { notifyUser } from "@/lib/notify";

export async function fetchAlertPrices(alerts: { assetType: string; code: string }[]): Promise<Map<string, number>> {
  const codes = (type: string) => [...new Set(alerts.filter((a) => a.assetType === type).map((a) => a.code))];
  const tw = codes("STOCK");
  const prices = tw.length > 0 ? await fetchLiveStockAndCryptoPrices(tw, []) : new Map<string, number>();
  for (const code of codes("USSTOCK")) {
    const price = (await fetchUsStockChart(code, "1d", "1d"))?.meta.regularMarketPrice;
    if (price != null && price > 0) prices.set(`USSTOCK:${code}`, price);
  }
  return prices;
}

export function isAlertHit(direction: string, target: number, price: number): boolean {
  return direction === "ABOVE" ? price >= target : price < target;
}

// 個股到價提醒：到價後記下觸發時間（網站會顯示紅色提醒），並通知一次；
// 沒送達的下一輪會再試，使用者按「知道了」之後就不再通知
export async function checkPriceAlerts() {
  const alerts = await prisma.priceAlert.findMany({
    where: { dismissedAt: null, OR: [{ triggeredAt: null }, { notifiedAt: null }] },
    include: { user: { select: { id: true, email: true } } },
  });
  if (alerts.length === 0) return;

  const prices = await fetchAlertPrices(alerts.filter((a) => !a.triggeredAt));
  const toNotify = new Map<string, typeof alerts>();
  for (const a of alerts) {
    if (!a.triggeredAt) {
      const price = prices.get(`${a.assetType}:${a.code}`);
      if (price == null) continue;
      const hit = isAlertHit(a.direction, a.price, price);
      // 檢查期間提醒可能已被刪除或按掉，條件一致才更新
      const { count } = await prisma.priceAlert.updateMany({
        where: { id: a.id, triggeredAt: null, dismissedAt: null },
        data: { lastPrice: price, lastCheckedAt: new Date(), ...(hit ? { triggeredAt: new Date(), triggeredPrice: price } : {}) },
      });
      if (!hit || count === 0) continue;
      a.triggeredPrice = price;
    }
    toNotify.set(a.userId, [...(toNotify.get(a.userId) ?? []), a]);
  }

  for (const list of toNotify.values()) {
    const text = list
      .map((a) => `${a.name || a.code}（${a.code}）${a.direction === "ABOVE" ? "漲到" : "跌破"} ${a.price} 元，當時價格 ${a.triggeredPrice?.toFixed(2)}${a.note ? `\n提醒：${a.note}` : ""}`)
      .join("\n\n");
    if (await notifyUser(list[0].user, "個股到價提醒", text)) {
      await prisma.priceAlert.updateMany({ where: { id: { in: list.map((a) => a.id) } }, data: { notifiedAt: new Date() } });
    }
  }
}
