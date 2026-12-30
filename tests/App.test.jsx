// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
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

describe('iPhone のショートカットから URL を受け取って登録する', () => {
  const shared = 'https://youtu.be/dQw4w9WgXcQ?si=abc'

  beforeEach(() => {
    window.history.replaceState(null, '', `/MyYoutubeIndex/#add=${shared}`)
  })
  afterEach(() => {
    window.history.replaceState(null, '', '/MyYoutubeIndex/')
  })

  const stubPreview = () =>
    holder.client.functions.invoke.mockResolvedValue({
      data: { title: 'ショートカットの動画', channel: 'チャンネル', category: 'その他', thumbnail_url: null },
      error: null,
    })

  it('ログイン済みなら、登録画面を開いて AI 分析まで自動で進める', async () => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    stubPreview()
    render(<App />)
    expect(await screen.findByText('ショートカットの動画')).toBeTruthy()
    expect(holder.client.functions.invoke).toHaveBeenCalledTimes(1)
    expect(holder.client.functions.invoke).toHaveBeenCalledWith('add-video', { body: { url: shared, preview: true } })
  })

  it('受け取った URL はアドレスバーから消し、再読み込みで開き直さない', async () => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    stubPreview()
    render(<App />)
    await screen.findByText('ショートカットの動画')
    expect(window.location.hash).toBe('')
  })

  it('未ログインなら、ログインしてから登録画面を開く', async () => {
    holder.client = createFakeSupabase({ videos, categories })
    stubPreview()
    render(<App />)
    expect(holder.client.functions.invoke).not.toHaveBeenCalled()
    await login()
    expect(await screen.findByText('ショートカットの動画')).toBeTruthy()
  })

  it('URL を受け取っていなければ、登録画面は開かない', async () => {
    window.history.replaceState(null, '', '/MyYoutubeIndex/')
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    render(<App />)
    await screen.findByText('動画1')
    expect(screen.queryByText('AI分析する')).toBeNull()
    expect(holder.client.functions.invoke).not.toHaveBeenCalled()
  })
})

describe('ウィジェットから #paste で開く', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/MyYoutubeIndex/#paste')
  })
  afterEach(() => {
    window.history.replaceState(null, '', '/MyYoutubeIndex/')
  })

  it('ログイン済みなら、登録画面をすぐ開く（分析はボタンを押すまで始めない）', async () => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    render(<App />)
    expect(await screen.findByRole('button', { name: 'AI分析する' })).toBeTruthy()
    expect(holder.client.functions.invoke).not.toHaveBeenCalled()
    expect(window.location.hash).toBe('')
  })

  it('未ログインなら、ログインしてから登録画面を開く', async () => {
    holder.client = createFakeSupabase({ videos, categories })
    render(<App />)
    await login()
    expect(await screen.findByRole('button', { name: 'AI分析する' })).toBeTruthy()
  })
  it('タブを閉じるボタンが出る', async () => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    render(<App />)
    expect(await screen.findByRole('button', { name: 'タブを閉じる' })).toBeTruthy()
  })
})

describe('ふだんの「＋」ボタンから開く', () => {
  it('タブを閉じるボタンは出さない', async () => {
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    render(<App />)
    await screen.findByText('動画1')
    fireEvent.click(screen.getByRole('button', { name: '動画を追加' }))
    expect(await screen.findByRole('button', { name: 'AI分析する' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'タブを閉じる' })).toBeNull()
  })
})

describe('ウィジェットから登録したら、タブを自動で閉じる', () => {
  const shared = 'https://youtu.be/dQw4w9WgXcQ'
  const preview = { title: '登録する動画', channel: 'チャンネル', category: 'その他', thumbnail_url: null }

  afterEach(() => {
    window.history.replaceState(null, '', '/MyYoutubeIndex/')
    vi.restoreAllMocks()
  })

  // 1回目（preview）は分析結果、2回目（previewData）は保存した動画を返す
  const stubAddVideo = () =>
    holder.client.functions.invoke.mockImplementation(async (_, { body }) =>
      body.preview ? { data: preview, error: null } : { data: { id: 'new', rating: 7 }, error: null },
    )

  async function registerFrom(entryHash) {
    window.history.replaceState(null, '', `/MyYoutubeIndex/${entryHash}`)
    holder.client = createFakeSupabase({ videos, categories, loggedIn: true })
    stubAddVideo()
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    render(<App />)
    if (!entryHash) {
      await screen.findByText('動画1')
      fireEvent.click(screen.getByRole('button', { name: '動画を追加' }))
      fireEvent.change(await screen.findByPlaceholderText('https://www.youtube.com/watch?v=...'), {
        target: { value: shared },
      })
      fireEvent.click(screen.getByRole('button', { name: 'AI分析する' }))
    }
    fireEvent.click(await screen.findByRole('button', { name: '追加する' }))
    await waitFor(() =>
      expect(holder.client.functions.invoke).toHaveBeenCalledWith(
        'add-video',
        expect.objectContaining({
          body: expect.objectContaining({ previewData: expect.any(Object) }),
        }),
      ),
    )
    return close
  }

  it('#add= で開いて登録すると、登録後にタブを閉じる', async () => {
    const close = await registerFrom(`#add=${shared}`)
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  })

  it('閉じられなかったら、登録できたことと閉じ方を案内する', async () => {
    await registerFrom(`#add=${shared}`)
    expect(
      await screen.findByText(
        '登録しました。このタブは自動で閉じられませんでした。ブラウザのタブ一覧から閉じてください',
        {},
        { timeout: 2000 },
      ),
    ).toBeTruthy()
  })

  it('ふだんの「＋」から登録したときは、タブを閉じない', async () => {
    const close = await registerFrom('')
    await new Promise((r) => setTimeout(r, 700))
    expect(close).not.toHaveBeenCalled()
    expect(screen.queryByText(/このタブは自動で閉じられませんでした/)).toBeNull()
  })
})
