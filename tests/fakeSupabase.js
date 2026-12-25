import { vi } from 'vitest'

// 画面のテスト用の Supabase クライアント。
// 本番の RLS と同じく、未ログインの問い合わせはエラーではなく空で返す。
// ログイン直後に動画が0本になる不具合（#74）は、この振る舞いの上で起きていた。
export function createFakeSupabase({
  videos = [],
  categories = [],
  rules = [],
  videosError = null,
  loggedIn = false,
} = {}) {
  const makeSession = (email) => ({
    access_token: 'test-token',
    user: { id: 'user-1', email, role: 'authenticated' },
  })
  let session = loggedIn ? makeSession('me@example.com') : null
  const listeners = new Set()
  const emit = (event) => listeners.forEach((cb) => cb(event, session))

  const rows = { videos, categories, category_rules: rules }

  const from = (table) => {
    const authed = session !== null
    const result =
      table === 'videos' && videosError
        ? { data: null, error: videosError }
        : { data: authed ? (rows[table] ?? []) : [], error: null }
    const builder = {
      select: () => builder,
      order: () => builder,
      eq: () => builder,
      then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    }
    return builder
  }

  const client = {
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: (cb) => {
        listeners.add(cb)
        return {
          data: { subscription: { unsubscribe: () => listeners.delete(cb) } },
        }
      },
      signInWithPassword: async ({ email, password }) => {
        if (password !== 'correct-password') {
          return {
            data: { session: null },
            error: { message: 'Invalid login credentials' },
          }
        }
        session = makeSession(email)
        emit('SIGNED_IN')
        return { data: { session }, error: null }
      },
      signOut: async () => {
        session = null
        emit('SIGNED_OUT')
        return { error: null }
      },
    },
    from,
    functions: { invoke: vi.fn() },
  }
  return client
}

export const video = (n, category, rating = 9) => ({
  id: `v${n}`,
  youtube_id: `yt${n}`,
  title: `動画${n}`,
  channel: 'チャンネル',
  category,
  rating,
  thumbnail_url: null,
  created_at: new Date(Date.UTC(2026, 0, 1) - n * 60_000).toISOString(),
})

export const category = (name, sort_order) => ({
  name,
  sort_order,
  color_key: 'gray-600',
  definition: '',
})
