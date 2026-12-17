"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

interface ChatImage {
  mimeType: string;
  data: string; // base64，不含 data: 前綴
  dataUrl: string; // 完整 data URL，用於畫面顯示
}

interface Message {
  role: "user" | "assistant";
  content: string;
  image?: ChatImage;
  model?: string | null; // 哪個模型回答的（舊訊息沒有記錄）
  notice?: string; // 例如 GPT 暫時無法使用、改由 Gemini 回答
}

interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
}

// gpt-6.3-astra → GPT 6.3、gemini-3.6-flash → Gemini 3.6
function modelLabel(model: string): string {
  const m = model.match(/^(gpt|gemini)-([\d.]+)/i);
  if (!m) return model;
  return `${m[1].toLowerCase() === "gpt" ? "GPT" : "Gemini"} ${m[2]}`;
}

const SUGGESTIONS = [
  "台股大盤未來一個月走勢預測",
  "幫我分析我目前的資產配置",
  "我這個月花費正常嗎？",
  "我的負債會不會太高？",
  "什麼是本益比？",
];

// 助理回覆用 markdown 渲染（表格、粗體、清單等），跟 Gemini 網頁版一樣的呈現方式
const markdownComponents: Components = {
  p: ({ children }) => <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-slate-900">{children}</strong>,
  ul: ({ children }) => <ul className="list-disc pl-5 mb-2 last:mb-0 space-y-0.5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5 mb-2 last:mb-0 space-y-0.5">{children}</ol>,
  li: ({ children }) => <li>{children}</li>,
  h1: ({ children }) => <h3 className="text-base font-bold text-slate-900 mt-3 mb-1.5 first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="text-base font-bold text-slate-900 mt-3 mb-1.5 first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="text-sm font-bold text-slate-900 mt-2.5 mb-1 first:mt-0">{children}</h4>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline hover:text-indigo-700">
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-slate-300 pl-3 text-slate-500 mb-2 last:mb-0">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-slate-200" />,
  code: ({ className, children }) => {
    const isBlock = /language-/.test(className || "");
    if (isBlock) return <code className={className}>{children}</code>;
    return <code className="bg-slate-200 text-slate-800 rounded px-1 py-0.5 text-[0.85em] font-mono">{children}</code>;
  },
  pre: ({ children }) => (
    <pre className="bg-slate-800 text-slate-100 rounded-lg p-3 overflow-x-auto text-xs mb-2 last:mb-0">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto mb-2 last:mb-0 -mx-1">
      <table className="min-w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-slate-200/70">{children}</thead>,
  th: ({ children }) => (
    <th className="border border-slate-300 px-2 py-1.5 text-left font-semibold text-slate-700 whitespace-nowrap">{children}</th>
  ),
  td: ({ children }) => <td className="border border-slate-300 px-2 py-1.5 align-top">{children}</td>,
};

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

interface RawMessage {
  role: string;
  content: string;
  imageMimeType?: string | null;
  imageData?: string | null;
  model?: string | null;
}

function mapRawMessages(raw: RawMessage[]): Message[] {
  return raw.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: m.content,
    model: m.model,
    image:
      m.imageMimeType && m.imageData
        ? { mimeType: m.imageMimeType, data: m.imageData, dataUrl: `data:${m.imageMimeType};base64,${m.imageData}` }
        : undefined,
  }));
}

