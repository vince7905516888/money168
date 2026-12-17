"use client";

import { useCallback, useEffect, useState } from "react";
import { authFetch } from "@/lib/api-fetch";
import NumberInput from "@/components/ui/NumberInput";
import TelegramLinkBar from "@/components/TelegramLinkBar";
import LineLinkBar from "@/components/LineLinkBar";
import { withUser } from "@/lib/acting-user-client";

export interface PriceAlert {
  id: string;
  assetType: "STOCK" | "USSTOCK";
  code: string;
  name: string | null;
  direction: "BELOW" | "ABOVE";
  price: number;
  note: string | null;
  lastPrice: number | null;
  triggeredAt: string | null;
  triggeredPrice: number | null;
  dismissedAt: string | null;
  toGroup: boolean;
}

export interface AlertTarget {
  assetType: "STOCK" | "USSTOCK";
  code: string;
  name: string;
}

export const alertTitle = (a: PriceAlert) => `${a.name || a.code}（${a.code}）${a.direction === "ABOVE" ? "漲到" : "跌破"} ${a.price} 元`;
export const isActiveHit = (a: PriceAlert) => !!a.triggeredAt && !a.dismissedAt;

export function usePriceAlerts(userId?: string) {
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const reload = useCallback(
    () =>
      fetch(withUser("/api/price-alerts", userId))
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setAlerts(Array.isArray(d) ? d : []))
        .catch(() => {}),
    [userId]
  );
  useEffect(() => { reload(); }, [reload]);
  return { alerts, reload };
}

// 個股列上的提醒按鈕：灰＝沒設提醒、黃＝等待到價、紅＝已到價
export function AlertBell({ alerts, target, onClick }: { alerts: PriceAlert[]; target: AlertTarget; onClick: (t: AlertTarget) => void }) {
  const mine = alerts.filter((a) => a.assetType === target.assetType && a.code === target.code.trim().toUpperCase());
  const hit = mine.find(isActiveHit);
  const waiting = mine.filter((a) => !a.triggeredAt);
  const title = hit ? `已到價：${alertTitle(hit)}` : waiting.length > 0 ? waiting.map(alertTitle).join("、") : "設定到價提醒";
  return (
    <button type="button" onClick={() => onClick(target)} title={title} aria-label={`${target.name || target.code} ${title}`}
      className={`text-xs font-semibold rounded-lg border px-2 py-1 whitespace-nowrap transition-colors ${
        hit ? "bg-red-600 border-red-600 text-white" : waiting.length > 0 ? "bg-amber-50 border-amber-300 text-amber-700" : "border-slate-200 text-slate-400 hover:text-indigo-600 hover:border-indigo-300"
      }`}>
      {hit ? "已到價" : waiting.length > 0 ? `提醒 ${waiting[0].price}` : "＋提醒"}
    </button>
  );
}

const EMPTY: AlertTarget = { assetType: "STOCK", code: "", name: "" };

interface Props {
  alerts: PriceAlert[];
  reload: () => void;
  // 有值時開啟新增視窗，由頁面控制，個股列的按鈕才能帶入股票
  target: AlertTarget | null;
  onTarget: (t: AlertTarget | null) => void;
  userId?: string; // 後台代會員操作時的會員編號
}

