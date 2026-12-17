"use client";

import { useEffect, useState } from "react";
import PriceAlerts, { usePriceAlerts, type AlertTarget } from "@/components/PriceAlerts";
import { useAdminTheme, ADMIN_THEMES } from "@/components/layout/AdminThemeContext";

interface Member { id: string; name: string; email: string; alerts: number; linked: boolean }

// 個股到價提醒：從前台移到後台，選擇會員後管理他的提醒與 Telegram／LINE 連結
export default function AdminPriceAlertsPage() {
  const { themeKey } = useAdminTheme();
  const skin = ADMIN_THEMES[themeKey];
  const [members, setMembers] = useState<Member[] | null>(null);
  const [userId, setUserId] = useState("");
  const [target, setTarget] = useState<AlertTarget | null>(null);
  const { alerts, reload } = usePriceAlerts(userId || "none");

  useEffect(() => {
    fetch("/api/admin/price-alert-members")
      .then((r) => (r.ok ? r.json() : []))
      .then((list: Member[]) => { setMembers(list); if (list[0]) setUserId(list[0].id); })
      .catch(() => setMembers([]));
  }, []);

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <h1 className={`text-2xl font-bold ${skin.heading}`}>個股到價提醒</h1>
        <p className={`${skin.subheading} text-sm mt-1`}>選擇會員，管理他的到價提醒，以及 Telegram／LINE 的連結與推送設定</p>
      </div>

      <label className="block mb-4 max-w-md">
        <span className={`block text-sm font-medium mb-1.5 ${skin.subheading}`}>會員</span>
        <select value={userId} onChange={(e) => { setUserId(e.target.value); setTarget(null); }} disabled={!members?.length}
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-50">
          {members === null && <option>載入中...</option>}
          {members?.length === 0 && <option>沒有會員</option>}
          {members?.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}（{m.email}）{m.alerts > 0 ? `｜${m.alerts} 筆提醒` : ""}{m.linked ? "｜已連結通知" : ""}
            </option>
          ))}
        </select>
      </label>

      {userId && <PriceAlerts key={userId} userId={userId} alerts={alerts} reload={reload} target={target} onTarget={setTarget} />}
    </div>
  );
}
