import { describe, test, expect } from 'vitest'
import { youtubePostUrl, youtubeUrl } from './youtube-url.js'

describe('youtubePostUrl', () => {
  test('links a post to its YouTube post page and encodes special characters', () => {
    expect(youtubePostUrl('Ugkx3dqOdBTxo7aos-jSj7q9BhAHWQOM_bQn')).toBe(
      'https://www.youtube.com/post/Ugkx3dqOdBTxo7aos-jSj7q9BhAHWQOM_bQn',
    )
    expect(youtubePostUrl('post/with?chars')).toBe(
      'https://www.youtube.com/post/post%2Fwith%3Fchars',
    )
  })
})

describe('youtubeUrl', () => {
  test('links a regular video to its watch page', () => {
    expect(youtubeUrl({ id: 'stw7lYY3W3I' })).toBe('https://www.youtube.com/watch?v=stw7lYY3W3I')
  })

  test('links a Short to the Shorts player', () => {
    expect(youtubeUrl({ id: 'stw7lYY3W3I', is_short: 1 })).toBe(
      'https://www.youtube.com/shorts/stw7lYY3W3I',
    )
  })

  test('links a channel post to its YouTube post page', () => {
    expect(youtubeUrl({ kind: 'post', id: 'Ugkx3dqOdBTxo7aos' })).toBe(
      'https://www.youtube.com/post/Ugkx3dqOdBTxo7aos',
    )
  })
})
