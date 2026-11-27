// @vitest-environment jsdom
// The per-channel switches: 投稿NG sits beside ショートNG and saves on its own. How they lie on
// a phone and a desktop, and the keys that work them, are tested in tests/page.rs.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/svelte'
import { describe, expect, it } from 'vitest'

import { CHANNEL, fakeServer, open, usePage } from '../testing/app'

usePage()

const channel = (settings = {}) => ({
  id: CHANNEL,
  title: 'とても長いチャンネルの名前 とても長いチャンネルの名前',
  group_names: null,
  is_favorite: 0,
  show_livestreams: 0,
  hide_shorts: 0,
  hide_posts: 0,
  ...settings,
})
const toggle = (name: string) => screen.getByRole('switch', { name })
const checked = (name: string) => toggle(name).getAttribute('aria-checked')
/** The description a switch is given (`aria-describedby`). */
const described = (name: string) =>
  document.getElementById(toggle(name).getAttribute('aria-describedby') ?? '')?.textContent?.trim()

describe('投稿NG', () => {
  it('saves by itself and survives a reload', async () => {
    const fake = fakeServer({ channels: [channel({ hide_shorts: 1 })] })
    await open(fake, '/channel/' + CHANNEL)
    await screen.findAllByRole('switch')
    expect(checked('投稿NG')).toBe('false')
    expect(checked('ショートNG')).toBe('true')
    expect(described('投稿NG')).toBe('ONにすると、このチャンネルの投稿を動画一覧から除外します。')
    expect(described('ショートNG')).toBe(
      'ONにすると、このチャンネルのShortsを動画一覧・RSS・新着から除外します。',
    )

    await fireEvent.click(toggle('投稿NG'))
    await waitFor(() => expect(checked('投稿NG')).toBe('true'))
    expect(await screen.findByText('設定を更新しました')).toBeTruthy()
    expect(fake.log.settings).toEqual([{ id: CHANNEL, body: { hide_posts: 1 } }])
    expect(checked('ショートNG')).toBe('true')

    // the page loaded anew shows what the server keeps
    cleanup()
    await open(fake, '/channel/' + CHANNEL)
    await screen.findAllByRole('switch')
    expect(checked('投稿NG')).toBe('true')

    await fireEvent.click(toggle('投稿NG'))
    await waitFor(() => expect(checked('投稿NG')).toBe('false'))
    expect(fake.log.settings[1]?.body).toEqual({ hide_posts: 0 })
  })

  it('stays off when the save is refused, and says so', async () => {
    const fake = fakeServer({ channels: [channel()], failSettings: true })
    await open(fake, '/channel/' + CHANNEL)
    await screen.findAllByRole('switch')
    await fireEvent.click(toggle('投稿NG'))
    expect(await screen.findByText(/^500/)).toBeTruthy()
    expect(checked('投稿NG')).toBe('false')
    expect(fake.log.settings).toHaveLength(1)
  })
})
