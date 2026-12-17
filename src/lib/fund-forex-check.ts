// 外幣基金申購 ⇄ 外匯提款 的對帳比對：
// 申購外幣基金時，外匯要有一筆同幣別的提款，金額＝申購金額，或再加手續費（常見 1.5%）。
// 兩邊是分開手動輸入的，這裡找出金額對不上、或只記了一邊的記錄。只做比對，不會修改任何資料。

export interface CheckRecord {
  id: string;
  type: string;
  name?: string | null;
  code?: string | null;
  amount: number;
  quantity?: number | null;
  currency?: string | null;
  bankName?: string | null;
  action?: string | null;
  note?: string | null;
  transferGroupId?: string | null;
  date?: string | null;
  createdAt: string;
}

export type IssueKind = "MISMATCH" | "NO_WITHDRAWAL" | "NO_PURCHASE";

export interface FundForexIssue {
  key: string; // 含金額，記錄改過之後 key 會變，「已確認」不會蓋掉新的問題
  kind: IssueKind;
  currency: string;
  fund?: CheckRecord;
  withdrawal?: CheckRecord;
  fundAmount: number;
  withdrawalAmount: number;
  hint?: string;
}

const DAY = 86400000;
const MATCH_DAYS = 14; // 金額對得上時，兩邊日期最多差幾天
const MISMATCH_DAYS = 7; // 金額對不上時，要更接近才當成同一筆
const MIN_RATIO = 0.995;
const MAX_RATIO = 1.035; // 手續費上限約 3%，再留一點四捨五入的空間

const time = (r: CheckRecord) => new Date(r.date ?? r.createdAt).getTime();
const out = (r: CheckRecord) => Math.abs(r.quantity ?? 0);
const sameBank = (a: CheckRecord, b: CheckRecord) => {
  const x = a.bankName?.trim();
  const y = b.bankName?.trim();
  return !x || !y || x === y;
};

function mentionsFund(w: CheckRecord, funds: CheckRecord[]): boolean {
  const note = w.note?.trim();
  if (!note) return false;
  if (/申[購购]|[購购][買买]|基金|定期定[額额]/.test(note)) return true;
  const upper = note.toUpperCase();
  return funds.some((f) => [f.code, f.name].some((s) => !!s?.trim() && upper.includes(s.trim().toUpperCase())));
}

function hintFor(fundAmount: number, withdrawalAmount: number): string | undefined {
  const within = (r: number) => r >= MIN_RATIO && r <= MAX_RATIO;
  const ratio = withdrawalAmount / fundAmount;
  for (const [pow, zeros] of [[10, "一"], [100, "兩"], [1000, "三"]] as const) {
    if (within(ratio / pow)) return `提款可能多打了${zeros}個 0，或申購少打了${zeros}個 0`;
    if (within(ratio * pow)) return `提款可能少打了${zeros}個 0，或申購多打了${zeros}個 0`;
  }
  // 提款剛好是整數申購金額加 1.5% 手續費：提示通常對應的申購金額
  const usual = withdrawalAmount / 1.015;
  const rounded = Math.round(usual / 100) * 100;
  if (rounded > 0 && Math.abs(usual - rounded) < 0.01) {
    return `提款 ${withdrawalAmount.toLocaleString("zh-TW")} 剛好是申購 ${rounded.toLocaleString("zh-TW")} 加 1.5% 手續費，申購金額可能記錯`;
  }
  return undefined;
}

export function checkFundForex(records: CheckRecord[]): FundForexIssue[] {
  const allFunds = records.filter((r) => r.type === "FUND");
  const funds = allFunds.filter((r) => r.action !== "SELL" && r.amount > 0 && !!r.currency && r.currency !== "TWD");
  const withdrawals = records.filter(
    (r) => r.type === "FOREX" && (r.quantity ?? 0) < 0 && !r.transferGroupId && r.name !== "換回台幣"
  );

  const openFunds = new Set(funds);
  const openWithdrawals = new Set(withdrawals);

  // 在還沒配對的記錄裡，依日期由近到遠一對一配對
  const pair = (maxDays: number, accept: (f: CheckRecord, w: CheckRecord) => boolean) => {
    const candidates: { f: CheckRecord; w: CheckRecord; gap: number }[] = [];
    for (const f of openFunds) {
      for (const w of openWithdrawals) {
        const gap = Math.abs(time(f) - time(w));
        if (f.currency === w.currency && gap <= maxDays * DAY && sameBank(f, w) && accept(f, w)) candidates.push({ f, w, gap });
      }
    }
    candidates.sort((a, b) => a.gap - b.gap);
    const pairs: { f: CheckRecord; w: CheckRecord }[] = [];
    for (const { f, w } of candidates) {
      if (!openFunds.has(f) || !openWithdrawals.has(w)) continue;
      openFunds.delete(f);
      openWithdrawals.delete(w);
      pairs.push({ f, w });
    }
    return pairs;
  };

  // 先配掉金額對得上的，剩下的才拿來找「同一筆但金額不同」
  pair(MATCH_DAYS, (f, w) => {
    const ratio = out(w) / f.amount;
    return ratio >= MIN_RATIO && ratio <= MAX_RATIO;
  });
  // 備註寫了其他用途（例如沖帳）的提款不拿來配
  const mismatched = pair(MISMATCH_DAYS, (_f, w) => !w.note?.trim() || mentionsFund(w, allFunds));

  const issues: FundForexIssue[] = mismatched.map(({ f, w }) => ({
    key: `M:${f.id}:${f.amount}:${w.id}:${out(w)}`,
    kind: "MISMATCH",
    currency: f.currency!,
    fund: f,
    withdrawal: w,
    fundAmount: f.amount,
    withdrawalAmount: out(w),
    hint: hintFor(f.amount, out(w)),
  }));
  for (const f of openFunds) {
    issues.push({ key: `F:${f.id}:${f.amount}`, kind: "NO_WITHDRAWAL", currency: f.currency!, fund: f, fundAmount: f.amount, withdrawalAmount: 0 });
  }
  for (const w of openWithdrawals) {
    if (!w.currency || !mentionsFund(w, allFunds)) continue;
    issues.push({ key: `W:${w.id}:${out(w)}`, kind: "NO_PURCHASE", currency: w.currency, withdrawal: w, fundAmount: 0, withdrawalAmount: out(w) });
  }
  const latest = (i: FundForexIssue) => Math.max(i.fund ? time(i.fund) : 0, i.withdrawal ? time(i.withdrawal) : 0);
  return issues.sort((a, b) => latest(b) - latest(a));
}
