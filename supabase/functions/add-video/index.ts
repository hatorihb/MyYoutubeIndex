const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// DB (public.categories) から取得するのが正。ここは取得に失敗したときの
// フォールバックで、少なくとも分類が完全に停止しないようにするためのもの。
const FALLBACK_CATEGORIES = [
  'AI｜社会・未来', 'AI｜働き方・変革', 'AI｜ツール・実践', 'AI｜モデル・動向',
  'AI｜ニュース（TBS）', 'AI｜ニュース（いけとも）', 'AI｜1人起業', 'フィジカルAI',
  'Claude｜全般', 'Claude｜アプリ開発', 'Claude｜デザイン',
  '科学',
  '育成｜組織・マネジメント', '育成｜個人成長',
  'キャリア・自己啓発', 'リーダーシップ・マネジメント', '業務プロセス変革',
  '教養・リベラルアーツ', '芸術', '人生観・メンタル',
  '時事ネタ', '投資', '金融', '災害', '英会話', '宇宙', 'その他',
]

// Tolerate common notation drift (half/full width bars and parens, stray spaces)
const normalizeCategory = (s: string) =>
  s.trim()
    .replace(/[|｜]/g, '｜')
    .replace(/[(（]/g, '（')
    .replace(/[)）]/g, '）')
    .replace(/\s+/g, '')

const buildLookup = (names: string[]) =>
  new Map(names.map(c => [normalizeCategory(c), c]))

// Never trust the model's raw output: anything off-list becomes その他 so that
// phantom categories cannot leak into the DB and pollute future few-shot examples.
const resolveWith = (lookup: Map<string, string>, raw: unknown): string =>
  (typeof raw === 'string' ? lookup.get(normalizeCategory(raw)) : undefined) ?? 'その他'

// DB (public.category_rules) が正。ここは取得に失敗したときのフォールバック。
// 「ルールを全部消した」状態とは区別し、消した場合はこの節ごと省く。
const FALLBACK_RULES = `- AI｜社会・未来 / AI｜働き方・変革 / 業務プロセス変革:
  社会・経済全体の話なら「AI｜社会・未来」、働き手や職種への影響なら「AI｜働き方・変革」、
  具体的な業務フローの改善・DX事例なら「業務プロセス変革」。
- AI｜ツール・実践 / AI｜モデル・動向:
  「使い方・やってみた」なら「AI｜ツール・実践」、モデルの性能・リリース・業界動向なら「AI｜モデル・動向」。
- Claude系 / AI系:
  Claudeが主題なら必ずClaude系を優先。その中でコード・アプリ制作なら「Claude｜アプリ開発」、
  UI/UX・デザイン生成なら「Claude｜デザイン」、それ以外は「Claude｜全般」。
  Claudeが他ツールと並ぶ一例に過ぎない場合はAI系を選ぶ。
- 育成｜組織・マネジメント / リーダーシップ・マネジメント:
  部下・チームを「育てる」話なら「育成｜組織・マネジメント」、
  意思決定・経営・組織運営そのものなら「リーダーシップ・マネジメント」。
- 育成｜個人成長 / キャリア・自己啓発 / 人生観・メンタル:
  スキル・能力の伸ばし方なら「育成｜個人成長」、転職・キャリア設計・習慣形成なら「キャリア・自己啓発」、
  生き方・価値観・メンタルの話なら「人生観・メンタル」。
- 科学 / フィジカルAI / 宇宙:
  ロボット・自動運転などAIの物理応用なら「フィジカルAI」、宇宙・天文が主題なら「宇宙」、
  それ以外の科学・技術・プログラミングは「科学」。
- 投資 / 金融 / 時事ネタ:
  視聴者自身の資産運用の判断材料（銘柄・買い方・ポートフォリオ・新NISA等）なら「投資」、
  金利・為替・インフレ・金融政策・銀行や証券などの業界構造の解説なら「金融」、
  経済ニュースの速報・出来事の紹介にとどまるなら「時事ネタ」。
  迷ったら「自分のお金をどう動かすか」の話は「投資」、「世の中のお金の仕組み」の話は「金融」。
- 教養・リベラルアーツ / 人生観・メンタル:
  歴史・哲学・古典など知識の獲得が主眼なら「教養・リベラルアーツ」、
  読者自身の生き方への示唆が主眼なら「人生観・メンタル」。
- 芸術 / 教養・リベラルアーツ / Claude｜デザイン:
  絵画・音楽・映画・文学などの作品、作家、表現技法、鑑賞・制作が主題なら「芸術」、
  美術史・芸術理論を歴史や思想の文脈で学ぶ内容なら「教養・リベラルアーツ」、
  ClaudeでUI/UXやグラフィックを作る話なら「Claude｜デザイン」。
  迷ったら「作品や表現そのもの」の話は「芸術」、「知識体系としての学び」は「教養・リベラルアーツ」。`

