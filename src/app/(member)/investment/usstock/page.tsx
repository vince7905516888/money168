"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { authFetch } from "@/lib/api-fetch";
import { computeHoldings } from "@/lib/stock-holdings";
import { getTodayTW, monthRange } from "@/lib/date";
import Combobox from "@/components/ui/Combobox";
import Pagination from "@/components/ui/Pagination";
import NumberInput from "@/components/ui/NumberInput";

interface Investment {
  id: string;
  type: "USSTOCK";
  name?: string;
  code?: string;
  amount: number;
  quantity?: number;
  price?: number;
  broker?: string;
  currency?: string;
  action: "BUY" | "SELL";
  date: string;
  fee?: number;
  note?: string;
  transactionId?: string;
  externalRef?: string | null; // 幣安自動作帳的記錄才有
  createdAt: string;
}

interface UserBroker {
  id: string;
  name: string;
}

// 美股交易多半是海外券商直接開戶或透過台灣券商複委託，兩種都常見，先列一份常見清單，
// 找不到可以自己新增（跟其他投資頁的做法一致）。
const DEFAULT_BROKERS = [
  "Firstrade 第一證券", "Interactive Brokers 盈透證券", "Charles Schwab 嘉信理財",
  "元大證券複委託", "富邦證券複委託", "國泰證券複委託", "凱基證券複委託",
  "永豐金證券複委託", "玉山證券複委託",
];

const CURRENCIES = ["USD", "TWD", "HKD"];
const PAGE_SIZE = 20;

const EMPTY_ADD_FORM = {
  mode: "TRADE" as "TRADE" | "COST_ADJUST",
  name: "",
  code: "",
  date: "",
  action: "BUY" as "BUY" | "SELL",
  broker: "",
  currency: "USD",
  quantity: "",
  price: "",
  fee: "",
  adjustAmount: "",
  costAdjustAmount: "",
  costAdjustQuantity: "",
  costAdjustSource: "",
  note: "",
};

