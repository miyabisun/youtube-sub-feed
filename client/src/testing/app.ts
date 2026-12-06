// The page in happy-dom, against a stand-in for the server: this app's /api is answered here, and
// nothing leaves the machine. A test file of the page calls `usePage()` once, opens the page
// with `open`, and works it with events fired at it. What only a browser's engine shows (where
// things lie, the colours, real touch input and scrolling) is tested in tests/page.rs.
import { cleanup, render } from '@testing-library/svelte'
import { afterEach, beforeEach, expect, vi } from 'vitest'

import App from '../App.svelte'
import { setGroups } from '../lib/groups.svelte.js'

export const IDS = [
  'aaaaaaaaaa1',
  'bbbbbbbbbb2',
  'cccccccccc3',
  'dddddddddd4',
  'eeeeeeeeee5',
  'ffffffffff6',
  'gggggggggg7',
  'hhhhhhhhhh8',
]
export const NEW_ID = 'nnnnnnnnnn9'
export const CHANNEL = 'UC' + 'x'.repeat(22)

/** The videos of the feed: a long title, a Short, a live stream and a stream archive among them. */
export const feed = () =>
  IDS.map((id, i) => ({
    kind: 'video',
    id,
    channel_id: CHANNEL,
    channel_title: 'とても長いチャンネルの名前 '.repeat(i === 0 ? 4 : 1) + i,
    title: (i === 0 ? '長い長いタイトルの動画 '.repeat(8) : '動画 ') + i,
    published_at: '2026-11-14T00:00:00Z',
    duration: 'PT10M',
    is_short: i === 2 ? 1 : 0,
    is_livestream: i === 3 || i === 4 ? 1 : 0,
    livestream_ended_at: i === 4 ? '2026-11-14T01:00:00Z' : null,
  }))

type Group = { id: number; name: string; sort_order?: number }
type Channel = Record<string, unknown> & { id: string }
type Post = {
  kind: 'post'
  id: string
  channel_id: string
  channel_title: string
  channel_thumbnail?: string | null
  published_at: string
  content: string
  images: string[]
  watched_at?: string
}

/** The server: what it keeps, what it was asked, and how it answers from now on. */
export function fakeServer({
  groups = [] as Group[],
  channels = [] as Channel[],
  posts = [] as Post[],
  historyPosts = [] as Post[],
  failSettings = false,
} = {}) {
  const log = {
    hide: [] as string[],
    hidePost: [] as string[],
    unhidePost: [] as string[],
    feed: 0,
    feedQueries: [] as string[],
    settings: [] as { id: string; body: unknown }[],
    health: 0,
  }
  // A test changes these while the page is open. `version` is the release the server runs.
  const server = {
    failFeed: false,
    holdFeed: null as Promise<void> | null,
    newVideo: false,
    version: '0.4.4',
    failHealth: false,
    holdHealth: null as Promise<void> | null,
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      statusText: status === 200 ? 'OK' : status === 404 ? 'Not Found' : 'Internal Server Error',
      headers: { 'content-type': 'application/json' },
    })

  async function fetch(input: RequestInfo | URL, init: RequestInit = {}) {
    const url = new URL(String(input), location.origin)
    const method = (init.method ?? 'GET').toUpperCase()
    const path = url.pathname
    if (path === '/api/auth/me') return json({ email: 'me@example.test' })
    if (path === '/api/health') {
      log.health++
      await server.holdHealth
      if (server.failHealth) return json({ error: 'down' }, 500)
      return json({ ok: true, version: server.version })
    }
    if (path === '/api/groups') return json(groups)
    if (path === '/api/channels') return json(channels)
    const settings = path.match(/^\/api\/channels\/([\w-]+)$/)
    if (settings && method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      log.settings.push({ id: settings[1], body })
      if (failSettings) return json({ error: 'refused' }, 500)
      Object.assign(channels.find((c) => c.id === settings[1]) ?? {}, body)
      return json({ ok: true })
    }
    if (/^\/api\/channels\/[\w-]+\/videos$/.test(path))
      return json((url.searchParams.get('offset') ?? '0') === '0' ? feed().slice(0, 3) : [])
    if (/^\/api\/groups\/\d+\/channels$/.test(path)) return json([])
    if (path === '/api/feed') {
      log.feed++
      log.feedQueries.push(url.search)
      await server.holdFeed
      if (server.failFeed) return json({ error: 'down' }, 500)
      const kinds = (url.searchParams.get('kinds') ?? 'video').split(',')
      const items: Record<string, unknown>[] = []
      if (kinds.includes('post')) {
        items.push(...posts.filter((p) => !log.hidePost.includes(p.id)))
      }
      if (kinds.includes('video')) {
        const first = feed().filter((v) => !log.hide.includes(v.id))
        if (server.newVideo) first.unshift({ ...feed()[1], id: NEW_ID, title: '新しい動画' })
        items.push(...first)
      }
      return json(url.searchParams.get('offset') === '0' ? items : [])
    }
    if (path === '/api/history')
      return json(
        (url.searchParams.get('offset') ?? '0') === '0'
          ? [
              ...historyPosts
                .filter((p) => !log.unhidePost.includes(p.id))
                .map((p) => ({ watched_at: '2026-11-15T00:00:00Z', ...p })),
              ...feed()
                .slice(0, 2)
                .map((v) => ({ ...v, watched_at: '2026-11-15T00:00:00Z' })),
            ]
          : [],
      )
    const hide = path.match(/^\/api\/videos\/([\w-]+)\/hide$/)
    if (hide) {
      log.hide.push(hide[1])
      return json({ ok: true })
    }
    const hidePost = path.match(/^\/api\/posts\/([^/]+)\/hide$/)
    if (hidePost) {
      log.hidePost.push(decodeURIComponent(hidePost[1]))
      return json({ ok: true })
    }
    const unhidePost = path.match(/^\/api\/posts\/([^/]+)\/unhide$/)
    if (unhidePost) {
      log.unhidePost.push(decodeURIComponent(unhidePost[1]))
      return json({ ok: true })
    }
    return json({ error: 'unstubbed ' + path }, 404)
  }

  return { fetch, log, server, groups, channels }
}

