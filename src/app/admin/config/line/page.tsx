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
  linkedGroups?: number;
}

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
            <p className="text-slate-50 font-medium mt-1">{status.linkedUsers} 位會員、{status.linkedGroups} 個群組</p>
            <p className={`text-xs ${status.webhookActive ? "text-emerald-400" : "text-amber-300"}`}>
              {status.webhookActive ? "Webhook 已啟用" : "Webhook 未啟用，請看下方第 3 步"}
            </p>
          </div>
        </div>
      )}

      <div className="bg-slate-800 rounded-2xl border border-slate-700 p-6">
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-slate-300 mb-6">
          <li>在 LINE Developers 的 Messaging API Channel，從「Basic settings」複製 Channel ID 與 Channel secret，貼到下面按「儲存」</li>
          <li>Webhook 網址會自動設定，不用自己填</li>
          <li>到「Messaging API」分頁，打開「Use webhook」</li>
          <li>到 LINE 官方帳號管理後台的「回應設定」：關閉「自動回應訊息」，並允許「加入群組或多人聊天室」</li>
          <li>到「個股到價提醒」選擇會員，按「連結 LINE」產生代碼</li>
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
