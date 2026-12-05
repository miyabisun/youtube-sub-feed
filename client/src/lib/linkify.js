// Splits plain text into literal text runs and http(s) links, recognising
// YouTube video addresses so the host app can open them like feed cards.

const URL_PATTERN = /https?:\/\/[^\s<>"'`「」『』（）【】〔〕〈〉《》［］｛｝、。]+/g
const TRAILING_PUNCTUATION = /[.,:;!?。、，．！？：；））」』】〕〉》］｝]$/
const CLOSE_TO_OPEN = { ')': '(', ']': '[', '}': '{' }
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
])
const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]+$/

function countChar(str, ch) {
  let count = 0
  for (let i = 0; i < str.length; i++) {
    if (str[i] === ch) count++
  }
  return count
}

function trimUrlCandidate(raw) {
  let candidate = raw
  while (candidate.length > 0) {
    if (TRAILING_PUNCTUATION.test(candidate)) {
      candidate = candidate.slice(0, -1)
      continue
    }
    const last = candidate[candidate.length - 1]
    const open = CLOSE_TO_OPEN[last]
    if (open && countChar(candidate, last) > countChar(candidate, open)) {
      candidate = candidate.slice(0, -1)
      continue
    }
    break
  }
  return candidate
}

function isValidHttpUrl(raw) {
  try {
    const parsed = new URL(raw)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0
    )
  } catch {
    return false
  }
}

/**
 * Extracts a YouTube video target (`{ id, is_short }`) from a watch, shorts,
 * live, or youtu.be URL. Returns null for everything else.
 */
export function parseYouTubeVideo(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null

  const host = parsed.hostname.toLowerCase()
  const segments = parsed.pathname.split('/').filter(Boolean)

  if (host === 'youtu.be') {
    const id = segments[0]
    return id && VIDEO_ID_PATTERN.test(id) ? { id, is_short: 0 } : null
  }

  if (!YOUTUBE_HOSTS.has(host)) return null

  if (parsed.pathname === '/watch') {
    const id = parsed.searchParams.get('v')
    return id && VIDEO_ID_PATTERN.test(id) ? { id, is_short: 0 } : null
  }

  if (segments[0] === 'shorts' && segments[1] && VIDEO_ID_PATTERN.test(segments[1])) {
    return { id: segments[1], is_short: 1 }
  }

  if (segments[0] === 'live' && segments[1] && VIDEO_ID_PATTERN.test(segments[1])) {
    return { id: segments[1], is_short: 0 }
  }

  return null
}

/**
 * Splits plain text into alternating text and http(s) link parts without
 * constructing HTML strings.
 */
export function splitTextLinks(text) {
  if (!text) return []

  const parts = []
  let lastIndex = 0

  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index
    const raw = match[0]
    const candidate = trimUrlCandidate(raw)

    if (!isValidHttpUrl(candidate)) continue

    if (start > lastIndex) {
      parts.push({ type: 'text', text: text.slice(lastIndex, start) })
    }

    parts.push({
      type: 'link',
      text: candidate,
      href: candidate,
      video: parseYouTubeVideo(candidate),
    })

    lastIndex = start + candidate.length
  }

  if (lastIndex < text.length) {
    parts.push({ type: 'text', text: text.slice(lastIndex) })
  }

  return parts
}