export type Server = ReturnType<typeof fakeServer>

/**
 * What the browser was asked to do: the links it was asked to follow (an address and where to
 * open it), the messages the page handed to the app that hosts it, and the loads of the page.
 */
export const browser = {
  followed: [] as { href: string; target: string }[],
  handedOver: [] as Record<string, unknown>[],
  reloads: 0,
}

function follow(event: MouseEvent) {
  const a = (event.target as Element | null)?.closest?.('a')
  if (!a || event.defaultPrevented) return
  // the browser follows the link; record it and stop happy-dom's own navigation
  browser.followed.push({ href: a.href, target: a.target })
  event.preventDefault()
}

function message(event: MessageEvent) {
  if (event.data?.source === 'youtube-sub-feed') browser.handedOver.push(event.data)
}

/** Sets up and tears down each test of the page. */
export function usePage() {
  beforeEach(() => {
    browser.followed = []
    browser.handedOver = []
    browser.reloads = 0
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    // registered on the window, so they run after the page's own handlers on the document
    window.addEventListener('click', follow)
    window.addEventListener('auxclick', follow)
    window.addEventListener('message', message)
    // count reload requests instead of letting the test DOM navigate anew
    const real = window.location
    vi.stubGlobal(
      'location',
      new Proxy({} as Location, {
        get(_, key) {
          if (key === 'reload') return () => void browser.reloads++
          const value = Reflect.get(real, key)
          return typeof value === 'function' ? value.bind(real) : value
        },
      }),
    )
  })

  afterEach(() => {
    cleanup()
    window.removeEventListener('click', follow)
    window.removeEventListener('auxclick', follow)
    window.removeEventListener('message', message)
    delete document.documentElement.dataset.videoHost
    delete document.documentElement.dataset.videoHostUpdate
    delete document.documentElement.dataset.videoHostVersion
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
}

/** Has the address bar show `path`, as a browser that opens it does. */
export function go(path: string) {
  history.pushState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

/**
 * Opens the page at `path` on `server`, as a browser that loads it: `host` marks it as the
 * app that hosts it does (subfeed-browser), and `version` is the release written into it.
 */
export async function open(
  server: Server,
  path = '/',
  { host = false, hostUpdate = false, hostVersion = '', version = server.server.version } = {},
) {
  history.replaceState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
  ;(window as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = version
  if (host) document.documentElement.dataset.videoHost = '1'
  if (hostUpdate) document.documentElement.dataset.videoHostUpdate = '1'
  if (hostVersion) document.documentElement.dataset.videoHostVersion = hostVersion
  vi.stubGlobal('fetch', server.fetch)
  setGroups(server.groups)
  render(App)
  // vi.waitFor keeps to the real clock, also when a test has faked it
  await vi.waitFor(() => expect(document.querySelector('.app:not(.loading)')).not.toBeNull())
}

/** The video cards on the page. */
export const cards = () => [...document.querySelectorAll('.video-card')] as HTMLElement[]

/** The card of the video `id`. */
export const card = (id: string) =>
  cards().find((c) => c.querySelector(`a[href*="${id}"]`)) as HTMLElement

/** Waits until the page shows `count` video cards. */
export const showsCards = (count: number) => vi.waitFor(() => expect(cards()).toHaveLength(count))

/** A touch event of one finger at each of `points`, as the page reads it. */
function touch(
  target: Element,
  type: string,
  points: [number, number][],
  changed: [number, number][] = points,
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const list = (all: [number, number][]) => all.map(([clientX, clientY]) => ({ clientX, clientY }))
  Object.defineProperty(event, 'touches', { value: list(points) })
  Object.defineProperty(event, 'changedTouches', { value: list(changed) })
  target.dispatchEvent(event)
  return event
}

/**
 * A finger drawn over `target` from `from` to `to` in `steps` moves. Returns whether the page
 * took each move for itself, and a function that lifts the finger when `release` is off.
 */
export function drag(
  target: Element,
  from: [number, number],
  to: [number, number],
  { steps = 10, release = true } = {},
) {
  touch(target, 'touchstart', [from])
  const taken: boolean[] = []
  for (let i = 1; i <= steps; i++) {
    const at: [number, number] = [
      from[0] + ((to[0] - from[0]) * i) / steps,
      from[1] + ((to[1] - from[1]) * i) / steps,
    ]
    taken.push(touch(target, 'touchmove', [at]).defaultPrevented)
  }
  const lift = ({ cancel = false } = {}) =>
    touch(target, cancel ? 'touchcancel' : 'touchend', [], [to])
  if (release) lift()
  return { taken, lift }
}

/** The strip a pull opens: its words, and how far open it is. */
export const strip = () => {
  const el = document.querySelector('.pull') as HTMLElement
  return { text: el.textContent?.trim() ?? '', height: parseFloat(el.style.height) || 0 }
}
