"use client";

import { useEffect, useState, useCallback } from "react";
import { authFetch } from "@/lib/api-fetch";
import FundForexCheck from "@/components/FundForexCheck";
import { getTodayTW } from "@/lib/date";
import Combobox from "@/components/ui/Combobox";
import Pagination from "@/components/ui/Pagination";

interface Investment {
  id: string;
  type: "FOREX";
  name?: string;
  amount: number;
  quantity?: number;
  fee?: number;
  bankName?: string;
  currency?: string;
  exchangeRate?: number;
  date: string;
  note?: string;
  transactionId?: string;
  forexAccount?: string | null;
  incomeSource?: string | null;
  transferGroupId?: string | null;
  compound?: boolean | null;
  depositGroupId?: string | null;
  createdAt: string;
}

interface UserBank {
  id: string;
  name: string;
}

type FlowType = "BUY" | "WITHDRAW" | "CONVERT_BACK" | "ADJUSTMENT" | "ADJUSTMENT_IN" | "INTEREST" | "OTHER_INCOME" | "TO_TIME" | "FROM_TIME";

const FLOW_OPTIONS: { key: FlowType; label: string; badgeClass: string; activeClass: string }[] = [
  { key: "BUY", label: "買入外幣", badgeClass: "bg-indigo-100 text-indigo-700", activeClass: "bg-indigo-600 text-white" },
  { key: "WITHDRAW", label: "提款外幣", badgeClass: "bg-red-100 text-red-700", activeClass: "bg-red-500 text-white" },
  { key: "CONVERT_BACK", label: "換回台幣", badgeClass: "bg-red-100 text-red-700", activeClass: "bg-red-500 text-white" },
  { key: "ADJUSTMENT", label: "調帳", badgeClass: "bg-amber-100 text-amber-700", activeClass: "bg-amber-500 text-white" },
  { key: "INTEREST", label: "利息收入", badgeClass: "bg-emerald-100 text-emerald-700", activeClass: "bg-emerald-500 text-white" },
  { key: "OTHER_INCOME", label: "其他收入", badgeClass: "bg-emerald-100 text-emerald-700", activeClass: "bg-emerald-500 text-white" },
  { key: "ADJUSTMENT_IN", label: "調帳(轉入)", badgeClass: "bg-cyan-100 text-cyan-700", activeClass: "bg-cyan-500 text-white" },
  { key: "TO_TIME", label: "轉入定存", badgeClass: "bg-sky-100 text-sky-700", activeClass: "bg-sky-500 text-white" },
  { key: "FROM_TIME", label: "定存到期轉回", badgeClass: "bg-sky-100 text-sky-700", activeClass: "bg-sky-500 text-white" },
];

// 支出／收入 兩大類別下的細項，依外幣餘額增減方向分類：會讓外幣餘額變多的算收入，變少的算支出
const EXPENSE_TYPES: FlowType[] = ["WITHDRAW", "CONVERT_BACK", "ADJUSTMENT"];
const INCOME_TYPES: FlowType[] = ["BUY", "INTEREST", "OTHER_INCOME", "ADJUSTMENT_IN"];
// 活存⇄定存 之間的搬移：同幣別總額不變，只改變活存／定存的分配
const TRANSFER_TYPES: FlowType[] = ["TO_TIME", "FROM_TIME"];

// 金額欄位改用文字框（inputMode=decimal 手機會跳數字鍵盤）：原生 type=number 在注音等中文輸入法開啟時，
// Chrome 只會吃進第一個字；這裡把全形數字／小數點轉半形，並濾掉數字與小數點以外的字元
const cleanNum = (v: string) =>
  v.replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");

// 可直接在編輯表單改外幣金額的記錄：沒有台幣金額（提款、調帳、利息等）、也不是活存⇄定存轉帳，
// 改金額只影響外幣餘額；買入／換回台幣牽涉成本與匯率，仍需刪除後重新新增
const canEditQuantity = (inv: Investment) => !inv.transferGroupId && !inv.amount && !!inv.quantity;

const flowMeta = (name?: string) => FLOW_OPTIONS.find((f) => f.label === name) ?? FLOW_OPTIONS[0];

// ---- 活存／定存 與 利息來源 ----
type IncomeSource = "TIME_DEPOSIT" | "DEMAND" | "FUND";
const INCOME_SOURCE_LABEL: Record<IncomeSource | "UNKNOWN", string> = {
  TIME_DEPOSIT: "定存利息",
  DEMAND: "活存利息",
  FUND: "基金配息",
  UNKNOWN: "未分類",
};
const isTimeAccount = (inv: Investment) => inv.forexAccount === "TIME";
// 利息來源：有設定就用設定值；舊資料沒設定時依備註推斷（含「定存」→定存利息，含「配息」→基金配息）
const interestSource = (inv: Investment): IncomeSource | "UNKNOWN" => {
  if (inv.incomeSource === "TIME_DEPOSIT" || inv.incomeSource === "DEMAND" || inv.incomeSource === "FUND") return inv.incomeSource;
  const note = inv.note ?? "";
  if (note.includes("定存")) return "TIME_DEPOSIT";
  if (note.includes("配息")) return "FUND";
  return "UNKNOWN";
};

const DEFAULT_BANKS = [
  "台灣銀行", "合作金庫", "第一銀行", "華南銀行", "彰化銀行",
  "兆豐銀行", "土地銀行", "國泰世華", "玉山銀行", "中國信託",
  "台北富邦", "永豐銀行", "台新銀行", "遠東銀行", "上海商銀",
  "星展銀行", "渣打銀行", "中華郵政",
];

const CURRENCIES = ["USD", "JPY", "EUR", "GBP", "AUD", "CNY", "HKD", "CAD", "NZD", "SGD", "ZAR", "CHF", "THB"];

const PAGE_SIZE = 20;

const EMPTY_ADD_FORM = {
  date: "",
  flowType: "BUY" as FlowType,
  bankName: "",
  currency: "USD",
  currencyOther: "",
  twdAmount: "",
  foreignAmount: "",
  exchangeRate: "",
  override: "",
  fee: "",
  note: "",
  incomeSource: "TIME_DEPOSIT" as IncomeSource,
  forexAccount: "DEMAND" as "DEMAND" | "TIME",
  compound: false,
  depositGroupId: "",
};

// 以台灣時區取日期的「幾號」與「月/日」，定存與利息的對應用（資料庫存的是台灣午夜 = UTC 前一天 16:00）
const twDateParts = (iso: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { md: `${get("month")}/${get("day")}`, day: parseInt(get("day"), 10) };
};

interface Deposit {
  groupId: string;
  id: string; // 定存端（forexAccount=TIME、正數）那一筆的 id，編輯用
  date: string;
  md: string;
  day: number;
  bank: string;
  currency: string;
  principal: number;
  compound: boolean;
  note: string;
  interest: number; // 已連結到這筆定存的利息累計
}

