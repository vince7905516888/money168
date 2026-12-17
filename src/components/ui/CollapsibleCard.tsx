"use client";

import { useState } from "react";

// 可收合的區塊，收合狀態記在瀏覽器，下次打開維持一樣。
// 只用在資料載入後才顯示的區塊（伺服器端不會先畫出來），所以可以直接讀 localStorage。
export default function CollapsibleCard({ storageKey, title, action, children }: {
  storageKey: string;
  title: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const key = `collapsed:${storageKey}`;
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  });
  const toggle = () => {
    setCollapsed(!collapsed);
    try { localStorage.setItem(key, collapsed ? "0" : "1"); } catch {}
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden mb-6">
      <div className={`flex items-center justify-between gap-3 px-5 py-3 bg-indigo-50 ${collapsed ? "" : "border-b border-indigo-100"}`}>
        <button type="button" onClick={toggle} aria-expanded={!collapsed} className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left">
          <h3 className="text-sm font-semibold text-indigo-600">{title}</h3>
          <span className="text-slate-400 text-xs flex items-center gap-1 shrink-0">
            {collapsed ? "展開" : "收合"}
            <span className={`transition-transform ${collapsed ? "" : "rotate-180"}`}>▾</span>
          </span>
        </button>
        {!collapsed && action}
      </div>
      {!collapsed && children}
    </div>
  );
}
