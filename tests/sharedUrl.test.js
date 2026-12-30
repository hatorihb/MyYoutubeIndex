import { describe, it, expect } from 'vitest'
import { readSharedUrl, extractUrl, isPasteEntry } from '../src/lib/sharedUrl.js'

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

describe('コピーした内容から URL を取り出す', () => {
  it.each([
    ['URL だけ', 'https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://youtu.be/dQw4w9WgXcQ?si=abc'],
    [
      '前後に文章',
      '見て！ https://www.youtube.com/live/dQw4w9WgXcQ おすすめ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
    ],
    ['前後の改行', '\nhttps://youtu.be/dQw4w9WgXcQ\n', 'https://youtu.be/dQw4w9WgXcQ'],
  ])('%s', (_, text, expected) => {
    expect(extractUrl(text)).toBe(expected)
  })

  it.each([
    ['空', ''],
    ['URL を含まない', 'こんにちは'],
    ['null', null],
  ])('%s のときは null', (_, text) => {
    expect(extractUrl(text)).toBeNull()
  })
})

describe('ウィジェットの入口（#paste）を判定する', () => {
  it('#paste なら true', () => {
    expect(isPasteEntry(at(`${BASE}#paste`))).toBe(true)
  })
  it.each([BASE, `${BASE}#add=https://youtu.be/dQw4w9WgXcQ`, `${BASE}#pasted`])('%s は false', (href) => {
    expect(isPasteEntry(at(href))).toBe(false)
  })
})
