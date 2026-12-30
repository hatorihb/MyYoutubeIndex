// iPhone のショートカットなどから渡された動画の URL を取り出す。
//
// #add=<URL> を主な入口にする。フラグメントはそのまま渡ってくるので、ショートカット側で
// URL エンコードせずに連結するだけで済む。?add=<エンコード済みURL> も受け付ける。
// 共有シートからは「タイトル https://youtu.be/...」のように文章ごと渡ることがあるため、
// 中の最初の URL を拾う。
export function readSharedUrl(location) {
  let raw = location.hash.startsWith('#add=')
    ? location.hash.slice('#add='.length)
    : new URLSearchParams(location.search).get('add')
  if (!raw) return null

  // エンコードされていない URL に % が含まれていると失敗するので、その場合は元の文字列を使う
  try {
    raw = decodeURIComponent(raw)
  } catch {
    raw = String(raw)
  }

  const match = raw.match(/https?:\/\/\S+/)
  return match ? match[0] : null
}
