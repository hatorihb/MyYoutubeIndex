// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { createFakeSupabase } from './fakeSupabase.js'

const holder = vi.hoisted(() => ({ client: null }))
vi.mock('../src/lib/supabase.js', () => ({
  supabase: new Proxy({}, { get: (_, key) => holder.client[key] }),
}))

const { default: AddVideoModal } = await import('../src/components/AddVideoModal.jsx')

// supabase-js は 2xx 以外の応答で、本文を error.context（Response）に入れ、
// message を汎用の文言にする。この形を再現する。
const httpError = (status, body) =>
  Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    name: 'FunctionsHttpError',
    context: new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  })

async function analyze() {
  render(<AddVideoModal onClose={() => {}} onAdded={() => {}} categories={['その他']} />)
  fireEvent.change(screen.getByPlaceholderText('https://www.youtube.com/watch?v=...'), {
    target: { value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'AI分析する' }))
}

// #75: 汎用の "Edge Function returned a non-2xx status code" しか表示していなかった
describe('動画追加の失敗理由', () => {
  beforeEach(() => {
    holder.client = createFakeSupabase({ loggedIn: true })
  })

  it.each([
    [502, 'YouTube API エラー: API key expired. Please renew the API key.'],
    [404, '動画が見つかりませんでした'],
    [500, 'YouTubeのURLが正しくありません'],
  ])('%i のとき、Edge Function が返した理由を表示する', async (status, reason) => {
    holder.client.functions.invoke.mockResolvedValue({ data: null, error: httpError(status, { error: reason }) })
    await analyze()
    expect(await screen.findByText(reason)).toBeTruthy()
  })

  it('本文が JSON でなければ、汎用のメッセージを表示する', async () => {
    holder.client.functions.invoke.mockResolvedValue({ data: null, error: httpError(500, 'Internal Server Error') })
    await analyze()
    expect(await screen.findByText('Edge Function returned a non-2xx status code')).toBeTruthy()
  })

  it('200 で error が返ったとき（重複登録）も、理由を表示する', async () => {
    holder.client.functions.invoke.mockResolvedValue({
      data: { error: 'この動画はすでに登録されています' },
      error: null,
    })
    await analyze()
    expect(await screen.findByText('この動画はすでに登録されています')).toBeTruthy()
  })
})

describe('コピーした URL で登録', () => {
  const preview = { title: 'コピーした動画', channel: 'チャンネル', category: 'その他', thumbnail_url: null }

  beforeEach(() => {
    holder.client = createFakeSupabase({ loggedIn: true })
    holder.client.functions.invoke.mockResolvedValue({ data: preview, error: null })
  })
  afterEach(() => {
    delete navigator.clipboard
  })

  const withClipboard = (readText) =>
    Object.defineProperty(navigator, 'clipboard', { value: { readText }, configurable: true })
  const open = () => render(<AddVideoModal onClose={() => {}} onAdded={() => {}} categories={['その他']} />)
  const pasteButton = () => screen.getByRole('button', { name: 'コピーした URL で登録' })

  it('押すとコピーした内容から URL を取り出し、AI 分析まで進める', async () => {
    withClipboard(vi.fn().mockResolvedValue('見て！ https://www.youtube.com/live/dQw4w9WgXcQ?si=abc'))
    open()
    fireEvent.click(pasteButton())
    expect(await screen.findByText('コピーした動画')).toBeTruthy()
    expect(holder.client.functions.invoke).toHaveBeenCalledWith('add-video', {
      body: { url: 'https://www.youtube.com/live/dQw4w9WgXcQ?si=abc', preview: true },
    })
  })

  it('コピーした内容に URL が無ければ、分析せずに案内を出す', async () => {
    withClipboard(vi.fn().mockResolvedValue('こんにちは'))
    open()
    fireEvent.click(pasteButton())
    expect(await screen.findByText(/コピーした内容に URL が見つかりませんでした/)).toBeTruthy()
    expect(holder.client.functions.invoke).not.toHaveBeenCalled()
  })

  it('読み取りを拒否されたら、理由を出して手入力を促す', async () => {
    withClipboard(vi.fn().mockRejectedValue(new Error('NotAllowedError')))
    open()
    fireEvent.click(pasteButton())
    expect(await screen.findByText(/コピーした内容を読み取れませんでした（NotAllowedError）/)).toBeTruthy()
    expect(holder.client.functions.invoke).not.toHaveBeenCalled()
  })

  it('「AI分析する」より上に置く', () => {
    withClipboard(vi.fn())
    open()
    const analyze = screen.getByRole('button', { name: 'AI分析する' })
    expect(pasteButton().compareDocumentPosition(analyze) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('クリップボードを読めないブラウザでは、ボタンを出さない', () => {
    open()
    expect(screen.queryByRole('button', { name: 'コピーした URL で登録' })).toBeNull()
  })
})

describe('タブを閉じるボタン', () => {
  beforeEach(() => {
    holder.client = createFakeSupabase({ loggedIn: true })
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const open = (props) =>
    render(<AddVideoModal onClose={() => {}} onAdded={() => {}} categories={['その他']} {...props} />)
  const closeButton = () => screen.queryByRole('button', { name: 'タブを閉じる' })

  async function register(props) {
    holder.client.functions.invoke.mockImplementation(async (_, { body }) =>
      body.preview
        ? { data: { title: '登録する動画', channel: 'ch', category: 'その他' }, error: null }
        : { data: { id: 'new', rating: 7 }, error: null },
    )
    open({ initialUrl: 'https://youtu.be/dQw4w9WgXcQ', ...props })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '追加する' }))
      await vi.advanceTimersByTimeAsync(0)
    })
  }

  it('ショートカットから開いても、登録画面には出さない', () => {
    open({ fromShortcut: true })
    expect(closeButton()).toBeNull()
  })

  it('登録が終わっても自動では閉じず、ボタンを押すと閉じる', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    await register({ fromShortcut: true })
    expect(screen.getByText('登録しました')).toBeTruthy()
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(closeButton())
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('ブラウザが閉じるのを許さなかったら、案内を出す', async () => {
    vi.spyOn(window, 'close').mockImplementation(() => {})
    await register({ fromShortcut: true })
    fireEvent.click(closeButton())
    act(() => vi.advanceTimersByTime(600))
    expect(screen.getByText('このタブは閉じられませんでした。ブラウザのタブ一覧から閉じてください')).toBeTruthy()
  })

  it('ふだんの「＋」から登録したときは、完了画面もボタンも出さない', async () => {
    await register()
    expect(screen.queryByText('登録しました')).toBeNull()
    expect(closeButton()).toBeNull()
  })
})
