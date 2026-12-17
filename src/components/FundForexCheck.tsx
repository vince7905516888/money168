"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { checkFundForex, type CheckRecord, type FundForexIssue } from "@/lib/fund-forex-check";

const STORAGE_KEY = "fundForexCheck.confirmed";

const TITLE: Record<FundForexIssue["kind"], string> = {
  MISMATCH: "金額對不上",
  NO_WITHDRAWAL: "有基金申購，找不到外匯提款",
  NO_PURCHASE: "有外匯提款，找不到基金申購",
};

const num = (n: number) => n.toLocaleString("zh-TW", { maximumFractionDigits: 2 });
const day = (r: CheckRecord) =>
  new Date(r.date ?? r.createdAt).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });

function readConfirmed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

interface Props {
  // 頁面的記錄陣列：內容換新（新增、編輯、刪除後重抓）時會跟著重新比對
  refreshKey: unknown;
  // 目前頁面可以直接編輯的記錄類型；另一種類型則顯示前往該頁的連結
  editType?: "FUND" | "FOREX";
  onEdit?: (id: string) => void;
}

// 對帳提醒：外幣基金申購與外匯提款兩邊金額不一致、或只記了一邊時顯示；沒有問題就不佔版面
export default function FundForexCheck({ refreshKey, editType, onEdit }: Props) {
  const [records, setRecords] = useState<CheckRecord[]>([]);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [showConfirmed, setShowConfirmed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all(["FUND", "FOREX"].map((t) => fetch(`/api/investments?type=${t}`).then((r) => (r.ok ? r.json() : null))))
      .then(([funds, forex]) => {
        // 任一邊讀取失敗就不比對，避免把整邊都誤判成「沒有記錄」
        if (cancelled || !Array.isArray(funds) || !Array.isArray(forex)) return;
        setConfirmed(readConfirmed());
        setRecords([...funds, ...forex]);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [refreshKey]);

  const issues = useMemo(() => checkFundForex(records), [records]);
  const open = issues.filter((i) => !confirmed.includes(i.key));
  const done = issues.filter((i) => confirmed.includes(i.key));
  if (issues.length === 0) return null;

  const setKey = (key: string, ok: boolean) => {
    const rest = readConfirmed().filter((k) => k !== key);
    const next = ok ? [...rest, key] : rest;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* 無法儲存時只在這次有效 */ }
    setConfirmed(next);
  };

  const side = (label: string, type: "FUND" | "FOREX", record: CheckRecord | undefined, amount: number, currency: string) => (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-slate-500 min-w-0">
        {label}
        {record && <span className="text-slate-400"> · {day(record)}{type === "FUND" && (record.code || record.name) ? ` · ${record.code || record.name}` : ""}</span>}
      </span>
      <span className="flex items-center gap-3 shrink-0">
        <span className={`font-semibold ${record ? "text-slate-900" : "text-slate-400"}`}>{record ? `${num(amount)} ${currency}` : "沒有記錄"}</span>
        {record && editType === type && onEdit ? (
          <button type="button" onClick={() => onEdit(record.id)} className="text-xs font-semibold text-indigo-600 hover:underline">編輯</button>
        ) : editType !== type && (
          <Link href={type === "FUND" ? "/investment/fund" : "/investment/forex"} className="text-xs font-semibold text-indigo-600 hover:underline">前往</Link>
        )}
      </span>
    </div>
  );

  const card = (i: FundForexIssue, isDone: boolean) => (
    <div key={i.key} className={`rounded-xl border bg-white p-4 ${isDone ? "border-slate-100 opacity-70" : "border-amber-200"}`}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="text-sm font-semibold text-amber-800">
          {TITLE[i.kind]}
          {i.kind === "MISMATCH" && `（差 ${num(Math.abs(i.withdrawalAmount - i.fundAmount))} ${i.currency}）`}
        </span>
        <button type="button" onClick={() => setKey(i.key, !isDone)} className="text-xs text-slate-500 hover:text-slate-800 shrink-0">
          {isDone ? "重新提醒" : "確認沒問題"}
        </button>
      </div>
      <div className="space-y-1">
        {side("外匯提款", "FOREX", i.withdrawal, i.withdrawalAmount, i.currency)}
        {side("基金申購", "FUND", i.fund, i.fundAmount, i.currency)}
      </div>
      {i.hint && <p className="text-xs text-amber-700 mt-2">{i.hint}</p>}
    </div>
  );

  return (
    <div className={`rounded-2xl p-5 border mb-8 ${open.length > 0 ? "bg-amber-50 border-amber-200" : "bg-white border-slate-100 shadow-sm"}`}>
      <div className="flex items-center justify-between gap-3">
        <div className={`text-sm font-semibold ${open.length > 0 ? "text-amber-800" : "text-slate-500"}`}>
          {open.length > 0 ? `對帳提醒：${open.length} 筆外幣基金申購與外匯提款對不起來` : "外幣基金申購與外匯提款：沒有待確認的項目"}
        </div>
        {done.length > 0 && (
          <button type="button" onClick={() => setShowConfirmed((v) => !v)} className="text-xs text-slate-500 hover:text-slate-800 shrink-0">
            {showConfirmed ? "收起" : `已確認 ${done.length} 筆`}
          </button>
        )}
      </div>
      {(open.length > 0 || showConfirmed) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3">
          {open.map((i) => card(i, false))}
          {showConfirmed && done.map((i) => card(i, true))}
        </div>
      )}
    </div>
  );
}
