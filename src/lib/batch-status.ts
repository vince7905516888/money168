import { computeHoldings, type HoldingInput } from "@/lib/stock-holdings";

// 加碼價比對：用最後一筆買進價判斷每一批加碼買到了沒。投資策略頁與 Telegram 通知共用
export interface LastBuy {
  price: number;
  quantity: number;
  date: string; // YYYY-MM-DD
  held: boolean; // 目前是否仍持有；已出清的舊買進價不能拿來判斷這一輪的加碼
}

export type BatchStatus = "BOUGHT" | "REACHED" | "WAITING";

export const BATCH_FIELDS = ["batch1", "batch2", "batch3", "batch4", "batch5", "batch6", "batch7", "batch8", "batch9", "batch10"] as const;

const time = (d: string | Date | undefined) => (d ? new Date(d).getTime() : 0);

// 每個代碼最後一筆有單價的買進（配股、成本調整沒有單價，不算）
export function lastBuysByCode(investments: HoldingInput[]): Map<string, LastBuy> {
  const held = new Set(computeHoldings(investments).map((h) => h.code.trim().toUpperCase()));
  const latest = new Map<string, HoldingInput>();
  for (const i of investments) {
    const code = i.code?.trim().toUpperCase();
    if (!code || i.action !== "BUY" || !i.price || !i.quantity) continue;
    const prev = latest.get(code);
    if (!prev || (time(i.date) - time(prev.date) || time(i.createdAt) - time(prev.createdAt)) >= 0) latest.set(code, i);
  }
  return new Map([...latest].map(([code, i]) => [
    code,
    { price: i.price!, quantity: i.quantity!, date: new Date(i.date).toISOString().slice(0, 10), held: held.has(code) },
  ]));
}

export function batchStatus(target: number, lastBuy: LastBuy | undefined, currentPrice: number | null): BatchStatus {
  if (lastBuy?.held && lastBuy.price <= target) return "BOUGHT";
  if (currentPrice != null && currentPrice > 0 && currentPrice <= target) return "REACHED";
  return "WAITING";
}

export const fmtPrice = (n: number) => String(Number(n.toFixed(2)));

const MARK: Record<BatchStatus, string> = { BOUGHT: "🟢", REACHED: "🔴", WAITING: "⚪" };
export const BATCH_LEGEND = "🟢 最後買進價已買到　🔴 已跌到、還沒買到　⚪ 還沒跌到";

// Telegram 用：最後買進一行、各批加碼價一行
export function formatBatchLines(
  targets: (number | null)[],
  lastBuy: LastBuy | undefined,
  currentPrice: number | null,
  { showQuantity = true }: { showQuantity?: boolean } = {}
): string {
  const last = lastBuy
    ? `最後買進 ${fmtPrice(lastBuy.price)}（${lastBuy.date.slice(5).replace("-", "/")}${showQuantity ? `，${Number(lastBuy.quantity.toFixed(4))} 股` : ""}${lastBuy.held ? "" : "，已出清"}）`
    : "沒有買進記錄";
  const marks = targets.flatMap((t) => (t == null ? [] : [`${MARK[batchStatus(t, lastBuy, currentPrice)]}${t}`]));
  return `${last}\n${marks.join(" ")}`;
}
