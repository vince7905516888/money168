"use client";

import { useEffect, useMemo, useState } from "react";
import ReconcileCard, { reconcileDay, reconcileNum, type ReconcileItem } from "@/components/ReconcileCard";
import { checkStockBank, type BankRecord, type StockBankIssue, type StockTrade } from "@/lib/stock-bank-check";

const TITLE: Record<StockBankIssue["kind"], string> = {
  MISMATCH: "金額對不上",
  NO_BANK: "有股票買賣，找不到銀行記錄",
  NO_TRADE: "有銀行記錄，找不到股票買賣",
};

interface Props<B> {
  // 頁面的記錄陣列：內容換新（新增、編輯、刪除後重抓）時會跟著重新比對
  refreshKey: unknown;
  // 目前頁面可以直接編輯的那一邊；另一邊則顯示前往該頁的連結
  onEditTrade?: (id: string) => void;
  onEditBank?: (record: B) => void;
}

// 對帳提醒：台股買賣與銀行交割款金額不一致、或只記了一邊時顯示
export default function StockBankCheck<B extends BankRecord = BankRecord>({ refreshKey, onEditTrade, onEditBank }: Props<B>) {
  const [data, setData] = useState<{ trades: StockTrade[]; banks: B[] }>({ trades: [], banks: [] });

  useEffect(() => {
    let cancelled = false;
    Promise.all(["/api/investments?type=STOCK", "/api/transactions?source=BANK"].map((u) => fetch(u).then((r) => (r.ok ? r.json() : null))))
      .then(([trades, bank]) => {
        // 任一邊讀取失敗就不比對，避免把整邊都誤判成「沒有記錄」
        if (cancelled || !Array.isArray(trades) || !Array.isArray(bank?.items)) return;
        setData({ trades, banks: bank.items });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [refreshKey]);

  const issues = useMemo(() => checkStockBank(data.trades, data.banks), [data]);

  const items: ReconcileItem[] = issues.map((i) => {
    const { trade, bank } = i;
    const bankRecord = bank ? data.banks.find((b) => b.id === bank.id) : undefined;
    return {
      key: i.key,
      title: TITLE[i.kind] + (i.kind === "MISMATCH" ? `（差 NT$${reconcileNum(Math.abs(i.tradeAmount - i.bankAmount))}）` : ""),
      hint: i.hint,
      sides: [
        {
          label: i.isBuy ? "股票買進" : "股票賣出",
          meta: trade ? `${reconcileDay(trade)} · ${trade.name || trade.code}` : undefined,
          value: trade ? `NT$${reconcileNum(i.tradeAmount)}` : null,
          onEdit: trade && onEditTrade ? () => onEditTrade(trade.id) : undefined,
          href: onEditTrade ? undefined : "/investment/stock",
        },
        {
          label: i.isBuy ? "銀行扣款" : "銀行入帳",
          meta: bank ? `${reconcileDay(bank)} · ${bank.title}` : undefined,
          value: bank ? `NT$${reconcileNum(i.bankAmount)}` : null,
          onEdit: bankRecord && onEditBank ? () => onEditBank(bankRecord) : undefined,
          href: onEditBank ? undefined : "/banks",
        },
      ],
    };
  });

  return <ReconcileCard items={items} storageKey="stockBankCheck.confirmed" subject="台股買賣與銀行交割款" />;
}