export default function ForexPage() {
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState(() => ({ ...EMPTY_ADD_FORM, date: getTodayTW() }));
  const [addSaving, setAddSaving] = useState(false);

  const [editing, setEditing] = useState<Investment | null>(null);
  const [editForm, setEditForm] = useState({ date: "", bankName: "", currency: "", quantity: "", note: "", incomeSource: "", forexAccount: "DEMAND", compound: false, depositGroupId: "" });
  const [showDeposits, setShowDeposits] = useState(false);
  const [togglingDeposit, setTogglingDeposit] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [userBanks, setUserBanks] = useState<UserBank[]>([]);
  const [addBankInput, setAddBankInput] = useState("");
  const [addBankOpen, setAddBankOpen] = useState(false);
  const [addBankLoading, setAddBankLoading] = useState(false);

  const [page, setPage] = useState(1);
  const [filterType, setFilterType] = useState<FlowType | "">("");
  const [filterBank, setFilterBank] = useState("");
  const [filterCurrency, setFilterCurrency] = useState("");

  const fetchAll = useCallback(async () => {
    setLoading(true);
    const [invRes, bankRes] = await Promise.all([
      fetch("/api/investments?type=FOREX"),
      fetch("/api/user-banks"),
    ]);
    const [invData, bankData] = await Promise.all([invRes.json(), bankRes.json()]);
    setInvestments(Array.isArray(invData) ? invData : []);
    setUserBanks(Array.isArray(bankData) ? bankData : []);
    setPage(1);
    setLoading(false);
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const allBanks = [...DEFAULT_BANKS, ...userBanks.map((b) => b.name)];

  const handleAddBank = async () => {
    if (!addBankInput.trim()) return;
    setAddBankLoading(true);
    const res = await authFetch("/api/user-banks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: addBankInput.trim() }),
    });
    setAddBankLoading(false);
    if (res.ok) {
      const bank = await res.json();
      setUserBanks((prev) => [...prev, bank]);
      setAddForm((f) => ({ ...f, bankName: bank.name }));
      setAddBankInput("");
      setAddBankOpen(false);
    }
  };

  const fmt = (n: number) =>
    new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(n);
  const fmt2 = (n: number) => new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(n);

  const total = investments.reduce((s, i) => s + i.amount, 0);

  const currencyTotals = investments.reduce((acc, i) => {
    const key = i.currency || "未指定幣別";
    acc[key] = (acc[key] || 0) + (i.quantity || 0);
    return acc;
  }, {} as Record<string, number>);

  // 各幣別總投入＋利息：買入外幣、利息收入、其他收入、調帳(轉入) 這幾種「流入」的外幣數量加總，
  // 不扣除提款外幣／換回台幣／調帳(轉出)等流出，代表累計投入成本的部位大小（非目前剩餘餘額）。
  const currencyInflowTotals = investments.reduce((acc, i) => {
    if (!i.currency) return acc;
    const label = flowMeta(i.name).label;
    if (label === "買入外幣" || label === "利息收入" || label === "其他收入" || label === "調帳(轉入)") {
      acc[i.currency] = (acc[i.currency] || 0) + (i.quantity || 0);
    }
    return acc;
  }, {} as Record<string, number>);

  // 平均匯率（買入平均）：僅採計「買入外幣」，依每筆的外幣數量 × 該筆匯率加總，除以外幣數量加總，
  // 得出的台幣加總即對應依銀行淨投入（台幣）的金額（換回台幣/提款/收入不計入成本）
  const currencyBuyStats = investments.reduce((acc, i) => {
    if (i.currency && i.amount > 0 && (i.quantity || 0) > 0 && i.exchangeRate) {
      const key = i.currency;
      if (!acc[key]) acc[key] = { twd: 0, foreign: 0 };
      acc[key].twd += (i.quantity || 0) * i.exchangeRate;
      acc[key].foreign += i.quantity || 0;
    }
    return acc;
  }, {} as Record<string, { twd: number; foreign: number }>);

  // 平均匯率（時序加權）：依日期先後逐筆計算移動平均成本。
  // 買入 → 增加餘額與成本；利息／其他收入 → 只增加餘額不增加成本（稀釋匯率，含息後平均匯率會下降）；
  // 換回台幣／提款 → 依當下平均匯率等比例扣除成本，避免後續再買進造成的匯率誤差累積到已出場的部位上。
  const currencyMovingAvgRate: Record<string, number> = {};
  {
    const byCurrency: Record<string, Investment[]> = {};
    for (const inv of investments) {
      if (!inv.currency) continue;
      // 活存⇄定存轉帳只是內部搬移，不影響成本；若納入會先等比例扣成本、再以零成本加回，造成平均匯率失真
      if (inv.transferGroupId) continue;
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
      currencyMovingAvgRate[currency] = balance > 0 ? cost / balance : 0;
    }
  }

  const bankTotals = investments.reduce((acc, i) => {
    const key = i.bankName || "未指定銀行";
    acc[key] = (acc[key] || 0) + i.amount;
    return acc;
  }, {} as Record<string, number>);

  // 各銀行目前持有的外幣餘額（以原幣別計，不換算台幣）：quantity 已含正負號（流入為正、流出為負），
  // 依「銀行 × 幣別」加總即為目前餘額；餘額為 0 的幣別不顯示
  // 再依 forexAccount 拆成活存／定存（未設定的舊資料視同活存）
  const bankCurrencyBalances = (() => {
    const map: Record<string, Record<string, { demand: number; time: number }>> = {};
    for (const i of investments) {
      if (!i.currency) continue;
      const bank = i.bankName?.trim() || "未指定銀行";
      const slot = ((map[bank] ||= {})[i.currency] ||= { demand: 0, time: 0 });
      if (isTimeAccount(i)) slot.time += i.quantity || 0;
      else slot.demand += i.quantity || 0;
    }
    return Object.entries(map)
      .map(([bank, byCur]) => ({
        bank,
        currencies: Object.entries(byCur)
          .map(([currency, { demand, time }]) => ({ currency, demand, time, total: demand + time }))
          .filter((c) => Math.abs(c.total) >= 0.005 || Math.abs(c.time) >= 0.005)
          .sort((a, b) => a.currency.localeCompare(b.currency)),
      }))
      .filter((b) => b.currencies.length > 0)
      .sort((a, b) => a.bank.localeCompare(b.bank, "zh-TW"));
  })();

  // 定存明細：每一筆「轉入定存」就是一張定存（取定存端那一筆），附上已連結利息的累計
  const deposits: Deposit[] = (() => {
    const interestByDeposit: Record<string, number> = {};
    for (const i of investments) {
      if (i.depositGroupId) interestByDeposit[i.depositGroupId] = (interestByDeposit[i.depositGroupId] || 0) + (i.quantity || 0);
    }
    return investments
      .filter((i) => i.transferGroupId && i.name === "轉入定存" && isTimeAccount(i))
      .map((i) => {
        const { md, day } = twDateParts(i.date ?? i.createdAt);
        return {
          groupId: i.transferGroupId!,
          id: i.id,
          date: i.date ?? i.createdAt,
          md,
          day,
          bank: i.bankName?.trim() || "未指定銀行",
          currency: i.currency || "",
          principal: i.quantity || 0,
          compound: i.compound === true,
          note: i.note ?? "",
          interest: interestByDeposit[i.transferGroupId!] || 0,
        };
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  })();
  const depositById = Object.fromEntries(deposits.map((d) => [d.groupId, d]));
  const depositLabel = (d: Deposit) =>
    `${d.md} 起存 ${d.bank} ${fmt2(d.principal)} ${d.currency}・${d.compound ? "複利滾存" : "利息入活存"}`;

  // 新增／編輯利息時可選的定存：同銀行、同幣別（未填就不篩）
  const depositOptionsFor = (bank: string, currency: string) =>
    deposits.filter((d) => (!bank || d.bank === bank) && (!currency || d.currency === currency));

  // 切換某張定存的「複利滾存」；已連結的利息會由 API 一起改入帳帳戶
  const toggleCompound = async (d: Deposit) => {
    setTogglingDeposit(d.groupId);
    const res = await authFetch(`/api/investments/${d.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ compound: !d.compound, note: d.note }),
    });
    setTogglingDeposit(null);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      alert(err?.error || "儲存失敗，請稍後再試");
      return;
    }
    // 只在本地更新，不重新載入整頁，清單位置與展開狀態才不會跳掉
    setInvestments((prev) =>
      prev.map((i) =>
        i.transferGroupId === d.groupId ? { ...i, compound: !d.compound }
        : i.depositGroupId === d.groupId ? { ...i, forexAccount: !d.compound ? "TIME" : "DEMAND" }
        : i
      )
    );
  };

  // 各幣別累計手續費（例如調帳轉入基金時的轉帳手續費，以外幣計）
  const currencyFeeTotals = investments.reduce((acc, i) => {
    if (i.currency && i.fee) {
      const key = i.currency;
      acc[key] = (acc[key] || 0) + i.fee;
    }
    return acc;
  }, {} as Record<string, number>);

  // 各幣別累計利息（僅「利息收入」這個交易類型，以外幣計）
  const currencyInterestTotals = investments.reduce((acc, i) => {
    if (i.currency && flowMeta(i.name).label === "利息收入") {
      const key = i.currency;
      acc[key] = (acc[key] || 0) + (i.quantity || 0);
    }
    return acc;
  }, {} as Record<string, number>);

  // 各幣別累計利息再依來源拆分（定存利息／活存利息／基金配息／未分類）
  const currencyInterestBySource = investments.reduce((acc, i) => {
    if (i.currency && flowMeta(i.name).label === "利息收入") {
      const src = interestSource(i);
      const bySrc = (acc[i.currency] ||= {});
      bySrc[src] = (bySrc[src] || 0) + (i.quantity || 0);
    }
    return acc;
  }, {} as Record<string, Partial<Record<IncomeSource | "UNKNOWN", number>>>);

  // ---- 新增表單：即時試算 ----
  const twdInput = parseFloat(addForm.twdAmount) || 0;
  const foreignInput = parseFloat(addForm.foreignAmount) || 0;
  const exchangeRate = parseFloat(addForm.exchangeRate) || 0;
  const calcForeignFromTwd = exchangeRate > 0 ? twdInput / exchangeRate : 0;
  const calcTwdFromForeign = foreignInput * exchangeRate;
  const currencyLabel = addForm.currency === "其他" ? (addForm.currencyOther || "其他") : addForm.currency;
  const flowLabel = FLOW_OPTIONS.find((f) => f.key === addForm.flowType)!.label;

  // 依交易類型決定最終台幣/外幣金額：手動覆蓋優先於自動試算（銀行實際換匯結果可能有落差）
  let finalTwd = 0;
  let finalForeign = 0;
  if (addForm.flowType === "BUY") {
    finalTwd = twdInput;
    finalForeign = addForm.override !== "" ? (parseFloat(addForm.override) || 0) : calcForeignFromTwd;
  } else if (addForm.flowType === "CONVERT_BACK") {
    finalForeign = foreignInput;
    finalTwd = addForm.override !== "" ? (parseFloat(addForm.override) || 0) : calcTwdFromForeign;
  } else {
    finalForeign = foreignInput;
    finalTwd = 0;
  }

  const resetAddForm = () => {
    setAddForm({ ...EMPTY_ADD_FORM, date: getTodayTW() });
    setAddBankInput("");
    setAddBankOpen(false);
  };

  const openAdd = () => { resetAddForm(); setShowAddModal(true); };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addForm.flowType === "BUY" && (twdInput <= 0 || exchangeRate <= 0)) {
      alert("請填寫台幣金額與匯率");
      return;
    }
    if (addForm.flowType === "CONVERT_BACK" && (foreignInput <= 0 || exchangeRate <= 0)) {
      alert("請填寫外幣金額與匯率");
      return;
    }
    if (addForm.flowType === "ADJUSTMENT" && (foreignInput <= 0 || exchangeRate <= 0)) {
      alert("請填寫外幣金額與匯率");
      return;
    }
    if ((addForm.flowType === "WITHDRAW" || addForm.flowType === "INTEREST" || addForm.flowType === "OTHER_INCOME" || addForm.flowType === "ADJUSTMENT_IN" || TRANSFER_TYPES.includes(addForm.flowType)) && foreignInput <= 0) {
      alert("請填寫外幣金額");
      return;
    }

    // 活存⇄定存轉帳：交給 API 一次建立一出一入兩筆
    if (TRANSFER_TYPES.includes(addForm.flowType)) {
      setAddSaving(true);
      const res = await authFetch("/api/investments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "FOREX",
          forexTransfer: addForm.flowType,
          date: addForm.date,
          bankName: addForm.bankName,
          currency: currencyLabel,
          quantity: foreignInput,
          amount: 0,
          note: addForm.note,
          compound: addForm.flowType === "TO_TIME" ? addForm.compound : undefined,
        }),
      });
      setAddSaving(false);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        alert(err?.error || "儲存失敗，請稍後再試");
        return;
      }
      setShowAddModal(false);
      fetchAll();
      return;
    }

    // 外幣餘額減少（換回台幣／提款／調帳轉出）記為負數；台幣淨投入減少（換回台幣拿回錢）記為負數
    const isOutflow = addForm.flowType === "CONVERT_BACK" || addForm.flowType === "WITHDRAW" || addForm.flowType === "ADJUSTMENT";
    const feeInput = addForm.flowType === "ADJUSTMENT" ? (parseFloat(addForm.fee) || 0) : 0;
    // 調帳實際轉出＝外幣金額＋手續費（手續費也會離開外幣帳戶），但「調帳金額」對外顯示僅計外幣金額，手續費另外累計
    const signedQuantity = isOutflow ? -(finalForeign + feeInput) : finalForeign;
    const signedAmount = addForm.flowType === "CONVERT_BACK" ? -finalTwd : finalTwd;
    const needsRate = addForm.flowType === "BUY" || addForm.flowType === "CONVERT_BACK" || addForm.flowType === "ADJUSTMENT";

    setAddSaving(true);
    const res = await authFetch("/api/investments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "FOREX",
        name: flowLabel,
        date: addForm.date,
        bankName: addForm.bankName,
        currency: currencyLabel,
        exchangeRate: needsRate ? addForm.exchangeRate : undefined,
        fee: addForm.flowType === "ADJUSTMENT" && addForm.fee !== "" ? addForm.fee : undefined,
        amount: signedAmount,
        quantity: signedQuantity,
        note: addForm.note,
        // 利息收入：記錄來源，以及入帳到活存或定存（定存自動續存、利息滾入本金時選定存）
        incomeSource: addForm.flowType === "INTEREST" ? addForm.incomeSource : undefined,
        forexAccount: addForm.flowType === "INTEREST" ? addForm.forexAccount : "DEMAND",
        depositGroupId: addForm.flowType === "INTEREST" && addForm.incomeSource === "TIME_DEPOSIT" && addForm.depositGroupId ? addForm.depositGroupId : undefined,
      }),
    });
    setAddSaving(false);
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      alert(err?.error || "儲存失敗，請稍後再試");
      return;
    }
    setShowAddModal(false);
    fetchAll();
  };

  const openEdit = (inv: Investment) => {
    setEditing(inv);
    setEditForm({
      date: inv.date ? inv.date.split("T")[0] : "",
      bankName: inv.bankName ?? "",
      currency: inv.currency ?? "",
      quantity: inv.quantity ? String(Math.abs(inv.quantity)) : "",
      note: inv.note ?? "",
      // 利息來源預設帶出目前判斷結果（含依備註推斷的舊資料），存檔後就會固定下來
      incomeSource: flowMeta(inv.name).key === "INTEREST" ? (() => { const s = interestSource(inv); return s === "UNKNOWN" ? "" : s; })() : "",
      forexAccount: isTimeAccount(inv) ? "TIME" : "DEMAND",
      compound: inv.compound === true,
      depositGroupId: inv.depositGroupId ?? "",
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const newQuantity = parseFloat(editForm.quantity);
    if (canEditQuantity(editing) && !(newQuantity > 0)) {
      alert("請輸入大於 0 的外幣金額");
      return;
    }
    const quantityChanged = canEditQuantity(editing) && newQuantity !== Math.abs(editing.quantity ?? 0);
    setSaving(true);
    const res = await authFetch(`/api/investments/${editing.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: editForm.date,
        bankName: editForm.bankName,
        currency: editForm.currency,
        note: editForm.note,
        // 正負號沿用原記錄（轉出為負、轉入為正）
        ...(quantityChanged ? { quantity: (editing.quantity ?? 0) < 0 ? -newQuantity : newQuantity } : {}),
        ...(flowMeta(editing.name).key === "INTEREST"
          ? {
              incomeSource: editForm.incomeSource,
              forexAccount: editForm.forexAccount,
              depositGroupId: editForm.incomeSource === "TIME_DEPOSIT" ? editForm.depositGroupId : "",
            }
          : {}),
        ...(editing.transferGroupId && editing.name === "轉入定存" ? { compound: editForm.compound } : {}),
      }),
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
    const target = investments.find((i) => i.id === id);
    const msg = target?.transferGroupId
      ? "這是活存⇄定存轉帳，會連同另一筆一起刪除，確定要刪除？"
      : "確定要刪除這筆投資記錄？";
    if (!confirm(msg)) return;
    await authFetch(`/api/investments/${id}`, { method: "DELETE" });
    fetchAll();
  };

  // 兌換記錄依「兌換日期」由新到舊排序，補登前幾天的帳也會照日期排在正確位置；
  // 同一天的多筆再依建立時間由新到舊，同日內的先後順序才穩定
  // 活存⇄定存轉帳在資料庫是一出一入兩筆，清單只顯示轉入那一筆（quantity > 0），避免同一次轉帳出現兩列
  const sortedInvestments = investments.filter((i) => !i.transferGroupId || (i.quantity || 0) > 0).sort((a, b) => {
    const byDate = new Date(b.date ?? b.createdAt).getTime() - new Date(a.date ?? a.createdAt).getTime();
    return byDate !== 0 ? byDate : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
  // 銀行別篩選選單：從實際記錄裡出現過的銀行別取不重複清單，依筆畫/字母排序
  const bankFilterOptions = Array.from(
    new Set(investments.map((i) => i.bankName?.trim()).filter((b): b is string => !!b))
  ).sort((a, b) => a.localeCompare(b, "zh-TW"));
  // 幣別篩選選單：從實際記錄裡出現過的幣別取不重複清單
  const currencyFilterOptions = Array.from(
    new Set(investments.map((i) => i.currency?.trim()).filter((c): c is string => !!c))
  ).sort((a, b) => a.localeCompare(b));
  const filteredInvestments = sortedInvestments.filter((inv) => {
    if (filterType && flowMeta(inv.name).key !== filterType) return false;
    if (filterBank && (inv.bankName || "") !== filterBank) return false;
    if (filterCurrency && (inv.currency || "") !== filterCurrency) return false;
    return true;
  });
  const pageCount = Math.max(1, Math.ceil(filteredInvestments.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pagedInvestments = filteredInvestments.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div className="w-full max-w-7xl">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">外匯投資</h1>
          <p className="text-slate-500 text-sm mt-1">管理你的外幣兌換記錄</p>
        </div>
        <button onClick={openAdd}
          className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors">
          + 新增記錄
        </button>
      </div>

      <FundForexCheck refreshKey={investments} editType="FOREX"
        onEdit={(id) => { const inv = investments.find((i) => i.id === id); if (inv) openEdit(inv); }} />

      {/* 各銀行外幣餘額（原幣別，不換算台幣） */}
      {bankCurrencyBalances.length > 0 && (
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm mb-8">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各銀行外幣餘額（原幣別）</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {bankCurrencyBalances.map(({ bank, currencies }) => (
              <div key={bank} className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
                <div className="text-sm font-semibold text-slate-800 mb-2">{bank}</div>
                <div className="space-y-1.5">
                  {currencies.map(({ currency, demand, time, total }) => (
                    <div key={currency}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-slate-500">{currency}</span>
                        <span className={`font-semibold tabular-nums ${total < 0 ? "text-rose-600" : "text-slate-900"}`}>
                          {fmt2(total)}
                        </span>
                      </div>
                      {/* 有定存時才拆出活存／定存，沒有定存就只顯示合計 */}
                      {Math.abs(time) >= 0.005 && (
                        <div className="mt-1 pl-2 border-l-2 border-slate-200 space-y-0.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-400">活存（可動用）</span>
                            <span className={`tabular-nums ${demand < 0 ? "text-rose-600" : "text-slate-600"}`}>{fmt2(demand)}</span>
                          </div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-400">定存</span>
                            <span className={`tabular-nums ${time < 0 ? "text-rose-600" : "text-sky-600"}`}>{fmt2(time)}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 定存明細：每張定存可直接勾選是否複利滾存 */}
      {deposits.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm mb-8 overflow-hidden">
          <button type="button" onClick={() => setShowDeposits((v) => !v)}
            className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-slate-50 transition-colors">
            <div>
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">定存明細</div>
              <div className="text-sm text-slate-700 mt-1">
                共 {deposits.length} 筆・複利滾存 {deposits.filter((d) => d.compound).length} 筆・利息入活存 {deposits.filter((d) => !d.compound).length} 筆
              </div>
            </div>
            <span className="text-xs text-indigo-500">{showDeposits ? "收合 ▲" : "展開 ▼"}</span>
          </button>
          {showDeposits && (
            <div className="border-t border-slate-50 divide-y divide-slate-50">
              <div className="px-5 py-2 text-[11px] text-slate-400">勾選「複利滾存」後，已連結到該定存的利息會一起改成滾入定存；取消勾選則改回入活存</div>
              {deposits.map((d) => (
                <div key={d.groupId} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium text-slate-800">{d.md} 起存</span>
                    <span className="text-slate-400 ml-2">{d.bank}</span>
                    <span className="ml-2 tabular-nums text-slate-900">{fmt2(d.principal)} {d.currency}</span>
                    {d.interest !== 0 && <span className="ml-2 text-xs text-emerald-600">已連結利息 +{fmt2(d.interest)}</span>}
                    {d.note && <span className="ml-2 text-xs text-slate-400">{d.note}</span>}
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 shrink-0 cursor-pointer">
                    <input type="checkbox" checked={d.compound} disabled={togglingDeposit === d.groupId}
                      onChange={() => toggleCompound(d)} className="rounded border-slate-300" />
                    複利滾存
                  </label>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-2 gap-4 mb-8">
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">淨投入金額（台幣）</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{fmt(total)}</div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
          <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">交易筆數</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{investments.length} 筆</div>
        </div>
      </div>

      {/* 依幣別 / 銀行 小計 */}
      {investments.length > 0 && (
        <div className="grid grid-cols-2 gap-4 mb-8">
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各幣別總投入+利息（買入平均匯率）</div>
            <div className="space-y-2">
              {Object.entries(currencyInflowTotals).map(([currency, amount]) => {
                const stats = currencyBuyStats[currency];
                const avgRate = stats && stats.foreign > 0 ? stats.twd / stats.foreign : null;
                return (
                  <div key={currency} className="flex items-center justify-between text-sm">
                    <span className="text-slate-600">{currency}</span>
                    <div className="text-right">
                      <div className="font-semibold text-slate-900">{fmt2(amount)}</div>
                      {avgRate !== null && <div className="text-[11px] text-slate-400">平均匯率 {fmt2(avgRate)}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各幣別總投入+利息（台幣）</div>
            <div className="space-y-2">
              {Object.entries(currencyInflowTotals).map(([currency, amount]) => {
                const stats = currencyBuyStats[currency];
                const avgRate = stats && stats.foreign > 0 ? stats.twd / stats.foreign : 0;
                return (
                  <div key={currency} className="flex items-center justify-between text-sm">
                    <span className="text-slate-600">{currency}</span>
                    <span className="font-semibold text-slate-900">{fmt(amount * avgRate)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 依幣別 / 銀行 小計（時序加權平均，含息） */}
      {investments.length > 0 && (
        <div className="grid grid-cols-2 gap-4 mb-8">
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各幣別目前餘額（時序平均匯率・含息）</div>
            <div className="space-y-2">
              {Object.entries(currencyTotals).map(([currency, amount]) => {
                const avgRate = currencyMovingAvgRate[currency];
                return (
                  <div key={currency} className="flex items-center justify-between text-sm">
                    <span className="text-slate-600">{currency}</span>
                    <div className="text-right">
                      <div className="font-semibold text-slate-900">{fmt2(amount)}</div>
                      {avgRate > 0 && <div className="text-[11px] text-slate-400">平均匯率 {fmt2(avgRate)}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">依銀行淨投入（台幣）</div>
            <div className="space-y-2">
              {Object.entries(bankTotals).map(([bank, amount]) => (
                <div key={bank} className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{bank}</span>
                  <span className="font-semibold text-slate-900">{fmt(amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 各幣別累計利息 / 累計手續費 */}
      {(Object.keys(currencyInterestTotals).length > 0 || Object.keys(currencyFeeTotals).length > 0) && (
        <div className="grid grid-cols-2 gap-4 mb-8">
          {Object.keys(currencyInterestTotals).length > 0 && (
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各幣別累計利息</div>
              <div className="space-y-2">
                {Object.entries(currencyInterestTotals).map(([currency, interest]) => {
                  const bySrc = currencyInterestBySource[currency] ?? {};
                  const parts = (["TIME_DEPOSIT", "DEMAND", "FUND", "UNKNOWN"] as const).filter((s) => Math.abs(bySrc[s] || 0) >= 0.005);
                  return (
                    <div key={currency}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-slate-600">{currency}</span>
                        <span className="font-semibold text-emerald-600">{fmt2(interest)}</span>
                      </div>
                      {/* 只有一種來源時不必再拆 */}
                      {parts.length > 1 && (
                        <div className="mt-1 pl-2 border-l-2 border-slate-200 space-y-0.5">
                          {parts.map((s) => (
                            <div key={s} className="flex items-center justify-between text-xs">
                              <span className="text-slate-400">{INCOME_SOURCE_LABEL[s]}</span>
                              <span className="tabular-nums text-slate-600">{fmt2(bySrc[s] || 0)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {Object.keys(currencyFeeTotals).length > 0 && (
            <div className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">各幣別累計手續費</div>
              <div className="space-y-2">
                {Object.entries(currencyFeeTotals).map(([currency, fee]) => (
                  <div key={currency} className="flex items-center justify-between text-sm">
                    <span className="text-slate-600">{currency}</span>
                    <span className="font-semibold text-slate-900">{fmt2(fee)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* List */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-50 flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-semibold text-slate-900">兌換記錄</h2>
          <div className="flex items-center gap-2">
            {bankFilterOptions.length > 1 && (
              <select value={filterBank}
                onChange={(e) => { setFilterBank(e.target.value); setPage(1); }}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 bg-white focus:border-indigo-400 transition-colors">
                <option value="">全部銀行</option>
                {bankFilterOptions.map((bank) => (
                  <option key={bank} value={bank}>{bank}</option>
                ))}
              </select>
            )}
            {currencyFilterOptions.length > 1 && (
              <select value={filterCurrency}
                onChange={(e) => { setFilterCurrency(e.target.value); setPage(1); }}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 bg-white focus:border-indigo-400 transition-colors">
                <option value="">全部幣別</option>
                {currencyFilterOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}
            <select value={filterType}
              onChange={(e) => { setFilterType(e.target.value as FlowType | ""); setPage(1); }}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-600 bg-white focus:border-indigo-400 transition-colors">
              <option value="">全部類型</option>
              <optgroup label="支出">
                {EXPENSE_TYPES.map((key) => (
                  <option key={key} value={key}>{FLOW_OPTIONS.find((f) => f.key === key)!.label}</option>
                ))}
              </optgroup>
              <optgroup label="收入">
                {INCOME_TYPES.map((key) => (
                  <option key={key} value={key}>{FLOW_OPTIONS.find((f) => f.key === key)!.label}</option>
                ))}
              </optgroup>
              <optgroup label="定存">
                {TRANSFER_TYPES.map((key) => (
                  <option key={key} value={key}>{FLOW_OPTIONS.find((f) => f.key === key)!.label}</option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>
        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm">載入中...</div>
        ) : investments.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-slate-400 text-sm mb-3">還沒有外匯兌換記錄</p>
            <button onClick={openAdd} className="text-sm text-indigo-600 font-medium hover:underline">新增第一筆記錄</button>
          </div>
        ) : filteredInvestments.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-slate-400 text-sm">沒有符合篩選條件的記錄</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-50">
            {pagedInvestments.map((inv) => {
              const meta = flowMeta(inv.name);
              const showTwd = inv.amount !== 0;
              // 調帳金額對外顯示不含手續費（quantity 已內含手續費扣除，這裡加回來還原成單純的轉出本金）
              const displayQty = (inv.quantity || 0) + (inv.fee || 0);
              return (
                <div key={inv.id} className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 transition-colors group">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${meta.badgeClass}`}>{meta.label}</span>
                      {meta.key === "INTEREST" && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                          {INCOME_SOURCE_LABEL[interestSource(inv)]}
                        </span>
                      )}
                      {!inv.transferGroupId && isTimeAccount(inv) && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-50 text-sky-600">滾入定存</span>
                      )}
                      {inv.transferGroupId && inv.name === "轉入定存" && (
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${inv.compound ? "bg-violet-50 text-violet-600" : "bg-slate-100 text-slate-500"}`}>
                          {inv.compound ? "複利滾存" : "利息入活存"}
                        </span>
                      )}
                      {inv.depositGroupId && depositById[inv.depositGroupId] && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                          來自 {depositById[inv.depositGroupId].md} 定存
                        </span>
                      )}
                      <span className="text-sm font-medium text-slate-800">{inv.bankName || "(未指定銀行)"}</span>
                      {inv.currency && <span className="text-xs text-slate-400 font-mono bg-slate-100 px-1.5 py-0.5 rounded">{inv.currency}</span>}
                    </div>
                    <div className="text-xs text-slate-400 mt-1">
                      {new Date(inv.date ?? inv.createdAt).toLocaleDateString("zh-TW")}
                      {inv.exchangeRate ? ` · 匯率 ${inv.exchangeRate}` : ""}
                      {showTwd && inv.quantity ? ` · ${inv.quantity >= 0 ? "+" : ""}${fmt2(inv.quantity)} ${inv.currency ?? ""}` : ""}
                      {inv.fee ? ` · 手續費 ${fmt2(inv.fee)} ${inv.currency ?? ""}` : ""}
                      {inv.note ? ` · ${inv.note}` : ""}
                      {inv.transactionId && <span className="ml-1 text-indigo-400">· 已連結支出</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    {inv.transferGroupId ? (
                      <span className="text-sm font-semibold text-sky-600">
                        {meta.key === "TO_TIME" ? "活存 → 定存" : "定存 → 活存"} {fmt2(Math.abs(inv.quantity || 0))} {inv.currency}
                      </span>
                    ) : showTwd ? (
                      <span className={`text-sm font-semibold ${inv.amount >= 0 ? "text-slate-700" : "text-red-500"}`}>
                        {inv.amount < 0 ? "-" : ""}{fmt(Math.abs(inv.amount))}
                      </span>
                    ) : (
                      <span className={`text-sm font-semibold ${displayQty >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                        {displayQty >= 0 ? "+" : "-"}{fmt2(Math.abs(displayQty))} {inv.currency}
                      </span>
                    )}
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button onClick={() => openEdit(inv)} className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 text-xs transition-colors">編輯</button>
                      <button onClick={() => handleDelete(inv.id)} className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 text-xs transition-colors">刪除</button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {!loading && (
          <Pagination page={currentPage} pageCount={pageCount} totalCount={filteredInvestments.length} onPageChange={setPage} />
        )}
      </div>

      {/* 新增記錄 Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-slate-900 mb-5">新增外匯記錄</h2>
            <form onSubmit={handleAdd} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">交易類型</label>
                <div className="flex flex-wrap gap-2">
                  <button type="button"
                    onClick={() => setAddForm({ ...addForm, flowType: EXPENSE_TYPES[0], override: "" })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${EXPENSE_TYPES.includes(addForm.flowType) ? "bg-red-500 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                    支出
                  </button>
                  <button type="button"
                    onClick={() => setAddForm({ ...addForm, flowType: INCOME_TYPES[0], override: "" })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${INCOME_TYPES.includes(addForm.flowType) ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                    收入
                  </button>
                  <button type="button"
                    onClick={() => setAddForm({ ...addForm, flowType: TRANSFER_TYPES[0], override: "" })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${TRANSFER_TYPES.includes(addForm.flowType) ? "bg-sky-500 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                    活存⇄定存
                  </button>
                </div>
                {TRANSFER_TYPES.includes(addForm.flowType) && (
                  <select value={addForm.flowType}
                    onChange={(e) => setAddForm({ ...addForm, flowType: e.target.value as FlowType, override: "" })}
                    className="mt-2 w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                    <option value="TO_TIME">轉入定存（活存 → 定存）</option>
                    <option value="FROM_TIME">定存到期轉回（定存 → 活存）</option>
                  </select>
                )}
                {EXPENSE_TYPES.includes(addForm.flowType) && (
                  <select value={addForm.flowType}
                    onChange={(e) => setAddForm({ ...addForm, flowType: e.target.value as FlowType, override: "" })}
                    className="mt-2 w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                    <option value="WITHDRAW">提款外幣</option>
                    <option value="CONVERT_BACK">換回台幣</option>
                    <option value="ADJUSTMENT">調帳</option>
                  </select>
                )}
                {INCOME_TYPES.includes(addForm.flowType) && (
                  <select value={addForm.flowType}
                    onChange={(e) => setAddForm({ ...addForm, flowType: e.target.value as FlowType, override: "" })}
                    className="mt-2 w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                    <option value="BUY">買入外幣</option>
                    <option value="INTEREST">利息收入</option>
                    <option value="OTHER_INCOME">其他收入</option>
                    <option value="ADJUSTMENT_IN">調帳(轉入)</option>
                  </select>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">兌換日期</label>
                <input required type="date" max="9999-12-31" value={addForm.date}
                  onChange={(e) => setAddForm({ ...addForm, date: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">銀行別名</label>
                  <Combobox
                    value={addForm.bankName}
                    onChange={(v) => setAddForm({ ...addForm, bankName: v })}
                    options={allBanks}
                    placeholder="搜尋或選擇銀行"
                  />
                  {addBankOpen ? (
                    <div className="flex gap-2 mt-2">
                      <input value={addBankInput} onChange={(e) => setAddBankInput(e.target.value)}
                        placeholder="輸入銀行名稱"
                        className="flex-1 border border-indigo-300 rounded-lg px-3 py-2 text-sm focus:border-indigo-400" />
                      <button type="button" onClick={handleAddBank} disabled={addBankLoading}
                        className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-60">
                        {addBankLoading ? "..." : "新增"}
                      </button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setAddBankOpen(true)}
                      className="mt-1.5 text-xs text-indigo-500 hover:text-indigo-700 hover:underline">
                      + 找不到？申請新增銀行
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">幣別</label>
                  <select value={addForm.currency} onChange={(e) => setAddForm({ ...addForm, currency: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    <option value="其他">其他</option>
                  </select>
                  {addForm.currency === "其他" && (
                    <input value={addForm.currencyOther} onChange={(e) => setAddForm({ ...addForm, currencyOther: e.target.value })}
                      placeholder="輸入幣別代碼，例如 CHF"
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors mt-2" />
                  )}
                </div>
              </div>

              {addForm.flowType === "BUY" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">台幣金額</label>
                      <input required type="text" inputMode="decimal" value={addForm.twdAmount}
                        onChange={(e) => setAddForm({ ...addForm, twdAmount: cleanNum(e.target.value) })} placeholder="例如：10000"
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">匯率</label>
                      <input required type="text" inputMode="decimal" value={addForm.exchangeRate}
                        onChange={(e) => setAddForm({ ...addForm, exchangeRate: cleanNum(e.target.value) })} placeholder="例如：31.5"
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">實際換得外幣金額（選填）</label>
                    <input type="text" inputMode="decimal" value={addForm.override}
                      onChange={(e) => setAddForm({ ...addForm, override: cleanNum(e.target.value) })}
                      placeholder={`試算為 ${fmt2(calcForeignFromTwd)} ${currencyLabel}，如與銀行實際換匯金額不同可在此輸入覆蓋`}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    <p className="text-[11px] text-slate-400 mt-1">留空則採用下方自動試算的金額；填寫後將以此金額為準</p>
                  </div>
                </>
              )}

              {addForm.flowType === "CONVERT_BACK" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">外幣金額</label>
                      <input required type="text" inputMode="decimal" value={addForm.foreignAmount}
                        onChange={(e) => setAddForm({ ...addForm, foreignAmount: cleanNum(e.target.value) })} placeholder="例如：500"
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">匯率</label>
                      <input required type="text" inputMode="decimal" value={addForm.exchangeRate}
                        onChange={(e) => setAddForm({ ...addForm, exchangeRate: cleanNum(e.target.value) })} placeholder="例如：31.5"
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">實際換得台幣金額（選填）</label>
                    <input type="text" inputMode="decimal" value={addForm.override}
                      onChange={(e) => setAddForm({ ...addForm, override: cleanNum(e.target.value) })}
                      placeholder={`試算為 ${fmt(calcTwdFromForeign)}，如與銀行實際換匯金額不同可在此輸入覆蓋`}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    <p className="text-[11px] text-slate-400 mt-1">留空則採用下方自動試算的金額；填寫後將以此金額為準</p>
                  </div>
                </>
              )}

              {addForm.flowType === "ADJUSTMENT" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">外幣金額</label>
                      <input required type="text" inputMode="decimal" value={addForm.foreignAmount}
                        onChange={(e) => setAddForm({ ...addForm, foreignAmount: cleanNum(e.target.value) })} placeholder="例如：500"
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">匯率</label>
                      <input required type="text" inputMode="decimal" value={addForm.exchangeRate}
                        onChange={(e) => setAddForm({ ...addForm, exchangeRate: cleanNum(e.target.value) })} placeholder="例如：31.5"
                        className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">手續費（選填，外幣計）</label>
                    <input type="text" inputMode="decimal" value={addForm.fee}
                      onChange={(e) => setAddForm({ ...addForm, fee: cleanNum(e.target.value) })} placeholder="例如：5"
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                    <p className="text-[11px] text-slate-400 mt-1">手續費會從外幣餘額中扣除，但不計入調帳金額，會另外累計在「各幣別累計手續費」</p>
                  </div>
                </>
              )}

              {(addForm.flowType === "WITHDRAW" || addForm.flowType === "INTEREST" || addForm.flowType === "OTHER_INCOME" || addForm.flowType === "ADJUSTMENT_IN") && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    {addForm.flowType === "WITHDRAW" ? "提領外幣金額" : addForm.flowType === "ADJUSTMENT_IN" ? "調帳轉入外幣金額" : "收入外幣金額"}
                  </label>
                  <input required type="text" inputMode="decimal" value={addForm.foreignAmount}
                    onChange={(e) => setAddForm({ ...addForm, foreignAmount: cleanNum(e.target.value) })} placeholder="例如：100"
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                </div>
              )}

              {addForm.flowType === "INTEREST" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">利息來源</label>
                    <select value={addForm.incomeSource}
                      onChange={(e) => setAddForm({ ...addForm, incomeSource: e.target.value as IncomeSource })}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                      <option value="TIME_DEPOSIT">定存利息</option>
                      <option value="DEMAND">活存利息</option>
                      <option value="FUND">基金配息</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">入帳到</label>
                    <select value={addForm.forexAccount}
                      onChange={(e) => setAddForm({ ...addForm, forexAccount: e.target.value as "DEMAND" | "TIME" })}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                      <option value="DEMAND">活存</option>
                      <option value="TIME">定存（利息滾入本金）</option>
                    </select>
                  </div>
                </div>
              )}

              {addForm.flowType === "INTEREST" && addForm.incomeSource === "TIME_DEPOSIT" && (() => {
                const opts = depositOptionsFor(addForm.bankName.trim(), currencyLabel);
                const day = parseInt(addForm.date.slice(8, 10), 10);
                // 依利息日期建議：起存日是同一個「幾號」的定存（每月同日到期付息）
                const suggested = opts.find((d) => d.day === day);
                if (deposits.length === 0) return null;
                return (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">來自哪一筆定存（選填）</label>
                    <select value={addForm.depositGroupId}
                      onChange={(e) => {
                        const d = depositById[e.target.value];
                        // 選定存後依它的「複利滾存」自動決定入帳到定存或活存
                        setAddForm({ ...addForm, depositGroupId: e.target.value, ...(d ? { forexAccount: d.compound ? "TIME" : "DEMAND" } : {}) });
                      }}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                      <option value="">不指定</option>
                      {opts.map((d) => <option key={d.groupId} value={d.groupId}>{depositLabel(d)}</option>)}
                    </select>
                    {suggested && addForm.depositGroupId !== suggested.groupId && (
                      <button type="button"
                        onClick={() => setAddForm({ ...addForm, depositGroupId: suggested.groupId, forexAccount: suggested.compound ? "TIME" : "DEMAND" })}
                        className="mt-1.5 text-xs text-indigo-500 hover:text-indigo-700 hover:underline">
                        依日期建議：{depositLabel(suggested)}（點此套用）
                      </button>
                    )}
                    {opts.length === 0 && (
                      <p className="text-[11px] text-slate-400 mt-1">這個銀行／幣別目前沒有定存記錄，先確認上方銀行與幣別</p>
                    )}
                    <p className="text-[11px] text-slate-400 mt-1">選了定存後，「入帳到」會依該定存是否複利滾存自動帶入</p>
                  </div>
                );
              })()}

              {addForm.flowType === "TO_TIME" && (
                <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={addForm.compound}
                    onChange={(e) => setAddForm({ ...addForm, compound: e.target.checked })}
                    className="mt-0.5 rounded border-slate-300" />
                  <span>
                    複利滾存
                    <span className="block text-[11px] text-slate-400">到期利息自動滾入本金續存；之後新增這筆定存的利息會自動入帳到定存</span>
                  </span>
                </label>
              )}

              {TRANSFER_TYPES.includes(addForm.flowType) && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    {addForm.flowType === "TO_TIME" ? "轉入定存的外幣本金" : "到期轉回活存的外幣本金"}
                  </label>
                  <input required type="text" inputMode="decimal" value={addForm.foreignAmount}
                    onChange={(e) => setAddForm({ ...addForm, foreignAmount: cleanNum(e.target.value) })} placeholder="例如：300000"
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                  <p className="text-[11px] text-slate-400 mt-1">只在活存與定存之間搬移，該幣別總額不變；到期利息請另外新增一筆「利息收入」</p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">備註（選填）</label>
                <input value={addForm.note} onChange={(e) => setAddForm({ ...addForm, note: e.target.value })}
                  placeholder="備註..." className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>

              {/* 試算小計 */}
              {addForm.flowType === "BUY" && (
                <div className="bg-slate-50 rounded-xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>台幣金額</span><span>{fmt(twdInput)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>自動試算外幣金額</span><span>{fmt2(calcForeignFromTwd)} {currencyLabel}</span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1.5 border-t border-slate-200">
                    <span>換得外幣小計</span>
                    <span>
                      {fmt2(finalForeign)} {currencyLabel}
                      {addForm.override !== "" && <span className="text-[10px] font-normal text-indigo-500 ml-1">（已調整）</span>}
                    </span>
                  </div>
                </div>
              )}
              {addForm.flowType === "CONVERT_BACK" && (
                <div className="bg-slate-50 rounded-xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>外幣金額</span><span>{fmt2(foreignInput)} {currencyLabel}</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>自動試算台幣金額</span><span>{fmt(calcTwdFromForeign)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1.5 border-t border-slate-200">
                    <span>換得台幣小計</span>
                    <span>
                      {fmt(finalTwd)}
                      {addForm.override !== "" && <span className="text-[10px] font-normal text-indigo-500 ml-1">（已調整）</span>}
                    </span>
                  </div>
                </div>
              )}
              {addForm.flowType === "ADJUSTMENT" && (
                <div className="bg-slate-50 rounded-xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>調帳金額（不含手續費）</span><span>{fmt2(finalForeign)} {currencyLabel}</span>
                  </div>
                  {(parseFloat(addForm.fee) || 0) > 0 && (
                    <div className="flex justify-between text-xs text-slate-500">
                      <span>手續費</span><span>{fmt2(parseFloat(addForm.fee) || 0)} {currencyLabel}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1.5 border-t border-slate-200">
                    <span>外幣帳戶實際減少</span>
                    <span className="text-amber-600">-{fmt2(finalForeign + (parseFloat(addForm.fee) || 0))} {currencyLabel}</span>
                  </div>
                </div>
              )}
              {addForm.flowType === "WITHDRAW" && (
                <div className="bg-slate-50 rounded-xl px-4 py-3">
                  <div className="flex justify-between text-sm font-semibold text-slate-900">
                    <span>提領外幣小計</span><span className="text-red-500">-{fmt2(finalForeign)} {currencyLabel}</span>
                  </div>
                </div>
              )}
              {(addForm.flowType === "INTEREST" || addForm.flowType === "OTHER_INCOME" || addForm.flowType === "ADJUSTMENT_IN") && (
                <div className="bg-slate-50 rounded-xl px-4 py-3">
                  <div className="flex justify-between text-sm font-semibold text-slate-900">
                    <span>{addForm.flowType === "ADJUSTMENT_IN" ? "調帳轉入小計" : "收入外幣小計"}</span>
                    <span className="text-emerald-600">+{fmt2(finalForeign)} {currencyLabel}</span>
                  </div>
                </div>
              )}

              {TRANSFER_TYPES.includes(addForm.flowType) && (
                <div className="bg-slate-50 rounded-xl px-4 py-3 space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>活存</span>
                    <span>{addForm.flowType === "TO_TIME" ? "-" : "+"}{fmt2(foreignInput)} {currencyLabel}</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>定存</span>
                    <span>{addForm.flowType === "TO_TIME" ? "+" : "-"}{fmt2(foreignInput)} {currencyLabel}</span>
                  </div>
                  <div className="flex justify-between text-sm font-semibold text-slate-900 pt-1.5 border-t border-slate-200">
                    <span>{currencyLabel} 總額</span><span>不變</span>
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setShowAddModal(false)}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors">
                  取消
                </button>
                <button type="submit" disabled={addSaving}
                  className="flex-1 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">
                  {addSaving ? "儲存中..." : "儲存"}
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
            <h2 className="text-lg font-bold text-slate-900 mb-5">編輯外匯記錄</h2>
            <div className="mb-4">
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${flowMeta(editing.name).badgeClass}`}>
                {flowMeta(editing.name).label}
              </span>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">兌換日期</label>
                <input type="date" max="9999-12-31" value={editForm.date} onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">銀行別名</label>
                <Combobox
                  value={editForm.bankName}
                  onChange={(v) => setEditForm({ ...editForm, bankName: v })}
                  options={allBanks}
                  placeholder="搜尋或選擇銀行"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">幣別</label>
                <select value={editForm.currency} onChange={(e) => setEditForm({ ...editForm, currency: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                  <option value="">未設定</option>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  {editForm.currency && !CURRENCIES.includes(editForm.currency) && (
                    <option value={editForm.currency}>{editForm.currency}</option>
                  )}
                </select>
              </div>
              {canEditQuantity(editing) && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">外幣金額</label>
                  <input type="text" inputMode="decimal" autoComplete="off" value={editForm.quantity}
                    onChange={(e) => setEditForm({ ...editForm, quantity: cleanNum(e.target.value) })}
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
                </div>
              )}
              {flowMeta(editing.name).key === "INTEREST" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">利息來源</label>
                    <select value={editForm.incomeSource} onChange={(e) => setEditForm({ ...editForm, incomeSource: e.target.value })}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                      <option value="">未分類</option>
                      <option value="TIME_DEPOSIT">定存利息</option>
                      <option value="DEMAND">活存利息</option>
                      <option value="FUND">基金配息</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">入帳到</label>
                    <select value={editForm.forexAccount} onChange={(e) => setEditForm({ ...editForm, forexAccount: e.target.value })}
                      className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                      <option value="DEMAND">活存</option>
                      <option value="TIME">定存（利息滾入本金）</option>
                    </select>
                  </div>
                </div>
              )}
              {flowMeta(editing.name).key === "INTEREST" && editForm.incomeSource === "TIME_DEPOSIT" && deposits.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">來自哪一筆定存（選填）</label>
                  <select value={editForm.depositGroupId}
                    onChange={(e) => {
                      const d = depositById[e.target.value];
                      setEditForm({ ...editForm, depositGroupId: e.target.value, ...(d ? { forexAccount: d.compound ? "TIME" : "DEMAND" } : {}) });
                    }}
                    className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors">
                    <option value="">不指定</option>
                    {depositOptionsFor(editForm.bankName.trim(), editForm.currency).map((d) => (
                      <option key={d.groupId} value={d.groupId}>{depositLabel(d)}</option>
                    ))}
                  </select>
                </div>
              )}
              {editing.transferGroupId && editing.name === "轉入定存" && (
                <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={editForm.compound}
                    onChange={(e) => setEditForm({ ...editForm, compound: e.target.checked })}
                    className="mt-0.5 rounded border-slate-300" />
                  <span>
                    複利滾存
                    <span className="block text-[11px] text-slate-400">改了之後，已連結到這筆定存的利息會一起改入帳帳戶</span>
                  </span>
                </label>
              )}
              {editing.transferGroupId && (
                <p className="text-[11px] text-slate-400">這是活存⇄定存轉帳，修改日期／銀行／幣別／備註會同步到另一筆；金額如需更改請刪除後重新新增。</p>
              )}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">備註（選填）</label>
                <input value={editForm.note} onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
                  placeholder="備註..." className="w-full border border-slate-200 rounded-lg px-3.5 py-2.5 text-sm focus:border-indigo-400 transition-colors" />
              </div>
              <p className="text-[11px] text-slate-400">{canEditQuantity(editing) ? "交易類型如需調整，請刪除後重新新增" : "交易類型、金額、匯率如需調整，請刪除後重新新增以確保試算正確"}</p>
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
