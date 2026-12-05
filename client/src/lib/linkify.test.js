import { describe, test, expect } from 'vitest'
import { parseYouTubeVideo, splitTextLinks } from './linkify.js'

describe('parseYouTubeVideo', () => {
  test('recognises youtu.be, watch, shorts and live addresses', () => {
    expect(parseYouTubeVideo('https://youtu.be/abc')).toEqual({ id: 'abc', is_short: 0 })
    expect(parseYouTubeVideo('https://youtu.be/stw7lYY3W3I?t=30')).toEqual({
      id: 'stw7lYY3W3I',
      is_short: 0,
    })
    expect(parseYouTubeVideo('https://www.youtube.com/watch?v=stw7lYY3W3I')).toEqual({
      id: 'stw7lYY3W3I',
      is_short: 0,
    })
    expect(parseYouTubeVideo('https://m.youtube.com/watch?v=stw7lYY3W3I&t=12s')).toEqual({
      id: 'stw7lYY3W3I',
      is_short: 0,
    })
    expect(parseYouTubeVideo('https://youtube.com/shorts/abc_123-XYZ')).toEqual({
      id: 'abc_123-XYZ',
      is_short: 1,
    })
    expect(parseYouTubeVideo('https://www.youtube.com/live/liveVideo12?si=xxx')).toEqual({
      id: 'liveVideo12',
      is_short: 0,
    })
  })

  test('returns null for non-video YouTube pages and other hosts', () => {
    expect(parseYouTubeVideo('https://www.youtube.com/channel/UCxxxx')).toBeNull()
    expect(parseYouTubeVideo('https://www.youtube.com/@example')).toBeNull()
    expect(parseYouTubeVideo('https://www.youtube.com/watch')).toBeNull()
    expect(parseYouTubeVideo('https://youtu.be/')).toBeNull()
    expect(parseYouTubeVideo('https://example.com/watch?v=abc')).toBeNull()
    expect(parseYouTubeVideo('not a url')).toBeNull()
  })
})

describe('splitTextLinks', () => {
  test('keeps plain text without URLs intact', () => {
    expect(splitTextLinks('ただの本文です。\n2行目')).toEqual([
      { type: 'text', text: 'ただの本文です。\n2行目' },
    ])
    expect(splitTextLinks('')).toEqual([])
  })

  test('splits URLs at the start, middle, end and multiple URLs', () => {
    expect(
      splitTextLinks(
        'https://example.com/start 途中 http://example.com/mid 最後 https://youtu.be/abc',
      ),
    ).toEqual([
      {
        type: 'link',
        text: 'https://example.com/start',
        href: 'https://example.com/start',
        video: null,
      },
      { type: 'text', text: ' 途中 ' },
      { type: 'link', text: 'http://example.com/mid', href: 'http://example.com/mid', video: null },
      { type: 'text', text: ' 最後 ' },
      {
        type: 'link',
        text: 'https://youtu.be/abc',
        href: 'https://youtu.be/abc',
        video: { id: 'abc', is_short: 0 },
      },
    ])
  })

  test('excludes trailing Japanese and ASCII punctuation and enclosing brackets', () => {
    expect(splitTextLinks('https://youtu.be/abc。')).toEqual([
      {
        type: 'link',
        text: 'https://youtu.be/abc',
        href: 'https://youtu.be/abc',
        video: { id: 'abc', is_short: 0 },
      },
      { type: 'text', text: '。' },
    ])

    expect(splitTextLinks('（https://example.com/a）')).toEqual([
      { type: 'text', text: '（' },
      { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a', video: null },
      { type: 'text', text: '）' },
    ])

    expect(splitTextLinks('詳細(https://example.com/a), 次「https://example.com/b」!')).toEqual([
      { type: 'text', text: '詳細(' },
      { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a', video: null },
      { type: 'text', text: '), 次「' },
      { type: 'link', text: 'https://example.com/b', href: 'https://example.com/b', video: null },
      { type: 'text', text: '」!' },
    ])
  })

  test('keeps balanced parentheses inside a URL', () => {
    expect(
      splitTextLinks('See https://en.wikipedia.org/wiki/Rust_(programming_language).'),
    ).toEqual([
      { type: 'text', text: 'See ' },
      {
        type: 'link',
        text: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
        href: 'https://en.wikipedia.org/wiki/Rust_(programming_language)',
        video: null,
      },
      { type: 'text', text: '.' },
    ])
  })

  test('supports Japanese characters, queries and fragments in URLs', () => {
    expect(
      splitTextLinks('記事: https://ja.wikipedia.org/wiki/日本語?q=検索&page=2#見出し。'),
    ).toEqual([
      { type: 'text', text: '記事: ' },
      {
        type: 'link',
        text: 'https://ja.wikipedia.org/wiki/日本語?q=検索&page=2#見出し',
        href: 'https://ja.wikipedia.org/wiki/日本語?q=検索&page=2#見出し',
        video: null,
      },
      { type: 'text', text: '。' },
    ])
  })

  test('does not linkify non-http(s) schemes or HTML tags', () => {
    expect(
      splitTextLinks('javascript:alert(1) <script>alert(1)</script> ftp://example.com'),
    ).toEqual([
      { type: 'text', text: 'javascript:alert(1) <script>alert(1)</script> ftp://example.com' },
    ])
  })

  test('handles malformed bare schemes as plain text', () => {
    expect(splitTextLinks('https:// は無効')).toEqual([{ type: 'text', text: 'https:// は無効' }])
  })
})
