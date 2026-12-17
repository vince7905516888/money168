"use client";

import { useCallback, useEffect, useState } from "react";
import { useAdminTheme, ADMIN_THEMES } from "@/components/layout/AdminThemeContext";

interface Status {
  configured: boolean;
  channelId?: string;
  displayName?: string;
  basicId?: string;
  webhookActive?: boolean;
  quota?: { used: number; limit: number | null } | null;
  linkedUsers?: number;
  privateUsers?: Mode[];
  groups?: Group[];
}

type Mode = "OFF" | "DIGEST" | "ALL";
interface Group { groupId: string; name: string | null; memberCount: number | null; mode: Mode; active: boolean }
const MODE_LABEL: Record<Mode, string> = { OFF: "不推送", DIGEST: "只推每晚總整理", ALL: "全部股市要點" };
// 每月推送次數估計：總整理每天 1 次；全部股市要點約每天 4 次（三位分析師＋總整理）
const PER_MONTH: Record<Mode, number> = { OFF: 0, DIGEST: 30, ALL: 120 };

export default function LineSettingsPage() {
  const { themeKey } = useAdminTheme();
  const skin = ADMIN_THEMES[themeKey];
  const [status, setStatus] = useState<Status | null>(null);
  const [channelId, setChannelId] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const load = useCallback(
    () => fetch("/api/admin/line-settings").then((r) => (r.ok ? r.json() : null)).then((d: Status | null) => {
      setStatus(d);
      if (d?.channelId) setChannelId(d.channelId);
    }).catch(() => {}),
    []
  );
  useEffect(() => { load(); }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    const res = await fetch("/api/admin/line-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelId, channelSecret }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (!res?.ok) return setResult({ ok: false, message: data?.error || "儲存失敗" });
    setChannelSecret("");
    setResult(data.webhookError
      ? { ok: false, message: `已連上「${data.displayName}」，但 Webhook 設定失敗：${data.webhookError}` }
      : { ok: true, message: `已連上「${data.displayName}」（${data.basicId}）` });
    load();
  };

  const setGroupMode = async (g: Group, mode: Mode) => {
    setStatus((s) => s && { ...s, groups: s.groups?.map((x) => (x.groupId === g.groupId ? { ...x, mode } : x)) });
    const res = await fetch("/api/admin/line-settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupId: g.groupId, mode }) }).catch(() => null);
    if (!res?.ok) { alert("儲存失敗，請再試一次"); load(); }
  };
  const removeGroup = async (g: Group) => {
    if (!confirm(`移除「${g.name ?? "未命名群組"}」的記錄？`)) return;
    const res = await fetch(`/api/admin/line-settings?groupId=${encodeURIComponent(g.groupId)}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) alert("移除失敗，請再試一次");
    load();
  };
  const groups = status?.groups ?? [];
  const estimate = groups.filter((g) => g.active).reduce((n, g) => n + PER_MONTH[g.mode] * (g.memberCount ?? 0), 0)
    + (status?.privateUsers ?? []).reduce((n, m) => n + PER_MONTH[m], 0);

  const input = "w-full bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-50 placeholder:text-slate-500 focus:border-indigo-500 transition-colors";
  const quota = status?.quota;

  return (
    <div className="max-w-2xl">
      <div className="mb-8">
        <h1 className={`text-2xl font-bold ${skin.heading}`}>LINE 設定</h1>
        <p className={`${skin.subheading} text-sm mt-1`}>全站共用的 LINE 官方帳號，用來推送股市要點與查個股</p>
      </div>

      {status?.configured && (
        <div className="bg-slate-800 rounded-2xl border border-slate-700 p-6 mb-4 grid sm:grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-xs text-slate-400">官方帳號</p>
            <p className="text-slate-50 font-medium mt-1">{status.displayName}</p>
            <p className="text-xs text-slate-400">{status.basicId}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">本月已推送</p>
            <p className="text-slate-50 font-medium mt-1">
              {quota ? `${quota.used.toLocaleString()} 則${quota.limit != null ? ` / ${quota.limit.toLocaleString()}` : ""}` : "查不到"}
            </p>
            {quota?.limit != null && quota.used >= quota.limit * 0.8 && <p className="text-xs text-amber-300">額度快用完，用完後當月無法推送</p>}
          </div>
          <div>
            <p className="text-xs text-slate-400">已連結</p>
            <p className="text-slate-50 font-medium mt-1">{status.linkedUsers} 位會員、{groups.filter((g) => g.active).length} 個群組</p>
            <p className={`text-xs ${status.webhookActive ? "text-emerald-400" : "text-amber-300"}`}>
              {status.webhookActive ? "Webhook 已啟用" : "Webhook 未啟用，請看下方第 3 步"}
            </p>
          </div>
        </div>
      )}

      {status?.configured && (
        <div className="bg-slate-800 rounded-2xl border border-slate-700 p-6 mb-4">
          <h2 className="text-slate-50 font-semibold">群組推送</h2>
          <p className="text-xs text-slate-400 mt-1 mb-4">把官方帳號邀請進 LINE 群組後，群組會出現在這裡（已經在的群組，有人在群組發言後就會出現）。新群組預設不推送</p>
          {groups.length === 0 ? (
            <p className="text-sm text-slate-400">機器人還沒有加入任何群組</p>
          ) : (
            <ul className="divide-y divide-slate-700">
              {groups.map((g) => (
                <li key={g.groupId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="text-sm min-w-0">
                    <p className={g.active ? "text-slate-50 font-medium" : "text-slate-500 line-through"}>{g.name ?? "未命名群組"}</p>
                    <p className="text-xs text-slate-400">
                      {g.active
                        ? `${g.memberCount != null ? `${g.memberCount} 人，每次推送算 ${g.memberCount} 則` : "人數查不到"}${g.mode !== "OFF" && g.memberCount != null ? `，每月約 ${PER_MONTH[g.mode] * g.memberCount} 則` : ""}`
                        : "機器人已離開這個群組"}
                    </p>
                  </div>
                  {g.active ? (
                    <select aria-label={`${g.name ?? "群組"} 推送設定`} value={g.mode} onChange={(e) => setGroupMode(g, e.target.value as Mode)}
                      className="bg-slate-700 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-slate-50">
                      {(Object.keys(MODE_LABEL) as Mode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                    </select>
                  ) : (
                    <button type="button" onClick={() => removeGroup(g)} className="text-xs text-slate-400 hover:text-red-400">移除記錄</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className={`text-xs mt-4 ${quota?.limit != null && estimate > quota.limit ? "text-amber-300" : "text-slate-400"}`}>
            依目前設定（含會員私人對話），每月約推送 {estimate.toLocaleString()} 則
            {quota?.limit != null && (estimate > quota.limit ? `，超過方案的 ${quota.limit.toLocaleString()} 則，超過後當月無法再推送` : `，方案額度 ${quota.limit.toLocaleString()} 則`)}
          </p>
        </div>
      )}

      <div className="bg-slate-800 rounded-2xl border border-slate-700 p-6">
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-slate-300 mb-6">
          <li>在 LINE Developers 的 Messaging API Channel，從「Basic settings」複製 Channel ID 與 Channel secret，貼到下面按「儲存」</li>
          <li>Webhook 網址會自動設定，不用自己填</li>
          <li>到「Messaging API」分頁，打開「Use webhook」</li>
          <li>到 LINE 官方帳號管理後台的「回應設定」：關閉「自動回應訊息」，並允許「加入群組或多人聊天室」</li>
          <li>到「個股到價提醒」選擇會員，按「連結 LINE」產生代碼；群組推送在上方「群組推送」設定</li>
        </ol>
        <p className="text-xs text-slate-400 mb-5">費用：主動推送依收到的人數計算則數，推到 10 人群組一次算 10 則；查個股、選單是回覆，不計則數。輕用量方案每月 200 則</p>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="line-channel-id" className="block text-sm font-medium text-slate-300 mb-1.5">Channel ID</label>
            <input id="line-channel-id" inputMode="numeric" autoComplete="off" value={channelId} onChange={(e) => setChannelId(e.target.value)} placeholder="例如：2001234567" className={input} />
          </div>
          <div>
            <label htmlFor="line-channel-secret" className="block text-sm font-medium text-slate-300 mb-1.5">Channel secret</label>
            <input id="line-channel-secret" type="password" autoComplete="off" value={channelSecret} onChange={(e) => setChannelSecret(e.target.value)}
              placeholder={status?.configured ? "已設定，要更換才需要重貼" : "32 個英數字"} className={input} />
          </div>
          <button type="submit" disabled={saving || !channelId.trim() || (!status?.configured && !channelSecret.trim())}
            className="px-5 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">
            {saving ? "確認中..." : "儲存"}
          </button>
          {result && <p className={`text-xs ${result.ok ? "text-emerald-400" : "text-red-400"}`}>{result.message}</p>}
        </form>
      </div>
    </div>
  );
}
