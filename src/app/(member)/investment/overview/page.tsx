"use client";

import { useEffect, useState, useCallback } from "react";
import { authFetch } from "@/lib/api-fetch";
import FundForexCheck from "@/components/FundForexCheck";
import StockBankCheck from "@/components/StockBankCheck";
import { computeHoldings, remainingCostByExchange, remainingHoldingsByExchange, dividendMarketValue, suspenseOpenCost } from "@/lib/stock-holdings";
import NumberInput from "@/components/ui/NumberInput";

type InvestmentType = "STOCK" | "USSTOCK" | "FUND" | "FOREX" | "CRYPTO" | "GOLD" | "REALESTATE" | "INSURANCE";

interface Investment {
  id: string;
  type: InvestmentType;
  name?: string;
  code?: string;
  amount: number;
  quantity?: number;
  price?: number;
  broker?: string;
  action?: "BUY" | "SELL";
  currency?: string;
  exchangeRate?: number;
  note?: string;
  transactionId?: string;
  date?: string;
  createdAt: string;
}

interface BankSummary {
  name: string;
  balance: number;
}

interface Debt {
  id: string;
  category: string;
  amount: number;
}

interface CashTransaction {
  type: "INCOME" | "EXPENSE" | "TRANSFER";
  amount: number;
  currency?: string;
}

interface ExchangeRateRow {
  id: string;
  currency: string;
  rate: number;
}

interface UserFundNav {
  id: string;
  fundKey: string;
  nav: number;
}

const TYPE_LABEL: Record<InvestmentType, string> = {
  STOCK: "股票",
  USSTOCK: "美股",
  FUND: "基金",
  FOREX: "外匯",
  CRYPTO: "虛擬貨幣",
  GOLD: "黃金",
  REALESTATE: "不動產",
  INSURANCE: "保險",
};

