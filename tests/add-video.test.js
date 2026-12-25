// Edge Function（supabase/functions/add-video）を、実際の Deno.serve ハンドラで検証する。
// Deno の実行環境と外部 API（YouTube・Groq・Supabase REST）は差し替える。
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'

let handler
beforeAll(async () => {
  vi.stubGlobal('Deno', {
    serve: (h) => {
      handler = h
    },
    env: {
      get: (key) =>
        ({
          SUPABASE_URL: 'http://db.test',
          SUPABASE_SERVICE_ROLE_KEY: 'service-key',
          YOUTUBE_API_KEY: 'yt-key',
          GROQ_API_KEY: 'groq-key',
        })[key],
    },
  })
  await import('../supabase/functions/add-video/index.ts')
})

let errorLogs
beforeEach(() => {
  errorLogs = []
  vi.spyOn(console, 'error').mockImplementation((...args) => errorLogs.push(args.join(' ')))
})

const json = (status, body) => ({ ok: status < 300, status, json: async () => body })

async function call(body) {
  const res = await handler(new Request('http://fn.test', { method: 'POST', body: JSON.stringify(body) }))
  return { status: res.status, body: await res.json() }
}

const ID = 'dQw4w9WgXcQ'

describe('YouTube の URL から動画IDを取り出す', () => {
  // 重複チェックの問い合わせに渡った ID を見て判定する。重複扱いで止めて、外部 API は呼ばない
  async function idFor(url) {
    let captured = null
    vi.stubGlobal('fetch', async (req) => {
      const m = String(req).match(/youtube_id=eq\.([^&]+)/)
      if (m) {
        captured = m[1]
        return json(200, [{ id: 'existing' }])
      }
      throw new Error(`想定外の通信: ${req}`)
    })
    const { status, body } = await call({ url, preview: true })
    return { captured, status, body }
  }

  // #76: ライブ配信の共有 URL（/live/）が弾かれていた
  it.each([
    ['通常の視聴ページ', `https://www.youtube.com/watch?v=${ID}`],
    ['スマホ版', `https://m.youtube.com/watch?v=${ID}&feature=share`],
    ['共有ボタンの短縮URL', `https://youtu.be/${ID}?si=AbCdEf123`],
    ['再生位置つき', `https://www.youtube.com/watch?v=${ID}&t=120s`],
    ['ショート', `https://www.youtube.com/shorts/${ID}?feature=share`],
    ['ライブ配信・アーカイブ', `https://www.youtube.com/live/${ID}?si=AbCdEf123`],
    ['ライブ（スマホ版）', `https://m.youtube.com/live/${ID}?feature=share`],
    ['埋め込み', `https://www.youtube.com/embed/${ID}`],
    ['プライバシー強化の埋め込み', `https://www.youtube-nocookie.com/embed/${ID}`],
    ['YouTube Music', `https://music.youtube.com/watch?v=${ID}&si=xyz`],
    ['旧形式 /v/', `https://www.youtube.com/v/${ID}`],
    ['プレイリスト内の動画', `https://www.youtube.com/watch?v=${ID}&list=PLabc&index=3`],
    ['前後の空白', `  https://youtu.be/${ID}  `],
    ['https:// なし', `youtube.com/watch?v=${ID}`],
  ])('%s', async (_, url) => {
    expect((await idFor(url)).captured).toBe(ID)
  })

  it.each([
    ['チャンネルページ', 'https://www.youtube.com/@somechannel'],
    ['プレイリストだけ', 'https://www.youtube.com/playlist?list=PLabc'],
    ['YouTube 以外のサイト', `https://example.com/watch?v=${ID}`],
    ['IDが短い', 'https://youtu.be/abc'],
  ])('%s はエラーにする', async (_, url) => {
    const { captured, status, body } = await idFor(url)
    expect(captured).toBeNull()
    expect(status).toBe(500)
    expect(body.error).toBe('YouTubeのURLが正しくありません')
  })
})

