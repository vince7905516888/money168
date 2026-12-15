"use client";

import type { ChangeEvent, InputHTMLAttributes } from "react";

// 全站數字輸入框：取代原生 number 輸入框（type="number"）。
// 原生 number 欄位在注音等中文輸入法開啟時，Chrome 常常只吃進第一個字；改用文字框
// （inputMode="decimal" 手機一樣跳數字鍵盤），並在交給 onChange 之前把值整理乾淨：
// 全形數字／小數點／負號轉半形、濾掉數字以外的字元、只留一個小數點。
// min 未設定或小於 0 時才允許開頭的負號（例如調帳、損益可以是負數）。
// 呼叫端的 onChange 照舊讀 e.target.value，不需要任何修改。
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

export function cleanNumber(raw: string, allowNegative: boolean) {
  const half = raw
    .replace(/[０-９．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[−–]/g, "-");
  const negative = allowNegative && half.trimStart().startsWith("-");
  let body = half.replace(/[^0-9.]/g, "");
  const dot = body.indexOf(".");
  if (dot !== -1) body = body.slice(0, dot + 1) + body.slice(dot + 1).replace(/\./g, "");
  return (negative ? "-" : "") + body;
}

export default function NumberInput({ onChange, min, inputMode, ...rest }: Props) {
  const allowNegative = min === undefined || min === "" || Number(min) < 0;

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const cleaned = cleanNumber(e.target.value, allowNegative);
    if (cleaned !== e.target.value) e.target.value = cleaned;
    onChange?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={inputMode ?? "decimal"}
      autoComplete={rest.autoComplete ?? "off"}
      onChange={handleChange}
    />
  );
}
