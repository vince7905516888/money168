import { prisma } from "@/lib/prisma";
import { summarizeVideo } from "@/lib/video-summary";
import { broadcastHighlight, formatHighlight } from "@/lib/highlight-broadcast";

// 每日影片重點自動整理：每個來源頻道在各自設定的時間（台灣時間）讀取 YouTube 更新清單，
// 取當天最新的一支影片請 Gemini 整理，新增到「每日影片重點」，並同步到 Telegram。
const TICK_MS = 60 * 1000;
const RETRY_INTERVAL_MS = 15 * 60 * 1000; // 時間到了還沒上傳或沒成功的（Gemini 忙線、網站剛好重啟），當天午夜前每 15 分鐘再檢查
const MAX_ATTEMPTS = 5; // 影片剛上架時 Gemini 可能還讀不到，隔一輪再試
const STALE_MS = 30 * 60 * 1000; // 處理到一半網站重新部署時，超過這個時間就當作中斷、重新處理

export interface FeedVideo {
  videoId: string;
  title: string;
  published: Date;
  isShort: boolean;
}

const decode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function parseFeed(xml: string): FeedVideo[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const videoId = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1];
    const published = new Date(entry.match(/<published>(.*?)<\/published>/)?.[1] ?? "");
    if (!videoId || !title || Number.isNaN(published.getTime())) return [];
    return [{ videoId, title: decode(title), published, isShort: entry.includes("/shorts/") }];
  });
}

export async function fetchFeed(channelId: string): Promise<FeedVideo[]> {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`YouTube 更新清單讀取失敗（HTTP ${res.status}）`);
  return parseFeed(await res.text());
}

const words = (s: string) => s.split(/[,，]/).map((w) => w.trim()).filter(Boolean);

export function matchesSource(video: FeedVideo, source: { includeText: string; excludeText: string }): boolean {
  return !video.isShort && words(source.includeText).every((w) => video.title.includes(w)) && !words(source.excludeText).some((w) => video.title.includes(w));
}

export const taipeiDay = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" });
export const runTime = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+08:00`).getTime();

// 當天抓取時間前發布、符合規則的影片中最新的一支；那之前沒有的話，取之後最早上傳的一支。
// 固定以抓取時間為準，補做時才會選到同一支
export function latestOfDay(videos: FeedVideo[], source: { includeText: string; excludeText: string; runHour: number }, day: string): FeedVideo | undefined {
  const matched = videos
    .filter((v) => taipeiDay(v.published) === day && matchesSource(v, source))
    .sort((a, b) => a.published.getTime() - b.published.getTime());
  return matched.filter((v) => v.published.getTime() <= runTime(day, source.runHour)).at(-1) ?? matched[0];
}

type Source = { id: string; highlightTitle: string };
type VideoRef = { videoId: string };

// 搶到這支影片的處理權才回傳 true；同一支影片不會被兩個執行中的網站同時處理
async function claim(source: Source, video: FeedVideo, day: string): Promise<boolean> {
  const jobs = await prisma.videoAutoJob.findMany({ where: { OR: [{ videoId: video.videoId }, { sourceId: source.id, day }] } });
  const own = jobs.find((j) => j.videoId === video.videoId);
  // 同一天已經整理過（或正在整理、還會重試）另一支，就不再整理第二支
  if (jobs.some((j) => j !== own && (j.status !== "FAILED" || j.attempts < MAX_ATTEMPTS))) return false;
  if (!own) {
    const { count } = await prisma.videoAutoJob.createMany({
      data: [{ videoId: video.videoId, sourceId: source.id, videoTitle: video.title, day }],
      skipDuplicates: true,
    });
    return count === 1;
  }
  const stale = own.status === "RUNNING" && Date.now() - own.updatedAt.getTime() > STALE_MS;
  if ((own.status !== "FAILED" && !stale) || own.attempts >= MAX_ATTEMPTS) return false;
  const { count } = await prisma.videoAutoJob.updateMany({
    where: { id: own.id, status: own.status, attempts: own.attempts },
    data: { status: "RUNNING", attempts: own.attempts + 1, error: null },
  });
  return count === 1;
}

async function processVideo(source: Source, video: VideoRef, day: string, userId: string): Promise<void> {
  const finish = (data: { status: string; error?: string | null }) => prisma.videoAutoJob.updateMany({ where: { videoId: video.videoId }, data });
  try {
    // 已經手動新增過這支就不重複新增
    const existing = await prisma.videoHighlight.findFirst({ where: { url: { contains: video.videoId } } });
    if (existing) return void (await finish({ status: "DONE", error: "已經手動新增過，略過" }));

    // 已經整理過但還沒放上股市要點的摘要直接拿來用，不再花一次用量
    const url = `https://www.youtube.com/watch?v=${video.videoId}`;
    let summary = (await prisma.analystVideoSummary.findFirst({ where: { url: { contains: video.videoId } }, orderBy: { createdAt: "desc" } }))?.summary;
    if (!summary) {
      const result = await summarizeVideo(url, userId);
      if (!result.ok) return void (await finish({ status: "FAILED", error: result.error.slice(0, 300) }));
      summary = result.saved.summary;
    }

    const item = await prisma.videoHighlight.create({ data: { date: new Date(day), title: source.highlightTitle, content: summary.trim(), url } });
    await finish({ status: "DONE", error: null });
    await broadcastHighlight(formatHighlight(item)).catch((e) => console.error("[video-auto] Telegram 同步失敗:", e));
  } catch (e) {
    console.error("[video-auto] 處理失敗:", e);
    await finish({ status: "FAILED", error: "處理時發生錯誤" }).catch(() => {});
  }
}

