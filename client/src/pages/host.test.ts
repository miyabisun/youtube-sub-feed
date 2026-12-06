// Inside the app that hosts this page (subfeed-browser), opening a video is the app's job: the
// page marks it watched and hands the video over. Where the header the app keeps on screen lies
// is tested in tests/page.rs.
import { fireEvent, waitFor } from '@testing-library/svelte'
import { expect, it } from 'vitest'

import {
  CHANNEL,
  IDS,
  browser,
  card,
  cards,
  fakeServer,
  go,
  open,
  showsCards,
  usePage,
} from '../testing/app'

usePage()

const thumbnail = (el: Element) => el.querySelector('.thumbnail-link') as HTMLElement
const title = (el: Element) => el.querySelector('.title') as HTMLElement

it('hands a tapped video over to the app instead of opening a tab', async () => {
  const fake = fakeServer()
  await open(fake, '/', { host: true })
  await showsCards(IDS.length)
  const loads = fake.log.feed

  await fireEvent.click(thumbnail(card(IDS[1])))
  await waitFor(() => expect(browser.handedOver).toHaveLength(1))
  await showsCards(IDS.length - 1)
  expect(browser.handedOver[0]).toEqual({
    source: 'youtube-sub-feed',
    type: 'open-video',
    id: IDS[1],
    url: `https://www.youtube.com/watch?v=${IDS[1]}`,
  })
  expect(location.pathname).toBe('/')
  expect(browser.followed).toEqual([])
  expect(fake.log.hide).toEqual([IDS[1]])
  expect(fake.log.feed).toBe(loads)

  // the next card is the Short: its title hands it over as well, at its Shorts address
  await fireEvent.click(title(cards()[1]))
  await waitFor(() => expect(browser.handedOver).toHaveLength(2))
  expect(browser.handedOver[1]).toMatchObject({
    id: IDS[2],
    url: `https://www.youtube.com/shorts/${IDS[2]}`,
  })
})

it('hands videos over from history and from a channel too', async () => {
  const fake = fakeServer({
    channels: [{ id: CHANNEL, title: 'チャンネル', group_names: null }],
  })
  await open(fake, '/history', { host: true })
  await showsCards(2)
  await fireEvent.click(thumbnail(cards()[0]))
  await waitFor(() => expect(browser.handedOver).toHaveLength(1))
  expect(browser.handedOver[0].id).toBe(IDS[0])
  expect(fake.log.hide).toEqual([])

  go('/channel/' + CHANNEL)
  await showsCards(3)
  await fireEvent.click(thumbnail(cards()[0]))
  await waitFor(() => expect(browser.handedOver).toHaveLength(2))
  expect(browser.handedOver[1].id).toBe(IDS[0])
  expect(browser.followed).toEqual([])
})

it('shows update check in the header menu only when the host supports it, and posts check-update', async () => {
  const fake = fakeServer()
  await open(fake, '/', { host: true, hostUpdate: true })
  await showsCards(IDS.length)

  // Version may arrive asynchronously from the host extension before the menu is opened.
  document.documentElement.dataset.videoHostVersion = '0.1.16'

  const menuButton = document.querySelector('.menu-button') as HTMLButtonElement
  await fireEvent.click(menuButton)

  const updateButton = [...document.querySelectorAll('.menu-dropdown .menu-item')].find((el) =>
    el.textContent?.includes('新バージョンの確認'),
  ) as HTMLButtonElement | undefined
  expect(updateButton).toBeDefined()
  expect(updateButton?.textContent?.trim()).toBe('新バージョンの確認 (v0.1.16)')

  await fireEvent.click(updateButton!)
  await waitFor(() => expect(browser.handedOver).toHaveLength(1))
  expect(browser.handedOver[0]).toEqual({
    source: 'youtube-sub-feed',
    type: 'check-update',
  })
  expect(document.querySelector('.menu-dropdown')).toBeNull()
})

it('hides update check in the header menu outside a capable host', async () => {
  const fake = fakeServer()
  await open(fake, '/', { host: true, hostUpdate: false })
  await showsCards(IDS.length)

  await fireEvent.click(document.querySelector('.menu-button') as HTMLButtonElement)
  const updateButton = [...document.querySelectorAll('.menu-dropdown .menu-item')].find((el) =>
    el.textContent?.includes('新バージョンの確認'),
  )
  expect(updateButton).toBeUndefined()
})

it('hands a tapped post card over to the host from feed and history', async () => {
  const post = {
    kind: 'post' as const,
    id: 'UgkxHostPost1',
    channel_id: CHANNEL,
    channel_title: 'テストチャンネル',
    published_at: '2026-11-14T00:00:00Z',
    content: '投稿本文',
    images: ['https://example.com/a.png', 'https://example.com/b.png'],
  }
  const fake = fakeServer({ posts: [post], historyPosts: [post] })
  await open(fake, '/', { host: true })
  await waitFor(() => expect(document.querySelectorAll('.post-card')).toHaveLength(1))

  await fireEvent.click(document.querySelector('.post-card a.post-link')!)
  await waitFor(() => expect(browser.handedOver).toHaveLength(1))
  expect(browser.handedOver[0]).toEqual({
    source: 'youtube-sub-feed',
    type: 'open-video',
    id: 'UgkxHostPost1',
    url: 'https://www.youtube.com/post/UgkxHostPost1',
  })
  expect(browser.followed).toEqual([])
  expect(fake.log.hidePost).toEqual([])

  go('/history')
  await waitFor(() => expect(document.querySelectorAll('.history .post-card')).toHaveLength(1))
  await fireEvent.click(document.querySelector('.history .post-card .images a.image-link')!)
  await waitFor(() => expect(browser.handedOver).toHaveLength(2))
  expect(browser.handedOver[1]).toEqual({
    source: 'youtube-sub-feed',
    type: 'open-video',
    id: 'UgkxHostPost1',
    url: 'https://www.youtube.com/post/UgkxHostPost1',
  })
  expect(browser.followed).toEqual([])
})
