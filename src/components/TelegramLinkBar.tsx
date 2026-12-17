"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/api-fetch";

// Telegram 連結狀態：未連結 → 把代碼傳給機器人 → 回來按「完成連結」
export default function TelegramLinkBar() {
  const [status, setStatus] = useState<{ configured: boolean; linked: boolean } | null>(null);
  const [pending, setPending] = useState<{ url: string; code: string; botUsername: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch("/api/telegram-link").then((r) => (r.ok ? r.json() : null)).then(setStatus).catch(() => {});
  }, []);

  if (!status) return null;

  const call = async (action: "start" | "confirm" | "test" | "summary") => {
    setBusy(true);
    setMessage("");
    const res = await authFetch("/api/telegram-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return setMessage(data?.error || "操作失敗，請再試一次");
    if (action === "start") setPending(data);
    if (action === "confirm") { setPending(null); setStatus({ configured: true, linked: true }); setMessage("連結成功，請看 Telegram"); }
    if (action === "summary") setMessage("已傳送加碼總覽");
    if (action === "test") setMessage("已傳送測試通知");
  };
  const unlink = async () => {
    if (!confirm("取消連結後就不會再收到 Telegram 通知，確定嗎？")) return;
    const res = await authFetch("/api/telegram-link", { method: "DELETE" });
    if (res.ok) { setStatus({ ...status, linked: false }); setMessage(""); }
  };
  const link = "text-indigo-600 font-semibold hover:underline disabled:opacity-50";

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-xs text-slate-500 bg-slate-50 border-b border-slate-100">
      {!status.configured ? (
        <span>Telegram 通知尚未啟用，請先到後台「Telegram 設定」貼上機器人金鑰</span>
      ) : status.linked ? (
        <>
          <span className="text-emerald-600 font-semibold">Telegram 已連結</span>
          <button type="button" disabled={busy} onClick={() => call("summary")} className={link}>傳送加碼總覽</button>
          <button type="button" disabled={busy} onClick={() => call("test")} className={link}>傳送測試</button>
          <button type="button" onClick={unlink} className="text-slate-400 hover:underline">取消連結</button>
        </>
      ) : pending ? (
        <>
          <span>
            1. <a href={pending.url} target="_blank" rel="noreferrer" className={link}>開啟 @{pending.botUsername}</a>，把這組代碼傳給它：
            <code className="ml-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-sm font-semibold text-slate-900 select-all">{pending.code}</code>
            <button type="button" onClick={() => navigator.clipboard.writeText(pending.code).then(() => setMessage("已複製代碼"), () => setMessage("請手動選取代碼複製"))} className={`${link} ml-2`}>複製</button>
          </span>
          <button type="button" disabled={busy} onClick={() => call("confirm")} className={link}>2. 傳完按這裡完成連結</button>
        </>
      ) : (
        <>
          <span>連結後，到價會傳到你的 Telegram</span>
          <button type="button" disabled={busy} onClick={() => call("start")} className={link}>連結 Telegram</button>
        </>
      )}
      {message && <span className="text-slate-700">{message}</span>}
    </div>
  );
}
