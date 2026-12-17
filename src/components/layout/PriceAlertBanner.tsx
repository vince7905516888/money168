"use client";

import { usePathname } from "next/navigation";
import { authFetch } from "@/lib/api-fetch";
import { alertTitle, isActiveHit, usePriceAlerts } from "@/components/PriceAlerts";

// 全站紅色提醒：個股到價後顯示，按「知道了」才消失。這兩頁本身就有提醒清單，不重複顯示
export default function PriceAlertBanner() {
  const pathname = usePathname();
  const { alerts, reload } = usePriceAlerts();
  const hits = alerts.filter(isActiveHit);
  if (hits.length === 0 || pathname?.startsWith("/market/strategy") || pathname?.startsWith("/investment/stock")) return null;

  const dismiss = async (id: string) => {
    await authFetch(`/api/price-alerts/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "dismiss" }) });
    reload();
  };

  return (
    <div className="bg-red-600 text-white rounded-2xl mb-4 shadow-sm divide-y divide-white/20" role="alert">
      {hits.map((a) => (
        <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
          <span><span className="font-semibold">{alertTitle(a)}</span>{a.note && `，${a.note}`}</span>
          <button type="button" onClick={() => dismiss(a.id)} className="shrink-0 text-xs font-semibold border border-white/50 rounded-lg px-2.5 py-1 hover:bg-white/10">知道了</button>
        </div>
      ))}
    </div>
  );
}
