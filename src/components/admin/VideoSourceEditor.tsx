"use client";

import { useCallback, useEffect, useState } from "react";

interface Source {
  id: string;
  name: string;
  channelId: string;
  highlightTitle: string;
  includeText: string;
  excludeText: string;
  runHour: number;
  enabled: boolean;
}

interface Job {
  id: string;
  videoId: string;
  videoTitle: string;
  day: string;
  status: "RUNNING" | "DONE" | "FAILED";
  attempts: number;
  error: string | null;
  source: { name: string };
}

const API = "/api/admin/video-sources";
const EMPTY = { id: "", channel: "", name: "", highlightTitle: "", includeText: "", excludeText: "", runHour: 18 };
const STATUS = { RUNNING: ["整理中", "text-amber-300"], DONE: ["完成", "text-emerald-400"], FAILED: ["失敗", "text-red-400"] } as const;

// 每日影片重點的自動整理：來源頻道、挑片規則與最近的處理結果
export default function VideoSourceEditor() {
  const [sources, setSources] = useState<Source[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [preview, setPreview] = useState<{ total: number; picked: { day: string; title: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    () => fetch(API).then((r) => (r.ok ? r.json() : null)).then((d) => { setSources(d?.sources ?? []); setJobs(d?.jobs ?? []); }).catch(() => {}),
    []
  );
  useEffect(() => { load(); }, [load]);

  const send = async (method: "POST" | "PUT" | "DELETE", body: object) => {
    setBusy(true);
    setError("");
    const res = await fetch(API, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) { setError(data?.error || "操作失敗，請再試一次"); return null; }
    return data;
  };
  const act = async (method: "POST" | "PUT" | "DELETE", body: object) => { const ok = await send(method, body); await load(); return !!ok; };
  const open = (f: typeof EMPTY | null) => { setForm(f); setPreview(null); setError(""); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form && (await act(form.id ? "PUT" : "POST", form))) open(null);
  };

  const input = "w-full mt-1 bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-50 placeholder:text-slate-500 focus:border-indigo-500 transition-colors";
  const small = "text-xs text-slate-300 border border-slate-600 rounded-lg px-2.5 py-1 hover:bg-slate-700 disabled:opacity-40";
  const field = (key: "channel" | "name" | "highlightTitle" | "includeText" | "excludeText", label: string, placeholder: string, required = false) => (
    <label className="block text-xs font-medium text-slate-300">{label}
      <input required={required} value={form![key]} placeholder={placeholder} className={input}
        onChange={(e) => { setForm({ ...form!, [key]: e.target.value }); setPreview(null); }} />
    </label>
  );

  return (
    <div className="bg-slate-800 rounded-2xl border border-slate-700 p-5 mb-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-50">影片重點自動整理</h2>
          <p className="text-xs text-slate-400 mt-0.5">每天在設定的時間，每位分析師取當天最新的一支影片自動整理（還沒上傳的，之後每 15 分鐘再檢查），新增到下方紀錄、前台「股市要點」並同步 Telegram。不含 Shorts，每支約 20 萬 token</p>
        </div>
        <button type="button" onClick={() => open(EMPTY)} className="text-sm text-indigo-400 font-medium hover:underline whitespace-nowrap">+ 新增頻道</button>
      </div>

      <ul className="divide-y divide-slate-700 mt-3">
        {sources.length === 0 && <li className="py-3 text-sm text-slate-500">還沒有設定來源頻道</li>}
        {sources.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-50">{s.name} <span className={`text-xs ml-1 ${s.enabled ? "text-emerald-400" : "text-slate-500"}`}>{s.enabled ? "自動整理中" : "已停用"}</span></p>
              <p className="text-xs text-slate-400">每天 {s.runHour}:00｜標題包含：{s.includeText || "不限"}{s.excludeText && `｜略過：${s.excludeText}`}</p>
            </div>
            <div className="flex gap-1.5">
              <button type="button" disabled={busy} onClick={() => act("PUT", { id: s.id, enabled: !s.enabled })} className={small}>{s.enabled ? "停用" : "啟用"}</button>
              <button type="button" disabled={busy} onClick={() => open({ id: s.id, channel: "", name: s.name, highlightTitle: s.highlightTitle, includeText: s.includeText, excludeText: s.excludeText, runHour: s.runHour })} className={small}>編輯規則</button>
              <button type="button" disabled={busy} onClick={() => { if (confirm(`刪除「${s.name}」？已發布的影片重點不受影響`)) act("DELETE", { id: s.id }); }} className={small}>刪除</button>
            </div>
          </li>
        ))}
      </ul>

      {form && (
        <form onSubmit={save} className="mt-3 p-4 rounded-xl bg-slate-900/40 border border-slate-700 space-y-3">
          {!form.id && field("channel", "YouTube 頻道網址", "https://www.youtube.com/@s178", true)}
          <div className="grid sm:grid-cols-2 gap-3">
            {field("name", "分析師名稱", "例如：郭哲榮", true)}
            {field("highlightTitle", "影片重點標題", "例如：郭哲榮分析師盤後講解要點", true)}
            {field("includeText", "影片標題必須包含（逗號分開）", "例如：字幕版")}
            {field("excludeText", "影片標題有這些就略過（逗號分開）", "例如：直播")}
            <label className="block text-xs font-medium text-slate-300">每天抓取時間
              <select value={form.runHour} className={input} onChange={(e) => { setForm({ ...form, runHour: Number(e.target.value) }); setPreview(null); }}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}:00</option>)}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60">儲存</button>
            {form.id && <button type="button" disabled={busy} onClick={async () => setPreview(await send("POST", { action: "preview", ...form }))} className={small}>看看會選到哪些影片</button>}
            <button type="button" onClick={() => open(null)} className={small}>取消</button>
          </div>
          {!form.id && <p className="text-xs text-slate-500">新增後預設停用，先按「編輯規則」確認會選到對的影片，再啟用</p>}
          {preview && (
            <div className="text-xs text-slate-300 space-y-1">
              <p>頻道最近 {preview.total} 支影片，會選到 {preview.picked.length} 支：</p>
              {preview.picked.map((p) => <p key={p.day} className="text-slate-400">{p.day.slice(5).replace("-", "/")}　{p.title}</p>)}
            </div>
          )}
        </form>
      )}
      {error && <p role="alert" className="text-xs text-red-400 mt-2">{error}</p>}

      {jobs.length > 0 && (
        <div className="mt-4 pt-3 border-t border-slate-700">
          <p className="text-xs font-semibold text-slate-400 mb-2">最近處理</p>
          <ul className="space-y-1.5">
            {jobs.map((j) => (
              <li key={j.id} className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2">
                <span className={`font-semibold ${STATUS[j.status][1]}`}>{STATUS[j.status][0]}</span>
                <span>{j.day.slice(5).replace("-", "/")} {j.source.name}</span>
                <a href={`https://www.youtube.com/watch?v=${j.videoId}`} target="_blank" rel="noreferrer" className="text-slate-300 hover:underline truncate max-w-md">{j.videoTitle}</a>
                {j.error && <span className="text-slate-500">{j.error}{j.status === "FAILED" && `（已試 ${j.attempts} 次）`}</span>}
                {j.status === "FAILED" && <button type="button" disabled={busy} onClick={() => act("POST", { action: "retry", id: j.id })} className="text-indigo-400 hover:underline">重試</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