export default function PriceAlerts({ alerts, reload, target, onTarget, userId }: Props) {
  const [group, setGroup] = useState<string | null>(null);
  const act = async (id: string, action: "dismiss" | "rearm" | "delete" | "groupOn" | "groupOff") => {
    const res = action === "delete"
      ? await authFetch(withUser(`/api/price-alerts/${id}`, userId), { method: "DELETE" })
      : await authFetch(withUser(`/api/price-alerts/${id}`, userId), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    if (!res.ok) alert("操作失敗，請再試一次");
    reload();
  };
  const sorted = [...alerts].sort((a, b) => Number(isActiveHit(b)) - Number(isActiveHit(a)));
  const btn = "text-xs font-semibold rounded-lg border border-slate-200 bg-white text-slate-600 px-2.5 py-1 hover:bg-slate-50";

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm mb-6">
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-50">
        <div>
          <h2 className="font-semibold text-slate-900">個股到價提醒</h2>
          <p className="text-xs text-slate-400 mt-0.5">每 30 分鐘檢查一次股價，到價會通知一次</p>
        </div>
        <button type="button" onClick={() => onTarget(EMPTY)} className="text-sm text-indigo-600 font-medium hover:underline whitespace-nowrap">+ 新增提醒</button>
      </div>
      <TelegramLinkBar group={group} onGroup={setGroup} userId={userId} />
      <LineLinkBar userId={userId} />
      {sorted.length === 0 ? (
        <p className="px-5 py-5 text-sm text-slate-400">還沒有設定提醒</p>
      ) : (
        <ul className="divide-y divide-slate-50 max-h-80 overflow-y-auto">
          {sorted.map((a) => {
            const hit = isActiveHit(a);
            return (
              <li key={a.id} className={`flex flex-wrap items-center justify-between gap-2 px-5 py-3 ${hit ? "bg-red-50" : ""}`}>
                <div className="min-w-0 text-sm">
                  <span className={`font-semibold ${hit ? "text-red-600" : a.dismissedAt ? "text-slate-400" : "text-slate-800"}`}>{alertTitle(a)}</span>
                  <span className="text-xs text-slate-400 ml-2">
                    {a.triggeredAt
                      ? `${new Date(a.triggeredAt).toLocaleString("zh-TW")} 到價，當時 ${a.triggeredPrice?.toFixed(2)}`
                      : a.lastPrice != null ? `最近價格 ${a.lastPrice.toFixed(2)}` : "等待檢查"}
                  </span>
                  {a.note && <p className="text-xs text-slate-500 mt-0.5 break-words">{a.note}</p>}
                </div>
                <div className="flex gap-1.5">
                  {group && !a.triggeredAt && (
                    <button type="button" aria-pressed={a.toGroup} title={`${a.toGroup ? "會" : "不會"}傳到「${group}」`}
                      className={a.toGroup ? btn.replace("text-slate-600", "text-indigo-600") : btn.replace("text-slate-600", "text-slate-400")}
                      onClick={() => act(a.id, a.toGroup ? "groupOff" : "groupOn")}>群組：{a.toGroup ? "開" : "關"}</button>
                  )}
                  {hit && <button type="button" className={btn} onClick={() => act(a.id, "dismiss")}>知道了</button>}
                  {a.triggeredAt && <button type="button" className={btn} onClick={() => act(a.id, "rearm")}>重新啟用</button>}
                  <button type="button" className={btn} onClick={() => { if (confirm(`刪除「${alertTitle(a)}」？`)) act(a.id, "delete"); }}>刪除</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {target && <AlertModal initial={target} group={group} userId={userId} onClose={() => onTarget(null)} onSaved={() => { onTarget(null); reload(); }} />}
    </div>
  );
}

function AlertModal({ initial, group, userId, onClose, onSaved }: { initial: AlertTarget; group: string | null; userId?: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ ...initial, direction: "BELOW", price: "", note: "", toGroup: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const cls = "w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm text-slate-700 focus:border-indigo-400 transition-colors";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    const res = await authFetch(withUser("/api/price-alerts", userId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    }).catch(() => null);
    setSaving(false);
    if (res?.ok) return onSaved();
    setError((await res?.json().catch(() => null))?.error || "新增失敗，請再試一次");
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <form onSubmit={submit} role="dialog" aria-label="新增到價提醒" className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
        <h3 className="text-lg font-bold text-slate-900">新增到價提醒{initial.name && `｜${initial.name}`}</h3>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-slate-500">市場
            <select value={form.assetType} onChange={(e) => setForm({ ...form, assetType: e.target.value as AlertTarget["assetType"] })} className={`${cls} mt-1 bg-white`}>
              <option value="STOCK">台股</option>
              <option value="USSTOCK">美股</option>
            </select>
          </label>
          <label className="text-xs text-slate-500">股票代碼
            <input required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value, name: "" })} placeholder="例如 3481" className={`${cls} mt-1`} />
          </label>
          <label className="text-xs text-slate-500">條件
            <select value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })} className={`${cls} mt-1 bg-white`}>
              <option value="BELOW">跌破</option>
              <option value="ABOVE">漲到</option>
            </select>
          </label>
          <label className="text-xs text-slate-500">價格
            <NumberInput required min={0} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="例如 27.9" className={`${cls} mt-1`} />
          </label>
        </div>
        <label className="block text-xs text-slate-500">備註（選填，會一起通知）
          <input value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="例如 重新評估目標價及加碼策略" className={`${cls} mt-1`} />
        </label>
        {group && (
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={form.toGroup} onChange={(e) => setForm({ ...form, toGroup: e.target.checked })} />
            也傳到「{group}」（群組的人看得到備註）
          </label>
        )}
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 border border-slate-200 rounded-lg py-2.5 text-sm text-slate-600 hover:bg-slate-50">取消</button>
          <button type="submit" disabled={saving} className="flex-1 bg-indigo-600 text-white rounded-lg py-2.5 text-sm font-semibold hover:bg-indigo-700 disabled:opacity-60">{saving ? "新增中..." : "新增"}</button>
        </div>
      </form>
    </div>
  );
}
