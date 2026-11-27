// @vitest-environment jsdom
// A page left open outlives the release it came from. Pulling the feed down asks the server
// which release it runs: the same one reloads the list, as before; another one loads the whole
// page again, so the new client replaces the old. Nothing but a pull asks.
import { cleanup, waitFor } from '@testing-library/svelte'
import { expect, it } from 'vitest'

import {
  IDS,
  NEW_ID,
  browser,
  cards,
  drag,
  fakeServer,
  open,
  showsCards,
  strip,
  usePage,
  type Server,
} from '../testing/app'

usePage()

const GROUPS = [
  { id: 1, name: 'ブルアカ' },
  { id: 2, name: '情報' },
]
const firstCard = () => cards()[0]?.querySelector('a.thumbnail-link')?.getAttribute('href') ?? ''
const pull = () => drag(document.querySelector('.video-card')!, [200, 300], [200, 520])
/** Lets the page take in the answers it was given. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

async function opened(fake: Server, path = '/', version?: string) {
  await open(fake, path, version === undefined ? {} : { version })
  await showsCards(IDS.length)
  await settled()
}

it('reloads the list, not the page, when both sides run the same release', async () => {
  const fake = fakeServer({ groups: GROUPS })
  await opened(fake)
  const loads = fake.log.feed
  expect(fake.log.health).toBe(0)

  // the answer about the version waits, then the one with the list
  let answerHealth = () => {}
  let answerFeed = () => {}
  fake.server.holdHealth = new Promise((resolve) => (answerHealth = resolve))
  fake.server.holdFeed = new Promise((resolve) => (answerFeed = resolve))
  fake.server.newVideo = true
  pull()
  await waitFor(() => expect(strip().text).toBe('更新中'))
  await waitFor(() => expect(fake.log.health).toBe(1))
  expect(fake.log.feed).toBe(loads)

  // a second pull while the version is still out asks nothing more
  pull()
  await settled()
  expect([fake.log.health, fake.log.feed]).toEqual([1, loads])

  answerHealth()
  await waitFor(() => expect(fake.log.feed).toBe(loads + 1))
  answerFeed()
  await waitFor(() => expect(firstCard()).toContain(NEW_ID))
  await waitFor(() => expect(strip().text).toBe(''))
  expect(browser.reloads).toBe(0)
  expect(fake.log.health).toBe(1)
})

it.each([
  ['a phone', false],
  ['the app that hosts it', true],
])('loads the whole page again when the server runs a newer release (%s)', async (_, host) => {
  const fake = fakeServer({ groups: GROUPS })
  await open(fake, '/group/2', { host })
  await showsCards(IDS.length)
  await settled()
  const loads = fake.log.feed

  // a release goes out while the page stays open
  fake.server.version = '0.4.5'
  fake.server.newVideo = true
  await settled()
  expect([fake.log.health, browser.reloads]).toEqual([0, 0])

  pull()
  await waitFor(() => expect(browser.reloads).toBe(1))
  expect(fake.log.health).toBe(1)
  expect(fake.log.feed).toBe(loads)

  // the page the browser loads anew carries the new release, for the same group
  cleanup()
  await open(fake, '/group/2', { host })
  await waitFor(() => expect(firstCard()).toContain(NEW_ID))
  expect(fake.log.feed).toBe(loads + 1)
  expect(fake.log.feedQueries.at(-1)).toContain('group=2')
  await settled()

  // now both sides agree: the next pull is a pull again, and loads no page
  pull()
  await waitFor(() => expect(fake.log.feed).toBe(loads + 2))
  await waitFor(() => expect(strip().text).toBe(''))
  expect(browser.reloads).toBe(1)
  expect(fake.log.health).toBe(2)
  expect([fake.log.hide, browser.followed]).toEqual([[], []])
})

it('reloads the list all the same when the version cannot be read', async () => {
  const fake = fakeServer({ groups: GROUPS })
  await opened(fake)
  const loads = fake.log.feed
  fake.server.version = '0.4.5'
  fake.server.failHealth = true
  fake.server.newVideo = true
  pull()
  await waitFor(() => expect(firstCard()).toContain(NEW_ID))
  expect(fake.log.health).toBe(1)
  expect(fake.log.feed).toBe(loads + 1)
  expect(browser.reloads).toBe(0)
  expect(document.querySelector('.toast.error')).toBeNull()
})

it('never reloads a page that carries no version', async () => {
  // the dev server: its pages come without a version, and a reload would not add one
  const fake = fakeServer({ groups: GROUPS })
  await opened(fake, '/', '')
  const loads = fake.log.feed
  fake.server.version = '0.4.5'
  for (const n of [1, 2]) {
    pull()
    await waitFor(() => expect(fake.log.feed).toBe(loads + n))
    await waitFor(() => expect(strip().text).toBe(''))
    await settled()
  }
  expect(browser.reloads).toBe(0)
  expect(cards()).toHaveLength(IDS.length)
})
