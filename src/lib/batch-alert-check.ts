import { prisma } from "@/lib/prisma";
import { fetchLiveStockAndCryptoPrices, strategyPriceLookupKey } from "@/lib/strategy-live-prices";
import { notifyUser } from "@/lib/notify";
import { fetchLastBuys } from "@/lib/batch-summary";
import { BATCH_FIELDS, BATCH_LEGEND, formatBatchLines } from "@/lib/batch-status";
import { checkPriceAlerts } from "@/lib/price-alert-check";

// 「投資策略」頁加碼價通知：每 30 分鐘掃一次有填第N次加碼目標價的列，價格跌到目標價
// 就通知（Telegram 優先，其次寄信；現價 ≤ 目標價），同一批只通知一次——送達後才把目標價記在
// batchNNotifiedPrice，跟目前 batchN 值相同就不重複寄，使用者改了目標價才會視為新目標。
// 範圍只鎖定「有填加碼目標價」的列，不是全市場排程，量級跟 taifex-auto-refresh.ts 同一等級，
// 不會重演之前全市場排程搞到記憶體爆掉當機的問題（見 instrumentation.ts 的說明）。
const CHECK_INTERVAL_MS = 30 * 60 * 1000;

let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    const entries = await prisma.investmentStrategyEntry.findMany({
      where: {
        stockCode: { not: null },
        OR: [
          { batch1: { not: null } },
          { batch2: { not: null } },
          { batch3: { not: null } },
          { batch4: { not: null } },
          { batch5: { not: null } },
          { batch6: { not: null } },
          { batch7: { not: null } },
          { batch8: { not: null } },
          { batch9: { not: null } },
          { batch10: { not: null } },
        ],
      },
      select: {
        id: true,
        userId: true,
        assetType: true,
        stockName: true,
        stockCode: true,
        currentPrice: true,
        batch1: true,
        batch2: true,
        batch3: true,
        batch4: true,
        batch5: true,
        batch6: true,
        batch7: true,
        batch8: true,
        batch9: true,
        batch10: true,
        batch1NotifiedPrice: true,
        batch2NotifiedPrice: true,
        batch3NotifiedPrice: true,
        batch4NotifiedPrice: true,
        batch5NotifiedPrice: true,
        batch6NotifiedPrice: true,
        batch7NotifiedPrice: true,
        batch8NotifiedPrice: true,
        batch9NotifiedPrice: true,
        batch10NotifiedPrice: true,
        user: { select: { email: true, name: true } },
      },
    });
    if (entries.length === 0) return;

    const stockCodes = [...new Set(entries.filter((e) => e.assetType === "STOCK").map((e) => e.stockCode!.trim()).filter(Boolean))];
    const cryptoCodes = [...new Set(entries.filter((e) => e.assetType === "CRYPTO").map((e) => e.stockCode!.trim().toUpperCase()).filter(Boolean))];
    const priceMap = await fetchLiveStockAndCryptoPrices(stockCodes, cryptoCodes);

    const alertsByUser = new Map<string, { email: string; items: Map<string, { entry: (typeof entries)[number]; price: number; lines: string[] }>; marks: { id: string; data: Record<string, number> }[] }>();

    for (const e of entries) {
      const freshPrice = priceMap.get(strategyPriceLookupKey(e));
      if (freshPrice != null && freshPrice !== e.currentPrice) {
        await prisma.investmentStrategyEntry.update({ where: { id: e.id }, data: { currentPrice: freshPrice } });
      }
      const currentPrice = freshPrice ?? e.currentPrice;
      if (currentPrice == null || !e.user.email) continue;

      const checks: { target: number | null; notified: number | null; label: string; field: string }[] = [
        { target: e.batch1, notified: e.batch1NotifiedPrice, label: "第一次", field: "batch1NotifiedPrice" },
        { target: e.batch2, notified: e.batch2NotifiedPrice, label: "第二次", field: "batch2NotifiedPrice" },
        { target: e.batch3, notified: e.batch3NotifiedPrice, label: "第三次", field: "batch3NotifiedPrice" },
        { target: e.batch4, notified: e.batch4NotifiedPrice, label: "第四次", field: "batch4NotifiedPrice" },
        { target: e.batch5, notified: e.batch5NotifiedPrice, label: "第五次", field: "batch5NotifiedPrice" },
        { target: e.batch6, notified: e.batch6NotifiedPrice, label: "第六次", field: "batch6NotifiedPrice" },
        { target: e.batch7, notified: e.batch7NotifiedPrice, label: "第七次", field: "batch7NotifiedPrice" },
        { target: e.batch8, notified: e.batch8NotifiedPrice, label: "第八次", field: "batch8NotifiedPrice" },
        { target: e.batch9, notified: e.batch9NotifiedPrice, label: "第九次", field: "batch9NotifiedPrice" },
        { target: e.batch10, notified: e.batch10NotifiedPrice, label: "第十次", field: "batch10NotifiedPrice" },
      ];

      for (const c of checks) {
        if (c.target == null) continue;
        if (currentPrice <= c.target && c.notified !== c.target) {
          const key = e.userId;
          if (!alertsByUser.has(key)) alertsByUser.set(key, { email: e.user.email, items: new Map(), marks: [] });
          alertsByUser.get(key)!.marks.push({ id: e.id, data: { [c.field]: c.target } });
          const items = alertsByUser.get(key)!.items;
          if (!items.has(e.id)) items.set(e.id, { entry: e, price: currentPrice, lines: [] });
          items.get(e.id)!.lines.push(
            `${e.stockName || e.stockCode}（${e.stockCode}）${c.label}加碼價 ${c.target} 已到價，目前價格 ${currentPrice.toFixed(2)}`
          );
        }
      }
    }

    for (const [userId, alert] of alertsByUser) {
      // 附上最後買進與各批加碼狀態，看得出這批是不是已經買過；虛擬貨幣幣別不同不附
      const lastBuys = await fetchLastBuys(userId);
      const blocks = [...alert.items.values()].map(({ entry: e, price, lines }) =>
        e.assetType === "CRYPTO"
          ? lines.join("\n")
          : `${lines.join("\n")}\n${formatBatchLines(BATCH_FIELDS.map((f) => e[f]), lastBuys.get(`${e.assetType}:${e.stockCode!.trim().toUpperCase()}`), price)}`
      );
      const text = `以下投資策略項目已跌到設定的加碼價：\n${BATCH_LEGEND}\n\n${blocks.join("\n\n")}\n\n請登入 MoneyFlow 查看「投資策略」頁詳細資訊。`;
      // 沒送達就不記錄，下一輪會再試
      if (!(await notifyUser({ id: userId, email: alert.email }, "投資策略加碼價通知", text))) continue;
      for (const m of alert.marks) {
        await prisma.investmentStrategyEntry.updateMany({ where: { id: m.id }, data: m.data });
      }
    }
  } catch (e) {
    console.error("[batch-alert-check] 執行失敗:", e);
  } finally {
    running = false;
  }
}

let alertsRunning = false;

async function alertTick() {
  if (alertsRunning) return;
  alertsRunning = true;
  try {
    await checkPriceAlerts();
  } catch (e) {
    console.error("[price-alert-check] 執行失敗:", e);
  } finally {
    alertsRunning = false;
  }
}

export function startBatchAlertCheck() {
  const run = () => { tick(); alertTick(); };
  run();
  setInterval(run, CHECK_INTERVAL_MS);
}
