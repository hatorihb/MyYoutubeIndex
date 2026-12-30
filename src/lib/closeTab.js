// ブラウザは、ほかのページに移動していない開いたばかりのタブ（履歴が1件）だけ、
// ページから閉じることを許す。ショートカットから開いたタブは該当するが、許されなかった
// 場合は何も起きないので、少し待ってもページが残っていれば onBlocked を呼ぶ。
export function closeTab(onBlocked, waitMs = 500) {
  window.close()
  setTimeout(onBlocked, waitMs)
}