describe('AI分析の外部 API エラー', () => {
  const okYouTube = json(200, {
    items: [{ snippet: { title: 't', channelTitle: 'c', description: '', thumbnails: {} } }],
  })
  const okGroq = json(200, { choices: [{ message: { content: '{"category":"その他","summary":"要約"}' } }] })

  function stubApis({ youtube = okYouTube, groq = okGroq } = {}) {
    vi.stubGlobal('fetch', async (req) => {
      const url = String(req)
      if (url.includes('googleapis.com')) return youtube
      if (url.includes('api.groq.com')) return groq
      if (url.includes('/rest/v1/categories')) return json(200, [{ name: 'その他', definition: '' }])
      if (url.includes('/rest/v1/')) return json(200, [])
      throw new Error(`想定外の通信: ${url}`)
    })
  }
  const analyze = () => call({ url: `https://youtu.be/${ID}`, preview: true })

  // #75: キー失効や利用上限も「動画が見つかりませんでした」と報告していた
  it('YouTube API の利用上限は、YouTube API エラーとして 502 で返す', async () => {
    stubApis({ youtube: json(403, { error: { message: 'You have exceeded your quota.' } }) })
    const { status, body } = await analyze()
    expect(status).toBe(502)
    expect(body.error).toBe('YouTube API エラー: You have exceeded your quota.')
    expect(errorLogs.some((l) => l.includes('YouTube API エラー'))).toBe(true)
  })

  it('存在しない動画は 404 で返す', async () => {
    stubApis({ youtube: json(200, { items: [] }) })
    const { status, body } = await analyze()
    expect(status).toBe(404)
    expect(body.error).toBe('動画が見つかりませんでした')
  })

  it('Groq が失敗しても分析は続け、理由をログに残す', async () => {
    stubApis({ groq: json(404, { error: { message: 'The model has been decommissioned' } }) })
    const { status } = await analyze()
    expect(status).toBe(200)
    expect(errorLogs.some((l) => l.includes('Groq API エラー') && l.includes('decommissioned'))).toBe(true)
  })

  it('正常時はAIの分類と要約を返す', async () => {
    stubApis()
    const { status, body } = await analyze()
    expect(status).toBe(200)
    expect(body).toMatchObject({ youtube_id: ID, category: 'その他', summary: '要約' })
  })
})

describe('保存時のカテゴリ', () => {
  const dbCategories = [
    { name: '通信業界', definition: '' },
    { name: 'その他', definition: '' },
  ]

  function stubSave({ categories = json(200, dbCategories), insertOk = true } = {}) {
    const inserted = []
    vi.stubGlobal('fetch', async (req, init = {}) => {
      const url = String(req)
      if (url.includes('/rest/v1/categories')) return categories
      if (url.includes('/rest/v1/videos') && init.method === 'POST') {
        inserted.push(JSON.parse(init.body).category)
        return insertOk
          ? json(201, [{ id: 'new' }])
          : json(409, { message: 'violates foreign key constraint "videos_category_fkey"' })
      }
      throw new Error(`想定外の通信: ${url}`)
    })
    return inserted
  }
  const save = (category) => call({ previewData: { youtube_id: ID, title: 't', category } })

  // #59: service_role がカテゴリを読めず、画面で追加したカテゴリが「その他」にされていた
  it('画面で追加したカテゴリは、そのまま保存する', async () => {
    const inserted = stubSave()
    await save('通信業界')
    expect(inserted).toEqual(['通信業界'])
  })

  it('カテゴリ一覧が読めなくても、選んだカテゴリを「その他」に書き換えない', async () => {
    const inserted = stubSave({ categories: json(401, { message: 'permission denied for table categories' }) })
    await save('通信業界')
    expect(inserted).toEqual(['通信業界'])
    expect(errorLogs.some((l) => l.includes('permission denied'))).toBe(true)
  })

  it('表記ゆれは正規化し、一覧に無いカテゴリは「その他」にする', async () => {
    const inserted = stubSave()
    await save('通信業界 ')
    await save('存在しないカテゴリ')
    expect(inserted).toEqual(['通信業界', 'その他'])
  })

  it('DB が保存を拒否したら、成功扱いにせず 500 と理由を返す', async () => {
    stubSave({ insertOk: false })
    const { status, body } = await save('通信業界')
    expect(status).toBe(500)
    expect(body.error).toContain('保存に失敗しました')
  })
})
