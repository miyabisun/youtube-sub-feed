// The feed reloads when it is pulled down from its top, and at no other time on its own: not on
// a timer, not on coming back to the page. Touches are fired at the page here; real touch input,
// the browser's own pull and scrolling are tested in tests/page.rs.
import { fireEvent, waitFor } from '@testing-library/svelte'
import { expect, it, vi } from 'vitest'

import {
  IDS,
  NEW_ID,
  cards,
  drag,
  fakeServer,
  open,
  showsCards,
  strip,
  usePage,
} from '../testing/app'

usePage()

const firstCard = () => cards()[0]?.querySelector('a.thumbnail-link')?.getAttribute('href') ?? ''
const list = () => document.querySelector('.video-card') as HTMLElement
/** Lets the page take in the answers it was given. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

it('loads once while a pull is under way, and replaces the list with what it got', async () => {
  const fake = fakeServer()
  await open(fake, '/')
  await showsCards(IDS.length)
  const loads = fake.log.feed
  // the next answer has a new video on top, and waits until the test lets it go
  let answer = () => {}
  fake.server.holdFeed = new Promise((resolve) => (answer = resolve))
  fake.server.newVideo = true

  const shallow = drag(list(), [200, 300], [200, 360], { release: false })
  await waitFor(() => expect(strip().text).toBe('引いて更新'))
  shallow.lift()
  await waitFor(() => expect(strip().height).toBe(0))
  expect(fake.log.feed).toBe(loads)

  const deep = drag(list(), [200, 300], [200, 520], { release: false })
  await waitFor(() => expect(strip().text).toBe('離して更新'))
  expect(deep.taken.every(Boolean)).toBe(true)
  expect(fake.log.feed).toBe(loads)
  deep.lift()
  await waitFor(() => expect(strip().text).toBe('更新中'))
  await waitFor(() => expect(fake.log.feed).toBe(loads + 1))
  expect(new URLSearchParams(fake.log.feedQueries.at(-1)).get('offset')).toBe('0')
  expect(cards().length).toBeGreaterThan(0)

  // pulling again while that load is still out starts no second one
  drag(list(), [200, 300], [200, 520])
  await settled()
  expect(fake.log.feed).toBe(loads + 1)
  expect(strip().text).toBe('更新中')

  answer()
  await waitFor(() => expect(firstCard()).toContain(NEW_ID))
  await waitFor(() => expect(strip()).toEqual({ text: '', height: 0 }))
  expect(cards()).toHaveLength(IDS.length + 1)
  expect(fake.log.hide).toEqual([])
})

it('keeps the list when a reload fails, says so, and pulls again after', async () => {
  const fake = fakeServer()
  await open(fake, '/')
  await showsCards(IDS.length)
  const loads = fake.log.feed
  fake.server.failFeed = true
  drag(list(), [200, 300], [200, 520])
  await waitFor(() => expect(document.querySelector('.toast.error')).not.toBeNull())
  expect(fake.log.feed).toBe(loads + 1)
  expect(cards()).toHaveLength(IDS.length)
  await waitFor(() => expect(strip().height).toBe(0))

  fake.server.failFeed = false
  fake.server.newVideo = true
  drag(list(), [200, 300], [200, 520])
  await waitFor(() => expect(firstCard()).toContain(NEW_ID))
})

it('loads nothing when left alone: not after minutes, not on coming back', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] })
  try {
    const fake = fakeServer()
    await open(fake, '/')
    await showsCards(IDS.length)
    const loads = fake.log.feed

    await vi.advanceTimersByTimeAsync(150_000)
    // another tab or app comes to the front, then this page again
    const show = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => state === 'hidden',
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    show('hidden')
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    show('visible')
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(150_000)
    expect(fake.log.feed).toBe(loads)
    expect(fake.log.health).toBe(0)
  } finally {
    vi.useRealTimers()
    delete (document as { visibilityState?: string }).visibilityState
    delete (document as { hidden?: boolean }).hidden
  }
})

it('leaves horizontal scrolls, taps and a held finger their own jobs beside the pull', async () => {
  const fake = fakeServer({
    groups: [
      { id: 1, name: 'ブルアカ' },
      { id: 2, name: '情報' },
    ],
  })
  await open(fake, '/')
  await showsCards(IDS.length)
  let loads = fake.log.feed

  // sideways: left to native horizontal scrolling, never switches groups or opens the pull strip
  const sideways = drag(list(), [320, 400], [120, 410])
  await settled()
  expect(location.pathname).toBe('/')
  expect(sideways.taken.some(Boolean)).toBe(false)
  expect(strip().height).toBe(0)
  expect(fake.log.feed).toBe(loads)

  // a diagonal more sideways than down also stays on the same group and never opens the strip
  const heights: number[] = []
  const watch = new MutationObserver(() => heights.push(strip().height))
  watch.observe(document.querySelector('.feed')!, { attributes: true, subtree: true })
  const diagonal = drag(list(), [340, 300], [140, 480])
  await settled()
  watch.disconnect()
  expect(location.pathname).toBe('/')
  expect(diagonal.taken.some(Boolean)).toBe(false)
  expect(Math.max(0, ...heights)).toBe(0)
  expect(fake.log.feed).toBe(loads)

  // a diagonal more down than sideways pulls, and leaves the group alone
  fake.server.newVideo = true
  drag(list(), [140, 300], [240, 540])
  await waitFor(() => expect(firstCard()).toContain(NEW_ID))
  expect(location.pathname).toBe('/')
  expect(fake.log.feed).toBe(loads + 1)
  await waitFor(() => expect(strip().height).toBe(0))
  loads = fake.log.feed

  // a finger held still, trembling a little, is neither: the page takes none of it, so the
  // browser's own long press is free to open (and takes the touch away)
  const held = drag(list(), [200, 300], [203, 303], { release: false })
  expect(strip().height).toBe(0)
  expect(held.taken.some(Boolean)).toBe(false)
  held.lift({ cancel: true })
  await settled()
  expect(fake.log.feed).toBe(loads)

  // a tap is still a tap
  const before = cards().length
  await fireEvent.click(document.querySelector('.hide-btn')!)
  await showsCards(before - 1)
  expect(fake.log.hide).toHaveLength(1)
})
