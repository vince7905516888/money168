"use client";

import { useEffect, useState } from "react";
import TelegramMenuEditor from "@/components/admin/TelegramMenuEditor";
import { useAdminTheme, ADMIN_THEMES } from "@/components/layout/AdminThemeContext";

export default function TelegramSettingsPage() {
  const { themeKey } = useAdminTheme();
  const skin = ADMIN_THEMES[themeKey];
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [botToken, setBotToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    fetch("/api/admin/telegram-settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setBotUsername(d?.botUsername ?? null))
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setResult(null);
    const res = await fetch("/api/admin/telegram-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (res?.ok) {
      setBotToken("");
      setBotUsername(data.botUsername);
      setResult({ ok: true, message: `已連上機器人 @${data.botUsername}` });
    } else {
      setResult({ ok: false, message: data?.error || "儲存失敗" });
    }
  };

  return (
    <div className="max-w-2xl">
      <div className="mb-8">
        <h1 className={`text-2xl font-bold ${skin.heading}`}>Telegram 設定</h1>
        <p className={`${skin.subheading} text-sm mt-1`}>設定全站共用的通知機器人，用於個股到價提醒與投資策略加碼價通知</p>
      </div>

      <div className="bg-slate-800 rounded-2xl border border-slate-700 p-6">
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-slate-300 mb-6">
          <li>在 Telegram 搜尋 <span className="text-slate-50 font-medium">@BotFather</span>（有藍勾勾的那個），傳送 <code className="text-indigo-300">/newbot</code></li>
          <li>照指示取一個顯示名稱，再取一個以 <code className="text-indigo-300">bot</code> 結尾的帳號</li>
          <li>把它給你的金鑰貼到下面，按「儲存」</li>
          <li>到「個股到價提醒」選擇會員，按「連結 Telegram」產生代碼</li>
        </ol>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="bot-token" className="block text-sm font-medium text-slate-300 mb-1.5">機器人金鑰（Bot Token）</label>
            <input
              id="bot-token"
              type="password"
              autoComplete="off"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={botUsername ? "已設定，要更換才需要重貼" : "例如：123456789:ABCdef..."}
              className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-50 placeholder:text-slate-500 focus:border-indigo-500 transition-colors"
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className={`w-2 h-2 rounded-full ${botUsername ? "bg-emerald-400" : "bg-slate-500"}`} />
            {botUsername ? `目前使用 @${botUsername}` : "尚未設定"}
          </div>
          <button type="submit" disabled={saving || !botToken.trim()}
            className="px-5 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">
            {saving ? "確認中..." : "儲存"}
          </button>
          {result && <p className={`text-xs ${result.ok ? "text-emerald-400" : "text-red-400"}`}>{result.message}</p>}
        </form>
      </div>

      <TelegramMenuEditor />
    </div>
  );
}