export default function AssistantPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [pendingImage, setPendingImage] = useState<ChatImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const loadConversations = useCallback(async (): Promise<Conversation[]> => {
    const res = await fetch("/api/assistant/conversations");
    const data = await res.json();
    const list: Conversation[] = data.conversations ?? [];
    setConversations(list);
    return list;
  }, []);

  const selectConversation = useCallback(async (id: string) => {
    setSwitching(true);
    setError("");
    try {
      const res = await fetch(`/api/assistant/conversations/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "載入對話失敗");
      setActiveId(id);
      setMessages(mapRawMessages(data.conversation.messages ?? []));
    } catch (e) {
      setError(e instanceof Error ? e.message : "載入對話失敗");
    } finally {
      setSwitching(false);
    }
  }, []);

  const createConversation = useCallback(async () => {
    const res = await fetch("/api/assistant/conversations", { method: "POST" });
    const data = await res.json();
    const conv: Conversation = data.conversation;
    setConversations((prev) => [conv, ...prev]);
    setActiveId(conv.id);
    setMessages([]);
    return conv;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const list = await loadConversations();
        if (list.length > 0) {
          await selectConversation(list[0].id);
        } else {
          await createConversation();
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "初始化失敗");
      } finally {
        setInitializing(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleNewConversation = async () => {
    if (loading || switching) return;
    setError("");
    try {
      await createConversation();
    } catch (e) {
      setError(e instanceof Error ? e.message : "建立新對話失敗");
    }
  };

  const handleDeleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (loading || switching) return;
    try {
      await fetch(`/api/assistant/conversations/${id}`, { method: "DELETE" });
      const remaining = conversations.filter((c) => c.id !== id);
      setConversations(remaining);
      if (id === activeId) {
        if (remaining.length > 0) await selectConversation(remaining[0].id);
        else await createConversation();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "刪除對話失敗");
    }
  };

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameInput, setRenameInput] = useState("");

  const startRename = (c: Conversation, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(c.id);
    setRenameInput(c.title);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameInput("");
  };

  const commitRename = async (id: string) => {
    const title = renameInput.trim();
    const current = conversations.find((c) => c.id === id);
    if (!title || title === current?.title) {
      cancelRename();
      return;
    }
    try {
      const res = await fetch(`/api/assistant/conversations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        const data = await res.json();
        setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title: data.conversation.title } : c)));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "重新命名失敗");
    } finally {
      cancelRename();
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setError("只支援 PNG / JPEG / WEBP / HEIC 格式的圖片");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError("圖片大小不能超過 4MB");
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    setPendingImage({ mimeType: file.type, data: base64, dataUrl });
  };

  const send = async (text: string) => {
    const content = text.trim();
    if ((!content && !pendingImage) || loading || !activeId) return;
    const userMessage: Message = { role: "user", content, image: pendingImage ?? undefined };
    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setPendingImage(null);
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeId,
          content,
          image: userMessage.image ? { mimeType: userMessage.image.mimeType, data: userMessage.image.data } : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "回應失敗");
      setMessages((prev) => [...prev, { role: "assistant", content: data.reply, model: data.model, notice: data.notice }]);
      loadConversations().catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "回應失敗");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    send(input);
  };

  return (
    <div className="w-full max-w-7xl flex flex-col h-[85vh]">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">智能助理</h1>
        <p className="text-slate-500 text-sm mt-1">可結合你的資產/收支資料做分析，也能回答投資知識問答，AI 回覆僅供參考，不構成正式理財建議</p>
      </div>

      <div className="flex-1 flex flex-col sm:flex-row gap-4 min-h-0">
        <aside className="w-full sm:w-60 shrink-0 bg-white rounded-2xl border border-slate-100 shadow-sm flex flex-col overflow-hidden max-h-40 sm:max-h-none">
          <div className="p-3 border-b border-slate-100 shrink-0">
            <button
              type="button"
              onClick={handleNewConversation}
              disabled={loading || switching || initializing}
              className="w-full flex items-center justify-center gap-1.5 bg-indigo-600 text-white text-sm font-semibold px-3 py-2 rounded-xl hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              <span className="text-base leading-none">＋</span> 新對話
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {conversations.map((c) => (
              <div
                key={c.id}
                onClick={() => renamingId !== c.id && !switching && c.id !== activeId && selectConversation(c.id)}
                className={`group relative flex items-center gap-1 rounded-xl px-3 py-2 text-sm cursor-pointer transition-colors ${
                  c.id === activeId ? "bg-indigo-50 text-indigo-700 font-medium" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                {renamingId === c.id ? (
                  <input
                    autoFocus
                    value={renameInput}
                    onChange={(e) => setRenameInput(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={() => commitRename(c.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); commitRename(c.id); }
                      else if (e.key === "Escape") { e.preventDefault(); cancelRename(); }
                    }}
                    className="flex-1 min-w-0 bg-white border border-indigo-300 rounded-lg px-1.5 py-0.5 text-sm focus:outline-none"
                  />
                ) : (
                  <span className="flex-1 truncate">{c.title}</span>
                )}
                <button
                  type="button"
                  onClick={(e) => startRename(c, e)}
                  title="重新命名"
                  className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-indigo-600 transition-opacity w-5 h-5 flex items-center justify-center shrink-0"
                >
                  ✎
                </button>
                <button
                  type="button"
                  onClick={(e) => handleDeleteConversation(c.id, e)}
                  title="刪除對話"
                  className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-500 transition-opacity w-5 h-5 flex items-center justify-center shrink-0"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </aside>

        <div className="flex-1 min-w-0 bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {initializing || switching ? (
              <div className="h-full flex items-center justify-center text-slate-400 text-sm">載入中...</div>
            ) : messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center gap-4">
                <div className="text-4xl">🤖</div>
                <p className="text-slate-400 text-sm">你可以問我投資相關的問題，例如：</p>
                <div className="flex flex-wrap justify-center gap-2 max-w-md">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="text-xs px-3 py-1.5 rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, i) => (
                <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                      m.role === "user" ? "bg-indigo-600 text-white whitespace-pre-wrap" : "bg-slate-100 text-slate-800"
                    }`}
                  >
                    {m.image && (
                      <img
                        src={m.image.dataUrl}
                        alt="上傳的圖片"
                        className="max-w-full max-h-64 rounded-lg mb-2 object-contain"
                      />
                    )}
                    {m.role === "assistant" ? (
                      <>
                        {m.model && (
                          <div className="flex flex-wrap items-center gap-2 mb-2">
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                              m.model.startsWith("gpt") ? "bg-emerald-100 text-emerald-700" : "bg-blue-100 text-blue-700"
                            }`}>
                              {modelLabel(m.model)} 回答
                            </span>
                            {m.notice && <span className="text-[11px] text-amber-600">{m.notice}</span>}
                          </div>
                        )}
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                          {m.content}
                        </ReactMarkdown>
                      </>
                    ) : (
                      m.content
                    )}
                  </div>
                </div>
              ))
            )}
            {loading && (
              <div className="flex justify-start">
                <div className="bg-slate-100 text-slate-400 rounded-2xl px-4 py-2.5 text-sm">思考中...（股市預測會上網查資料，需要多等一下）</div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {error && <div className="px-5 py-2 text-xs text-red-500 border-t border-red-50 bg-red-50">{error}</div>}

          {pendingImage && (
            <div className="px-4 pt-3 border-t border-slate-100 shrink-0">
              <div className="relative inline-block">
                <img src={pendingImage.dataUrl} alt="預覽圖片" className="h-20 rounded-lg border border-slate-200 object-cover" />
                <button
                  type="button"
                  onClick={() => setPendingImage(null)}
                  title="移除圖片"
                  className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-slate-700 text-white text-xs leading-5 text-center hover:bg-slate-900"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className={`flex items-center gap-2 p-4 shrink-0 ${pendingImage ? "" : "border-t border-slate-100"}`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading || initializing || switching}
              title="上傳圖片"
              className="shrink-0 w-10 h-10 flex items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-colors disabled:opacity-50"
            >
              📷
            </button>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="輸入投資相關問題..."
              className="flex-1 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:border-indigo-400 transition-colors"
              disabled={loading || initializing || switching}
            />
            <button
              type="submit"
              disabled={loading || initializing || switching || (!input.trim() && !pendingImage)}
              className="bg-indigo-600 text-white px-4 py-2.5 rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              送出
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
