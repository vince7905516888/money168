// 後台代會員操作時，把會員編號帶在網址上（伺服器端見 acting-user.ts）
export const withUser = (url: string, userId?: string) =>
  userId ? `${url}${url.includes("?") ? "&" : "?"}userId=${encodeURIComponent(userId)}` : url;
