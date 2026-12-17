"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { authFetch } from "@/lib/api-fetch";
import { BATCH_FIELDS, batchStatus, fmtPrice, lastBuysByCode, type BatchStatus, type LastBuy } from "@/lib/batch-status";
import PriceAlerts, { AlertBell, usePriceAlerts, type AlertTarget } from "@/components/PriceAlerts";
import { computeHoldings, type HoldingInput } from "@/lib/stock-holdings";
import NumberInput from "@/components/ui/NumberInput";

interface StrategyRow {
  id: string;
  order: number;
  assetType: "STOCK" | "USSTOCK" | "CRYPTO";
  broker: string;
  stockName: string;
  stockCode: string;
  plan: string;
  shares: string;
  avgPrice: string;
  currentPrice: string;
  dividendDate: string;
  dividendAmount: string;
  discount: string;
  futureLow: string;
  futureMid: string;
  futureHigh: string;
  batch1: string;
  batch2: string;
  batch3: string;
  batch4: string;
  batch5: string;
  batch6: string;
  batch7: string;
  batch8: string;
  batch9: string;
  batch10: string;
}

const MIN_BATCH_COUNT = 6;
const MAX_BATCH_COUNT = 10;
const BATCH_LABELS = ["第一次", "第二次", "第三次", "第四次", "第五次", "第六次", "第七次", "第八次", "第九次", "第十次"];

type RawEntry = Record<string, string | number | null>;

interface MartingaleTemplate {
  id: string;
  name: string;
  ratios: number[];
  note: string | null;
}

interface UserMartingale {
  id: string;
  name: string;
  ratios: number[];
  note: string | null;
}

const MAX_MARTINGALE_STEPS = 8;
const MIN_MARTINGALE_STEPS = 2;
const EMPTY_STRATEGY_FORM = { name: "", note: "", ratios: ["1", "1"] };

const STOCK_TAX_RATE = 0.003; // 證券交易稅 0.3%，僅賣出課徵
const DEFAULT_FEE_RATE = 0.001425; // 手續費率 0.1425%（找不到後台設定時的預設值）

function toRow(e: RawEntry): StrategyRow {
  const s = (k: string) => (e[k] == null ? "" : String(e[k]));
  return {
    id: String(e.id),
    order: e.order == null ? 0 : Number(e.order),
    assetType: e.assetType === "USSTOCK" ? "USSTOCK" : e.assetType === "CRYPTO" ? "CRYPTO" : "STOCK",
    broker: s("broker"),
    stockName: s("stockName"),
    stockCode: s("stockCode"),
    plan: s("plan"),
    shares: s("shares"),
    avgPrice: s("avgPrice"),
    currentPrice: s("currentPrice"),
    dividendDate: s("dividendDate"),
    dividendAmount: s("dividendAmount"),
    discount: e.discount == null ? "1" : String(e.discount),
    futureLow: s("futureLow"),
    futureMid: s("futureMid"),
    futureHigh: s("futureHigh"),
    batch1: s("batch1"),
    batch2: s("batch2"),
    batch3: s("batch3"),
    batch4: s("batch4"),
    batch5: s("batch5"),
    batch6: s("batch6"),
    batch7: s("batch7"),
    batch8: s("batch8"),
    batch9: s("batch9"),
    batch10: s("batch10"),
  };
}

const BATCH_COLOR: Record<BatchStatus, { cell: string; text: string; hint: string }> = {
  BOUGHT: { cell: "bg-emerald-100", text: "text-emerald-700 font-semibold", hint: "最後買進價已買到這批" },
  REACHED: { cell: "bg-red-100", text: "text-red-600 font-semibold", hint: "現價已跌到，還沒買到這批" },
  WAITING: { cell: "", text: "text-slate-700", hint: "還沒跌到" },
};