type CategoryRow = { name: string; definition: string }

// 取得できなければ null を返し、理由をログに残す。呼び出し側がフォールバックの
// 要否を決める。以前はここで黙って FALLBACK_CATEGORIES に切り替えていたため、
// service_role に権限が無いことに気づけず、画面で追加したカテゴリが
// 保存時に「その他」へ書き換えられていた。
async function fetchCategories(url: string, key: string): Promise<CategoryRow[] | null> {
  try {
    const res = await fetch(
      `${url}/rest/v1/categories?select=name,definition&order=sort_order`,
      { headers: { 'Authorization': `Bearer ${key}`, 'apikey': key } }
    )
    const rows = await res.json()
    if (Array.isArray(rows) && rows.length > 0) return rows
    console.error('categories を取得できませんでした', res.status, JSON.stringify(rows))
  } catch (err) {
    console.error('categories の取得で例外', err)
  }
  return null
}

// 取得できなければ null を返す。空配列（=ルールを意図的に0件にした状態）と区別するため。
async function fetchRules(url: string, key: string): Promise<string | null> {
  try {
    const res = await fetch(
      `${url}/rest/v1/category_rules?select=title,body&order=sort_order`,
      { headers: { 'Authorization': `Bearer ${key}`, 'apikey': key } }
    )
    const rows = await res.json()
    if (!Array.isArray(rows)) {
      console.error('category_rules を取得できませんでした', res.status, JSON.stringify(rows))
      return null
    }
    if (rows.length === 0) return ''
    return rows.map((r: { title: string; body: string }) => `- ${r.title}:\n  ${r.body}`).join('\n')
  } catch (err) {
    console.error('category_rules の取得で例外', err)
    return null
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { url, preview, previewData } = await req.json()

    const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

    // Step 2: previewData provided → skip analysis, just save
    if (previewData) {
      // ユーザーが選んだカテゴリ。一覧が取れれば表記ゆれを正規化し、一覧に無い
      // ものは「その他」に寄せる。取れなければ書き換えずにそのまま渡す
      // （videos.category の外部キーが存在しないカテゴリを弾くので安全）。
      const cats = await fetchCategories(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
      const category = cats
        ? resolveWith(buildLookup(cats.map(c => c.name)), previewData.category)
        : previewData.category
      const dbRes = await fetch(`${SUPABASE_URL}/rest/v1/videos`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          'apikey': SUPABASE_SERVICE_ROLE_KEY,
          'Prefer': 'return=representation,resolution=merge-duplicates',
        },
        body: JSON.stringify({ ...previewData, category }),
      })
      const saved = await dbRes.json()
      // 失敗時に PostgREST のエラー本文を「保存できた動画」として返さない
      if (!dbRes.ok) {
        console.error('videos への保存に失敗', dbRes.status, JSON.stringify(saved))
        return new Response(JSON.stringify({ error: `保存に失敗しました: ${saved?.message ?? dbRes.status}` }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify(Array.isArray(saved) ? saved[0] : saved), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Step 1: analyze (with or without preview flag)
    const youtubeId = extractYoutubeId(url)

    // Duplicate check before expensive API calls
    const dupRes = await fetch(
      `${SUPABASE_URL}/rest/v1/videos?youtube_id=eq.${youtubeId}&select=id&limit=1`,
      { headers: { 'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'apikey': SUPABASE_SERVICE_ROLE_KEY } }
    )
    const dupData = await dupRes.json()
    if (Array.isArray(dupData) && dupData.length > 0) {
      return new Response(JSON.stringify({ error: 'この動画はすでに登録されています' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const YOUTUBE_API_KEY = Deno.env.get('YOUTUBE_API_KEY')!
    const GROQ_API_KEY = Deno.env.get('GROQ_API_KEY')!

    const ytRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?id=${youtubeId}&part=snippet,contentDetails&key=${YOUTUBE_API_KEY}`
    )
    const ytData = await ytRes.json()

    // キーの失効や利用上限も items が空で返るため、「動画が見つからない」と区別する
    if (!ytRes.ok || ytData.error) {
      const reason = ytData.error?.message ?? `HTTP ${ytRes.status}`
      console.error('YouTube API エラー', ytRes.status, JSON.stringify(ytData.error ?? ytData))
      return new Response(JSON.stringify({ error: `YouTube API エラー: ${reason}` }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (!ytData.items?.length) {
      return new Response(JSON.stringify({ error: '動画が見つかりませんでした' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const snippet = ytData.items[0].snippet
    const dbHeaders = { 'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'apikey': SUPABASE_SERVICE_ROLE_KEY }

    // カテゴリ定義はDBが正。アプリ側で追加・変更した内容がそのまま分類に反映される。
    // 分析は止めたくないので、取得できなければ従来の一覧で続行する（理由はログ済み）
    const categoryRows = await fetchCategories(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
      ?? FALLBACK_CATEGORIES.map(name => ({ name, definition: '' }))
    const lookup = buildLookup(categoryRows.map(c => c.name))
    const resolveCategory = (raw: unknown) => resolveWith(lookup, raw)
    const categoryDefinitions = categoryRows
      .map(c => `- ${c.name}: ${c.definition || '（説明未設定）'}`)
      .join('\n')

    const rulesText = await fetchRules(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) ?? FALLBACK_RULES
    const rulesBlock = rulesText.trim()
      ? `\n\n## 迷いやすい組み合わせの判断ルール\n${rulesText}`
      : ''

    // Few-shot examples across categories + this channel's own history, fetched together
    const [examplesRes, channelRes] = await Promise.all([
      fetch(
        `${SUPABASE_URL}/rest/v1/videos?select=title,channel,category&category=not.is.null&order=rating.desc.nullslast&limit=300`,
        { headers: dbHeaders }
      ),
      fetch(
        `${SUPABASE_URL}/rest/v1/videos?select=title,category&channel=eq.${encodeURIComponent(snippet.channelTitle)}&category=not.is.null&order=created_at.desc&limit=50`,
        { headers: dbHeaders }
      ),
    ])

    const examplesData: { title: string; channel: string; category: string }[] = await examplesRes.json()
    const channelData: { title: string; category: string }[] = await channelRes.json()

    // Pick up to 3 highest-rated examples per category. Rows whose category is not
    // on the list are dropped so that pre-existing bad data cannot teach the model.
    const categoryCount = new Map<string, number>()
    const examples = (Array.isArray(examplesData) ? examplesData : []).filter(v => {
      if (!lookup.has(normalizeCategory(v.category ?? ''))) return false
      const count = categoryCount.get(v.category) ?? 0
      if (count >= 3) return false
      categoryCount.set(v.category, count + 1)
      return true
    })

    const examplesBlock = examples.length > 0
      ? `\n\n## 分類済み動画の実例（参考にしてください）:\n${examples.map(v => `- 「${v.title}」（${v.channel}）→ ${v.category}`).join('\n')}`
      : ''

    // Channel prior: some categories (news channels in particular) are decided by
    // the channel alone, so past videos from the same channel are the strongest signal.
    const channelHistory = (Array.isArray(channelData) ? channelData : [])
      .filter(v => lookup.has(normalizeCategory(v.category)))
    const channelTally = new Map<string, number>()
    for (const v of channelHistory) {
      const cat = resolveCategory(v.category)
      channelTally.set(cat, (channelTally.get(cat) ?? 0) + 1)
    }
    const [dominantCategory, dominantCount] = [...channelTally.entries()]
      .sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
    const channelIsConsistent =
      dominantCategory !== null && channelHistory.length >= 3 && dominantCount / channelHistory.length >= 0.8
    // Unanimous history is treated as a hard rule; 80-99% only nudges the prompt,
    // because such a channel demonstrably posts across more than one category.
    const channelIsUnanimous =
      dominantCategory !== null && channelHistory.length >= 3 && dominantCount === channelHistory.length

    const channelBlock = channelHistory.length > 0
      ? `\n\n## このチャンネル（${snippet.channelTitle}）の過去動画の分類:\n${
          channelHistory.slice(0, 8).map(v => `- 「${v.title}」→ ${resolveCategory(v.category)}`).join('\n')
        }${
          channelIsConsistent
            ? `\n\n→ このチャンネルは過去${channelHistory.length}本中${dominantCount}本が「${dominantCategory}」です。明確に内容が異なる場合を除き「${dominantCategory}」を選んでください。`
            : ''
        }`
      : ''

    const tagsLine = snippet.tags?.length
      ? `\nタグ: ${snippet.tags.slice(0, 20).join(', ')}`
      : ''

    const groqPrompt = `あなたはYouTube動画の分類専門家です。以下の動画を分析し、最も適切なカテゴリを選んでください。

## 分類対象の動画
タイトル: ${snippet.title}
チャンネル: ${snippet.channelTitle}${tagsLine}
説明: ${snippet.description?.substring(0, 1000) || ''}${channelBlock}${examplesBlock}

## カテゴリ定義
${categoryDefinitions}${rulesBlock}

## 制約
- category は上記のカテゴリ名リストから**一字一句そのまま**選ぶこと。新しい名前を作らない。
- どれにも当てはまらない場合のみ「その他」を選ぶこと。

以下のJSON形式のみで回答してください（説明不要）：
{"category":"カテゴリ名","summary":"100文字程度の日本語要約"}`

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [{ role: 'user', content: groqPrompt }],
        temperature: 0.1,
      }),
    })
    const groqData = await groqRes.json()
    // 分析は止めず「その他」・要約なしで続行するが、モデル廃止やキー失効に気づけるよう記録する
    if (!groqRes.ok || groqData.error) {
      console.error('Groq API エラー', groqRes.status, JSON.stringify(groqData.error ?? groqData))
    }
    const rawText: string = groqData.choices?.[0]?.message?.content?.trim() ?? ''
    const jsonMatch = rawText.match(/\{[\s\S]*\}/)
    let parsed: { category?: unknown; summary?: unknown } = {}
    try {
      if (jsonMatch) parsed = JSON.parse(jsonMatch[0])
    } catch {
      // Fall through with an empty result; category resolution below handles it.
    }

    let category = resolveCategory(parsed.category)

    // Channel override: a channel whose entire history sits in one category
    // (news channels above all) is decided by the channel, not by the model.
    if (channelIsUnanimous && category !== dominantCategory) {
      category = dominantCategory!
    } else if (category === 'その他' && dominantCategory) {
      category = dominantCategory
    }

    const analyzed = {
      youtube_id: youtubeId,
      title: snippet.title,
      channel: snippet.channelTitle,
      thumbnail_url: snippet.thumbnails?.high?.url || snippet.thumbnails?.default?.url,
      description: snippet.description,
      published_at: snippet.publishedAt,
      tags: snippet.tags || [],
      category,
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    }

    // preview: true → return without saving
    if (preview) {
      return new Response(JSON.stringify(analyzed), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Normal: analyze and save in one step (fallback)
    const dbRes = await fetch(`${SUPABASE_URL}/rest/v1/videos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'apikey': SUPABASE_SERVICE_ROLE_KEY,
        'Prefer': 'return=representation,resolution=merge-duplicates',
      },
      body: JSON.stringify(analyzed),
    })
    const saved = await dbRes.json()
    return new Response(JSON.stringify(Array.isArray(saved) ? saved[0] : saved), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})

const YOUTUBE_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com)$/
const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/

// 正規表現で URL 全体から ID を拾う方式では、ライブ配信の共有 URL
// （youtube.com/live/ID）に対応できず、逆に YouTube 以外のサイトでも
// ?v= があれば通ってしまっていた。ドメインとパスを見て判定する。
function extractYoutubeId(url: string): string {
  const raw = url.trim()
  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    throw new Error('YouTubeのURLが正しくありません')
  }
  const host = parsed.hostname.toLowerCase()

  let id: string | null = null
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    id = parsed.pathname.split('/')[1] ?? null
  } else if (YOUTUBE_HOST.test(host)) {
    id = parsed.searchParams.get('v')
    if (!id) {
      const m = parsed.pathname.match(/^\/(shorts|live|embed|v|e)\/([^/]+)/)
      if (m) id = m[2]
    }
  }

  if (id && VIDEO_ID.test(id)) return id
  throw new Error('YouTubeのURLが正しくありません')
}
