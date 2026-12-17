"use client";

import { useEffect, useMemo, useState } from "react";
import { useAdminTheme, ADMIN_THEMES } from "@/components/layout/AdminThemeContext";

interface UsageRow {
  userId: string;
  name: string;
  email: string;
  role: string;
  model: string;
  provider: string; // GPT / Gemini / 其他
  requestCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  lastUsedAt: string | null;
}

interface FeatureRow {
  feature: string;
  provider: string;
  requestCount: number;
  totalTokens: number;
}

const FEATURE_LABEL: Record<string, string> = { assistant: "智能助理", receipt: "收據辨識", "video-summary": "影片摘要", "stock-trend": "個股趨勢", "highlight-digest": "分析師總整理" };

interface MemberRow extends Omit<UsageRow, "model" | "provider"> {
  models: string[];
}

// API 是「會員＋模型」一列，這裡合併成每位會員一列
function mergeByMember(rows: UsageRow[]): MemberRow[] {
  const map = new Map<string, MemberRow>();
  for (const row of rows) {
    const { userId, name, email, role, model, requestCount, promptTokens, completionTokens, totalTokens, lastUsedAt } = row;
    const r = { userId, name, email, role, requestCount, promptTokens, completionTokens, totalTokens, lastUsedAt };
    const m = map.get(r.userId);
    if (!m) { map.set(r.userId, { ...r, models: [model] }); continue; }
    m.requestCount += r.requestCount;
    m.promptTokens += r.promptTokens;
    m.completionTokens += r.completionTokens;
    m.totalTokens += r.totalTokens;
    if (!m.models.includes(model)) m.models.push(model);
    if (r.lastUsedAt && (!m.lastUsedAt || r.lastUsedAt > m.lastUsedAt)) m.lastUsedAt = r.lastUsedAt;
  }
  return [...map.values()].sort((a, b) => b.totalTokens - a.totalTokens);
}

const sumBy = (rows: UsageRow[], key: "requestCount" | "promptTokens" | "completionTokens" | "totalTokens") =>
  rows.reduce((s, r) => s + r[key], 0);

const PROVIDERS = [
  { key: "GPT", desc: "智能助理：股市、股價預測", accent: "text-emerald-400", ring: "border-emerald-500" },
  { key: "Gemini", desc: "智能助理：其他問題、收據辨識、影片摘要", accent: "text-sky-400", ring: "border-sky-500" },
];

