"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/api-fetch";
import { withUser } from "@/lib/acting-user-client";

type Mode = "OFF" | "DIGEST" | "ALL";
interface Status { configured: boolean; basicId: string | null; linked: boolean; group: string | null; highlightsPrivate: Mode; highlightsGroup: Mode }
interface Pending { code: string; basicId: string; addFriendUrl: string }
type Action = "start" | "confirm" | "test" | "groupStart" | "groupConfirm" | "groupTest";

const DONE: Partial<Record<Action, string>> = {
  confirm: "LINE 連結成功",
  test: "已傳送測試通知（會計入 LINE 每月則數）",
  groupConfirm: "LINE 群組連結成功",
  groupTest: "已傳送測試通知到群組（每位成員各算一則）",
};
const MODE_LABEL: Record<Mode, string> = { OFF: "不推送", DIGEST: "只推每晚總整理", ALL: "全部股市要點" };

// LINE 連結：跟 Telegram 一樣「取得代碼 → 傳給官方帳號 → 回來按完成」，私人對話與群組各自連結
export default function LineLinkBar({ userId }: { userId?: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [groupPending, setGroupPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(withUser("/api/line-link", userId)).then((r) => (r.ok ? r.json() : null)).then(setStatus).catch(() => {});
  }, [userId]);

  if (!status?.configured) return null;

  const call = async (action: Action) => {
    setBusy(true);
    setMessage("");
    const res = await authFetch(withUser("/api/line-link", userId), {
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
    if (action === "groupConfirm") { setGroupPending(null); setStatus({ ...status, group: data.group }); }
    setMessage(DONE[action] ?? "");
  };
  const unlink = async (target: "private" | "group") => {
    if (!confirm(`取消連結後就不會再推送到 LINE${target === "group" ? "群組" : ""}，確定嗎？`)) return;
    const res = await authFetch(withUser(`/api/line-link?target=${target}`, userId), { method: "DELETE" });
    if (!res.ok) return setMessage("操作失敗，請再試一次");
    setStatus(target === "group" ? { ...status, group: null } : { ...status, linked: false });
    setMessage("");
  };
  const setMode = async (key: "highlightsPrivate" | "highlightsGroup", mode: Mode) => {
    setStatus({ ...status, [key]: mode });
    const res = await authFetch(withUser("/api/line-link", userId), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: mode }) }).catch(() => null);
    if (!res?.ok) { setStatus(status); setMessage("操作失敗，請再試一次"); }
  };
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(() => setMessage("已複製"), () => setMessage("請手動選取複製"));

  const link = "text-emerald-700 font-semibold hover:underline disabled:opacity-50";
  const row = "flex flex-wrap items-center gap-x-3 gap-y-1";
  const codeBox = (text: string) => (
    <>
      <code className="ml-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-sm font-semibold text-slate-900 select-all">{text}</code>
      <button type="button" onClick={() => copy(text)} className={`${link} ml-2`}>複製</button>
    </>
  );
  const modeSelect = (key: "highlightsPrivate" | "highlightsGroup", label: string) => (
    <label className="flex items-center gap-1.5">
      {label}
      <select value={status[key]} onChange={(e) => setMode(key, e.target.value as Mode)} className="border border-slate-200 rounded-lg bg-white px-2 py-0.5 text-xs text-slate-700">
        {(Object.keys(MODE_LABEL) as Mode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
      </select>
    </label>
  );

  return (
    <div className="px-5 py-2.5 space-y-2 text-xs text-slate-500 bg-emerald-50/40 border-b border-slate-100">
      <div className={row}>
        {status.linked ? (
          <>
            <span className="text-emerald-700 font-semibold">LINE 已連結</span>
            <button type="button" disabled={busy} onClick={() => call("test")} className={link}>傳送測試</button>
            <button type="button" onClick={() => unlink("private")} className="text-slate-400 hover:underline">取消連結</button>
          </>
        ) : pending ? (
          <>
            <span>
              1. <a href={pending.addFriendUrl} target="_blank" rel="noreferrer" className={link}>加官方帳號 {pending.basicId} 為好友</a>，把這組代碼傳給它：
              {codeBox(pending.code)}
            </span>
            <button type="button" disabled={busy} onClick={() => call("confirm")} className={link}>2. 傳完按這裡完成連結</button>
          </>
        ) : (
          <>
            <span>也可以用 LINE 收股市要點、查個股</span>
            <button type="button" disabled={busy} onClick={() => call("start")} className={link}>連結 LINE</button>
          </>
        )}
      </div>
      <div className={row}>
        {status.group ? (
          <>
            <span className="text-emerald-700 font-semibold">LINE 群組「{status.group}」已連結</span>
            <button type="button" disabled={busy} onClick={() => call("groupTest")} className={link}>傳送群組測試</button>
            <button type="button" onClick={() => unlink("group")} className="text-slate-400 hover:underline">取消群組</button>
          </>
        ) : groupPending ? (
          <>
            <span>1. 把官方帳號 {groupPending.basicId} 邀請進 LINE 群組，再把這組代碼傳到群組：{codeBox(groupPending.code)}</span>
            <button type="button" disabled={busy} onClick={() => call("groupConfirm")} className={link}>2. 傳完按這裡完成群組連結</button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => call("groupStart")} className={link}>連結 LINE 群組</button>
        )}
      </div>
      {(status.linked || status.group) && (
        <div className={row}>
          <span>LINE 推送股市要點：</span>
          {status.linked && modeSelect("highlightsPrivate", "私人對話")}
          {status.group && modeSelect("highlightsGroup", `群組「${status.group}」`)}
        </div>
      )}
      {(status.linked || status.group) && <p>LINE 推送依收到人數計費，推到群組時每位成員各算一則；在 LINE 查個股、看選單不計費</p>}
      {message && <p className="text-slate-700" role="status">{message}</p>}
    </div>
  );
}
