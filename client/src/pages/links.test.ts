// A video card is a link to YouTube: the browser opens it in a new tab, the list stays as it
// was, and the video counts as watched. No GIS client id is set: lists and links need neither
// Google nor an API key. That the feed fits a phone is tested in tests/page.rs.
import { fireEvent, screen, waitFor } from '@testing-library/svelte'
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

const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`
const shortsUrl = (id: string) => `https://www.youtube.com/shorts/${id}`
const thumbnail = (el: Element) => el.querySelector('.thumbnail-link') as HTMLElement
const title = (el: Element) => el.querySelector('.title') as HTMLElement
/** The address the browser was last asked to open, in a new tab. */
const opened = () => {
  const last = browser.followed.at(-1)
  return last?.target === '_blank' ? last.href : `not in a new tab: ${JSON.stringify(last)}`
}

it('opens a tapped video on YouTube in a new tab and leaves the list in place', async () => {
  const fake = fakeServer()
  await open(fake, '/')
  await showsCards(IDS.length)
  const list = document.querySelector('main')
  const loads = fake.log.feed
  const links = [...card(IDS[1]).querySelectorAll('a.thumbnail-link, a.title')].map((a) =>
    [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')].join(' '),
  )
  expect(links).toEqual([
    `${watchUrl(IDS[1])} _blank noopener`,
    `${watchUrl(IDS[1])} _blank noopener`,
  ])

  await fireEvent.click(thumbnail(card(IDS[1])))
  expect(opened()).toBe(watchUrl(IDS[1]))
  await showsCards(IDS.length - 1)
  expect(fake.log.hide).toEqual([IDS[1]])
  expect(location.pathname).toBe('/')
  expect(document.querySelector('main')).toBe(list)
  expect(fake.log.feed).toBe(loads)

  // the Short, the live stream and the stream archive open the same way
  await fireEvent.click(title(card(IDS[2])))
  expect(opened()).toBe(shortsUrl(IDS[2]))
  for (const [id, label] of [
    [IDS[3], 'LIVE'],
    [IDS[4], '配信アーカイブ'],
  ]) {
    expect(card(id).querySelector('.label')?.textContent).toBe(label)
    await fireEvent.click(thumbnail(card(id)))
    expect(opened()).toBe(watchUrl(id))
  }
  await showsCards(4)
  expect(fake.log.hide).toEqual(IDS.slice(1, 5))
})

it('marks the video for the gestures that open a new tab too', async () => {
  const fake = fakeServer()
  await open(fake, '/')
  await showsCards(IDS.length)

  await fireEvent.click(title(card(IDS[0])))
  expect(opened()).toBe(watchUrl(IDS[0]))
  await fireEvent.click(thumbnail(card(IDS[1])), { ctrlKey: true })
  expect(opened()).toBe(watchUrl(IDS[1]))
  await fireEvent(
    thumbnail(card(IDS[3])),
    new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }),
  )
  expect(opened()).toBe(watchUrl(IDS[3]))
  await showsCards(5)
  expect(fake.log.hide).toEqual([IDS[0], IDS[1], IDS[3]])
  expect(location.pathname).toBe('/')
})

it('links to YouTube from history, a channel and the settings without marking', async () => {
  const fake = fakeServer({
    channels: [{ id: CHANNEL, title: 'チャンネル', group_names: null }],
    groups: [{ id: 1, name: 'ゲーム', sort_order: 0 }],
  })
  await open(fake, '/history')
  await showsCards(2)
  await fireEvent.click(thumbnail(cards()[0]))
  expect(opened()).toBe(watchUrl(IDS[0]))
  expect(location.pathname).toBe('/history')
  expect(cards()).toHaveLength(2)

  go('/channel/' + CHANNEL)
  await showsCards(3)
  await fireEvent.click(title(card(IDS[2])))
  expect(opened()).toBe(shortsUrl(IDS[2]))

  go('/settings')
  await fireEvent.click(await screen.findByRole('button', { name: '割当' }))
  await fireEvent.click(await waitFor(() => document.querySelector('.assign-row .channel-name')!))
  const thumbs = await waitFor(() => {
    const all = document.querySelectorAll('.video-thumb')
    expect(all).toHaveLength(3)
    return all
  })
  await fireEvent.click(thumbs[1])
  expect(opened()).toBe(watchUrl(IDS[1]))
  expect(fake.log.hide).toEqual([])
})

// Addresses of the watch view that was removed can linger in history and bookmarks.
it('shows the list behind an old watch address', async () => {
  const fake = fakeServer()
  await open(fake, '/?watch=' + IDS[3])
  await showsCards(IDS.length)
  expect(document.querySelectorAll('dialog[open], iframe')).toHaveLength(0)
  expect(browser.followed).toEqual([])

  go('/channels')
  await waitFor(() => expect(cards()).toHaveLength(0))
  history.back()
  await showsCards(IDS.length)

  go('/history?watch=' + IDS[0])
  await showsCards(2)
})

it('opens a tapped post card on YouTube from feed and history while keeping hide and restore working', async () => {
  const post = {
    kind: 'post' as const,
    id: 'UgkxFeedPost1',
    channel_id: CHANNEL,
    channel_title: 'テストチャンネル',
    published_at: '2026-11-14T00:00:00Z',
    content: '投稿本文',
    images: ['https://example.com/a.png', 'https://example.com/b.png'],
  }
  const fake = fakeServer({ posts: [post], historyPosts: [post] })
  await open(fake, '/')
  await waitFor(() => expect(document.querySelectorAll('.post-card')).toHaveLength(1))

  const feedPost = document.querySelector('.post-card')!
  expect(feedPost.querySelector('.reply')).toBeNull()
  await fireEvent.click(feedPost.querySelector('a.post-link')!)
  expect(opened()).toBe('https://www.youtube.com/post/UgkxFeedPost1')
  expect(fake.log.hidePost).toEqual([])
  expect(document.querySelectorAll('.post-card')).toHaveLength(1)

  await fireEvent.click(feedPost.querySelector('button.post-state')!)
  await waitFor(() => expect(document.querySelectorAll('.post-card')).toHaveLength(0))
  expect(fake.log.hidePost).toEqual(['UgkxFeedPost1'])

  go('/history')
  await waitFor(() => expect(document.querySelectorAll('.history .post-card')).toHaveLength(1))
  const historyPost = document.querySelector('.history .post-card')!
  expect(historyPost.querySelector('.reply')).toBeNull()
  await fireEvent.click(historyPost.querySelector('a.post-link')!)
  expect(opened()).toBe('https://www.youtube.com/post/UgkxFeedPost1')

  await fireEvent.click(historyPost.querySelector('button.post-state')!)
  await waitFor(() => expect(document.querySelectorAll('.post-card')).toHaveLength(0))
  expect(fake.log.unhidePost).toEqual(['UgkxFeedPost1'])
})