export default function TokenUsagePage() {
  const { themeKey } = useAdminTheme();
  const skin = ADMIN_THEMES[themeKey];
  const [rows, setRows] = useState<UsageRow[]>([]);
  const [features, setFeatures] = useState<FeatureRow[]>([]);
  const [provider, setProvider] = useState(""); // 空＝全部
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/admin/token-usage")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setRows(Array.isArray(data?.rows) ? data.rows : []);
        setFeatures(Array.isArray(data?.features) ? data.features : []);
      })
      .finally(() => setLoading(false));
  }, []);

  const fmt = (n: number) => n.toLocaleString("zh-TW");

  const filtered = useMemo(() => (provider ? rows.filter((r) => r.provider === provider) : rows), [rows, provider]);
  const featureList = useMemo(() => {
    const map = new Map<string, { feature: string; requestCount: number; totalTokens: number }>();
    for (const f of features) {
      if (provider && f.provider !== provider) continue;
      const m = map.get(f.feature) ?? { feature: f.feature, requestCount: 0, totalTokens: 0 };
      m.requestCount += f.requestCount;
      m.totalTokens += f.totalTokens;
      map.set(f.feature, m);
    }
    return [...map.values()].sort((a, b) => b.totalTokens - a.totalTokens);
  }, [features, provider]);
  const featureTotal = featureList.reduce((s, f) => s + f.totalTokens, 0);
  const members = useMemo(() => mergeByMember(filtered), [filtered]);

  return (
    <div className="max-w-5xl">
      <div className="mb-8">
        <h1 className={`text-2xl font-bold ${skin.heading}`}>TOKEN使用量</h1>
        <p className={`${skin.subheading} text-sm mt-1`}>依會員帳號彙總 GPT 與 Gemini 的token用量</p>
      </div>

      {/* 各家 AI 的用量，點卡片可只看那一家 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
        {PROVIDERS.map((p) => {
          const list = rows.filter((r) => r.provider === p.key);
          const active = provider === p.key;
          return (
            <button key={p.key} type="button" aria-pressed={active} onClick={() => setProvider(active ? "" : p.key)}
              className={`text-left bg-slate-800 rounded-2xl p-5 border transition-colors ${active ? p.ring : "border-slate-700 hover:border-slate-500"}`}>
              <div className="flex items-center justify-between mb-2">
                <span className={`text-sm font-bold ${p.accent}`}>{p.key}</span>
                <span className="text-xs text-slate-400">{fmt(sumBy(list, "requestCount"))} 次</span>
              </div>
              <div className="text-2xl font-bold text-slate-50">{fmt(sumBy(list, "totalTokens"))}</div>
              <div className="text-xs text-slate-400 mt-1">
                輸入 {fmt(sumBy(list, "promptTokens"))} ／ 輸出 {fmt(sumBy(list, "completionTokens"))}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">{p.desc}</div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-4 mb-8">
        <div className="bg-slate-800 rounded-2xl p-5 border border-slate-700">
          <div className="text-xs text-slate-400 uppercase tracking-wider mb-2">{provider ? `${provider} 累計TOKEN` : "全站累計TOKEN"}</div>
          <div className="text-2xl font-bold text-slate-50">{fmt(sumBy(filtered, "totalTokens"))}</div>
        </div>
        <div className="bg-slate-800 rounded-2xl p-5 border border-slate-700">
          <div className="text-xs text-slate-400 uppercase tracking-wider mb-2">有使用紀錄的會員數</div>
          <div className="text-2xl font-bold text-slate-50">{members.length} <span className="text-sm font-normal text-slate-400">人</span></div>
        </div>
      </div>

      {featureList.length > 0 && (
        <div className="bg-slate-800 rounded-2xl p-5 border border-slate-700 mb-8">
          <div className="text-xs text-slate-400 uppercase tracking-wider mb-3">依功能</div>
          <div className="space-y-2">
            {featureList.map((f) => (
              <div key={f.feature} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-slate-300">{FEATURE_LABEL[f.feature] ?? f.feature}<span className="text-xs text-slate-500 ml-2">{fmt(f.requestCount)} 次</span></span>
                <span className="text-slate-50 font-semibold">
                  {fmt(f.totalTokens)}
                  <span className="text-xs text-slate-400 font-normal ml-2">{featureTotal > 0 ? ((f.totalTokens / featureTotal) * 100).toFixed(1) : "0.0"}%</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-3">
        {["", ...PROVIDERS.map((p) => p.key)].map((k) => (
          <button key={k || "ALL"} type="button" onClick={() => setProvider(k)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${provider === k ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700"}`}>
            {k || "全部"}
          </button>
        ))}
      </div>

      <div className="bg-slate-800 rounded-2xl border border-slate-700 overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm">載入中...</div>
        ) : members.length === 0 ? (
          <div className="py-16 text-center text-slate-400 text-sm">{provider ? `目前還沒有 ${provider} 的使用紀錄` : "目前還沒有任何使用紀錄"}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-slate-400 uppercase tracking-wider border-b border-slate-700">
                  <th className="text-left font-semibold px-5 py-3">會員</th>
                  <th className="text-left font-semibold px-5 py-3">模型</th>
                  <th className="text-right font-semibold px-5 py-3">呼叫次數</th>
                  <th className="text-right font-semibold px-5 py-3">輸入 Tokens</th>
                  <th className="text-right font-semibold px-5 py-3">輸出 Tokens</th>
                  <th className="text-right font-semibold px-5 py-3">總計 Tokens</th>
                  <th className="text-right font-semibold px-5 py-3">最後使用時間</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700">
                {members.map((r) => (
                  <tr key={r.userId} className="hover:bg-slate-700/40 transition-colors">
                    <td className="px-5 py-3">
                      <div className="text-slate-50 font-medium">{r.name}</div>
                      <div className="text-xs text-slate-400">{r.email}</div>
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-400">{r.models.map((m) => <div key={m} className="whitespace-nowrap">{m}</div>)}</td>
                    <td className="px-5 py-3 text-right text-slate-300">{fmt(r.requestCount)}</td>
                    <td className="px-5 py-3 text-right text-slate-300">{fmt(r.promptTokens)}</td>
                    <td className="px-5 py-3 text-right text-slate-300">{fmt(r.completionTokens)}</td>
                    <td className="px-5 py-3 text-right font-semibold text-amber-400">{fmt(r.totalTokens)}</td>
                    <td className="px-5 py-3 text-right text-slate-400 text-xs">
                      {r.lastUsedAt ? new Date(r.lastUsedAt).toLocaleString("zh-TW") : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-[11px] text-slate-500 mt-3">包含智能助理、收據辨識與影片摘要的呼叫用量，依「總計 Tokens」由高到低排序。實際費用請以 OpenAI、Google 後台帳單為準</p>
    </div>
  );
}
