// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import ClampedText from './ClampedText.svelte'

describe('ClampedText', () => {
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
  })

  test('renders URLs as links and escapes HTML text safely', () => {
    const { container } = render(ClampedText, {
      props: {
        text: '<script>alert(1)</script>\n詳細は（https://example.com/a）と https://youtu.be/abc。',
      },
    })

    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('p.content')?.textContent).toBe(
      '<script>alert(1)</script>\n詳細は（https://example.com/a）と https://youtu.be/abc。',
    )

    const links = [...container.querySelectorAll('a')]
    expect(links.map((a) => a.textContent)).toEqual([
      'https://example.com/a',
      'https://youtu.be/abc',
    ])
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank')
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    }
  })

  test('opens YouTube video links in a new tab in an ordinary browser and hands over in a video host', async () => {
    const { container, rerender } = render(ClampedText, {
      props: {
        text: '動画 https://youtu.be/stw7lYY3W3I と https://www.youtube.com/shorts/shortId1234 と https://example.com/x',
      },
    })

    const links = [...container.querySelectorAll('a')]
    await fireEvent.click(links[0])
    expect(followed).toEqual([
      {
        href: 'https://youtu.be/stw7lYY3W3I',
        target: '_blank',
        rel: 'noopener noreferrer',
      },
    ])
    expect(handedOver).toEqual([])

    document.documentElement.dataset.videoHost = '1'
    await rerender({
      text: '動画 https://youtu.be/stw7lYY3W3I と https://www.youtube.com/shorts/shortId1234 と https://example.com/x',
    })
    followed.length = 0

    const hostLinks = [...container.querySelectorAll('a')]
    await fireEvent.click(hostLinks[0])
    await fireEvent.click(hostLinks[1])
    await fireEvent.click(hostLinks[2])

    await waitFor(() => expect(handedOver).toHaveLength(2))
    expect(handedOver).toEqual([
      {
        source: 'youtube-sub-feed',
        type: 'open-video',
        id: 'stw7lYY3W3I',
        url: 'https://www.youtube.com/watch?v=stw7lYY3W3I',
      },
      {
        source: 'youtube-sub-feed',
        type: 'open-video',
        id: 'shortId1234',
        url: 'https://www.youtube.com/shorts/shortId1234',
      },
    ])
    expect(followed).toEqual([
      { href: 'https://example.com/x', target: '_blank', rel: 'noopener noreferrer' },
    ])
  })

  test('links remain clickable while clamped and after expanding', async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(240)
    const clientSpy = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120)
    try {
      const view = render(ClampedText, {
        props: {
          text: '1行目 https://example.com/top\n2\n3\n4\n5\n6\n7行目 https://example.com/bottom',
        },
      })

      const topLink = view.getByRole('link', { name: 'https://example.com/top' })
      await fireEvent.click(topLink)
      expect(followed.at(-1)?.href).toBe('https://example.com/top')

      const more = screen.getByRole('button', { name: '続きを読む' })
      await fireEvent.click(more)
      expect(screen.getByRole('button', { name: '閉じる' })).toBeTruthy()

      const bottomLink = view.getByRole('link', { name: 'https://example.com/bottom' })
      await fireEvent.click(bottomLink)
      expect(followed.at(-1)?.href).toBe('https://example.com/bottom')
    } finally {
      scrollSpy.mockRestore()
      clientSpy.mockRestore()
    }
  })
})
