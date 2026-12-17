import { prisma } from "@/lib/prisma";

// 與 /api/assistant/chat 共用同一個正式版本，Google 下架舊版時要一併來這裡改。
const GEMINI_MODEL = "gemini-3.6-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

type Part = { text: string } | { fileData: { fileUri: string } };
export type GeminiResult = { ok: true; text: string } | { ok: false; error: string };

// 請 Gemini 產生一段文字並記錄用量；影片摘要與分析師總整理共用
export async function generateWithGemini(opts: { system: string; parts: Part[]; userId: string; feature: string; schema?: object }): Promise<GeminiResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ok: false, error: "尚未設定 GEMINI_API_KEY" };
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: "user", parts: opts.parts }],
    // 有指定格式時回傳 JSON
    ...(opts.schema ? { generationConfig: { responseMimeType: "application/json", responseSchema: opts.schema, temperature: 0 } } : {}),
  });

  // Gemini 在模型忙碌時會回 503「currently experiencing high demand」，屬於暫時性狀況，
  // 影片摘要（fileData 讀取 YouTube 影片）比純文字請求更吃資源，忙碌時比一般對話更容易碰到，
  // 所以重試次數與總等待時間都拉長一點，提高在忙碌高峰期間仍能成功的機會。
  let res: Response;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let data: any;
  const delaysMs = [2000, 4000, 8000, 15000, 20000];
  const maxAttempts = delaysMs.length + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    res = await fetch(`${GEMINI_URL}?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    data = await res.json();

    const isOverloaded = res.status === 503 || /overload|high demand/i.test(data?.error?.message ?? "");
    if (res.ok || !isOverloaded || attempt === maxAttempts) break;
    await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt - 1]));
  }

  if (!res!.ok) {
    console.error("Gemini error:", data);
    const message: string = data?.error?.message || "AI 服務目前無法回應";
    const friendly = /prepayment|billing|credit/i.test(message)
      ? "Gemini API 帳號額度不足，請到 Google AI Studio 設定計費後再試"
      : /overload|high demand/i.test(message)
      ? "Gemini 模型目前處於高峰忙碌狀態，已自動重試多次仍失敗（這是 Google 那邊的暫時性問題，不是本站故障），建議過幾分鐘後再試一次"
      : message;
    return { ok: false, error: friendly };
  }

  const usage = data?.usageMetadata;
  if (usage) {
    await prisma.tokenUsageLog
      .create({
        data: {
          userId: opts.userId,
          feature: opts.feature,
          model: GEMINI_MODEL,
          promptTokens: usage.promptTokenCount ?? 0,
          completionTokens: usage.candidatesTokenCount ?? 0,
          totalTokens: usage.totalTokenCount ?? 0,
        },
      })
      .catch((e) => console.error("token usage log failed:", e));
  }
  const parts: { text?: string }[] = data?.candidates?.[0]?.content?.parts ?? [];
  return { ok: true, text: parts.map((p) => p.text ?? "").join("") };
}
