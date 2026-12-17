"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/api-fetch";
import { withUser } from "@/lib/acting-user-client";

interface Status { configured: boolean; linked: boolean; highlightsPrivate: boolean; highlightsGroup: boolean }
interface Pending { url: string; code: string; botUsername: string }
type Action = "start" | "confirm" | "test" | "summary" | "groupStart" | "groupConfirm" | "groupTest";

const DONE: Partial<Record<Action, string>> = {
  confirm: "連結成功，請看 Telegram",
  test: "已傳送測試通知",
  summary: "已傳送加碼總覽",
  groupConfirm: "群組連結成功",
  groupTest: "已傳送測試通知到群組",
};

interface Props {
  group: string | null; // 已連結的群組名稱
  onGroup: (title: string | null) => void;
  userId?: string; // 後台代會員操作時的會員編號
}

// Telegram 連結狀態：私人對話與群組各自連結，流程都是「取得代碼 → 傳到 Telegram → 回來按完成」
export default function TelegramLinkBar({ group, onGroup, userId }: Props) {
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [groupPending, setGroupPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(withUser("/api/telegram-link", userId))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { setStatus(d); onGroup(d?.group ?? null); })
      .catch(() => {});
  }, [onGroup, userId]);

  if (!status) return null;

  const call = async (action: Action) => {
    setBusy(true);
    setMessage("");
    const res = await authFetch(withUser("/api/telegram-link", userId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return setMessage(data?.error || "操作失敗，請再試一次");
    if (action === "start") setPending(data);
    if (action === "groupStart") setGroupPending(data);
    if (action === "confirm") { setPending(null); setStatus({ ...status, linked: true }); }
    if (action === "groupConfirm") { setGroupPending(null); onGroup(data.group); }
    setMessage(DONE[action] ?? "");
  };
  const unlink = async (target: "private" | "group") => {
    const where = target === "group" ? "群組" : "Telegram";
    if (!confirm(`取消連結後就不會再傳通知到${where}，確定嗎？`)) return;
    const res = await authFetch(withUser(`/api/telegram-link?target=${target}`, userId), { method: "DELETE" });
    if (!res.ok) return setMessage("操作失敗，請再試一次");
    if (target === "group") onGroup(null);
    else setStatus({ ...status, linked: false });
    setMessage("");
  };
  const toggle = async (key: "highlightsPrivate" | "highlightsGroup", on: boolean) => {
    setStatus({ ...status, [key]: on });
    const res = await authFetch(withUser("/api/telegram-link", userId), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: on }) }).catch(() => null);
    if (!res?.ok) { setStatus(status); setMessage("操作失敗，請再試一次"); }
  };
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(() => setMessage("已複製"), () => setMessage("請手動選取複製"));

  const link = "text-indigo-600 font-semibold hover:underline disabled:opacity-50";
  const row = "flex flex-wrap items-center gap-x-3 gap-y-1";
  const codeBox = (text: string) => (
    <>
      <code className="ml-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-sm font-semibold text-slate-900 select-all break-all">{text}</code>
      <button type="button" onClick={() => copy(text)} className={`${link} ml-2`}>複製</button>
    </>
  );

  return (
    <div className="px-5 py-2.5 space-y-2 text-xs text-slate-500 bg-slate-50 border-b border-slate-100">
      {!status.configured ? (
        <p>Telegram 通知尚未啟用，請先到「Telegram 設定」貼上機器人金鑰</p>
      ) : (
        <>
          <div className={row}>
            {status.linked ? (
              <>
                <span className="text-emerald-600 font-semibold">Telegram 已連結</span>
                <button type="button" disabled={busy} onClick={() => call("summary")} className={link}>傳送加碼總覽</button>
                <button type="button" disabled={busy} onClick={() => call("test")} className={link}>傳送測試</button>
                <button type="button" onClick={() => unlink("private")} className="text-slate-400 hover:underline">取消連結</button>
              </>
            ) : pending ? (
              <>
                <span>
                  1. <a href={pending.url} target="_blank" rel="noreferrer" className={link}>開啟 @{pending.botUsername}</a>，把這組代碼傳給它：
                  {codeBox(pending.code)}
                </span>
                <button type="button" disabled={busy} onClick={() => call("confirm")} className={link}>2. 傳完按這裡完成連結</button>
              </>
            ) : (
              <>
                <span>連結後，到價會傳到你的 Telegram</span>
                <button type="button" disabled={busy} onClick={() => call("start")} className={link}>連結 Telegram</button>
              </>
            )}
          </div>
          {(status.linked || group) && (
            <div className={row}>
              <span>新增股市要點時傳到：</span>
              {status.linked && (
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={status.highlightsPrivate} onChange={(e) => toggle("highlightsPrivate", e.target.checked)} />私人對話
                </label>
              )}
              {group && (
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={status.highlightsGroup} onChange={(e) => toggle("highlightsGroup", e.target.checked)} />群組「{group}」
                </label>
              )}
            </div>
          )}
          <div className={row}>
            {group ? (
              <>
                <span className="text-emerald-600 font-semibold">群組「{group}」已連結</span>
                <span>不傳買進價、股數等個人資料</span>
                <button type="button" disabled={busy} onClick={() => call("groupTest")} className={link}>傳送群組測試</button>
                <button type="button" onClick={() => unlink("group")} className="text-slate-400 hover:underline">取消群組</button>
              </>
            ) : groupPending ? (
              <>
                <span>
                  1. 把 @{groupPending.botUsername} 加進群組，再把這整行傳到群組：
                  {codeBox(`/link@${groupPending.botUsername} ${groupPending.code}`)}
                </span>
                <button type="button" disabled={busy} onClick={() => call("groupConfirm")} className={link}>2. 傳完按這裡完成群組連結</button>
              </>
            ) : (
              <>
                <span>也可以把到價提醒傳到群組（不含買進價、股數）</span>
                <button type="button" disabled={busy} onClick={() => call("groupStart")} className={link}>連結群組</button>
              </>
            )}
          </div>
        </>
      )}
      {status.linked && <p>在 Telegram 直接輸入股票名稱或代碼，可以查最後買進價、加碼進度與未來目標價；在已連結的群組裡查，群組的人也看得到</p>}
      {message && <p className="text-slate-700" role="status">{message}</p>}
    </div>
  );
}
