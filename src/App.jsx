import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from './lib/supabase'
import VideoCard from './components/VideoCard'
import AddVideoModal from './components/AddVideoModal'
import VideoDetailModal from './components/VideoDetailModal'
import ScrollRow from './components/ScrollRow'
import CategoryManagerModal from './components/CategoryManagerModal'
import { readSharedUrl, isPasteEntry } from './lib/sharedUrl'
import { closeTab } from './lib/closeTab'

const loadPref = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : JSON.parse(raw)
  } catch {
    return fallback
  }
}

export default function App() {
  const [session, setSession] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState('')
  const [videos, setVideos] = useState([])
  const [searchResults, setSearchResults] = useState([])
  const [selectedVideo, setSelectedVideo] = useState(null)
  const [showAddModal, setShowAddModal] = useState(false)
  const [sharedUrl, setSharedUrl] = useState(() => readSharedUrl(window.location))
  const [pasteRequested, setPasteRequested] = useState(() => isPasteEntry(window.location))
  const [notice, setNotice] = useState('')
  const [showCategoryManager, setShowCategoryManager] = useState(false)
  const [categoryRows, setCategoryRows] = useState([])
  const [ruleRows, setRuleRows] = useState([])
  const [categoryError, setCategoryError] = useState('')
  const [loading, setLoading] = useState(true)
  const [videoError, setVideoError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [isSearchMode, setIsSearchMode] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState(() => {
    const saved = loadPref('pref_category', null)
    if (typeof saved === 'string') return saved
    // 複数選択だった頃の設定が残っていれば先頭を引き継ぐ
    const legacy = loadPref('pref_categories', [])
    return Array.isArray(legacy) && typeof legacy[0] === 'string' ? legacy[0] : ''
  })
  const [dateSort, setDateSort] = useState(() => loadPref('pref_dateSort', 'desc'))
  const [ratingSort, setRatingSort] = useState(() => loadPref('pref_ratingSort', 'desc'))
  const [selectedRatings, setSelectedRatings] = useState(() => new Set(loadPref('pref_ratings', [8, 9, 10])))

  useEffect(() => {
    try {
      localStorage.setItem('pref_category', JSON.stringify(selectedCategory))
      localStorage.setItem('pref_dateSort', JSON.stringify(dateSort))
      localStorage.setItem('pref_ratingSort', JSON.stringify(ratingSort))
      localStorage.setItem('pref_ratings', JSON.stringify([...selectedRatings]))
    } catch { /* storage unavailable */ }
  }, [selectedCategory, dateSort, ratingSort, selectedRatings])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setAuthLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
    })
    return () => subscription.unsubscribe()
  }, [])

  const handleLogin = async (e) => {
    e.preventDefault()
    setLoginError('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setLoginError('メールアドレスまたはパスワードが違います')
  }

  const loadVideos = useCallback(async () => {
    setLoading(true)
    // 失敗を「動画がありません」と区別できるよう、理由を保持して画面に出す
    const { data, error } = await supabase
      .from('videos')
      .select('*')
      .order('created_at', { ascending: false })
    setVideos(data || [])
    setVideoError(error ? `${error.message}${error.code ? ` (${error.code})` : ''}` : '')
    setLoading(false)
  }, [])

  const loadCategories = useCallback(async () => {
    // 取得できない理由（テーブル未作成・権限・RLS）が分かるようエラーを保持する
    const { data, error: catErr } = await supabase
      .from('categories')
      .select('name, sort_order, color_key, definition')
      .order('sort_order')
      .order('name')

    const { data: rules, error: ruleErr } = await supabase
      .from('category_rules')
      .select('id, sort_order, title, body')
      .order('sort_order')
      .order('id')

    setCategoryRows(data || [])
    setRuleRows(rules || [])
    const err = catErr || ruleErr
    setCategoryError(err ? `${err.message}${err.code ? ` (${err.code})` : ''}` : '')
  }, [])

  // ログイン状態に合わせて読み込む。未ログインの問い合わせは RLS により空で返るため、
  // ページを開いた時点で1回だけ読むと、その後ログインしても0本のままになっていた。
  // セッション全体ではなくユーザーIDに依存させ、トークン更新のたびに読み直さないようにする。
  const userId = session?.user?.id
  useEffect(() => {
    if (!userId) {
      setVideos([])
      setCategoryRows([])
      setRuleRows([])
      return
    }
    loadVideos()
    loadCategories()
  }, [userId, loadVideos, loadCategories])

  // 並び順はDBの sort_order に従う
  const categoryNames = useMemo(() => categoryRows.map(c => c.name), [categoryRows])
  const colorKeys = useMemo(
    () => Object.fromEntries(categoryRows.map(c => [c.name, c.color_key])),
    [categoryRows]
  )

  // フィルターのチップは、実際に動画が登録されているカテゴリのみ表示する
  const categories = useMemo(() => {
    const present = new Set(videos.map(v => v.category).filter(Boolean))
    const known = categoryNames.filter(n => present.has(n))
    const unknown = [...present].filter(n => !colorKeys[n]).sort()
    return [...known, ...unknown]
  }, [videos, categoryNames, colorKeys])

  const categoryCounts = useMemo(() => {
    const counts = {}
    for (const v of videos) if (v.category) counts[v.category] = (counts[v.category] ?? 0) + 1
    return counts
  }, [videos])

  // 保存していたカテゴリが削除・改名されていたら「すべて」に戻す
  // （読み込み前の空の状態では判定しない）
  useEffect(() => {
    if (selectedCategory && categories.length > 0 && !categories.includes(selectedCategory)) {
      setSelectedCategory('')
    }
  }, [categories, selectedCategory])

  const { displayedVideos, hiddenByRating } = useMemo(() => {
    let base = isSearchMode ? searchResults : videos
    if (selectedCategory) base = base.filter(v => v.category === selectedCategory)
    const filtered = base.filter(v => selectedRatings.has(v.rating ?? 0))
    const sorted = [...filtered].sort((a, b) => {
      const dA = new Date(a.created_at), dB = new Date(b.created_at)
      const dateDiff = dateSort ? (dateSort === 'desc' ? dB - dA : dA - dB) : 0
      const rDiff = ratingSort ? (ratingSort === 'desc' ? (b.rating ?? 0) - (a.rating ?? 0) : (a.rating ?? 0) - (b.rating ?? 0)) : 0
      return rDiff !== 0 ? rDiff : dateDiff
    })
    return { displayedVideos: sorted, hiddenByRating: base.length - filtered.length }
  }, [isSearchMode, searchResults, selectedCategory, videos, dateSort, ratingSort, selectedRatings])

  const handleSearch = async (e) => {
    e.preventDefault()
    if (!searchQuery.trim()) {
      setIsSearchMode(false)
      return
    }
    setSearching(true)
    setIsSearchMode(true)
    const { data } = await supabase.functions.invoke('search-videos', {
      body: { query: searchQuery },
    })
    setSearchResults(Array.isArray(data) ? data : [])
    setSearching(false)
  }

  const handleClearSearch = () => {
    setSearchQuery('')
    setIsSearchMode(false)
    setSearchResults([])
  }

  // 再読み込みで登録画面が開き直さないよう、受け取った URL をアドレスバーから消す
  useEffect(() => {
    if (readSharedUrl(window.location) || isPasteEntry(window.location)) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])

  // 未ログインで受け取った場合は、ログインしてから登録画面を開く
  useEffect(() => {
    if (userId && (sharedUrl || pasteRequested)) setShowAddModal(true)
  }, [userId, sharedUrl, pasteRequested])

  const closeAddModal = () => {
    setShowAddModal(false)
    setSharedUrl(null)
    setPasteRequested(false)
  }

  const handleVideoAdded = (video) => {
    // closeAddModal で入口の情報が消える前に判定する
    const fromShortcut = Boolean(sharedUrl) || pasteRequested
    loadVideos()
    closeAddModal()
    // ウィジェットからの登録は、終わったらブラウザのタブごと閉じて元の画面に戻す
    if (fromShortcut) {
      closeTab(() =>
        setNotice('登録しました。このタブは自動で閉じられませんでした。ブラウザのタブ一覧から閉じてください'),
      )
    }
    // Make sure the newly added video is not hidden by the rating filter
    const rating = video?.rating ?? 0
    setSelectedRatings(prev => prev.has(rating) ? prev : new Set([...prev, rating]))
  }

  if (authLoading) return (
    <div className="flex justify-center py-16">
      <div className="w-8 h-8 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
    </div>
  )

  if (!session) return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <form onSubmit={handleLogin} className="bg-white p-8 rounded-2xl shadow-sm w-80 flex flex-col gap-4">
        <div className="flex items-center gap-2 justify-center mb-2">
          <div className="w-8 h-8 bg-red-500 rounded-lg flex items-center justify-center">
            <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
              <path d="M19.615 3.184c-3.604-.246-11.631-.245-15.23 0-3.897.266-4.356 2.62-4.385 8.816.029 6.185.484 8.549 4.385 8.816 3.6.245 11.626.246 15.23 0 3.897-.266 4.356-2.62 4.385-8.816-.029-6.185-.484-8.549-4.385-8.816zm-10.615 12.816v-8l8 3.993-8 4.007z"/>
            </svg>
          </div>
          <h1 className="text-lg font-bold text-gray-900">MyYoutubeIndex</h1>
        </div>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="メールアドレス" className="px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-red-400" required />
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="パスワード" className="px-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-red-400" required />
        {loginError && <p className="text-red-500 text-sm text-center">{loginError}</p>}
        <button type="submit" className="px-4 py-2 bg-red-500 text-white rounded-lg font-medium hover:bg-red-600">ログイン</button>
      </form>
    </div>
  )

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow-sm sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-3">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-8 h-8 bg-red-500 rounded-lg flex items-center justify-center flex-shrink-0">
              <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
                <path d="M19.615 3.184c-3.604-.246-11.631-.245-15.23 0-3.897.266-4.356 2.62-4.385 8.816.029 6.185.484 8.549 4.385 8.816 3.6.245 11.626.246 15.23 0 3.897-.266 4.356-2.62 4.385-8.816-.029-6.185-.484-8.549-4.385-8.816zm-10.615 12.816v-8l8 3.993-8 4.007z"/>
              </svg>
            </div>
            <h1 className="text-lg font-bold text-gray-900">MyYoutubeIndex</h1>
            <span className="ml-auto text-xs text-gray-400">
              {displayedVideos.length === videos.length ? `${videos.length}本` : `${displayedVideos.length} / ${videos.length}本`}
            </span>
            <button
              onClick={() => setShowCategoryManager(true)}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              カテゴリ
            </button>
            <button
              onClick={() => supabase.auth.signOut()}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              ログアウト
            </button>
          </div>

          <form onSubmit={handleSearch} className="flex gap-2 mb-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="キーワードで検索"
                className="w-full pl-9 pr-8 py-2 bg-gray-100 rounded-full focus:outline-none focus:ring-2 focus:ring-red-400"
                style={{fontSize: '16px'}}
              />
              <svg className="absolute left-3 top-2.5 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              {isSearchMode && (
                <button type="button" onClick={handleClearSearch} className="absolute right-3 top-2.5 text-gray-400">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2 bg-red-500 text-white rounded-full text-sm font-medium disabled:opacity-50 flex-shrink-0"
            >
              {searching ? '...' : '検索'}
            </button>
          </form>

          <div className="mb-1.5">
              <ScrollRow gap="gap-1.5">
                <button
                  onClick={() => setDateSort(d => d === 'desc' ? 'asc' : d === 'asc' ? null : 'desc')}
                  className={`flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    dateSort ? 'bg-gray-700 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                  }`}
                >
                  <svg className={`w-3 h-3 transition-transform ${dateSort === 'asc' ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h13M3 8h9M3 12h5m8 0l4-4m0 0l4 4m-4-4v12"/>
                  </svg>
                  {dateSort === 'asc' ? '古い順' : '新しい順'}
                </button>
                <button
                  onClick={() => setRatingSort(d => d === 'desc' ? 'asc' : d === 'asc' ? null : 'desc')}
                  className={`flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    ratingSort ? 'bg-gray-700 text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                  }`}
                >
                  <svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>
                  </svg>
                  {ratingSort === 'asc' ? '低い順' : '高い順'}
                </button>
                <div className="w-px bg-gray-200 mx-1 self-stretch" />
                <button
                  onClick={() => setSelectedRatings(prev =>
                    prev.size === 10 ? new Set() : new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
                  )}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    selectedRatings.size === 10 ? 'bg-amber-400 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  すべて
                </button>
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(r => (
                  <button
                    key={r}
                    onClick={() => setSelectedRatings(prev => {
                      const next = new Set(prev)
                      next.has(r) ? next.delete(r) : next.add(r)
                      return next
                    })}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                      selectedRatings.has(r) ? 'bg-amber-400 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    ★{r}
                  </button>
                ))}
              </ScrollRow>
          </div>

          {categories.length > 0 && (
            <select
              value={selectedCategory}
              onChange={e => setSelectedCategory(e.target.value)}
              aria-label="カテゴリで絞り込む"
              className={`w-full px-3 py-2 rounded-full border text-gray-700 focus:outline-none focus:ring-2 focus:ring-red-400 ${
                selectedCategory ? 'border-red-400 bg-red-50' : 'border-gray-200 bg-gray-100'
              }`}
              style={{ fontSize: '16px' }}
            >
              <option value="">すべてのカテゴリ（{videos.length}）</option>
              {categories.map(cat => (
                <option key={cat} value={cat}>{cat}（{categoryCounts[cat] ?? 0}）</option>
              ))}
            </select>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-4 pb-24">
        {notice && (
          <div className="flex items-start gap-2 bg-green-50 border border-green-200 rounded-xl p-3 mb-3">
            <p className="text-sm text-green-800 flex-1">{notice}</p>
            <button onClick={() => setNotice('')} className="text-green-700 text-sm" aria-label="お知らせを閉じる">
              ✕
            </button>
          </div>
        )}
        {isSearchMode && !searching && (
          <p className="text-sm text-gray-500 mb-3">「{searchQuery}」— {displayedVideos.length}件</p>
        )}
        {!isSearchMode && selectedCategory && (
          <p className="text-sm text-gray-500 mb-3">{selectedCategory} — {displayedVideos.length}件</p>
        )}
        {!searching && hiddenByRating > 0 && (
          <p className="text-xs text-gray-400 mb-3">★フィルターで{hiddenByRating}本が非表示になっています</p>
        )}

        {searching ? (
          <div className="flex flex-col items-center justify-center py-16 text-gray-400 gap-3">
            <div className="w-8 h-8 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm">検索中...</p>
          </div>
        ) : loading ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-4 border-red-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : videoError ? (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 my-8">
            <p className="text-sm font-medium text-red-700 mb-1">動画を読み込めませんでした</p>
            <p className="text-xs text-red-600 break-all mb-3">{videoError}</p>
            <button onClick={loadVideos} className="text-xs px-3 py-1.5 rounded-full bg-red-500 text-white">
              再読み込み
            </button>
          </div>
        ) : displayedVideos.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <svg className="w-16 h-16 mx-auto mb-4 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M15 10l4.553-2.069A1 1 0 0121 8.82v6.36a1 1 0 01-1.447.894L15 14M3 8a2 2 0 012-2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" />
            </svg>
            <p className="font-medium">
              {hiddenByRating > 0 ? '★フィルターで全て非表示になっています' : isSearchMode || selectedCategory ? '該当する動画がありません' : '動画がありません'}
            </p>
            {!isSearchMode && !selectedCategory && hiddenByRating === 0 && <p className="text-sm mt-1">下の＋ボタンから追加しましょう</p>}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {displayedVideos.map(video => (
              <VideoCard key={video.id} video={video} onClick={() => setSelectedVideo(video)} colorKeys={colorKeys} />
            ))}
          </div>
        )}
      </main>

      <button
        onClick={() => setShowAddModal(true)}
        className="fixed bottom-6 right-6 w-14 h-14 bg-red-500 text-white rounded-full shadow-lg flex items-center justify-center hover:bg-red-600 active:scale-95 transition-transform z-10"
        aria-label="動画を追加"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
        </svg>
      </button>

      {showCategoryManager && (
        <CategoryManagerModal
          categories={categoryRows}
          rules={ruleRows}
          loadError={categoryError}
          videos={videos}
          onClose={() => setShowCategoryManager(false)}
          onChanged={() => { loadCategories(); loadVideos() }}
        />
      )}
      {showAddModal && (
        <AddVideoModal
          onClose={closeAddModal}
          onAdded={handleVideoAdded}
          categories={categoryNames}
          initialUrl={sharedUrl}
          fromShortcut={Boolean(sharedUrl) || pasteRequested}
        />
      )}
      {selectedVideo && (
        <VideoDetailModal
          video={selectedVideo}
          onClose={() => setSelectedVideo(null)}
          onDeleted={() => { setSelectedVideo(null); loadVideos() }}
          onCategoryChanged={(cat) => {
            setSelectedVideo(v => ({ ...v, category: cat }))
            loadVideos()
          }}
          categories={categoryNames}
          onRatingChanged={(rating) => {
            setSelectedVideo(v => ({ ...v, rating }))
            loadVideos()
          }}
        />
      )}
    </div>
  )
}
