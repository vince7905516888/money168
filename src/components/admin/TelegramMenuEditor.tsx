"use client";

import { useCallback, useEffect, useState } from "react";

interface MenuItem {
  id: string;
  label: string;
  url: string;
  enabled: boolean;
}

const API = "/api/admin/telegram-menu";
const EMPTY = { id: "", label: "", url: "" };

// 機器人選單：會員在 Telegram 輸入「選單」時，機器人回覆的連結按鈕
export default function TelegramMenuEditor() {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [form, setForm] = useState(EMPTY); // 有 id 代表正在修改
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    () => fetch(API).then((r) => (r.ok ? r.json() : [])).then((d) => setItems(Array.isArray(d) ? d : [])).catch(() => {}),
    []
  );
  useEffect(() => { load(); }, [load]);

  const send = async (method: "POST" | "PUT" | "DELETE", body: object) => {
    setBusy(true);
    setError("");
    const res = await fetch(API, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) setError((await res?.json().catch(() => null))?.error || "操作失敗，請再試一次");
    await load();
    setBusy(false);
    return !!res?.ok;
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = form.id ? await send("PUT", form) : await send("POST", { label: form.label, url: form.url });
    if (ok) setForm(EMPTY);
  };
  const move = (i: number, dir: -1 | 1) => {
    const ids = items.map((x) => x.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    send("PUT", { ids });
  };

  const input = "w-full bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2.5 text-sm text-slate-50 placeholder:text-slate-500 focus:border-indigo-500 transition-colors";
  const small = "text-xs text-slate-300 border border-slate-600 rounded-lg px-2.5 py-1 hover:bg-slate-700 disabled:opacity-30";

  return (
    <div className="bg-slate-800 rounded-2xl border border-slate-700 p-6 mt-6">
      <h2 className="text-base font-semibold text-slate-50">機器人選單</h2>
      <p className="text-xs text-slate-400 mt-1 mb-4">在 Telegram 輸入「選單」或 /menu，機器人會用按鈕列出這些連結。任何人都能叫出選單，請不要放不公開的網址</p>

      {items.length === 0 ? (
        <p className="text-sm text-slate-500 mb-4">還沒有連結</p>
      ) : (
        <ul className="divide-y divide-slate-700 mb-5">
          {items.map((item, i) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className={`min-w-0 ${item.enabled ? "" : "opacity-50"}`}>
                <p className="text-sm font-medium text-slate-50">{item.label}{!item.enabled && "（已停用）"}</p>
                <p className="text-xs text-slate-400 break-all">{item.url}</p>
              </div>
              <div className="flex gap-1.5">
                <button type="button" aria-label={`${item.label} 上移`} disabled={busy || i === 0} onClick={() => move(i, -1)} className={small}>▲</button>
                <button type="button" aria-label={`${item.label} 下移`} disabled={busy || i === items.length - 1} onClick={() => move(i, 1)} className={small}>▼</button>
                <button type="button" disabled={busy} onClick={() => send("PUT", { id: item.id, enabled: !item.enabled })} className={small}>{item.enabled ? "停用" : "啟用"}</button>
                <button type="button" disabled={busy} onClick={() => { setForm({ id: item.id, label: item.label, url: item.url }); setError(""); }} className={small}>編輯</button>
                <button type="button" disabled={busy} onClick={() => { if (confirm(`刪除「${item.label}」？`)) { send("DELETE", { id: item.id }); if (form.id === item.id) setForm(EMPTY); } }} className={small}>刪除</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={save} className="space-y-3">
        <label className="block text-sm font-medium text-slate-300">名稱
          <input required maxLength={40} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="例如：MoneyFlow 網站" className={`${input} mt-1.5`} />
        </label>
        <label className="block text-sm font-medium text-slate-300">網址
          <input required value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://..." className={`${input} mt-1.5`} />
        </label>
        {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-60">{form.id ? "儲存修改" : "新增連結"}</button>
          {form.id && <button type="button" onClick={() => setForm(EMPTY)} className="px-4 py-2.5 rounded-lg text-sm text-slate-300 border border-slate-600 hover:bg-slate-700">取消</button>}
        </div>
      </form>
    </div>
  );
}