// 用量記在最高權限管理員名下，跟後台手動整理一致
export const billingAdmin = () => prisma.user.findFirst({ where: { role: "ADMIN", isSuperAdmin: true }, select: { id: true } });

// 後台按「重試」：直接重做那一支，不受每天執行時間與次數上限限制
export async function retryVideoJob(id: string): Promise<(() => Promise<void>) | null> {
  const job = await prisma.videoAutoJob.findUnique({ where: { id }, include: { source: true } });
  const admin = await billingAdmin();
  if (!job || !admin) return null;
  const { count } = await prisma.videoAutoJob.updateMany({ where: { id, status: "FAILED" }, data: { status: "RUNNING", attempts: { increment: 1 }, error: null } });
  return count === 1 ? () => processVideo(job.source, job, job.day, admin.id) : null;
}

let running = false;

const lastChecked = new Map<string, number>(); // 每個來源上次檢查的時間

// 每分鐘執行一次：處理抓取時間已到的來源。網站剛好在那時重啟也會補上，已整理過的不會重做
export async function tick(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    const day = taipeiDay(now);
    const sources = (await prisma.videoSource.findMany({ where: { enabled: true } })).filter((s) => {
      const start = runTime(day, s.runHour);
      const last = lastChecked.get(s.id) ?? 0;
      return now.getTime() >= start && (last < start || now.getTime() - last >= RETRY_INTERVAL_MS);
    });
    if (sources.length === 0) return;
    const admin = await billingAdmin();
    if (!admin) return;

    for (const source of sources) {
      lastChecked.set(source.id, now.getTime());
      try {
        const video = latestOfDay(await fetchFeed(source.channelId), source, day);
        if (video && (await claim(source, video, day))) await processVideo(source, video, day, admin.id);
      } catch (e) {
        console.error(`[video-auto] ${source.name} 檢查失敗:`, e);
      }
    }
  } catch (e) {
    console.error("[video-auto] 執行失敗:", e);
  } finally {
    running = false;
  }
}

export function startVideoAuto() {
  tick();
  setInterval(() => tick(), TICK_MS);
}
