import { prisma } from "@/lib/prisma";
import { fetchLiveStockAndCryptoPrices } from "@/lib/strategy-live-prices";
import { fetchUsStockChart } from "@/lib/us-stock";
import { notifyUser } from "@/lib/notify";
import { sendTelegram } from "@/lib/telegram";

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
    where: { dismissedAt: null, OR: [{ triggeredAt: null }, { notifiedAt: null }, { groupNotifiedAt: null }] },
    include: { user: { select: { id: true, email: true, telegramLink: { select: { groupChatId: true } } } } },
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

  const format = (list: typeof alerts) =>
    list
      .map((a) => `${a.name || a.code}（${a.code}）${a.direction === "ABOVE" ? "漲到" : "跌破"} ${a.price} 元，當時價格 ${a.triggeredPrice?.toFixed(2)}${a.note ? `\n提醒：${a.note}` : ""}`)
      .join("\n\n");
  const ids = (list: typeof alerts) => ({ id: { in: list.map((a) => a.id) } });

  for (const [userId, list] of toNotify) {
    const own = list.filter((a) => !a.notifiedAt);
    if (own.length > 0 && (await notifyUser(list[0].user, "個股到價提醒", format(own)))) {
      await prisma.priceAlert.updateMany({ where: ids(own), data: { notifiedAt: new Date() } });
    }

    // 群組與私人對話分開記錄，其中一邊失敗不會讓另一邊重複收到。
    // 到價當時沒有群組或這筆不傳群組的也標記完成，之後才連結群組時不會補發舊提醒
    const pending = list.filter((a) => !a.groupNotifiedAt);
    const forGroup = pending.filter((a) => a.toGroup && a.user.telegramLink?.groupChatId);
    const sent = forGroup.length === 0 || (await sendTelegram(userId, `個股到價提醒\n\n${format(forGroup)}`, "group")).ok;
    const done = sent ? pending : pending.filter((a) => !forGroup.includes(a));
    if (done.length > 0) await prisma.priceAlert.updateMany({ where: ids(done), data: { groupNotifiedAt: new Date() } });
  }
}
