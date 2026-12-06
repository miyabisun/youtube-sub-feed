/** Where a channel post lives on YouTube itself. */
export function youtubePostUrl(id) {
  return `https://www.youtube.com/post/${encodeURIComponent(id)}`
}

/** Where a video or post lives on YouTube itself. */
export function youtubeUrl(item) {
  if (item.kind === 'post') return youtubePostUrl(item.id)
  if (item.is_short) return `https://www.youtube.com/shorts/${item.id}`
  return `https://www.youtube.com/watch?v=${item.id}`
}
