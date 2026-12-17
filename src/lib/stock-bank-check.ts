// 台股買賣 ⇄ 銀行交割款 的對帳比對：
// 新增股票記錄時可以同步記一筆到銀行，但之後編輯、刪除只會改到其中一邊，也可能忘了選交割銀行。
// 這裡找出金額對不上、或只記了一邊的記錄。只做比對，不會修改任何資料。

export interface StockTrade {
  id: string;
  type?: string;
  name?: string | null;
  code?: string | null;
  amount: number;
  quantity?: number | null;
  price?: number | null;
  action?: string | null;
  note?: string | null;
  date?: string | null;
  createdAt: string;
}

export interface BankRecord {
  id: string;
  title: string;
  amount: number;
  type: string; // INCOME / EXPENSE / TRANSFER
  note?: string | null;
  currency?: string | null;
  date: string;
  createdAt: string;
}

export interface StockBankIssue {
  key: string; // 含金額，記錄改過之後 key 會變，「已確認」不會蓋掉新的問題
  kind: "MISMATCH" | "NO_BANK" | "NO_TRADE";
  isBuy: boolean;
  trade?: StockTrade;
  bank?: BankRecord;
  tradeAmount: number;
  bankAmount: number;
  hint?: string;
}

const DAY = 86400000;
const MAX_LAG = 12; // 交割是成交後 2 個工作天，遇到連假會更久
const TOLERANCE = 1.01; // 股票金額可能有小數，銀行記整數

const time = (r: { date?: string | null; createdAt: string }) => new Date(r.date ?? r.createdAt).getTime();
const normalize = (s: string) => s.trim().toUpperCase().replace(/臺/g, "台").replace(/积/g, "積").replace(/电/g, "電").replace(/\s+/g, "");

// 銀行記錄的標題是否就是在講這檔股票（「國巨」「國巨賣出」「2327」）。
// 必須整個名稱相同，「元大台灣50」才不會配到「元大台灣50正2」
function titleOf(bank: BankRecord): string {
  return normalize(bank.title).replace(/(賣出|買進|買入|申購|交割款?)$/, "");
}
const keysOf = (t: StockTrade) => [t.name, t.code].filter((s): s is string => !!s?.trim()).map(normalize);

function hintFor(tradeAmount: number, bankAmount: number): string | undefined {
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(TOLERANCE, b * 0.005);
  for (const [pow, zeros] of [[10, "一"], [100, "兩"], [1000, "三"]] as const) {
    if (near(bankAmount, tradeAmount * pow)) return `銀行可能多打了${zeros}個 0，或股票少打了${zeros}個 0`;
    if (near(bankAmount * pow, tradeAmount)) return `銀行可能少打了${zeros}個 0，或股票多打了${zeros}個 0`;
  }
  return undefined;
}

export function checkStockBank(trades: StockTrade[], banks: BankRecord[]): StockBankIssue[] {
  // 沒有股價或股數的是成本調整、配股等帳面記錄，不會有交割款
  const real = trades.filter((t) => !!t.price && !!t.quantity && Math.abs(t.amount) > 0);
  const settle = banks.filter((b) => (b.type === "EXPENSE" || b.type === "INCOME") && (!b.currency || b.currency === "TWD"));
  const openTrades = new Set(real);
  const openBanks = new Set(settle);
  const isBuy = (t: StockTrade) => t.action !== "SELL";

  // 開始把買賣同步到銀行的時間：第一筆對得上的買賣。在那之前輸入的是開帳用的既有持股，不會有銀行記錄；
  // 完全沒有同步過的會員一筆都對不上，也就不會跳提醒
  let trackingSince = Infinity;

  const pair = (accept: (t: StockTrade, b: BankRecord, diff: number) => boolean) => {
    const candidates: { t: StockTrade; b: BankRecord; diff: number; gap: number }[] = [];
    for (const t of openTrades) {
      for (const b of openBanks) {
        if (isBuy(t) !== (b.type === "EXPENSE")) continue;
        const lag = (time(b) - time(t)) / DAY;
        if (lag < -1 || lag > MAX_LAG) continue;
        const diff = Math.abs(Math.abs(t.amount) - b.amount);
        if (!accept(t, b, diff)) continue;
        // 同步產生的兩筆幾乎同時建立，用建立時間分辨同一天的多筆買賣
        const created = Math.abs(new Date(t.createdAt).getTime() - new Date(b.createdAt).getTime());
        candidates.push({ t, b, diff, gap: created });
      }
    }
    candidates.sort((x, y) => x.gap - y.gap || x.diff - y.diff);
    const pairs: { t: StockTrade; b: BankRecord }[] = [];
    for (const { t, b } of candidates) {
      if (!openTrades.has(t) || !openBanks.has(b)) continue;
      openTrades.delete(t);
      openBanks.delete(b);
      trackingSince = Math.min(trackingSince, new Date(t.createdAt).getTime());
      pairs.push({ t, b });
    }
    return pairs;
  };

  const sameName = (t: StockTrade, b: BankRecord) => keysOf(t).includes(titleOf(b));
  pair((t, b, diff) => diff <= TOLERANCE && sameName(t, b));
  pair((_t, _b, diff) => diff <= TOLERANCE); // 金額完全吻合但標題寫法不同
  const mismatched = pair((t, b) => sameName(t, b));

  const issues: StockBankIssue[] = mismatched.map(({ t, b }) => ({
    key: `M:${t.id}:${t.amount}:${b.id}:${b.amount}`,
    kind: "MISMATCH",
    isBuy: isBuy(t),
    trade: t,
    bank: b,
    tradeAmount: Math.abs(t.amount),
    bankAmount: b.amount,
    hint: hintFor(Math.abs(t.amount), b.amount),
  }));
  for (const t of openTrades) {
    if (new Date(t.createdAt).getTime() < trackingSince) continue;
    issues.push({ key: `T:${t.id}:${t.amount}`, kind: "NO_BANK", isBuy: isBuy(t), trade: t, tradeAmount: Math.abs(t.amount), bankAmount: 0 });
  }
  const names = new Set(real.flatMap(keysOf));
  for (const b of openBanks) {
    if (!names.has(titleOf(b)) || /配息|股利|股息|利息/.test(`${b.title}${b.note ?? ""}`)) continue;
    issues.push({ key: `B:${b.id}:${b.amount}`, kind: "NO_TRADE", isBuy: b.type === "EXPENSE", bank: b, tradeAmount: 0, bankAmount: b.amount });
  }
  const latest = (i: StockBankIssue) => Math.max(i.trade ? time(i.trade) : 0, i.bank ? time(i.bank) : 0);
  return issues.sort((a, b) => latest(b) - latest(a));
}
