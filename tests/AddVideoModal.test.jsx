// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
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
