import { after, NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fetchFeed, latestOfDay, retryVideoJob, taipeiDay } from "@/lib/video-auto";

async function isAdmin() {
  const session = await auth();
  return session?.user.role === "ADMIN";
}

const denied = () => NextResponse.json({ error: "無權限" }, { status: 403 });
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

function parseFields(body: Record<string, unknown>) {
  return {
    name: text(body.name, 40),
    highlightTitle: text(body.highlightTitle, 80),
    includeText: text(body.includeText, 200),
    excludeText: text(body.excludeText, 200),
    runHour: Math.min(23, Math.max(0, Math.trunc(Number(body.runHour ?? 18)) || 0)),
  };
}

// 只接受 youtube.com 的頻道網址，從頻道頁找出頻道編號
async function resolveChannelId(input: string): Promise<string | null> {
  const direct = input.match(/UC[\w-]{22}/)?.[0];
  if (direct) return direct;
  const handle = input.match(/^(?:https?:\/\/(?:www\.|m\.)?youtube\.com\/)?(@[\p{L}\p{N}._-]+)/u)?.[1];
  if (!handle) return null;
  const res = await fetch(`https://www.youtube.com/${encodeURIComponent(handle)}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  return res?.ok ? (await res.text()).match(/"externalId":"(UC[\w-]{22})"/)?.[1] ?? null : null;
}

export async function GET() {
  if (!(await isAdmin())) return denied();
  const [sources, jobs] = await Promise.all([
    prisma.videoSource.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.videoAutoJob.findMany({ orderBy: { createdAt: "desc" }, take: 12, include: { source: { select: { name: true } } } }),
  ]);
  return NextResponse.json({ sources, jobs });
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin())) return denied();
  const body = await req.json().catch(() => ({}));

  // 試算規則：列出頻道最近的影片中，哪些會被選中
  if (body.action === "preview") {
    const source = await prisma.videoSource.findUnique({ where: { id: text(body.id, 40) } });
    if (!source) return NextResponse.json({ error: "找不到這個來源" }, { status: 404 });
    const { includeText, excludeText, runHour } = parseFields(body);
    const videos = await fetchFeed(source.channelId).catch(() => null);
    if (!videos) return NextResponse.json({ error: "讀不到這個頻道的影片清單，請稍後再試" }, { status: 502 });
    const days = [...new Set(videos.map((v) => taipeiDay(v.published)))].sort().reverse();
    const picked = days.flatMap((day) => {
      const video = latestOfDay(videos, { includeText, excludeText, runHour }, day);
      return video ? [{ day, title: video.title }] : [];
    });
    return NextResponse.json({ total: videos.length, picked });
  }

  if (body.action === "retry") {
    const run = await retryVideoJob(text(body.id, 40));
    if (!run) return bad("這支影片不需要重試");
    after(run);
    return NextResponse.json({ ok: true });
  }

  const fields = parseFields(body);
  if (!fields.name || !fields.highlightTitle) return bad("請填寫名稱與標題");
  const channelId = await resolveChannelId(text(body.channel, 200));
  if (!channelId) return bad("找不到這個 YouTube 頻道，請貼頻道網址，例如 https://www.youtube.com/@s178");
  if (await prisma.videoSource.findUnique({ where: { channelId } })) return bad("這個頻道已經加過了");
  // 先停用，確認過規則再由管理員啟用，避免規則沒設好就開始整理
  return NextResponse.json(await prisma.videoSource.create({ data: { ...fields, channelId, enabled: false } }), { status: 201 });
}

export async function PUT(req: NextRequest) {
  if (!(await isAdmin())) return denied();
  const body = await req.json().catch(() => ({}));
  const where = { id: text(body.id, 40) };
  if (typeof body.enabled === "boolean" && body.name === undefined) {
    await prisma.videoSource.updateMany({ where, data: { enabled: body.enabled } });
    return NextResponse.json({ ok: true });
  }
  const data = parseFields(body);
  if (!data.name || !data.highlightTitle) return bad("請填寫名稱與標題");
  await prisma.videoSource.updateMany({ where, data });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  if (!(await isAdmin())) return denied();
  const { id } = await req.json().catch(() => ({ id: "" }));
  await prisma.videoSource.deleteMany({ where: { id: text(id, 40) } });
  return NextResponse.json({ ok: true });
}
