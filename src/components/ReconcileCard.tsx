"use client";

import { useState } from "react";
import Link from "next/link";

// 對帳提醒卡片的共用畫面：外幣基金⇄外匯、台股⇄銀行 都用這一份，各自只負責抓資料與比對

export interface ReconcileSide {
  label: string;
  meta?: string; // 日期、代碼等補充
  value: string | null; // null＝這一邊沒有記錄
  onEdit?: () => void; // 目前頁面可以直接編輯時提供
  href?: string; // 記錄在別頁時，前往該頁的連結
}

export interface ReconcileItem {
  key: string;
  title: string;
  sides: ReconcileSide[];
  hint?: string;
}

function readConfirmed(storageKey: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

interface Props {
  items: ReconcileItem[];
  storageKey: string; // 「確認沒問題」存在這台瀏覽器的位置
  subject: string; // 例如「外幣基金申購與外匯提款」
}

// 沒有任何項目時不佔版面
export default function ReconcileCard({ items, storageKey, subject }: Props) {
  // 只在瀏覽器端抓到資料後才會有 items，所以初始化時讀 localStorage 不影響伺服器渲染的畫面
  const [confirmed, setConfirmed] = useState<string[]>(() => (typeof window === "undefined" ? [] : readConfirmed(storageKey)));
  const [showConfirmed, setShowConfirmed] = useState(false);

  if (items.length === 0) return null;
  const open = items.filter((i) => !confirmed.includes(i.key));
  const done = items.filter((i) => confirmed.includes(i.key));

  const setKey = (key: string, ok: boolean) => {
    const rest = readConfirmed(storageKey).filter((k) => k !== key);
    const next = ok ? [...rest, key] : rest;
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* 無法儲存時只在這次有效 */ }
    setConfirmed(next);
  };

  const card = (i: ReconcileItem, isDone: boolean) => (
    <div key={i.key} className={`rounded-xl border bg-white p-4 ${isDone ? "border-slate-100 opacity-70" : "border-amber-200"}`}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="text-sm font-semibold text-amber-800">{i.title}</span>
        <button type="button" onClick={() => setKey(i.key, !isDone)} className="text-xs text-slate-500 hover:text-slate-800 shrink-0">
          {isDone ? "重新提醒" : "確認沒問題"}
        </button>
      </div>
      <div className="space-y-1">
        {i.sides.map((s) => (
          <div key={s.label} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-500 min-w-0">
              {s.label}
              {s.meta && <span className="text-slate-400"> · {s.meta}</span>}
            </span>
            <span className="flex items-center gap-3 shrink-0">
              <span className={`font-semibold ${s.value ? "text-slate-900" : "text-slate-400"}`}>{s.value ?? "沒有記錄"}</span>
              {s.onEdit ? (
                <button type="button" onClick={s.onEdit} className="text-xs font-semibold text-indigo-600 hover:underline">編輯</button>
              ) : s.href ? (
                <Link href={s.href} className="text-xs font-semibold text-indigo-600 hover:underline">前往</Link>
              ) : null}
            </span>
          </div>
        ))}
      </div>
      {i.hint && <p className="text-xs text-amber-700 mt-2">{i.hint}</p>}
    </div>
  );

  return (
    <div className={`rounded-2xl p-5 border mb-8 ${open.length > 0 ? "bg-amber-50 border-amber-200" : "bg-white border-slate-100 shadow-sm"}`}>
      <div className="flex items-center justify-between gap-3">
        <div className={`text-sm font-semibold ${open.length > 0 ? "text-amber-800" : "text-slate-500"}`}>
          {open.length > 0 ? `對帳提醒：${open.length} 筆${subject}對不起來` : `${subject}：沒有待確認的項目`}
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

export const reconcileNum = (n: number) => n.toLocaleString("zh-TW", { maximumFractionDigits: 2 });
export const reconcileDay = (r: { date?: string | null; createdAt: string }) =>
  new Date(r.date ?? r.createdAt).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