export default function UsStockPage() {
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [statsMonth, setStatsMonth] = useState("");
  const [holdingsMonth, setHoldingsMonth] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState(() => ({ ...EMPTY_ADD_FORM, date: getTodayTW() }));
  const [addSaving, setAddSaving] = useState(false);

  const [editing, setEditing] = useState<Investment | null>(null);
  const [editForm, setEditForm] = useState({ name: "", code: "", date: "", action: "BUY" as "BUY" | "SELL", broker: "", currency: "", quantity: "", note: "" });
  const [saving, setSaving] = useState(false);

  const [userBrokers, setUserBrokers] = useState<UserBroker[]>([]);
  const [addBrokerInput, setAddBrokerInput] = useState("");
  const [addBrokerOpen, setAddBrokerOpen] = useState(false);
  const [addBrokerLoading, setAddBrokerLoading] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    // 先把幣安切點之後的新記錄自動入帳（沒連結幣安的會員不會有任何動作）
    await fetch("/api/binance/autobook", { method: "POST" }).catch(() => null);
    const [invRes, brokerRes] = await Promise.all([
      fetch("/api/investments?type=USSTOCK"),
      fetch("/api/user-brokers"),
    ]);
    const [invData, brokerData] = await Promise.all([invRes.json(), brokerRes.json()]);
    setInvestments(Array.isArray(invData) ? invData : []);
    setUserBrokers(Array.isArray(brokerData) ? brokerData : []);
    setLoading(false);
  }, []);

  const allBrokers = [...DEFAULT_BROKERS, ...userBrokers.map((b) => b.name)];

  const handleAddBroker = async () => {
    if (!addBrokerInput.trim()) return;
    setAddBrokerLoading(true);
    const res = await authFetch("/api/user-brokers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: addBrokerInput.trim() }),
    });
    setAddBrokerLoading(false);
    if (res.ok) {
      const broker = await res.json();
      setUserBrokers((prev) => [...prev, broker]);
      setAddForm((f) => ({ ...f, broker: broker.name }));
      setAddBrokerInput("");
      setAddBrokerOpen(false);
    }
  };

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const fmtCur = (n: number, currency: string) => {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
    } catch {
      return `${currency} ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n)}`;
    }
  };

  // 持股成本：依幣別分開加總目前持股的實際投入成本（美股常見美金計價，也可能有複委託掛牌在其他幣別的情況）。
  // 跟股票頁一樣不用買賣金額直接加總：賣出損益會讓已出清的股票留下殘值，成本調整也會被算進去
  const currencyTotals = Object.fromEntries(
    [...new Set(investments.map((i) => i.currency || "USD"))].map((cur) => [
      cur,
      computeHoldings(investments.filter((i) => (i.currency || "USD") === cur)).reduce((s, h) => s + h.cost, 0),
    ])
  ) as Record<string, number>;
  const buyCount = investments.filter((i) => i.action === "BUY").length;
  const sellCount = investments.filter((i) => i.action === "SELL").length;
  const holdings = computeHoldings(investments);
  // 每檔持股的幣別（成本調整要記在同一個幣別底下）
  const currencyByCode = new Map(investments.filter((i) => i.code).map((i) => [i.code!.trim(), i.currency || "USD"]));
  // 成本調整可選的「獲利來源」：所有出現過紀錄的美股（含已全數賣出的），排除被調整的那檔
  const sourceStocks = Array.from(
    investments.reduce((m, i) => {
      const code = i.code?.trim();
      if (code && !m.has(code)) m.set(code, { code, name: i.name || code });
      return m;
    }, new Map<string, { code: string; name: string }>()).values()
  ).filter((s) => s.code !== addForm.code);
  // 持股狀況小計：依幣別分開加總投資總額，避免不同幣別混在一起
  const holdingSubtotals = [...new Set(investments.map((i) => i.currency || "USD"))]
    .map((currency) => ({
      currency,
      cost: computeHoldings(investments.filter((i) => (i.currency || "USD") === currency)).reduce((s, h) => s + h.cost, 0),
    }))
    .filter((t) => Math.abs(t.cost) > 0.0001);

  // 持股狀況依月份顯示：選過去月份看那個月底累計持有的部位，選當月則看到今天為止
  // （月份選單涵蓋最早一筆交易到本月，沒交易的月份也能選，因為持股是累計的）
  const todayStr = getTodayTW();
  const currentMonthStr = todayStr.slice(0, 7);
  const holdingsMonthOptions = (investments.length === 0
    ? [currentMonthStr]
    : monthRange(investments.map((i) => (i.date ?? i.createdAt).slice(0, 7)).sort()[0], currentMonthStr)
  ).reverse();
  const effectiveHoldingsMonth = holdingsMonth || currentMonthStr;
  const isCurrentHoldingsMonth = effectiveHoldingsMonth === currentMonthStr;
  const investmentsUpToHoldingsMonth = investments.filter((i) => {
    const d = (i.date ?? i.createdAt).slice(0, 10);
    return isCurrentHoldingsMonth ? d <= todayStr : d.slice(0, 7) <= effectiveHoldingsMonth;
  });
  // 當月直接沿用上面已經算好的 holdings/holdingSubtotals（跟成本調整表單選單共用同一份資料，
  // 避免同一頁對當下持股算出兩種不同結果）；只有選過去月份才需要另外算歷史快照
  const holdingsForMonth = isCurrentHoldingsMonth ? holdings : computeHoldings(investmentsUpToHoldingsMonth);
  const holdingSubtotalsForMonth = isCurrentHoldingsMonth ? holdingSubtotals
    : [...new Set(investmentsUpToHoldingsMonth.map((i) => i.currency || "USD"))]
        .map((currency) => ({
          currency,
          cost: computeHoldings(investmentsUpToHoldingsMonth.filter((i) => (i.currency || "USD") === currency)).reduce((s, h) => s + h.cost, 0),
        }))
        .filter((t) => Math.abs(t.cost) > 0.0001);

  // ---- 新增表單：即時試算 ----
  const quantity = parseFloat(addForm.quantity) || 0;
  const price = parseFloat(addForm.price) || 0;
  const principal = quantity * price;
  const fee = parseFloat(addForm.fee) || 0;
  const calcSubtotal = addForm.action === "BUY" ? principal + fee : principal - fee;
  // 調帳金額：實際扣款/入帳金額可能因匯率或券商計費方式跟試算有落差，填了就以此為準
  const subtotal = addForm.adjustAmount !== "" ? (parseFloat(addForm.adjustAmount) || 0) : calcSubtotal;

  // 月份買進統計：依「成交日期」所在月份分組，只列有買進記錄的月份可選；美股有多幣別，
  // 同一檔股票的幣別理論上固定，用該檔第一筆買進記錄的幣別來格式化金額
  const buyMonthOptions = Array.from(
    new Set(investments.filter((i) => i.action === "BUY").map((i) => (i.date ?? i.createdAt).slice(0, 7)))
  ).sort().reverse();
  const effectiveStatsMonth = statsMonth || buyMonthOptions[0] || "";
  const monthlyBuyStats = (() => {
    const map = new Map<string, { key: string; name: string; code: string; currency: string; quantity: number; principal: number; fee: number }>();
    for (const inv of investments) {
      if (inv.action !== "BUY") continue;
      if ((inv.date ?? inv.createdAt).slice(0, 7) !== effectiveStatsMonth) continue;
      const key = inv.code?.trim() || inv.name?.trim() || "(未命名)";
      if (!map.has(key)) map.set(key, { key, name: inv.name || "(未命名)", code: inv.code || "—", currency: inv.currency || "USD", quantity: 0, principal: 0, fee: 0 });
      const g = map.get(key)!;
      g.quantity += inv.quantity ?? 0;
      g.principal += (inv.quantity ?? 0) * (inv.price ?? 0);
      g.fee += inv.fee ?? 0;
    }
    return [...map.values()].sort((a, b) => (b.principal + b.fee) - (a.principal + a.fee));
  })();

  // 個股分類鍵值：優先用代碼判斷，沒代碼就用名稱，給篩選下拉選單用
  const categoryKey = (i: Investment) => i.code?.trim() || i.name?.trim() || "(未命名)";
  const categoryOptions = Array.from(
    investments.reduce((m, i) => {
      const key = categoryKey(i);
      if (!m.has(key)) m.set(key, { key, name: i.name?.trim() || "(未命名)", code: i.code?.trim() });
      return m;
    }, new Map<string, { key: string; name: string; code?: string }>()).values()
  );

  // 投資記錄列表：依交易日期新到舊排序（同一天再比建立時間），並套用個股篩選
  const sortedFilteredInvestments = useMemo(() => {
    const filtered = categoryFilter === "ALL"
      ? investments
      : investments.filter((i) => categoryKey(i) === categoryFilter);
    return [...filtered].sort((a, b) => {
      const dateDiff = new Date(b.date ?? b.createdAt).getTime() - new Date(a.date ?? a.createdAt).getTime();
      if (dateDiff !== 0) return dateDiff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [investments, categoryFilter]);

  const pageCount = Math.max(1, Math.ceil(sortedFilteredInvestments.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pagedInvestments = sortedFilteredInvestments.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const resetAddForm = () => {
    setAddForm({ ...EMPTY_ADD_FORM, date: getTodayTW() });
    setAddBrokerInput("");
    setAddBrokerOpen(false);
  };

  const openAdd = () => { resetAddForm(); setPage(1); setShowAddModal(true); };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();

    if (addForm.mode === "COST_ADJUST") {
      if (!addForm.code) {
        alert("請選擇要調整成本的股票");
        return;
      }
      const adjustCost = parseFloat(addForm.costAdjustAmount) || 0;
      const adjustQty = parseFloat(addForm.costAdjustQuantity) || 0;
      if (adjustCost <= 0 && adjustQty <= 0) {
        alert("請填寫調整金額或配股股數");
        return;
      }
      const defaultNote = adjustQty > 0
        ? (adjustCost > 0 ? "成本調整＋配股（增加股數並自其他持股獲利中扣抵成本）" : "配股（股數增加，成本不變，平均成本自動下降）")
        : "成本調整（用其他持股獲利攤平此檔虧損，股數不變）";
      // 獲利來源只記在備註裡：成本調整只影響均價，不影響實際投入成本，不需要再補沖銷紀錄
      const source = adjustCost > 0 ? sourceStocks.find((s) => s.code === addForm.costAdjustSource) : undefined;
      setAddSaving(true);
      const res = await authFetch("/api/investments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "USSTOCK",
          name: addForm.name,
          code: addForm.code,
          date: addForm.date,
          currency: currencyByCode.get(addForm.code) ?? addForm.currency,
          action: adjustQty > 0 ? "BUY" : "SELL",
          amount: -adjustCost,
          quantity: adjustQty > 0 ? adjustQty : undefined,
          note: addForm.note || (source ? `${defaultNote}，獲利來源：${source.name}` : defaultNote),
        }),
      });
      if (!res.ok) alert("成本調整儲存失敗，請稍後再試");
      setAddSaving(false);
      setShowAddModal(false);
      fetchAll();
      return;
    }

    if (quantity <= 0 || price <= 0) {
      alert("請填寫股數與每股價格");
      return;
    }
    setAddSaving(true);
    await authFetch("/api/investments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "USSTOCK",
        name: addForm.name,
        code: addForm.code,
        date: addForm.date,
        action: addForm.action,
        broker: addForm.broker,
        currency: addForm.currency,
        quantity: addForm.quantity,
        price: addForm.price,
        fee,
        amount: addForm.action === "SELL" ? -subtotal : subtotal,
        note: addForm.note,
      }),
    });
    setAddSaving(false);
    setShowAddModal(false);
    fetchAll();
  };

  const openEdit = (inv: Investment) => {
    setEditing(inv);
    setEditForm({
      name: inv.name ?? "",
      code: inv.code ?? "",
      date: inv.date ? inv.date.split("T")[0] : "",
      action: inv.action,
      broker: inv.broker ?? "",
      currency: inv.currency ?? "USD",
      quantity: inv.quantity ? String(inv.quantity) : "",
      note: inv.note ?? "",
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    const res = await authFetch(`/api/investments/${editing.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editForm),
    });
    setSaving(false);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      alert(err?.error || "儲存失敗，請稍後再試");
      return;
    }
    setEditing(null);
    fetchAll();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("確定要刪除這筆投資記錄？")) return;
    await authFetch(`/api/investments/${id}`, { method: "DELETE" });
    fetchAll();
  };

  return (
    <div className="w-full max-w-7xl">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">美股投資</h1>
          <p className="text-slate-500 text-sm mt-1">管理你的美股投資記錄</p>
        </div>
        <button onClick={openAdd}
          className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors">
          + 新增記錄
        </button>
      </div>

      {/* Summary */}
      <div className="space-y-4 mb-8">
        {Object.keys(currencyTotals).length === 0 ? (
          <div className="grid grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">持股成本</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">{fmtCur(0, "USD")}</div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="text-xs font-semibold text-emerald-500 uppercase tracking-wider mb-1">買進筆數</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">0 筆</div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="text-xs font-semibold text-red-400 uppercase tracking-wider mb-1">賣出筆數</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">0 筆</div>
            </div>
          </div>
        ) : (
          Object.entries(currencyTotals)
            .sort(([a], [b]) => (a === "USD" ? -1 : b === "USD" ? 1 : a.localeCompare(b)))
            .map(([currency, amount]) => (
              <div key={currency}>
                <div className="text-xs font-semibold text-slate-400 mb-1.5">{currency}</div>
                <div className="grid grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
                    <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">持股成本</div>
                    <div className={`text-2xl font-bold mt-1 ${amount >= 0 ? "text-slate-900" : "text-red-500"}`}>{fmtCur(amount, currency)}</div>
                  </div>
                  <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
                    <div className="text-xs font-semibold text-emerald-500 uppercase tracking-wider mb-1">買進筆數</div>
                    <div className="text-2xl font-bold text-slate-900 mt-1">{buyCount} 筆</div>
                  </div>
                  <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
                    <div className="text-xs font-semibold text-red-400 uppercase tracking-wider mb-1">賣出筆數</div>
                    <div className="text-2xl font-bold text-slate-900 mt-1">{sellCount} 筆</div>
                  </div>
                </div>
              </div>
            ))
        )}
        <p className="text-[11px] text-slate-400">換算台幣的總金額改在「資產總攬」頁統一處理</p>
      </div>

      {/* 月份買進統計 */}
      {buyMonthOptions.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden mb-8">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-50">
            <h2 className="font-semibold text-slate-900">月份買進統計</h2>
            <select value={effectiveStatsMonth} onChange={(e) => setStatsMonth(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 bg-white focus:border-indigo-400 transition-colors">
              {buyMonthOptions.map((m) => {
                const [y, mo] = m.split("-");
                return <option key={m} value={m}>{y} 年 {parseInt(mo)} 月</option>;
              })}
            </select>
          </div>
          {monthlyBuyStats.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-sm">這個月沒有買進記錄</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-slate-400 border-b border-slate-50">
                    <th className="px-6 py-2.5 text-left font-medium">個股</th>
                    <th className="px-4 py-2.5 text-right font-medium">總股數</th>
                    <th className="px-4 py-2.5 text-right font-medium">成交金額</th>
                    <th className="px-4 py-2.5 text-right font-medium">手續費</th>
                    <th className="px-4 py-2.5 text-right font-medium">總價格（含手續費）</th>
                    <th className="px-4 py-2.5 text-right font-medium">均價（不含手續費）</th>
                    <th className="px-6 py-2.5 text-right font-medium">均價（含手續費）</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {monthlyBuyStats.map((g) => (
                    <tr key={g.key}>
                      <td className="px-6 py-3">
                        <span className="text-sm font-medium text-slate-800">{g.name}</span>
                        {g.code !== "—" && <span className="ml-2 text-xs text-slate-400 font-mono bg-slate-100 px-1.5 py-0.5 rounded">{g.code}</span>}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">{g.quantity.toLocaleString("en-US")}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{fmtCur(g.principal, g.currency)}</td>
                      <td className="px-4 py-3 text-right text-slate-500">{fmtCur(g.fee, g.currency)}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{fmtCur(g.principal + g.fee, g.currency)}</td>
                      <td className="px-4 py-3 text-right text-slate-500">
                        {g.quantity > 0 ? fmtCur(g.principal / g.quantity, g.currency) : "—"}
                      </td>
                      <td className="px-6 py-3 text-right font-semibold text-slate-900">
                        {g.quantity > 0 ? fmtCur((g.principal + g.fee) / g.quantity, g.currency) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 持股狀況 */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden mb-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-50">
          <h2 className="font-semibold text-slate-900">持股狀況</h2>
          <select value={effectiveHoldingsMonth} onChange={(e) => setHoldingsMonth(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 bg-white focus:border-indigo-400 transition-colors">
            {holdingsMonthOptions.map((m) => {
              const [y, mo] = m.split("-");
              return <option key={m} value={m}>{y} 年 {parseInt(mo)} 月{m === currentMonthStr ? "（至今）" : "底"}</option>;
            })}
          </select>
        </div>
        {holdingsForMonth.length === 0 ? (
          <div className="py-10 text-center text-slate-400 text-sm">{isCurrentHoldingsMonth ? "目前沒有持股" : "這個月份沒有持股"}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-slate-400 uppercase tracking-wider border-b border-slate-50">
                  <th className="text-left font-semibold px-6 py-3">股票名稱</th>
                  <th className="text-left font-semibold px-6 py-3">代碼</th>
                  <th className="text-right font-semibold px-6 py-3">合計股數</th>
                  <th className="text-right font-semibold px-6 py-3">投資總額</th>
                  <th className="text-right font-semibold px-6 py-3">平均每股價格</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {holdingsForMonth.map((h) => (
                  <tr key={h.key} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-3 font-medium text-slate-800">{h.name}</td>
                    <td className="px-6 py-3 text-slate-500 font-mono text-xs">{h.code}</td>
                    <td className="px-6 py-3 text-right text-slate-700">{h.quantity.toLocaleString("en-US")}</td>
                    <td className="px-6 py-3 text-right text-slate-700">{h.cost.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                    <td className="px-6 py-3 text-right text-slate-700">{h.avgPrice.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {holdingSubtotalsForMonth.map((t) => (
                  <tr key={t.currency} className="border-t border-slate-100 bg-slate-50">
                    <td colSpan={3} className="px-6 py-3 font-semibold text-slate-800">小計（{t.currency}）</td>
                    <td className="px-6 py-3 text-right font-bold text-slate-900">{fmtCur(t.cost, t.currency)}</td>
                    <td />
                  </tr>
                ))}
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* List */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-50 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-semibold text-slate-900">投資記錄</h2>
          {categoryOptions.length > 1 && (
            <select
              value={categoryFilter}
              onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}
              className="border border-slate-200 rounded-lg px-3 py-1.5 text-sm text-slate-600 focus:border-indigo-400 transition-colors"
            >
              <option value="ALL">全部個股</option>
              {categoryOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.name}{o.code ? `（${o.code}）` : ""}
                </option>
              ))}
            </select>
          )}
        </div>
        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm">載入中...</div>
        ) : investments.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-slate-400 text-sm mb-3">還沒有美股投資記錄</p>
            <button onClick={openAdd} className="text-sm text-indigo-600 font-medium hover:underline">新增第一筆記錄</button>
          </div>
        ) : sortedFilteredInvestments.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-slate-400 text-sm">這檔個股沒有符合的記錄</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-50">
            {pagedInvestments.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 transition-colors group">
                <div className="flex items-center gap-3">
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                    inv.action === "BUY" ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"
                  }`}>
                    {inv.action === "BUY" ? "買進" : "賣出"}
                  </span>
                  <div>
                    <div className="text-sm font-medium text-slate-800">
                      {inv.name || "(未命名)"}
                      {inv.code && <span className="ml-2 text-xs text-slate-400 font-mono bg-slate-100 px-1.5 py-0.5 rounded">{inv.code}</span>}
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {inv.externalRef
                        ? new Date(inv.date ?? inv.createdAt).toLocaleString("zh-TW", { hour12: false, year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })
                        : new Date(inv.date ?? inv.createdAt).toLocaleDateString("zh-TW")}
                      {inv.externalRef && <span className="ml-1.5 inline-block text-[10px] font-semibold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">幣安自動入帳</span>}
                      {inv.broker ? ` · ${inv.broker}` : ""}
                      {inv.quantity ? ` · ${inv.quantity} 股` : ""}
                      {inv.price ? ` · @${inv.price}` : ""}
                      {inv.fee ? ` · 手續費 ${fmtCur(inv.fee, inv.currency || "USD")}` : ""}
                      {inv.note ? ` · ${inv.note}` : ""}
                      {inv.transactionId && <span className="ml-1 text-indigo-400">· 已連結支出</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <span className={`text-sm font-semibold ${inv.amount >= 0 ? "text-slate-700" : "text-red-500"}`}>
                    {fmtCur(Math.abs(inv.amount), inv.currency || "USD")}
                  </span>
                  <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={() => openEdit(inv)} className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 text-xs transition-colors">編輯</button>
                    <button onClick={() => handleDelete(inv.id)} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 text-xs transition-colors">刪除</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {!loading && sortedFilteredInvestments.length > 0 && (
          <Pagination page={currentPage} pageCount={pageCount} totalCount={sortedFilteredInvestments.length} onPageChange={setPage} />
        )}
      </div>

      {/* 新增記錄 Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-slate-900 mb-5">新增美股記錄</h2>
            <form onSubmit={handleAdd} className="space-y-4">
              {/* 買進/賣出/成本調整 */}
              <div className="flex gap-2">
                {(["BUY", "SELL"] as const).map((a) => (
                  <button key={a} type="button" onClick={() => setAddForm({ ...addForm, mode: "TRADE", action: a })}
                    className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                      addForm.mode === "TRADE" && addForm.action === a
                        ? a === "BUY" ? "bg-emerald-500 text-white" : "bg-red-500 text-white"
                        : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                    }`}>
                    {a === "BUY" ? "買進" : "賣出"}
                  </button>
                ))}
                <button type="button" onClick={() => setAddForm({ ...addForm, mode: "COST_ADJUST" })}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                    addForm.mode === "COST_ADJUST" ? "bg-indigo-500 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                  }`}>
                  成本調整
                </button>
              </div>
              {addForm.mode === "COST_ADJUST" && (
                <p className="text-xs text-slate-400 -mt-2">
                  可用其他持股的獲利攤平這檔的虧損（調整金額會依股數攤到目前全部持股，股數不變、平均成本下降），
                  也可以在配股時直接增加這檔的股數（成本留白代表股數增加、平均成本自動下降），兩者也可以同時填寫
                </p>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{addForm.mode === "COST_ADJUST" ? "調整日期" : "交易日期"}</label>
                <input required type="date" max="9999-12-31" value={addForm.date}
                  onChange={(e) => setAddForm({ ...addForm, date: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>

              {addForm.mode === "COST_ADJUST" && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">選擇持股</label>
                    {holdings.length === 0 ? (
                      <p className="text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg px-3.5 py-2.5">目前沒有任何持股可選</p>
                    ) : (
                      <select
                        required
                        value={addForm.code}
                        onChange={(e) => {
                          const h = holdings.find((x) => x.code === e.target.value);
                          setAddForm({ ...addForm, code: h?.code ?? "", name: h?.name ?? "", currency: (h && currencyByCode.get(h.code)) || "USD" });
                        }}
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors"
                      >
                        <option value="">請選擇目前持有的股票</option>
                        {holdings.map((h) => (
                          <option key={h.key} value={h.code}>{h.name}（{h.code}）· 持有 {h.quantity.toLocaleString("en-US")} 股</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">
                      調整金額（從投入成本中扣除，選填{addForm.code ? `，${addForm.currency}` : ""}）
                    </label>
                    <NumberInput min="0" step="any" value={addForm.costAdjustAmount}
                      onChange={(e) => setAddForm({ ...addForm, costAdjustAmount: e.target.value })} placeholder="例如：50"
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">獲利來源股票（選填）</label>
                    <select value={addForm.costAdjustSource}
                      onChange={(e) => setAddForm({ ...addForm, costAdjustSource: e.target.value })}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                      <option value="">無（例如配息）</option>
                      {sourceStocks.map((s) => (
                        <option key={s.code} value={s.code}>{s.name}（{s.code}）</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-400 mt-1">只會記在備註，方便日後查看這筆攤平的獲利從哪裡來</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">配股股數（增加股數，選填）</label>
                    <NumberInput min="0" step="any" value={addForm.costAdjustQuantity}
                      onChange={(e) => setAddForm({ ...addForm, costAdjustQuantity: e.target.value })} placeholder="例如：1"
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">備註（選填）</label>
                    <input value={addForm.note} onChange={(e) => setAddForm({ ...addForm, note: e.target.value })}
                      placeholder="留空會自動帶入說明" className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                  </div>
                </>
              )}

              {addForm.mode === "TRADE" && (<>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">券商（選填）</label>
                <Combobox
                  value={addForm.broker}
                  onChange={(v) => setAddForm({ ...addForm, broker: v })}
                  options={allBrokers}
                  placeholder="搜尋或選擇券商"
                />
                {addBrokerOpen ? (
                  <div className="flex gap-2 mt-2">
                    <input value={addBrokerInput} onChange={(e) => setAddBrokerInput(e.target.value)}
                      placeholder="輸入券商名稱"
                      className="flex-1 border border-indigo-300 rounded-lg px-3 py-2 text-sm focus:border-indigo-400" />
                    <button type="button" onClick={handleAddBroker} disabled={addBrokerLoading}
                      className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-60">
                      {addBrokerLoading ? "..." : "新增"}
                    </button>
                    <button type="button" onClick={() => setAddBrokerOpen(false)}
                      className="px-3 py-2 border border-slate-200 rounded-lg text-sm text-slate-500 hover:bg-slate-50">取消</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setAddBrokerOpen(true)}
                    className="mt-1.5 text-xs text-indigo-500 hover:text-indigo-700 hover:underline">
                    + 找不到？申請新增券商
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">名稱（選填）</label>
                  <input value={addForm.name} onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                    placeholder="例如：Apple" className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">代碼（選填）</label>
                  <input value={addForm.code} onChange={(e) => setAddForm({ ...addForm, code: e.target.value.toUpperCase() })}
                    placeholder="例如：AAPL" className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">幣別</label>
                <select value={addForm.currency} onChange={(e) => setAddForm({ ...addForm, currency: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">股數</label>
                  <NumberInput required min="0" step="any" value={addForm.quantity}
                    onChange={(e) => setAddForm({ ...addForm, quantity: e.target.value })} placeholder="例如：10"
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">每股價格</label>
                  <NumberInput required min="0" step="any" value={addForm.price}
                    onChange={(e) => setAddForm({ ...addForm, price: e.target.value })} placeholder="例如：190"
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">手續費（選填）</label>
                <NumberInput min="0" step="any" value={addForm.fee}
                  onChange={(e) => setAddForm({ ...addForm, fee: e.target.value })} placeholder="例如：0"
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                <p className="text-[11px] text-slate-400 mt-1">美股/複委託的手續費計算方式券商各不相同，直接填實際金額</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">備註（選填）</label>
                <input value={addForm.note} onChange={(e) => setAddForm({ ...addForm, note: e.target.value })}
                  placeholder="備註..." className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">調帳金額（選填）</label>
                <NumberInput min="0" step="any" value={addForm.adjustAmount}
                  onChange={(e) => setAddForm({ ...addForm, adjustAmount: e.target.value })}
                  placeholder={`試算為 ${calcSubtotal.toFixed(2)}，如與實際金額不同可在此輸入覆蓋`}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                <p className="text-[11px] text-slate-400 mt-1">留空則採用下方自動試算的小計；填寫後將以此金額為準</p>
              </div>

              {/* 試算小計 */}
              <div className="bg-slate-50 rounded-xl px-4 py-3 space-y-1.5">
                <div className="flex justify-between text-xs text-slate-500">
                  <span>成交金額</span><span>{principal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500">
                  <span>手續費</span><span>{fee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500">
                  <span>自動試算小計</span><span>{calcSubtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>{addForm.action === "BUY" ? "最終小計（應付）" : "最終小計（應收）"}（{addForm.currency}）</span>
                  <span>{subtotal.toFixed(2)}{addForm.adjustAmount !== "" && <span className="text-[10px] font-normal text-indigo-500 ml-1">（已調帳）</span>}</span>
                </div>
              </div>
              </>)}

              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAddModal(false)}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors">
                  取消
                </button>
                <button type="submit" disabled={addSaving}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">
                  {addSaving ? "儲存中..." : addForm.mode === "COST_ADJUST" ? "儲存調整" : "儲存"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 編輯 Modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-bold text-slate-900 mb-5">編輯美股記錄</h2>
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="flex gap-2">
                {(["BUY", "SELL"] as const).map((a) => (
                  <button key={a} type="button" onClick={() => setEditForm({ ...editForm, action: a })}
                    className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                      editForm.action === a
                        ? a === "BUY" ? "bg-emerald-500 text-white" : "bg-red-500 text-white"
                        : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                    }`}>
                    {a === "BUY" ? "買進" : "賣出"}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">交易日期</label>
                <input type="date" max="9999-12-31" value={editForm.date} onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">券商（選填）</label>
                <Combobox
                  value={editForm.broker}
                  onChange={(v) => setEditForm({ ...editForm, broker: v })}
                  options={allBrokers}
                  placeholder="搜尋或選擇券商"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">幣別</label>
                <select value={editForm.currency} onChange={(e) => setEditForm({ ...editForm, currency: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  {editForm.currency && !CURRENCIES.includes(editForm.currency) && (
                    <option value={editForm.currency}>{editForm.currency}</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">名稱（選填）</label>
                <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  placeholder="例如：Apple" className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">代碼（選填）</label>
                <input value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value.toUpperCase() })}
                  placeholder="例如：AAPL" className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">股數（選填）</label>
                <NumberInput step="any" value={editForm.quantity}
                  onChange={(e) => setEditForm({ ...editForm, quantity: e.target.value })} placeholder="例如：10"
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">備註（選填）</label>
                <input value={editForm.note} onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
                  placeholder="備註..." className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <p className="text-[11px] text-slate-400">金額、手續費如需調整，請刪除後重新新增以確保試算正確</p>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setEditing(null)}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors">
                  取消
                </button>
                <button type="submit" disabled={saving}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">
                  {saving ? "儲存中..." : "儲存"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