function calcRow(row: StrategyRow, feeRate: number, syncedTotal: number | undefined) {
  const shares = parseFloat(row.shares) || 0;
  const avgPrice = parseFloat(row.avgPrice) || 0;
  const currentPrice = parseFloat(row.currentPrice) || 0;
  const discount = row.discount === "" ? 1 : parseFloat(row.discount) || 0;

  // 總額優先用「股票投資」頁同一代碼底下所有交易紀錄的實際扣款金額加總（含手續費/稅/人工調帳），
  // 這樣才會跟股票投資頁「淨投入金額」逐碼加總起來完全一致；股數×均價（不含手續費）只在
  // 找不到對應交易紀錄時（例如手動新增、還沒同步過的列）當作備援估算值。
  const totalAmount = syncedTotal != null ? syncedTotal : shares > 0 && avgPrice > 0 ? shares * avgPrice : null;
  if (totalAmount == null) {
    return { totalAmount: null as number | null, profitLoss: null as number | null, returnRate: null as number | null };
  }

  if (currentPrice <= 0) {
    return { totalAmount, profitLoss: null as number | null, returnRate: null as number | null };
  }

  const marketValue = shares * currentPrice;
  // 美股、虛擬貨幣都沒有台股的證券交易稅（賣出0.3%），手續費模式也因交易所/券商差異很大
  // 沒有統一費率可套，所以這兩項盈虧不扣這兩項，直接用市值減總額；台股維持原本的試算邏輯
  const isTwStock = row.assetType === "STOCK";
  const sellFee = isTwStock ? marketValue * feeRate * discount : 0;
  const tax = isTwStock ? marketValue * STOCK_TAX_RATE : 0;
  const profitLoss = marketValue - totalAmount - sellFee - tax;
  const returnRate = totalAmount > 0 ? profitLoss / totalAmount : null;

  return { totalAmount, profitLoss, returnRate };
}

const inputCls = "min-w-0 bg-transparent border-0 focus:ring-1 focus:ring-indigo-300 rounded px-2 py-2 text-sm text-slate-700 focus:bg-indigo-50/50 transition-colors";

