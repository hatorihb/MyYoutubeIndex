// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { createFakeSupabase, video, category } from './fakeSupabase.js'

const holder = vi.hoisted(() => ({ client: null }))
vi.mock('../src/lib/supabase.js', () => ({
  supabase: new Proxy({}, { get: (_, key) => holder.client[key] }),
}))

const { default: App } = await import('../src/App.jsx')

const videos = [video(1, '通信業界'), video(2, '通信業界', 8), video(3, '科学'), video(4, 'その他', 10)]
const categories = [category('科学', 10), category('通信業界', 20), category('その他', 999)]

async function login() {
  fireEvent.change(await screen.findByPlaceholderText('メールアドレス'), { target: { value: 'me@example.com' } })
  fireEvent.change(screen.getByPlaceholderText('パスワード'), { target: { value: 'correct-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
}

const shownTitles = () => screen.queryAllByText(/^動画\d+$/).map((el) => el.textContent)

describe('ログインと動画の読み込み', () => {
  beforeEach(() => {
    holder.client = createFakeSupabase({ videos, categories })
  })

  // #74: 読み込みがページを開いた時点の1回だけで、ログイン後に読み直していなかった
  it('ログアウト状態で開いて画面からログインすると、動画が表示される', async () => {
    render(<App />)
    await login()
    expect(await screen.findByText('動画1')).toBeTruthy()
    expect(shownTitles()).toHaveLength(4)
    expect(screen.queryByText('動画がありません')).toBeNull()
  })

  it('ログアウトしてから再ログインしても、動画が表示される', async () => {
    render(<App />)
    await login()
    await screen.findByText('動画1')
    fireEvent.click(screen.getByText('ログアウト'))
    await login()
    expect(await screen.findByText('動画1')).toBeTruthy()
    expect(shownTitles()).toHaveLength(4)
  })

  it('最初からログイン済みで開いても、動画が表示される', async () => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    render(<App />)
    expect(await screen.findByText('動画1')).toBeTruthy()
  })
})

describe('読み込みエラーの表示', () => {
  // #73: エラーを捨てていたため、失敗が「動画がありません」に見えていた
  it('読み込みに失敗したら、理由を表示し「動画がありません」とは出さない', async () => {
    holder.client = createFakeSupabase({
      loggedIn: true,
      videosError: { message: 'permission denied for table videos', code: '42501' },
    })
    render(<App />)
    expect(await screen.findByText('動画を読み込めませんでした')).toBeTruthy()
    expect(screen.getByText('permission denied for table videos (42501)')).toBeTruthy()
    expect(screen.queryByText('動画がありません')).toBeNull()
  })

  it('本当に0件のときは「動画がありません」と表示する', async () => {
    holder.client = createFakeSupabase({ loggedIn: true, videos: [] })
    render(<App />)
    expect(await screen.findByText('動画がありません')).toBeTruthy()
    expect(screen.queryByText('動画を読み込めませんでした')).toBeNull()
  })
})

describe('カテゴリの絞り込み', () => {
  beforeEach(() => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
  })

  const dropdown = () => screen.getByRole('combobox', { name: 'カテゴリで絞り込む' })

  it('選択肢はカテゴリ管理画面の並び順で、件数が付く', async () => {
    render(<App />)
    await screen.findByText('動画1')
    const options = within(dropdown())
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(options).toEqual(['すべてのカテゴリ（4）', '科学（1）', '通信業界（2）', 'その他（1）'])
  })

  it('カテゴリを1つ選ぶと、その動画だけが表示される', async () => {
    render(<App />)
    await screen.findByText('動画1')
    fireEvent.change(dropdown(), { target: { value: '通信業界' } })
    expect(shownTitles().sort()).toEqual(['動画1', '動画2'])
    fireEvent.change(dropdown(), { target: { value: '' } })
    expect(shownTitles()).toHaveLength(4)
  })

  it('保存していたカテゴリが無くなっていたら「すべて」に戻る', async () => {
    localStorage.setItem('pref_category', JSON.stringify('削除済みのカテゴリ'))
    render(<App />)
    await screen.findByText('動画1')
    expect(dropdown().value).toBe('')
    expect(shownTitles()).toHaveLength(4)
  })
})
