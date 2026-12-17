"use client";

import { useEffect, useMemo, useState } from "react";
import ReconcileCard, { reconcileDay, reconcileNum, type ReconcileItem } from "@/components/ReconcileCard";
import { checkFundForex, type CheckRecord, type FundForexIssue } from "@/lib/fund-forex-check";

const TITLE: Record<FundForexIssue["kind"], string> = {
  MISMATCH: "金額對不上",
  NO_WITHDRAWAL: "有基金申購，找不到外匯提款",
  NO_PURCHASE: "有外匯提款，找不到基金申購",
};

interface Props {
  // 頁面的記錄陣列：內容換新（新增、編輯、刪除後重抓）時會跟著重新比對
  refreshKey: unknown;
  // 目前頁面可以直接編輯的記錄類型；另一種類型則顯示前往該頁的連結
  editType?: "FUND" | "FOREX";
  onEdit?: (id: string) => void;
}

// 對帳提醒：外幣基金申購與外匯提款兩邊金額不一致、或只記了一邊時顯示
export default function FundForexCheck({ refreshKey, editType, onEdit }: Props) {
  const [records, setRecords] = useState<CheckRecord[]>([]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(["FUND", "FOREX"].map((t) => fetch(`/api/investments?type=${t}`).then((r) => (r.ok ? r.json() : null))))
      .then(([funds, forex]) => {
        // 任一邊讀取失敗就不比對，避免把整邊都誤判成「沒有記錄」
        if (cancelled || !Array.isArray(funds) || !Array.isArray(forex)) return;
        setRecords([...funds, ...forex]);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [refreshKey]);

  const issues = useMemo(() => checkFundForex(records), [records]);

  const side = (label: string, type: "FUND" | "FOREX", record: CheckRecord | undefined, amount: number, currency: string) => ({
    label,
    meta: record ? [reconcileDay(record), type === "FUND" ? record.code || record.name : null].filter(Boolean).join(" · ") : undefined,
    value: record ? `${reconcileNum(amount)} ${currency}` : null,
    onEdit: record && editType === type && onEdit ? () => onEdit(record.id) : undefined,
    href: editType === type ? undefined : type === "FUND" ? "/investment/fund" : "/investment/forex",
  });

  const items: ReconcileItem[] = issues.map((i) => ({
    key: i.key,
    title: TITLE[i.kind] + (i.kind === "MISMATCH" ? `（差 ${reconcileNum(Math.abs(i.withdrawalAmount - i.fundAmount))} ${i.currency}）` : ""),
    hint: i.hint,
    sides: [
      side("外匯提款", "FOREX", i.withdrawal, i.withdrawalAmount, i.currency),
      side("基金申購", "FUND", i.fund, i.fundAmount, i.currency),
    ],
  }));

  return <ReconcileCard items={items} storageKey="fundForexCheck.confirmed" subject="外幣基金申購與外匯提款" />;
}