export default function StrategyPage() {
  const [rows, setRows] = useState<StrategyRow[]>([]);
  const { alerts, reload: reloadAlerts } = usePriceAlerts();
  const [alertTarget, setAlertTarget] = useState<AlertTarget | null>(null);
  const [loading, setLoading] = useState(true);
  const [feeRate, setFeeRate] = useState(DEFAULT_FEE_RATE);
  const [netAmountByCode, setNetAmountByCode] = useState<Record<string, number>>({});
  const [lastBuys, setLastBuys] = useState<Record<string, LastBuy>>({});
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  // 加碼批次欄位預設顯示6批，使用者可以手動「新增一批」最多開到10批；已經有資料填到第幾批
  // 就至少顯示到那一批（避免重新整理後資料還在、欄位卻被收起來看不到）
  const [extraBatchCount, setExtraBatchCount] = useState(0);
  const dataDrivenBatchCount = (() => {
    let max = MIN_BATCH_COUNT;
    for (const row of rows) {
      for (let i = BATCH_FIELDS.length - 1; i >= MIN_BATCH_COUNT; i--) {
        if (row[BATCH_FIELDS[i]]) { max = Math.max(max, i + 1); break; }
      }
    }
    return max;
  })();
  const visibleBatchCount = Math.min(MAX_BATCH_COUNT, Math.max(dataDrivenBatchCount, MIN_BATCH_COUNT + extraBatchCount));

  const [templates, setTemplates] = useState<MartingaleTemplate[]>([]);
  const [userStrategies, setUserStrategies] = useState<UserMartingale[]>([]);
  const [martingaleLoading, setMartingaleLoading] = useState(true);
  const [showAddStrategy, setShowAddStrategy] = useState(false);
  const [showMartingale, setShowMartingale] = useState(true);
  const [strategyForm, setStrategyForm] = useState(EMPTY_STRATEGY_FORM);
  const [strategySaving, setStrategySaving] = useState(false);

  const fetchMartingales = useCallback(async () => {
    setMartingaleLoading(true);
    const [templateRes, userRes] = await Promise.all([
      fetch("/api/martingale-strategies"),
      fetch("/api/user-martingale-strategies"),
    ]);
    const [templateData, userData] = await Promise.all([templateRes.json(), userRes.json()]);
    setTemplates(Array.isArray(templateData) ? templateData : []);
    setUserStrategies(Array.isArray(userData) ? userData : []);
    setMartingaleLoading(false);
  }, []);

  useEffect(() => { fetchMartingales(); }, [fetchMartingales]);

  const addRatioField = () =>
    setStrategyForm((f) => (f.ratios.length >= MAX_MARTINGALE_STEPS ? f : { ...f, ratios: [...f.ratios, ""] }));
  const removeRatioField = (index: number) =>
    setStrategyForm((f) => (f.ratios.length <= MIN_MARTINGALE_STEPS ? f : { ...f, ratios: f.ratios.filter((_, i) => i !== index) }));
  const updateRatioField = (index: number, value: string) =>
    setStrategyForm((f) => ({ ...f, ratios: f.ratios.map((r, i) => (i === index ? value : r)) }));

  const handleAddStrategy = async (e: React.FormEvent) => {
    e.preventDefault();
    setStrategySaving(true);
    const res = await authFetch("/api/user-martingale-strategies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(strategyForm),
    });
    setStrategySaving(false);
    if (res.ok) {
      setShowAddStrategy(false);
      setStrategyForm(EMPTY_STRATEGY_FORM);
      fetchMartingales();
    } else {
      const err = await res.json().catch(() => null);
      alert(err?.error || "新增失敗");
    }
  };

  const handleDeleteStrategy = async (s: UserMartingale) => {
    if (!confirm(`確定要刪除自訂策略「${s.name}」？`)) return;
    await authFetch("/api/user-martingale-strategies", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: s.id }),
    });
    fetchMartingales();
  };

  // 表格左右拖曳捲動：欄位太多，滑鼠在表格空白處（不是輸入框裡）按住拖曳可以左右移動，
  // 不影響一般點輸入框打字；輸入框裡按住拖曳還是正常的文字選取行為
  const [isDragging, setIsDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{ startX: number; scrollLeft: number } | null>(null);

  const handleTableMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
    const el = scrollRef.current;
    if (!el) return;
    dragStateRef.current = { startX: e.clientX, scrollLeft: el.scrollLeft };
    setIsDragging(true);
  };
  const handleTableMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const drag = dragStateRef.current;
    if (!el || !drag) return;
    e.preventDefault();
    el.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX);
  };
  const stopTableDrag = () => {
    dragStateRef.current = null;
    setIsDragging(false);
  };
  useEffect(() => {
    window.addEventListener("mouseup", stopTableDrag);
    return () => window.removeEventListener("mouseup", stopTableDrag);
  }, []);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    const [entriesRes, feeRes, stockInvRes, usstockInvRes, cryptoInvRes] = await Promise.all([
      fetch("/api/investment-strategy"),
      fetch("/api/fee-settings"),
      fetch("/api/investments?type=STOCK"),
      fetch("/api/investments?type=USSTOCK"),
      fetch("/api/investments?type=CRYPTO"),
    ]);
    const authenticated = entriesRes.status !== 401;
    const [entriesData, feeData, stockInvData, usstockInvData, cryptoInvData] = await Promise.all([
      entriesRes.json(), feeRes.json(), stockInvRes.json(), usstockInvRes.json(), cryptoInvRes.json(),
    ]);
    setRows(Array.isArray(entriesData) ? entriesData.map(toRow) : []);
    const fees: { key: string; rate: number }[] = Array.isArray(feeData) ? feeData : [];
    const commission = fees.find((f) => f.key === "stock_commission");
    if (commission) setFeeRate(commission.rate / 100);

    // 依「市場:代碼」用 FIFO 算出目前仍持有部位的實際投入成本（含成本調整），比照「股票投資」／
    // 「美股投資」／「虛擬貨幣」頁與 sync-holdings 的算法；不能直接加總全部交易紀錄的 amount——
    // 如果這個代碼曾經全部賣出又重新買進（例如先出清獲利了結，之後重新進場），賣出金額（已內含
    // 已實現損益）會整個混進「目前成本」，讓新倉位的未實現損益被過去已實現的損益污染，算出離譜
    // 的報酬率（曾實際發生：00631L 出清獲利後重新買進，報酬率因此被墊高了兩倍多）。
    const netMap: Record<string, number> = {};
    const addToNetMap = (assetType: "STOCK" | "USSTOCK" | "CRYPTO", list: HoldingInput[]) => {
      for (const h of computeHoldings(list)) {
        if (!h.code || h.code === "—") continue;
        const code = assetType === "CRYPTO" ? h.code.trim().toUpperCase() : h.code.trim();
        netMap[`${assetType}:${code}`] = h.cost;
      }
    };
    addToNetMap("STOCK", Array.isArray(stockInvData) ? stockInvData : []);
    addToNetMap("USSTOCK", Array.isArray(usstockInvData) ? usstockInvData : []);
    addToNetMap("CRYPTO", Array.isArray(cryptoInvData) ? cryptoInvData : []);
    setNetAmountByCode(netMap);

    const buys: Record<string, LastBuy> = {};
    for (const [type, list] of [["STOCK", stockInvData], ["USSTOCK", usstockInvData]] as const) {
      if (!Array.isArray(list)) continue;
      for (const [code, buy] of lastBuysByCode(list)) buys[`${type}:${code}`] = buy;
    }
    setLastBuys(buys);

    setLoading(false);
    return authenticated;
  }, []);

  const [refreshingPrices, setRefreshingPrices] = useState(false);
  const [priceUpdatedAt, setPriceUpdatedAt] = useState<string | null>(null);

  // 「當前」欄位自動抓證交所當日收盤價回填，不用每天手動輸入；
  // 進頁面時自動抓一次，也保留手動按鈕可以隨時重新抓
  const handleRefreshPrices = useCallback(async () => {
    setRefreshingPrices(true);
    try {
      const res = await authFetch("/api/investment-strategy/refresh-prices", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        const updated: RawEntry[] = Array.isArray(data.updated) ? data.updated : [];
        if (updated.length > 0) {
          const map = new Map(updated.map((u) => [String(u.id), u]));
          setRows((prev) =>
            prev.map((r) => {
              const u = map.get(r.id);
              if (!u || u.currentPrice == null) return r;
              return { ...r, currentPrice: String(u.currentPrice) };
            })
          );
        }
        setPriceUpdatedAt(new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" }));
      }
    } finally {
      setRefreshingPrices(false);
    }
  }, []);

  // 從「股票投資」頁面算出來的目前持股（代碼/名稱/股數/均價）同步過來，同代碼的列只更新
  // 這幾個欄位、其他手動欄位不動；沒有對應列的持股才新增一筆，之後不用重打一次
  const [syncingHoldings, setSyncingHoldings] = useState(false);
  const handleSyncHoldings = useCallback(async () => {
    setSyncingHoldings(true);
    try {
      const res = await authFetch("/api/investment-strategy/sync-holdings", { method: "POST" });
      if (res.ok) {
        await fetchAll();
        await handleRefreshPrices();
      }
    } finally {
      setSyncingHoldings(false);
    }
  }, [fetchAll, handleRefreshPrices]);

  // 進頁面時自動同步一次持股（均價/股數才會即時反映「股票投資」頁最新的異動，
  // 包含成本調整這類不改股數只調整成本的記錄），不用每次都手動按「同步持股」才會更新
  useEffect(() => {
    fetchAll().then((authenticated) => {
      if (authenticated) handleSyncHoldings();
    });
  }, [fetchAll, handleSyncHoldings]);

  const handleChange = (id: string, field: keyof StrategyRow, value: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };

  const handleBlur = async (id: string, field: keyof StrategyRow) => {
    const row = rowsRef.current.find((r) => r.id === id);
    if (!row) return;
    await authFetch(`/api/investment-strategy/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: row[field] }),
    });
  };

  const handleMove = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= rowsRef.current.length) return;
    const current = [...rowsRef.current];
    const a = current[index];
    const b = current[target];
    const orderA = a.order;
    const orderB = b.order;
    current[index] = { ...b, order: orderA };
    current[target] = { ...a, order: orderB };
    setRows(current);
    authFetch(`/api/investment-strategy/${a.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: orderB }),
    });
    authFetch(`/api/investment-strategy/${b.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: orderA }),
    });
  };

  const handleAdd = async (assetType: "STOCK" | "USSTOCK" | "CRYPTO" = "STOCK") => {
    const res = await authFetch("/api/investment-strategy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetType }),
    });
    if (!res.ok) return;
    const created = await res.json();
    setRows((prev) => [...prev, toRow(created)]);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("確定要刪除這筆策略記錄？")) return;
    await authFetch(`/api/investment-strategy/${id}`, { method: "DELETE" });
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const netAmountKey = (r: StrategyRow) => `${r.assetType}:${r.assetType === "CRYPTO" ? r.stockCode.trim().toUpperCase() : r.stockCode.trim()}`;
  const calcs = rows.map((r) => calcRow(r, feeRate, r.stockCode ? netAmountByCode[netAmountKey(r)] : undefined));
  const totalProfitLoss = calcs.reduce((s, c) => s + (c.profitLoss ?? 0), 0);
  const totalAmount = calcs.reduce((s, c) => s + (c.totalAmount ?? 0), 0);

  const fmt = (n: number) => n.toLocaleString("zh-TW", { maximumFractionDigits: 2 });

  const textCol = (row: StrategyRow, field: keyof StrategyRow, placeholder: string, width = "w-20") => (
    <td className="px-0.5 py-0.5 border-b border-slate-50">
      <input
        value={row[field]}
        placeholder={placeholder}
        onChange={(e) => handleChange(row.id, field, e.target.value)}
        onBlur={() => handleBlur(row.id, field)}
        className={`${inputCls} ${width}`}
      />
    </td>
  );

  const numCol = (row: StrategyRow, field: keyof StrategyRow, placeholder: string, width = "w-16") => (
    <td className="px-0.5 py-0.5 border-b border-slate-50">
      <NumberInput
        step="any"
        value={row[field]}
        placeholder={placeholder}
        onChange={(e) => handleChange(row.id, field, e.target.value)}
        onBlur={() => handleBlur(row.id, field)}
        className={`${inputCls} ${width} text-right`}
      />
    </td>
  );

  // 股票名稱/代碼/股數/均價/當前：唯讀，避免誤輸入跟自動同步/抓價的資料打架
  const readonlyCol = (value: string, align: "left" | "right", width = "w-20", emptyHint = "用同步持股帶入") => (
    <td className={`px-2 py-2 border-b border-slate-50 text-slate-500 ${align === "right" ? "text-right" : "text-left"}`}>
      <span className={`block truncate ${width}`}>{value || <span className="text-slate-300">{emptyHint}</span>}</span>
    </td>
  );

  return (
    <div className="max-w-full">
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">投資策略</h1>
          <p className="text-slate-500 text-sm mt-1">
            手動記錄持股策略與未來目標價，支援台股、美股與虛擬貨幣；台股「當前」會自動抓證交所當日收盤價回填，
            虛擬貨幣常見幣別（BTC/ETH/SOL/XRP/DOGE）會自動抓 Kraken 報價並換算成台幣，其餘幣別跟美股一樣需手動輸入；
            總額與「股票投資」／「美股投資」／「虛擬貨幣」頁的淨投入金額同步；
            台股盈虧／報酬率會自動扣除賣出手續費（依折扣）與證券交易稅，美股與虛擬貨幣沒有這兩項所以不扣除
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={handleSyncHoldings}
            disabled={syncingHoldings}
            className="text-sm text-indigo-600 font-medium hover:underline disabled:opacity-50 disabled:no-underline"
            title="從「股票投資」「美股投資」「虛擬貨幣」頁面的目前持股同步代碼/股數/均價過來"
          >
            {syncingHoldings ? "同步中..." : "⇅ 同步持股"}
          </button>
          <div className="text-right">
            <button
              onClick={handleRefreshPrices}
              disabled={refreshingPrices}
              className="text-sm text-indigo-600 font-medium hover:underline disabled:opacity-50 disabled:no-underline"
            >
              {refreshingPrices ? "更新中..." : "↻ 更新當前股價"}
            </button>
            {priceUpdatedAt && !refreshingPrices && (
              <div className="text-[11px] text-slate-400 mt-0.5">上次更新 {priceUpdatedAt}</div>
            )}
          </div>
          <button
            onClick={() => handleAdd("STOCK")}
            className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors"
          >
            + 新增一筆（股票）
          </button>
          <button
            onClick={() => handleAdd("USSTOCK")}
            className="bg-indigo-500 text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-indigo-600 transition-colors"
          >
            + 新增一筆（美股）
          </button>
          <button
            onClick={() => handleAdd("CRYPTO")}
            className="bg-amber-500 text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-amber-600 transition-colors"
          >
            + 新增一筆（虛擬幣）
          </button>
        </div>
      </div>

      <PriceAlerts alerts={alerts} reload={reloadAlerts} target={alertTarget} onTarget={setAlertTarget} />

      {/* 馬丁格爾策略模版 */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden mb-6 max-w-2xl">
        <div
          className="flex items-center justify-between px-6 py-4 border-b border-slate-50 cursor-pointer select-none"
          onClick={() => setShowMartingale((v) => !v)}
        >
          <div>
            <h2 className="font-semibold text-slate-900">馬丁格爾策略模版</h2>
            <p className="text-xs text-slate-400 mt-0.5">官方模版僅供參考；不喜歡的話可以新增自己的模版，只有你自己看得到</p>
          </div>
          <button className="text-slate-400 hover:text-slate-600 text-sm font-medium transition-colors shrink-0 ml-3">
            {showMartingale ? "▾ 收合" : "▸ 展開"}
          </button>
        </div>

        {showMartingale && (
          martingaleLoading ? (
            <div className="py-8 text-center text-slate-400 text-sm">載入中...</div>
          ) : (
            <>
              {templates.length > 0 && (
                <div className="px-6 pt-4">
                  <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">官方模版</div>
                  <div className="divide-y divide-slate-50">
                    {templates.map((t) => (
                      <div key={t.id} className="flex items-center justify-between py-2.5 text-sm">
                        <span className="text-slate-700">{t.name}</span>
                        <span className="font-mono text-indigo-600 font-semibold">{t.ratios.join(" : ")}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="px-6 py-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">我的自訂模版</span>
                  <button onClick={(e) => { e.stopPropagation(); setShowAddStrategy(true); }} className="text-xs text-indigo-600 font-medium hover:underline">
                    + 新增自訂模版
                  </button>
                </div>
                {userStrategies.length === 0 ? (
                  <div className="py-4 text-center text-slate-400 text-xs">還沒有自訂模版</div>
                ) : (
                  <div className="divide-y divide-slate-50">
                    {userStrategies.map((s) => (
                      <div key={s.id} className="flex items-center justify-between py-2.5 text-sm group">
                        <span className="text-slate-700">{s.name}</span>
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-indigo-600 font-semibold">{s.ratios.join(" : ")}</span>
                          <button onClick={() => handleDeleteStrategy(s)}
                            className="opacity-0 group-hover:opacity-100 text-xs text-slate-300 hover:text-red-500 transition-all">
                            刪除
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 mb-6 max-w-md">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">加總盈虧</div>
          <div className={`text-2xl font-bold mt-1 ${totalProfitLoss >= 0 ? "text-red-500" : "text-green-600"}`}>
            {fmt(totalProfitLoss)}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">加總總額</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{fmt(totalAmount)}</div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm">載入中...</div>
        ) : rows.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-slate-400 text-sm mb-3">還沒有任何策略記錄</p>
            <button onClick={() => handleAdd("STOCK")} className="text-sm text-indigo-600 font-medium hover:underline">新增第一筆</button>
          </div>
        ) : (
          <div
            ref={scrollRef}
            className={`overflow-x-auto select-none ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
            onMouseDown={handleTableMouseDown}
            onMouseMove={handleTableMouseMove}
            onMouseUp={stopTableDrag}
            onMouseLeave={stopTableDrag}
          >
            <table className="text-sm border-collapse">
              <thead>
                <tr className="text-xs text-slate-400 bg-slate-50 whitespace-nowrap">
                  <th className="px-2 py-2.5 text-center font-semibold">排序</th>
                  <th className="px-2 py-2.5 text-center font-semibold">市場</th>
                  <th className="px-2 py-2.5 text-left font-semibold">證券公司</th>
                  <th className="px-2 py-2.5 text-left font-semibold" title="可手動輸入；如果代碼有對應到投資頁的持股，按「同步持股」會自動覆蓋">股票名稱</th>
                  <th className="px-2 py-2.5 text-left font-semibold" title="可手動輸入；如果代碼有對應到投資頁的持股，按「同步持股」會自動覆蓋">股票代碼</th>
                  <th className="px-2 py-2.5 text-left font-semibold">方案</th>
                  <th className="px-2 py-2.5 text-right font-semibold" title="可手動輸入；如果代碼有對應到投資頁的持股，按「同步持股」會自動覆蓋">股數</th>
                  <th className="px-2 py-2.5 text-right font-semibold" title="可手動輸入；如果代碼有對應到投資頁的持股，按「同步持股」會自動覆蓋">均價</th>
                  <th className="px-2 py-2.5 text-right font-semibold" title="台股唯讀，自動抓永豐/證交所報價；虛擬貨幣常見幣別自動抓 Kraken 報價並換算成台幣；美股與其餘幣別沒有自動報價來源，需手動輸入">當前</th>
                  <th className="px-2 py-2.5 text-center font-semibold">到價提醒</th>
                  <th className="px-2 py-2.5 text-right font-semibold" title="投資頁記錄裡最後一筆買進的價格與日期">最後買進</th>
                  <th className="px-2 py-2.5 text-left font-semibold">配息日</th>
                  <th className="px-2 py-2.5 text-right font-semibold">金額</th>
                  <th className="px-2 py-2.5 text-right font-semibold">折扣</th>
                  <th className="px-2 py-2.5 text-right font-semibold">盈虧</th>
                  <th className="px-2 py-2.5 text-right font-semibold">報酬率</th>
                  <th className="px-2 py-2.5 text-center font-semibold" colSpan={3} title="依序為短期、中期、長期目標價，Telegram 查個股時會顯示這三格">未來可到價格（短／中／長期）</th>
                  <th className="px-2 py-2.5 text-right font-semibold">總額</th>
                  {BATCH_LABELS.slice(0, visibleBatchCount).map((label) => (
                    <th key={label} className="px-2 py-2.5 text-right font-semibold whitespace-nowrap">{label}</th>
                  ))}
                  <th className="px-2 py-2.5 text-center font-semibold">
                    {visibleBatchCount < MAX_BATCH_COUNT && (
                      <button
                        type="button"
                        onClick={() => setExtraBatchCount((v) => v + 1)}
                        title="再開放一批加碼欄位，最多10批"
                        className="text-indigo-500 hover:text-indigo-700 text-xs font-medium whitespace-nowrap"
                      >
                        + 新增一批
                      </button>
                    )}
                  </th>
                  <th className="px-2 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  const calc = calcs[i];
                  const lastBuy = lastBuys[`${row.assetType}:${row.stockCode.trim().toUpperCase()}`];
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-2 py-2 border-b border-slate-50">
                        <div className="flex flex-col items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleMove(i, -1)}
                            disabled={i === 0}
                            className="text-slate-400 hover:text-indigo-600 disabled:opacity-20 disabled:hover:text-slate-400 text-xs leading-none px-1.5 py-0.5 transition-colors"
                            title="上移"
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMove(i, 1)}
                            disabled={i === rows.length - 1}
                            className="text-slate-400 hover:text-indigo-600 disabled:opacity-20 disabled:hover:text-slate-400 text-xs leading-none px-1.5 py-0.5 transition-colors"
                            title="下移"
                          >
                            ▼
                          </button>
                        </div>
                      </td>
                      <td className="px-2 py-2 border-b border-slate-50 text-center" title={row.assetType === "USSTOCK" ? "美股" : row.assetType === "CRYPTO" ? "虛擬貨幣" : "台股"}>
                        {row.assetType === "USSTOCK" ? "🇺🇸" : row.assetType === "CRYPTO" ? "🪙" : "🇹🇼"}
                      </td>
                      {textCol(row, "broker", "券商", "w-20")}
                      {textCol(row, "stockName", "股票名稱", "w-28")}
                      {textCol(row, "stockCode", "代碼", "w-20")}
                      {textCol(row, "plan", "方案", "w-16")}
                      {numCol(row, "shares", "股數", "w-24")}
                      {numCol(row, "avgPrice", "均價", "w-24")}
                      {row.assetType === "STOCK"
                        ? readonlyCol(row.currentPrice, "right", "w-24", "自動抓報價")
                        : numCol(row, "currentPrice", row.assetType === "CRYPTO" ? "常見幣別自動抓價（台幣）" : "手動輸入目前股價", "w-24")}
                      <td className="px-2 py-2 border-b border-slate-50 text-center">
                        {row.assetType !== "CRYPTO" && row.stockCode.trim() && (
                          <AlertBell alerts={alerts} onClick={setAlertTarget}
                            target={{ assetType: row.assetType === "USSTOCK" ? "USSTOCK" : "STOCK", code: row.stockCode, name: row.stockName }} />
                        )}
                      </td>
                      <td className="px-2 py-2 border-b border-slate-50 text-right whitespace-nowrap">
                        {lastBuy ? (
                          <>
                            <div className="text-slate-700 font-semibold">{fmtPrice(lastBuy.price)}</div>
                            <div className="text-[11px] text-slate-400">{lastBuy.date.slice(2).replaceAll("-", "/")}{!lastBuy.held && " 已出清"}</div>
                          </>
                        ) : <span className="text-slate-300">—</span>}
                      </td>
                      {textCol(row, "dividendDate", "配息日", "w-20")}
                      {numCol(row, "dividendAmount", "金額", "w-20")}
                      {numCol(row, "discount", "1", "w-16")}
                      <td className={`px-2 py-2 text-right font-semibold whitespace-nowrap ${
                        calc.profitLoss == null ? "text-slate-300" : calc.profitLoss >= 0 ? "text-red-500" : "text-green-600"
                      }`}>
                        {calc.profitLoss == null ? "—" : fmt(calc.profitLoss)}
                      </td>
                      <td className={`px-2 py-2 text-right font-semibold whitespace-nowrap ${
                        calc.returnRate == null ? "text-slate-300" : calc.returnRate >= 0 ? "text-red-500" : "text-green-600"
                      }`}>
                        {calc.returnRate == null ? "—" : `${(calc.returnRate * 100).toFixed(2)}%`}
                      </td>
                      {textCol(row, "futureLow", "短期", "w-24")}
                      {textCol(row, "futureMid", "中期", "w-24")}
                      {textCol(row, "futureHigh", "長期", "w-24")}
                      <td className="px-2 py-2 text-right text-slate-500 whitespace-nowrap">
                        {calc.totalAmount == null ? "—" : fmt(calc.totalAmount)}
                      </td>
                      {BATCH_FIELDS.slice(0, visibleBatchCount).map((field) => {
                        const target = parseFloat(row[field]);
                        // 虛擬貨幣的加碼價與報價幣別不同，不比對
                        const color = row.assetType !== "CRYPTO" && target > 0
                          ? BATCH_COLOR[batchStatus(target, lastBuy, parseFloat(row.currentPrice) || null)] : null;
                        return (
                        <td key={field} title={color?.hint} className={`px-0.5 py-0.5 border-b border-slate-50 ${color?.cell ?? ""}`}>
                          <NumberInput
                            step="any"
                            value={row[field]}
                            placeholder="-"
                            onChange={(e) => handleChange(row.id, field, e.target.value)}
                            onBlur={() => handleBlur(row.id, field)}
                            className={`${inputCls.replace("text-slate-700", color?.text ?? "text-slate-700")} w-20 text-right`}
                          />
                        </td>
                        );
                      })}
                      <td className="px-2 py-2 border-b border-slate-50"></td>
                      <td className="px-2 py-2">
                        <button
                          onClick={() => handleDelete(row.id)}
                          className="text-slate-300 hover:text-red-500 transition-colors px-1 text-base"
                          title="刪除"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-3">
        加碼價顏色：
        <span><span className="inline-block w-3 h-3 rounded-sm bg-emerald-100 border border-emerald-300 align-middle mr-1" />最後買進價已買到</span>
        <span><span className="inline-block w-3 h-3 rounded-sm bg-red-100 border border-red-300 align-middle mr-1" />現價已跌到、還沒買到</span>
        <span><span className="inline-block w-3 h-3 rounded-sm bg-white border border-slate-300 align-middle mr-1" />還沒跌到</span>
        <span className="text-slate-400">虛擬貨幣不比對</span>
      </p>
      <p className="text-xs text-slate-400 mt-3">
        總額 = 同代碼在「股票投資」／「美股投資」／「虛擬貨幣」頁目前仍持有部位的實際投入成本（FIFO，含手續費/稅/人工調帳，
        跟對應投資頁「持有狀況」同一套算法），曾經出清又重新買進的不會把先前已實現的損益混進來；
        找不到對應交易紀錄的列才退回用股數×均價估算；報酬率 = 盈虧 ÷ 總額。<br />
        🇹🇼 台股盈虧 = (股數 × 當前) − 總額 − 賣出手續費 − 證券交易稅（賣出方向課徵0.3%），
        手續費 = 成交金額 × {(feeRate * 100).toFixed(4)}% × 折扣（1 = 無折扣，0.6 = 6折）；
        🇺🇸 美股、🪙 虛擬貨幣都沒有證券交易稅、手續費模式也各不相同沒有統一費率，
        盈虧 = (股數 × 當前) − 總額，不扣除手續費
      </p>

      {/* 新增自訂馬丁格爾策略 Modal */}
      {showAddStrategy && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-slate-900 mb-5">新增自訂馬丁格爾策略</h2>
            <form onSubmit={handleAddStrategy} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">方案名稱</label>
                <input required value={strategyForm.name} onChange={(e) => setStrategyForm({ ...strategyForm, name: e.target.value })}
                  placeholder="例如：我的穩健方案"
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  核心邏輯（股數比例）
                  <span className="text-slate-400 font-normal ml-1">最少 {MIN_MARTINGALE_STEPS} 次、最多 {MAX_MARTINGALE_STEPS} 次補投入</span>
                </label>
                <div className="space-y-2">
                  {strategyForm.ratios.map((r, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="text-xs text-slate-400 w-14 shrink-0">第 {i + 1} 次</span>
                      <NumberInput required min="0" step="any" value={r}
                        onChange={(e) => updateRatioField(i, e.target.value)}
                        placeholder="比例"
                        className="flex-1 border border-slate-200 rounded-lg px-3.5 py-2 text-sm focus:border-indigo-400 transition-colors" />
                      <button type="button" onClick={() => removeRatioField(i)}
                        disabled={strategyForm.ratios.length <= MIN_MARTINGALE_STEPS}
                        className="text-slate-300 hover:text-red-500 disabled:opacity-20 disabled:hover:text-slate-300 text-xs px-1 shrink-0">
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={addRatioField}
                  disabled={strategyForm.ratios.length >= MAX_MARTINGALE_STEPS}
                  className="mt-2 text-xs text-indigo-500 hover:text-indigo-700 hover:underline disabled:opacity-30 disabled:hover:no-underline">
                  + 新增一次補投入
                </button>
                <p className="text-xs text-indigo-600 font-mono font-semibold mt-2">
                  {strategyForm.ratios.filter((r) => r !== "").join(" : ") || "—"}
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">備註（選填）</label>
                <input value={strategyForm.note} onChange={(e) => setStrategyForm({ ...strategyForm, note: e.target.value })}
                  placeholder="說明或備註..."
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => { setShowAddStrategy(false); setStrategyForm(EMPTY_STRATEGY_FORM); }}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors">
                  取消
                </button>
                <button type="submit" disabled={strategySaving}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">
                  {strategySaving ? "新增中..." : "新增"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
