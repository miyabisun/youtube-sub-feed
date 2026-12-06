import { describe, test, expect } from 'vitest'
import {
  canCheckHostUpdate,
  checkUpdateMessage,
  handsOver,
  hasVideoHost,
  hostVersion,
  openVideoMessage,
} from './video-host.js'

describe('hasVideoHost', () => {
  const root = (dataset) => ({ dataset })

  test('is true only when the host marked the page', () => {
    expect(hasVideoHost(root({ videoHost: '1' }))).toBe(true)
    expect(hasVideoHost(root({}))).toBe(false)
    expect(hasVideoHost(root({ videoHost: '' }))).toBe(false)
  })

  test('is false where there is no document at all', () => {
    expect(hasVideoHost(undefined)).toBe(false)
  })
})

describe('handsOver', () => {
  const hosted = { dataset: { videoHost: '1' } }
  const plain = { dataset: {} }

  test('hands a plain primary click to the host', () => {
    expect(handsOver({ type: 'click', button: 0 }, hosted)).toBe(true)
  })

  test('leaves new-tab gestures to the browser even in the host', () => {
    expect(handsOver({ type: 'click', button: 0, ctrlKey: true }, hosted)).toBe(false)
    expect(handsOver({ type: 'click', button: 0, metaKey: true }, hosted)).toBe(false)
    expect(handsOver({ type: 'click', button: 0, shiftKey: true }, hosted)).toBe(false)
    expect(handsOver({ type: 'click', button: 0, altKey: true }, hosted)).toBe(false)
    expect(handsOver({ type: 'auxclick', button: 1 }, hosted)).toBe(false)
  })

  test('hands nothing over in an ordinary browser, where the link opens YouTube', () => {
    expect(handsOver({ type: 'click', button: 0 }, plain)).toBe(false)
  })
})

describe('openVideoMessage', () => {
  test('names the video and where it lives on YouTube', () => {
    expect(openVideoMessage({ id: 'stw7lYY3W3I', is_short: 0 })).toEqual({
      source: 'youtube-sub-feed',
      type: 'open-video',
      id: 'stw7lYY3W3I',
      url: 'https://www.youtube.com/watch?v=stw7lYY3W3I',
    })
  })

  test('sends a Short to its Shorts address', () => {
    expect(openVideoMessage({ id: 'abc', is_short: 1 }).url).toBe(
      'https://www.youtube.com/shorts/abc',
    )
  })

  test('sends a channel post to its YouTube post address', () => {
    expect(openVideoMessage({ kind: 'post', id: 'Ugkx123' })).toEqual({
      source: 'youtube-sub-feed',
      type: 'open-video',
      id: 'Ugkx123',
      url: 'https://www.youtube.com/post/Ugkx123',
    })
  })
})

describe('canCheckHostUpdate', () => {
  const root = (dataset) => ({ dataset })

  test('is true only when both host and host update markers are set', () => {
    expect(canCheckHostUpdate(root({ videoHost: '1', videoHostUpdate: '1' }))).toBe(true)
    expect(canCheckHostUpdate(root({ videoHost: '1' }))).toBe(false)
    expect(canCheckHostUpdate(root({ videoHostUpdate: '1' }))).toBe(false)
    expect(canCheckHostUpdate(root({}))).toBe(false)
    expect(canCheckHostUpdate(undefined)).toBe(false)
  })
})

describe('hostVersion', () => {
  const root = (dataset) => ({ dataset })

  test('returns trimmed host version or null when absent', () => {
    expect(hostVersion(root({ videoHostVersion: '0.1.16' }))).toBe('0.1.16')
    expect(hostVersion(root({ videoHostVersion: '  0.1.16  ' }))).toBe('0.1.16')
    expect(hostVersion(root({ videoHostVersion: '' }))).toBe(null)
    expect(hostVersion(root({}))).toBe(null)
    expect(hostVersion(undefined)).toBe(null)
  })
})

describe('checkUpdateMessage', () => {
  test('builds the check-update postMessage payload', () => {
    expect(checkUpdateMessage()).toEqual({
      source: 'youtube-sub-feed',
      type: 'check-update',
    })
  })
})
