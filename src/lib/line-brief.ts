// LINE 推送依則數計費、手機上長文難讀，只推重點中的重點：最多 3 點，不附網站連結（網站有閱讀權限）。
// 輸入是 formatHighlight 產生的 markdown（第一行標題，內容以【段落】分段）。

const MAX_POINT = 60; // 每一點最多幾個字
const MAX_POINTS = 3; // 最多幾點

const clean = (s: string) =>
  s.replace(/\*\*/g, "").replace(/\s*\[[\d:：\s,，、\-–~～]+\]/g, "").replace(/^\s*([*\-•・]|\d+\.)\s*/, "").trim();
const cut = (s: string) => ([...s].length > MAX_POINT ? `${[...s].slice(0, MAX_POINT - 1).join("")}…` : s);

function sections(body: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  let current = "";
  for (const line of body.split("\n")) {
    const head = line.match(/^【([^】]+)】(.*)$/);
    if (head) {
      current = head[1];
      map.set(current, head[2].trim() ? [head[2].trim()] : []);
    } else if (current && line.trim() && !/^-{3,}$/.test(line.trim())) {
      map.get(current)!.push(line);
    }
  }
  return map;
}

// 總整理的股票段落：「・股票」下面接「　分析師：原話」，合併成一行
function stockLines(lines: string[] = [], withQuotes: boolean): string[] {
  const out: { name: string; quotes: string[] }[] = [];
  for (const line of lines) {
    if (line.startsWith("・")) out.push({ name: clean(line.slice(1)), quotes: [] });
    else if (out.length > 0) out.at(-1)!.quotes.push(clean(line).replace(/^［[^］]+］/, ""));
  }
  if (out.length === 0 || (out.length === 1 && out[0].name === "無")) return [];
  return withQuotes ? out.map((s) => cut(`・${s.name} ${s.quotes.join("；")}`)) : [`・${out.map((s) => s.name.replace(/（\w+）$/, "")).join("、")}`];
}

// 每一點只留「小標：第一句」，沒有小標的留第一句
function firstClause(line: string): string {
  const colon = line.search(/[：:]/);
  const [label, text] = colon > 0 && colon <= 25 ? [line.slice(0, colon + 1), line.slice(colon + 1)] : ["", line];
  const first = text.trim().split(/(?<=[。；!！?？])|，(?=[^，]{12,})/)[0].replace(/[，。；]$/, "");
  return cut(label + first);
}
const points = (lines: string[] = [], n: number) =>
  lines.map(clean).filter((l) => l && l !== "無" && !/^以上(為|由)/.test(l) && !/^https?:\/\//.test(l)).slice(0, n).map((l) => `・${firstClause(l)}`);

export function toLineBrief(markdown: string): string {
  const [title, ...rest] = markdown.replace(/\r\n/g, "\n").split("\n");
  const body = rest.join("\n");
  const s = sections(body);
  const block = (heading: string, lines: string[]) => (lines.length > 0 ? `【${heading}】\n${lines.join("\n")}` : "");
  let parts: string[];

  if (s.has("推薦布局的股票")) {
    // 總整理：一句話總結＋推薦布局；當天沒有推薦布局就列多位看好的股票
    const picks = stockLines(s.get("推薦布局的股票"), true).slice(0, MAX_POINTS);
    parts = [
      clean(s.get("一句話總結")?.join(" ") ?? ""),
      picks.length > 0 ? block("推薦布局", picks) : block("多位看好", stockLines(s.get("兩位以上都看好的股票"), false)),
    ];
  } else if (s.has("重點摘要")) {
    parts = [block("重點", points(s.get("重點摘要"), MAX_POINTS))];
  } else {
    return markdown; // 跑馬燈公告等短內容照原文
  }
  return [clean(title), ...parts, "僅供參考，不構成投資建議"].filter(Boolean).join("\n\n");
}
