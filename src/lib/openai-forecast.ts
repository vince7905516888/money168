// 智能助理的股市預測：呼叫 OpenAI Responses API。金鑰只從環境變數讀取，不可寫進程式碼。
export const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-6.3-astra";
const OPENAI_URL = "https://api.openai.com/v1/responses";
const TIMEOUT_MS = 150_000; // 推理＋上網查資料可能要一分鐘以上
const MAX_OUTPUT_TOKENS = 8000;

export const OPENAI_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]); // 不支援 HEIC

export interface ForecastMessage {
  role: "user" | "assistant";
  content: string;
  image?: { mimeType: string; data: string };
}

export type ForecastResult =
  | { ok: true; reply: string; model: string; promptTokens: number; completionTokens: number; totalTokens: number }
  | { ok: false; reason: string };

interface OpenAIResponse {
  model?: string;
  status?: string;
  error?: { message?: string; code?: string | null; type?: string } | null;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
}

function friendlyReason(status: number, error: OpenAIResponse["error"]): string {
  const code = `${error?.code ?? ""} ${error?.type ?? ""}`;
  if (/insufficient_quota|credit|billing/i.test(code)) return "OpenAI 帳號額度不足";
  if (status === 401) return "OpenAI 金鑰無效";
  if (status === 403 || status === 404) return "OpenAI 帳號無法使用這個模型";
  if (status === 429) return "GPT 使用次數已達上限";
  return "GPT 服務暫時無法回應";
}

export async function askForecast(apiKey: string, instructions: string, messages: ForecastMessage[]): Promise<ForecastResult> {
  const input = messages.map((m) => ({
    role: m.role,
    content: [
      { type: m.role === "assistant" ? "output_text" : "input_text", text: m.content || "（請看圖片）" },
      ...(m.role === "user" && m.image
        ? [{ type: "input_image", detail: "auto", image_url: `data:${m.image.mimeType};base64,${m.image.data}` }]
        : []),
    ],
  }));

  const call = async (withSearch: boolean) => {
    const res = await fetch(OPENAI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        instructions,
        input,
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false, // 不在 OpenAI 端保存這次對話
        ...(withSearch ? { tools: [{ type: "web_search" }] } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, ok: res.ok, data: (await res.json()) as OpenAIResponse };
  };

  try {
    let r = await call(true);
    // 400 可能是這個模型不支援上網搜尋：拿掉搜尋再試一次，仍有系統附上的真實行情可用
    if (r.status === 400) {
      console.error("OpenAI rejected request with web_search:", r.data.error);
      r = await call(false);
    }
    if (!r.ok) {
      console.error("OpenAI API error:", r.status, r.data.error);
      return { ok: false, reason: friendlyReason(r.status, r.data.error) };
    }
    const reply = (r.data.output ?? [])
      .filter((o) => o.type === "message")
      .flatMap((o) => o.content ?? [])
      .map((c) => c.text ?? "")
      .join("")
      .trim();
    if (!reply) {
      console.error("OpenAI returned no text:", r.data.status);
      return { ok: false, reason: "GPT 沒有回應內容" };
    }
    const usage = r.data.usage;
    return {
      ok: true,
      reply,
      model: r.data.model || OPENAI_MODEL,
      promptTokens: usage?.input_tokens ?? 0,
      completionTokens: usage?.output_tokens ?? 0,
      totalTokens: usage?.total_tokens ?? 0,
    };
  } catch (e) {
    console.error("OpenAI fetch failed:", e);
    return { ok: false, reason: e instanceof Error && e.name === "TimeoutError" ? "GPT 回應逾時" : "連線 GPT 失敗" };
  }
}
