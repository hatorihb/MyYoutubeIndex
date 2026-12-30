import { describe, it, expect } from 'vitest'
import { readSharedUrl } from '../src/lib/sharedUrl.js'

const at = (href) => new URL(href, 'https://hatorihb.github.io')
const BASE = '/MyYoutubeIndex/'

describe('ショートカットから渡された URL を読み取る', () => {
  it.each([
    [
      '#add= にエンコードせず連結',
      `${BASE}#add=https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc`,
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc',
    ],
    [
      '#add= にエンコード済み',
      `${BASE}#add=${encodeURIComponent('https://youtu.be/dQw4w9WgXcQ?si=abc')}`,
      'https://youtu.be/dQw4w9WgXcQ?si=abc',
    ],
    [
      '?add= にエンコード済み',
      `${BASE}?add=${encodeURIComponent('https://www.youtube.com/live/dQw4w9WgXcQ')}`,
      'https://www.youtube.com/live/dQw4w9WgXcQ',
    ],
    [
      '共有シートから文章ごと渡された',
      `${BASE}#add=見てほしい動画 https://youtu.be/dQw4w9WgXcQ`,
      'https://youtu.be/dQw4w9WgXcQ',
    ],
    [
      '% を含む未エンコードの URL',
      `${BASE}#add=https://youtu.be/dQw4w9WgXcQ?x=100%`,
      'https://youtu.be/dQw4w9WgXcQ?x=100%',
    ],
  ])('%s', (_, href, expected) => {
    expect(readSharedUrl(at(href))).toBe(expected)
  })

  it.each([
    ['何も渡されていない', BASE],
    ['URL を含まない', `${BASE}#add=こんにちは`],
    ['add 以外のフラグメント', `${BASE}#access_token=xyz`],
  ])('%s ときは null', (_, href) => {
    expect(readSharedUrl(at(href))).toBeNull()
  })
})
