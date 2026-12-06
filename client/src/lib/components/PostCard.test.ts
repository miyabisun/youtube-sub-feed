import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import PostCard from './PostCard.svelte'

const basePost = {
  kind: 'post',
  id: 'UgkxPost123',
  channel_id: 'UCxxxxxxxxxxxxxxxxxxxxxx',
  channel_title: 'テストチャンネル',
  channel_thumbnail: null,
  published_at: '2026-11-14T00:00:00Z',
  content: 'お知らせ https://example.com/info と https://youtu.be/stw7lYY3W3I',
  images: [],
}

describe('PostCard', () => {
  const followed: { href: string; target: string; rel: string | null }[] = []
  const handedOver: Record<string, unknown>[] = []

  function onFollow(event: MouseEvent) {
    const a = (event.target as Element | null)?.closest?.('a')
    if (!a || event.defaultPrevented) return
    followed.push({
      href: a.getAttribute('href') ?? '',
      target: a.target,
      rel: a.getAttribute('rel'),
    })
    event.preventDefault()
  }

  function onMessage(event: MessageEvent) {
    if (event.data?.source === 'youtube-sub-feed') handedOver.push(event.data)
  }

  beforeEach(() => {
    followed.length = 0
    handedOver.length = 0
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    window.addEventListener('click', onFollow)
    window.addEventListener('message', onMessage)
  })

  afterEach(() => {
    cleanup()
    window.removeEventListener('click', onFollow)
    window.removeEventListener('message', onMessage)
    delete document.documentElement.dataset.videoHost
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  test('omits the reply button and opens the YouTube post page from the card link', async () => {
    const { container } = render(PostCard, {
      props: { post: basePost, onhide: vi.fn() },
    })

    expect(container.querySelector('.actions')).toBeNull()
    expect(container.querySelector('.reply')).toBeNull()
    expect(screen.queryByRole('link', { name: /返信/ })).toBeNull()

    const cardLink = container.querySelector('a.post-link') as HTMLAnchorElement | null
    expect(cardLink).not.toBeNull()
    expect(cardLink?.getAttribute('href')).toBe('https://www.youtube.com/post/UgkxPost123')
    expect(cardLink?.getAttribute('target')).toBe('_blank')
    expect(cardLink?.getAttribute('rel')).toBe('noopener')
    expect(cardLink?.getAttribute('aria-label')).toContain('テストチャンネル')

    await fireEvent.click(cardLink!)
    expect(followed).toEqual([
      {
        href: 'https://www.youtube.com/post/UgkxPost123',
        target: '_blank',
        rel: 'noopener',
      },
    ])
    expect(handedOver).toEqual([])
  })

  test('hands the post over to subfeed-browser on a plain tap, and keeps new-tab gestures with the browser', async () => {
    document.documentElement.dataset.videoHost = '1'
    const { container } = render(PostCard, {
      props: {
        post: {
          ...basePost,
          images: ['https://example.com/1.png', 'https://example.com/2.png'],
        },
      },
    })

    const cardLink = container.querySelector('a.post-link') as HTMLAnchorElement
    await fireEvent.click(cardLink)
    await waitFor(() => expect(handedOver).toHaveLength(1))
    expect(handedOver[0]).toEqual({
      source: 'youtube-sub-feed',
      type: 'open-video',
      id: 'UgkxPost123',
      url: 'https://www.youtube.com/post/UgkxPost123',
    })
    expect(followed).toEqual([])

    const imageLinks = [...container.querySelectorAll('.images a.image-link')]
    expect(imageLinks).toHaveLength(2)
    await fireEvent.click(imageLinks[1])
    await waitFor(() => expect(handedOver).toHaveLength(2))
    expect(handedOver[1]).toEqual({
      source: 'youtube-sub-feed',
      type: 'open-video',
      id: 'UgkxPost123',
      url: 'https://www.youtube.com/post/UgkxPost123',
    })
    expect(followed).toEqual([])

    await fireEvent.click(cardLink, { ctrlKey: true })
    expect(followed).toEqual([
      {
        href: 'https://www.youtube.com/post/UgkxPost123',
        target: '_blank',
        rel: 'noopener',
      },
    ])
    expect(handedOver).toHaveLength(2)
  })

  test('keeps channel link, inline links, expand toggle, and hide/restore actions independent from card navigation', async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240)
    const clientSpy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120)
    const onhide = vi.fn()
    const onrestore = vi.fn()
    try {
      const { container, rerender } = render(PostCard, {
        props: {
          post: {
            ...basePost,
            content: '1行目 https://example.com/info\n2\n3\n4\n5\n6\n7行目',
          },
          onhide,
        },
      })

      await fireEvent.click(container.querySelector('a.channel')!)
      expect(followed.at(-1)?.href).toBe(`/channel/${basePost.channel_id}`)

      await fireEvent.click(screen.getByRole('link', { name: 'https://example.com/info' }))
      expect(followed.at(-1)?.href).toBe('https://example.com/info')

      const beforeExpand = followed.length
      await fireEvent.click(screen.getByRole('button', { name: '続きを読む' }))
      expect(screen.getByRole('button', { name: '閉じる' })).toBeTruthy()
      expect(followed).toHaveLength(beforeExpand)

      await fireEvent.click(screen.getByRole('button', { name: 'もう見た' }))
      expect(onhide).toHaveBeenCalledWith(basePost.id)
      expect(followed).toHaveLength(beforeExpand)

      await rerender({ post: basePost, onhide: null, onrestore })
      await fireEvent.click(screen.getByRole('button', { name: '復元' }))
      expect(onrestore).toHaveBeenCalledWith(basePost.id)
      expect(followed).toHaveLength(beforeExpand)
    } finally {
      scrollSpy.mockRestore()
      clientSpy.mockRestore()
    }
  })
})
