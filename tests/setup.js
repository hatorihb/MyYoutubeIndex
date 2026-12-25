import { afterEach } from 'vitest'

// jsdom を使うテストだけで有効にする（Edge Function のテストは node 環境で動く）
if (typeof window !== 'undefined') {
  const { cleanup } = await import('@testing-library/react')
  afterEach(() => {
    cleanup()
    localStorage.clear()
  })

  // jsdom に無い。ScrollRow が矢印の表示判定に使う
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}