export default function InvestmentOverviewPage() {
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [banks, setBanks] = useState<BankSummary[]>([]);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [cashTransactions, setCashTransactions] = useState<CashTransaction[]>([]);
  const [savedRates, setSavedRates] = useState<ExchangeRateRow[]>([]);
  const [rateInputs, setRateInputs] = useState<Record<string, string>>({});
  const [rateSavingCurrency, setRateSavingCurrency] = useState<string | null>(null);
  const [fundNavs, setFundNavs] = useState<UserFundNav[]>([]);
  // 虛擬貨幣配息幣種的即時台幣價格（配息以零成本記帳，資產用即時市值計入）
  const [cryptoPrices, setCryptoPrices] = useState<Record<string, number>>({});
  const [suspenseEntries, setSuspenseEntries] = useState<{ quantity: number; unitCost: number; reversedAt?: string | null }[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    // 先把幣安切點之後的新記錄自動入帳（沒連結幣安的會員不會有任何動作）
    await fetch("/api/binance/autobook", { method: "POST" }).catch(() => null);
    const [invRes, bankRes, debtRes, rateRes, cashRes, navRes, suspenseRes] = await Promise.all([
      fetch("/api/investments"),
      fetch("/api/banks/summary"),
      fetch("/api/debts"),
      fetch("/api/user-exchange-rates"),
      fetch("/api/transactions?source=CASH"),
      fetch("/api/user-fund-nav"),
      fetch("/api/suspense-entries"),
    ]);
    const [invData, bankData, debtData, rateData, cashData, navData, suspenseData] = await Promise.all([
      invRes.json(), bankRes.json(), debtRes.json(), rateRes.json(), cashRes.json(), navRes.json(), suspenseRes.json(),
    ]);
    setSuspenseEntries(Array.isArray(suspenseData) ? suspenseData : []);
    const dividendCodes = remainingHoldingsByExchange((Array.isArray(invData) ? invData as Investment[] : []).filter((i) => i.type === "CRYPTO"))
      .filter((h) => h.dividendQty > 0).map((h) => h.code);
    if (dividendCodes.length > 0) {
      fetch(`/api/crypto-prices?codes=${encodeURIComponent(dividendCodes.join(","))}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (d?.prices) setCryptoPrices(d.prices); })
        .catch(() => {});
    }
    setInvestments(Array.isArray(invData) ? invData : []);
    setBanks(Array.isArray(bankData) ? bankData : []);
    setDebts(Array.isArray(debtData) ? debtData : []);
    setSavedRates(Array.isArray(rateData) ? rateData : []);
    setCashTransactions(Array.isArray(cashData) ? cashData : []);
    setFundNavs(Array.isArray(navData) ? navData : []);
    setLoading(false);
  }, []);

  // 每次進入頁面都重新抓取，確保各細項餘額有變動時這裡會同步顯示最新金額
  useEffect(() => { fetchAll(); }, [fetchAll]);

  const fmt = (n: number) =>
    new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(n);

  const byType = (t: InvestmentType) => investments.filter((i) => i.type === t);
  const sumAmount = (list: Investment[]) => list.reduce((s, i) => s + i.amount, 0);

  // 外匯各幣別「目前餘額」（時序，含息）：加總所有外匯記錄的外幣數量，等同外匯投資頁的餘額
  const forexInvestments = byType("FOREX");
  const forexCurrencyBalances: Record<string, number> = {};
  for (const i of forexInvestments) {
    if (!i.currency) continue;
    forexCurrencyBalances[i.currency] = (forexCurrencyBalances[i.currency] || 0) + (i.quantity || 0);
  }
  const forexCurrencyList = Object.keys(forexCurrencyBalances).sort();

  // 建議匯率：沿用外匯投資頁「時序加權平均」邏輯，作為手動匯率欄位的預設值（可被使用者輸入覆蓋）
  const forexSuggestedRate: Record<string, number> = {};
  {
    const byCurrency: Record<string, Investment[]> = {};
    for (const inv of forexInvestments) {
      if (!inv.currency) continue;
      (byCurrency[inv.currency] ||= []).push(inv);
    }
    for (const [currency, list] of Object.entries(byCurrency)) {
      const sorted = [...list].sort(
        (a, b) => new Date(a.date ?? a.createdAt).getTime() - new Date(b.date ?? b.createdAt).getTime()
      );
      let balance = 0;
      let cost = 0;
      for (const inv of sorted) {
        const qty = inv.quantity || 0;
        if (qty >= 0) {
          balance += qty;
          if (inv.amount > 0) cost += inv.amount;
        } else {
          const rateNow = balance > 0 ? cost / balance : 0;
          const outQty = -qty;
          cost = Math.max(0, cost - rateNow * outQty);
          balance = Math.max(0, balance - outQty);
        }
      }
      forexSuggestedRate[currency] = balance > 0 ? cost / balance : 0;
    }
  }

  // 基金依產品（檔）分組，跟基金投資頁「基金投資紀錄」同一套邏輯（代碼優先、trim 比對）
  // 有填「目前淨值」的檔數以目前價值（單位數×淨值）計入，沒填的檔數退回用淨投入原幣金額
  const fundInvestments = byType("FUND");
  const fundGroups = fundInvestments.reduce((acc, i) => {
    const name = i.name?.trim() || "(未命名)";
    const code = i.code?.trim() || undefined;
    const key = code || name;
    if (!acc[key]) acc[key] = { units: 0, amount: 0, currency: i.currency || "TWD" };
    acc[key].units += i.quantity ?? 0;
    acc[key].amount += i.amount;
    return acc;
  }, {} as Record<string, { units: number; amount: number; currency: string }>);

  const fundCurrencyBalances: Record<string, number> = {};
  for (const [key, g] of Object.entries(fundGroups)) {
    const nav = fundNavs.find((n) => n.fundKey === key)?.nav;
    const value = nav && nav > 0 ? g.units * nav : g.amount;
    fundCurrencyBalances[g.currency] = (fundCurrencyBalances[g.currency] || 0) + value;
  }
  const fundCurrencyList = Object.keys(fundCurrencyBalances).filter((c) => c !== "TWD").sort();

  // 美股投資各幣別「目前持有部位」的投入成本（跟股票投資同一套移動平均成本法，理由同 stockTotal
  // 的說明）：不用金額直接加總，避免賣出獲利入帳後，已出清的標的留下負殘值拖累總資產。
  // 多半是美金計價，跟外匯/基金一樣需要換算才能併入正資產總計。
  const usstockInvestments = byType("USSTOCK");
  const usstockCurrencyBalances: Record<string, number> = {};
  for (const currency of new Set(usstockInvestments.map((i) => i.currency || "USD"))) {
    const holdings = computeHoldings(
      usstockInvestments
        .filter((i) => (i.currency || "USD") === currency)
        .map((i) => ({ ...i, action: i.action ?? "BUY", date: i.date ?? i.createdAt }))
    );
    usstockCurrencyBalances[currency] = holdings.reduce((s, h) => s + h.cost, 0); // 含成本調整，規則同股票
  }
  const usstockCurrencyList = Object.keys(usstockCurrencyBalances).filter((c) => c !== "TWD").sort();

  // 現金結餘各幣別餘額：收支記錄可能有非台幣的記錄，跟外匯/基金一樣需要換算才能併入正資產總計
  const cashCurrencyBalances: Record<string, number> = {};
  for (const t of cashTransactions) {
    const cur = t.currency || "TWD";
    if (t.type === "INCOME") cashCurrencyBalances[cur] = (cashCurrencyBalances[cur] || 0) + t.amount;
    else if (t.type === "EXPENSE") cashCurrencyBalances[cur] = (cashCurrencyBalances[cur] || 0) - t.amount;
  }
  const cashCurrencyList = Object.keys(cashCurrencyBalances).filter((c) => c !== "TWD").sort();

  // 手動匯率輸入欄位第一次出現時，帶入已儲存的匯率，沒有的話帶入建議匯率。
  // 外匯與基金共用同一份匯率（依幣別鍵值對應），任一邊修改都會同步反映到另一邊。
  useEffect(() => {
    if (loading) return;
    setRateInputs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const currency of new Set([...forexCurrencyList, ...fundCurrencyList, ...cashCurrencyList, ...usstockCurrencyList])) {
        if (next[currency] === undefined) {
          const saved = savedRates.find((r) => r.currency === currency);
          next[currency] = saved ? String(saved.rate) : (forexSuggestedRate[currency] ? forexSuggestedRate[currency].toFixed(4) : "");
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, investments, savedRates]);

  const handleRateChange = (currency: string, value: string) => {
    setRateInputs((prev) => ({ ...prev, [currency]: value }));
  };

  const handleRateBlur = async (currency: string) => {
    const rateVal = parseFloat(rateInputs[currency] ?? "");
    if (isNaN(rateVal)) return;
    const existing = savedRates.find((r) => r.currency === currency);
    if (existing && existing.rate === rateVal) return;
    setRateSavingCurrency(currency);
    const res = await authFetch("/api/user-exchange-rates", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currency, rate: rateVal }),
    });
    setRateSavingCurrency(null);
    if (res.ok) {
      const updated = await res.json();
      setSavedRates((prev) => [...prev.filter((r) => r.currency !== currency), updated]);
    }
  };

  // 外匯總計（台幣）＝各幣別餘額 × 手動輸入的匯率加總，這個金額才會列入正資產總計
  const forexTwdTotal = forexCurrencyList.reduce((s, currency) => {
    const rate = parseFloat(rateInputs[currency] ?? "") || 0;
    return s + forexCurrencyBalances[currency] * rate;
  }, 0);

  // 基金總計（台幣）＝各幣別淨投入原幣金額 × 手動輸入的匯率加總（與外匯投資共用同一份匯率）
  const fundHasUnratedCurrency = fundCurrencyList.some((c) => !parseFloat(rateInputs[c] ?? ""));
  const fundTwdTotal = fundCurrencyList.reduce((s, currency) => {
    const rate = parseFloat(rateInputs[currency] ?? "") || 0;
    return s + fundCurrencyBalances[currency] * rate;
  }, 0) + (fundCurrencyBalances.TWD || 0);

  // 美股總計（台幣）＝各幣別「目前持有部位」的投入成本 × 手動輸入的匯率加總（跟外匯/基金共用同一份匯率）
  const usstockHasUnratedCurrency = usstockCurrencyList.some((c) => !parseFloat(rateInputs[c] ?? ""));
  const usstockTwdTotal = usstockCurrencyList.reduce((s, currency) => {
    const rate = parseFloat(rateInputs[currency] ?? "") || 0;
    return s + usstockCurrencyBalances[currency] * rate;
  }, 0) + (usstockCurrencyBalances.TWD || 0);

  // 現金結餘（台幣）：台幣部分直接加總，非台幣部分依下方手動匯率換算後併入
  const cashHasUnratedCurrency = cashCurrencyList.some((c) => !parseFloat(rateInputs[c] ?? ""));
  const cashBalance = (cashCurrencyBalances.TWD || 0) + cashCurrencyList.reduce((s, currency) => {
    const rate = parseFloat(rateInputs[currency] ?? "") || 0;
    return s + cashCurrencyBalances[currency] * rate;
  }, 0);

  // 黃金投資依名稱分組（代碼優先、trim 比對），跟黃金投資頁的「依名稱統計」同一套邏輯
  const goldInvestments = byType("GOLD");
  const goldGroups = goldInvestments.reduce((acc, i) => {
    const name = i.name?.trim() || "(未命名)";
    const code = i.code?.trim() || undefined;
    const key = code || name;
    if (!acc[key]) acc[key] = { name, code, count: 0, amount: 0 };
    acc[key].count += 1;
    acc[key].amount += i.amount;
    return acc;
  }, {} as Record<string, { name: string; code?: string; count: number; amount: number }>);
  const goldGroupList = Object.values(goldGroups);

  const bankTotal = banks.reduce((s, b) => s + b.balance, 0);
  // 股票資產＝目前仍持有部位的投入成本（跟持股列表同一套移動平均成本法），不是累計買賣金額加總：
  // 賣出以整筆成交金額入帳，若改用金額加總，賣出獲利會讓已出清的股票留下一筆負的殘值，
  // 導致獲利明明已經變現入帳到銀行，資產總攬卻沒有跟著增加，甚至因為後續的成本調整被重複扣除。
  // 已出清（股數為 0）的股票在移動平均成本法下成本自然歸零，不會再產生這個殘值。
  // 加總用 cost（含成本調整）：成本調整（用其他持股的獲利攤平虧損）視為把那筆已入帳的獲利拿去降低這檔的投入資金：
  // 調帳當下總資產減少該金額（例：賣 A 賺 5,000 → 1,005,000，調帳攤平 → 1,000,000），之後照攤平後成本賣出就不會再減少
  const stockTotal = computeHoldings(byType("STOCK").map((i) => ({ ...i, action: i.action ?? "BUY", date: i.date ?? i.createdAt })))
    .reduce((s, h) => s + h.cost, 0);
  // 虛擬貨幣資產＝目前仍持有部位的投入成本；用 remainingCostByAmount 而非 computeHoldings，
  // 理由見該函式註解（虛擬貨幣的單價欄位不一定可靠，不能拿來重算成本）
  // 加上配息的即時市值（配息不計成本，持有成本裡沒有它的價值），以及暫計帳（從 USDT 扣除、尚未回補的部分，以扣除當下成本計）
  const suspenseTotal = suspenseOpenCost(suspenseEntries);
  const cryptoTotal = remainingCostByExchange(byType("CRYPTO")) + dividendMarketValue(remainingHoldingsByExchange(byType("CRYPTO")), cryptoPrices) + suspenseTotal;
  // 黃金資產＝目前仍持有部位的投入成本；跟虛擬貨幣一樣用 remainingCostByExchange 而非
  // computeHoldings（黃金頁的單價欄位同樣有「實際金額」可覆蓋輸入，不一定等於 amount÷數量）
  const goldTotal = remainingCostByExchange(goldInvestments);
  const realestateTotal = sumAmount(byType("REALESTATE"));
  const insuranceTotal = sumAmount(byType("INSURANCE"));
  const debtTotal = debts.reduce((s, d) => s + d.amount, 0);

  const positiveAssetsTotal = cashBalance + bankTotal + stockTotal + usstockTwdTotal + fundTwdTotal + forexTwdTotal + cryptoTotal + goldTotal + realestateTotal + insuranceTotal;
  // 資產負債總計＝正資產總計 − 負債表總額
  const netWorth = positiveAssetsTotal - debtTotal;

  const assetBreakdown = [
    { label: "現金結餘", amount: cashBalance },
    { label: "銀行資產", amount: bankTotal },
    { label: "股票投資", amount: stockTotal },
    { label: "美股投資（已換算台幣）", amount: usstockTwdTotal },
    { label: "基金投資（依目前淨值，已換算台幣）", amount: fundTwdTotal },
    { label: "外匯投資（已換算台幣）", amount: forexTwdTotal },
    { label: suspenseTotal > 0 ? `虛擬貨幣（含暫計帳 ${fmt(suspenseTotal)}，配息依即時市值）` : "虛擬貨幣（配息依即時市值）", amount: cryptoTotal },
    { label: "黃金投資", amount: goldTotal },
    { label: "不動產投資", amount: realestateTotal },
    { label: "保險投資", amount: insuranceTotal },
  ];

  const debtByCategory = debts.reduce((acc, d) => {
    acc[d.category] = (acc[d.category] || 0) + d.amount;
    return acc;
  }, {} as Record<string, number>);

  // 股票、虛擬貨幣、黃金改用目前持有部位的投入成本，跟資產總攬一致；其他類型維持金額加總
  const holdingTotals: Partial<Record<InvestmentType, number>> = { STOCK: stockTotal, CRYPTO: cryptoTotal, GOLD: goldTotal };
  const typeTotal = (t: InvestmentType) => holdingTotals[t] ?? sumAmount(byType(t));
  const total = investments.filter((i) => holdingTotals[i.type] === undefined).reduce((s, i) => s + i.amount, 0)
    + Object.values(holdingTotals).reduce((s, n) => s + n, 0);

  return (
    <div className="w-full max-w-7xl">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-slate-900">資產總攬</h1>
        <p className="text-slate-500 text-sm mt-1">銀行、投資與負債一覽</p>
      </div>

      {/* 淨資產三大卡片 */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">正資產總計</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{fmt(positiveAssetsTotal)}</div>
        </div>
        <div className="bg-red-50 rounded-2xl p-5 border border-red-100 shadow-sm">
          <div className="text-xs font-semibold text-red-500 uppercase tracking-wider mb-1">負債總額</div>
          <div className="text-2xl font-bold text-red-600 mt-1">{fmt(debtTotal)}</div>
        </div>
        <div className="bg-indigo-50 rounded-2xl p-5 border border-indigo-100 shadow-sm">
          <div className="text-xs font-semibold text-indigo-500 uppercase tracking-wider mb-1">資產負債總計</div>
          <div className={`text-2xl font-bold mt-1 ${netWorth >= 0 ? "text-indigo-700" : "text-red-600"}`}>{fmt(netWorth)}</div>
          <div className="text-xs text-slate-400 mt-0.5">正資產總計 − 負債總額</div>
        </div>
      </div>

      <FundForexCheck refreshKey={investments} />
      <StockBankCheck refreshKey={investments} />

      {/* 各項資產明細 */}
      <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
        <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各項資產明細</div>
        <div className="divide-y divide-slate-50">
          {assetBreakdown.map((row) => (
            <div key={row.label} className="flex items-center justify-between py-2 text-sm">
              <span className="text-slate-600">{row.label}</span>
              <span className="font-semibold text-slate-900">{fmt(row.amount)}</span>
            </div>
          ))}
        </div>
        {(fundHasUnratedCurrency || cashHasUnratedCurrency || usstockHasUnratedCurrency) && (
          <p className="text-[11px] text-slate-400 mt-2">部分幣別尚未在下方設定匯率，暫以 0 計算，請至下方現金/外匯/基金/美股區塊輸入匯率</p>
        )}
      </div>

      {/* 現金結餘：各幣別餘額 + 手動匯率換算（與外匯/基金投資共用同一份匯率） */}
      {cashCurrencyList.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">現金結餘（各幣別餘額與換算匯率）</div>
          <div className="space-y-3">
            {(cashCurrencyBalances.TWD || 0) !== 0 && (
              <div className="flex items-center gap-3 text-sm">
                <span className="w-14 font-medium text-slate-700 shrink-0">TWD</span>
                <span className="flex-1 text-slate-500 text-right">
                  {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(cashCurrencyBalances.TWD)}
                </span>
                <span className="w-[104px] text-xs text-slate-400 text-right shrink-0">無需換算</span>
                <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(cashCurrencyBalances.TWD)}</span>
              </div>
            )}
            {cashCurrencyList.map((currency) => {
              const balance = cashCurrencyBalances[currency];
              const rateStr = rateInputs[currency] ?? "";
              const rate = parseFloat(rateStr) || 0;
              const twd = balance * rate;
              return (
                <div key={currency} className="flex items-center gap-3 text-sm">
                  <span className="w-14 font-medium text-slate-700 shrink-0">{currency}</span>
                  <span className="flex-1 text-slate-500 text-right">
                    {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(balance)}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-slate-400">匯率</span>
                    <NumberInput min="0" step="any" value={rateStr}
                      onChange={(e) => handleRateChange(currency, e.target.value)}
                      onBlur={() => handleRateBlur(currency)}
                      placeholder="0"
                      className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-right focus:border-indigo-400 transition-colors"
                    />
                    {rateSavingCurrency === currency && <span className="text-[10px] text-slate-400">儲存中...</span>}
                  </div>
                  <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(twd)}</span>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between pt-3 mt-2 border-t border-slate-200 text-sm">
            <span className="font-semibold text-slate-900">現金結餘（台幣）</span>
            <span className="font-bold text-slate-900">{fmt(cashBalance)}</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">匯率與外匯/基金投資共用同一份設定：修改任一邊會同步更新並自動儲存</p>
        </div>
      )}

      {/* 外匯投資：各幣別餘額 + 手動匯率換算 */}
      {forexCurrencyList.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">外匯投資（各幣別餘額與換算匯率）</div>
          <div className="space-y-3">
            {forexCurrencyList.map((currency) => {
              const balance = forexCurrencyBalances[currency];
              const rateStr = rateInputs[currency] ?? "";
              const rate = parseFloat(rateStr) || 0;
              const twd = balance * rate;
              return (
                <div key={currency} className="flex items-center gap-3 text-sm">
                  <span className="w-14 font-medium text-slate-700 shrink-0">{currency}</span>
                  <span className="flex-1 text-slate-500 text-right">
                    {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(balance)}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-slate-400">匯率</span>
                    <NumberInput min="0" step="any" value={rateStr}
                      onChange={(e) => handleRateChange(currency, e.target.value)}
                      onBlur={() => handleRateBlur(currency)}
                      placeholder="0"
                      className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-right focus:border-indigo-400 transition-colors"
                    />
                    {rateSavingCurrency === currency && <span className="text-[10px] text-slate-400">儲存中...</span>}
                  </div>
                  <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(twd)}</span>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between pt-3 mt-2 border-t border-slate-200 text-sm">
            <span className="font-semibold text-slate-900">外匯總計（台幣）</span>
            <span className="font-bold text-slate-900">{fmt(forexTwdTotal)}</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">匯率預設帶入外匯投資頁的時序平均匯率，可手動修改；異動後會自動儲存，離開欄位即更新台幣金額與正資產總計</p>
        </div>
      )}

      {/* 美股投資：各幣別「目前持有部位」投入成本 + 手動匯率換算（跟現金/外匯/基金共用同一份匯率） */}
      {usstockCurrencyList.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">美股投資（各幣別持有成本與換算匯率）</div>
          <div className="space-y-3">
            {(usstockCurrencyBalances.TWD || 0) !== 0 && (
              <div className="flex items-center gap-3 text-sm">
                <span className="w-14 font-medium text-slate-700 shrink-0">TWD</span>
                <span className="flex-1 text-slate-500 text-right">
                  {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(usstockCurrencyBalances.TWD)}
                </span>
                <span className="w-[104px] text-xs text-slate-400 text-right shrink-0">無需換算</span>
                <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(usstockCurrencyBalances.TWD)}</span>
              </div>
            )}
            {usstockCurrencyList.map((currency) => {
              const balance = usstockCurrencyBalances[currency];
              const rateStr = rateInputs[currency] ?? "";
              const rate = parseFloat(rateStr) || 0;
              const twd = balance * rate;
              return (
                <div key={currency} className="flex items-center gap-3 text-sm">
                  <span className="w-14 font-medium text-slate-700 shrink-0">{currency}</span>
                  <span className="flex-1 text-slate-500 text-right">
                    {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(balance)}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-slate-400">匯率</span>
                    <NumberInput min="0" step="any" value={rateStr}
                      onChange={(e) => handleRateChange(currency, e.target.value)}
                      onBlur={() => handleRateBlur(currency)}
                      placeholder="0"
                      className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-right focus:border-indigo-400 transition-colors"
                    />
                    {rateSavingCurrency === currency && <span className="text-[10px] text-slate-400">儲存中...</span>}
                  </div>
                  <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(twd)}</span>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between pt-3 mt-2 border-t border-slate-200 text-sm">
            <span className="font-semibold text-slate-900">美股總計（台幣）</span>
            <span className="font-bold text-slate-900">{fmt(usstockTwdTotal)}</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">匯率與現金/外匯/基金共用同一份設定：修改任一邊會同步更新並自動儲存</p>
        </div>
      )}

      {/* 基金投資：各幣別餘額 + 手動匯率換算（與外匯投資共用同一份匯率，任一邊修改會同步） */}
      {fundCurrencyList.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">基金投資（依目前淨值計算的各幣別餘額與換算匯率）</div>
          <div className="space-y-3">
            {fundCurrencyList.map((currency) => {
              const balance = fundCurrencyBalances[currency];
              const rateStr = rateInputs[currency] ?? "";
              const rate = parseFloat(rateStr) || 0;
              const twd = balance * rate;
              return (
                <div key={currency} className="flex items-center gap-3 text-sm">
                  <span className="w-14 font-medium text-slate-700 shrink-0">{currency}</span>
                  <span className="flex-1 text-slate-500 text-right">
                    {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(balance)}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-slate-400">匯率</span>
                    <NumberInput min="0" step="any" value={rateStr}
                      onChange={(e) => handleRateChange(currency, e.target.value)}
                      onBlur={() => handleRateBlur(currency)}
                      placeholder="0"
                      className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-right focus:border-indigo-400 transition-colors"
                    />
                    {rateSavingCurrency === currency && <span className="text-[10px] text-slate-400">儲存中...</span>}
                  </div>
                  <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(twd)}</span>
                </div>
              );
            })}
            {(fundCurrencyBalances.TWD || 0) !== 0 && (
              <div className="flex items-center gap-3 text-sm">
                <span className="w-14 font-medium text-slate-700 shrink-0">TWD</span>
                <span className="flex-1 text-slate-500 text-right">
                  {new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(fundCurrencyBalances.TWD)}
                </span>
                <span className="w-[104px] text-xs text-slate-400 text-right shrink-0">無需換算</span>
                <span className="w-28 text-right font-semibold text-slate-900 shrink-0">{fmt(fundCurrencyBalances.TWD)}</span>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between pt-3 mt-2 border-t border-slate-200 text-sm">
            <span className="font-semibold text-slate-900">基金總計（台幣）</span>
            <span className="font-bold text-slate-900">{fmt(fundTwdTotal)}</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">匯率與上方外匯投資共用同一份設定：修改任一邊的匯率，兩邊金額都會同步更新並自動儲存</p>
          <p className="text-[11px] text-slate-400 mt-1">各檔基金若已在基金投資頁填寫「目前淨值」，這裡會用單位數×淨值計算的目前價值；未填淨值的檔數則暫以淨投入金額計算</p>
        </div>
      )}

      {/* 黃金投資：依名稱統計 */}
      {goldGroupList.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">黃金投資（依名稱統計）</div>
          <div className="divide-y divide-slate-50">
            {goldGroupList.map((g) => (
              <div key={g.code || g.name} className="flex items-center justify-between py-2 text-sm">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-slate-700 truncate">{g.name}</span>
                  {g.code && <span className="text-xs text-slate-400 font-mono bg-slate-100 px-1.5 py-0.5 rounded shrink-0">{g.code}</span>}
                </div>
                <div className="flex items-center gap-4 shrink-0">
                  <span className="text-xs text-slate-400">{g.count} 筆</span>
                  <span className={`font-semibold ${g.amount >= 0 ? "text-slate-900" : "text-red-500"}`}>{fmt(g.amount)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between pt-3 mt-1 border-t border-slate-200 text-sm">
            <span className="font-semibold text-slate-900">合計（{goldGroupList.length} 項）</span>
            <div className="flex items-center gap-4">
              <span className="text-xs text-slate-400">{goldInvestments.length} 筆</span>
              <span className={`font-bold ${goldTotal >= 0 ? "text-slate-900" : "text-red-500"}`}>{fmt(goldTotal)}</span>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 mb-8">
        {/* 銀行別餘額 */}
        {banks.length > 0 && (
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">銀行別餘額</div>
            <div className="space-y-2">
              {banks.map((b) => (
                <div key={b.name} className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{b.name}</span>
                  <span className={`font-semibold ${b.balance >= 0 ? "text-slate-900" : "text-red-500"}`}>{fmt(b.balance)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 負債分類明細 */}
        {Object.keys(debtByCategory).length > 0 && (
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">負債分類明細</div>
            <div className="space-y-2">
              {Object.entries(debtByCategory).map(([category, amount]) => (
                <div key={category} className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{category}</span>
                  <span className={`font-semibold ${amount > 0 ? "text-red-500" : "text-slate-900"}`}>{fmt(amount)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 投資類型筆數統計 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">總投資（不含銀行/負債）</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{fmt(total)}</div>
          <div className="text-xs text-slate-400 mt-0.5">{investments.length} 筆</div>
        </div>
        {(["STOCK", "FUND", "FOREX", "CRYPTO", "GOLD", "REALESTATE", "INSURANCE"] as InvestmentType[]).map((type) => (
          <div key={type} className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">{TYPE_LABEL[type]}</div>
            <div className="text-2xl font-bold text-slate-900 mt-1">
              {fmt(typeTotal(type))}
            </div>
            <div className="text-xs text-slate-400 mt-0.5">{byType(type).length} 筆</div>
          </div>
        ))}
      </div>
    </div>
  );
}
