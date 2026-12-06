<script>
  import { relativeTime } from '$lib/relative-time.js'
  import { link } from '$lib/router.svelte.js'
  import ClampedText from '$lib/components/ClampedText.svelte'
  import { handOver } from '$lib/video-host.js'
  import { youtubePostUrl } from '$lib/youtube-url.js'

  let { post, onhide = null, onrestore = null } = $props()

  let pending = $state(false)
  let postUrl = $derived(youtubePostUrl(post.id))
  let postTarget = $derived({ kind: 'post', id: post.id })
  let openLabel = $derived(
    post.channel_title ? `${post.channel_title}の投稿をYouTubeで開く` : '投稿をYouTubeで開く',
  )

  function handleOpen(event) {
    handOver(event, postTarget)
  }

  async function changeVisibility() {
    if (pending) return
    pending = true
    try {
      await (onrestore ?? onhide)(post.id)
    } finally {
      pending = false
    }
  }
</script>

<article class="post-card">
  <a
    class="post-link"
    href={postUrl}
    target="_blank"
    rel="noopener"
    aria-label={openLabel}
    onclick={handleOpen}
  ></a>
  <div class="meta">
    {#if post.channel_thumbnail}
      <img class="avatar" src={post.channel_thumbnail} alt="" loading="lazy" />
    {/if}
    <a class="channel" href={link(`/channel/${post.channel_id}`)}>{post.channel_title}</a>
    <span class="time">{relativeTime(post.published_at)}</span>
    {#if onhide || onrestore}
      <button
        class="post-state"
        class:restore={!!onrestore}
        disabled={pending}
        onclick={changeVisibility}
      >
        {onrestore ? '復元' : 'もう見た'}
      </button>
    {/if}
  </div>
  {#if post.content}
    <ClampedText text={post.content} />
  {/if}
  {#if post.images.length === 1}
    <img class="image single" src={post.images[0]} alt="投稿の画像" loading="lazy" />
  {:else if post.images.length > 1}
    <div class="images">
      {#each post.images as src, i (`${i}:${src}`)}
        <a
          class="image-link"
          href={postUrl}
          target="_blank"
          rel="noopener"
          tabindex="-1"
          onclick={handleOpen}
        >
          <img
            class="image"
            {src}
            alt={`投稿の画像 ${i + 1}/${post.images.length}`}
            loading="lazy"
          />
        </a>
      {/each}
    </div>
  {/if}
</article>

<style lang="sass">
.post-card
	position: relative
	display: flex
	flex-direction: column
	gap: var(--sp-2)
	padding: var(--sp-3)
	background: var(--c-surface)
	border: 1px solid var(--c-border)
	border-radius: var(--radius-md)
	min-width: 0

	&:has(.post-link:hover, .image-link:hover)
		border-color: var(--c-text-muted)

.post-link
	position: absolute
	inset: 0
	z-index: 1
	border-radius: inherit

.meta
	display: flex
	align-items: center
	gap: var(--sp-2)
	font-size: var(--fs-xs)
	color: var(--c-text-sub)
	min-width: 0

.avatar
	width: 24px
	height: 24px
	border-radius: var(--radius-full)
	flex-shrink: 0

.channel
	position: relative
	z-index: 2
	color: var(--c-text-sub)
	overflow: hidden
	text-overflow: ellipsis
	white-space: nowrap

	&:hover
		color: var(--c-text)
		text-decoration: underline

.time
	color: var(--c-text-muted)
	flex-shrink: 0

.post-state
	position: relative
	z-index: 2
	flex-shrink: 0
	margin-left: auto
	padding: var(--sp-1) var(--sp-3)
	background: var(--c-overlay-1)
	color: var(--c-text-sub)
	border: 1px solid var(--c-border)
	border-radius: var(--radius-sm)
	font-size: var(--fs-xs)
	cursor: pointer
	opacity: 0.7

	&::before
		content: ''
		position: absolute
		top: -12px
		right: -8px
		bottom: -12px
		left: -8px

	&:hover
		background: var(--c-danger-bg)
		color: var(--c-danger)
		border-color: var(--c-danger-border)
		opacity: 1

	&.restore:hover
		background: var(--c-accent-bg)
		color: var(--c-text)
		border-color: var(--c-accent-border)

	&:disabled
		opacity: 0.5
		cursor: wait

.image
	display: block
	width: 100%
	border-radius: var(--radius-md)
	background: var(--c-overlay-1)
	object-fit: cover

.single
	max-height: 360px
	object-fit: contain

.images
	position: relative
	z-index: 2
	display: flex
	gap: var(--sp-2)
	overflow-x: auto
	overscroll-behavior-x: contain
	scroll-snap-type: x mandatory

.image-link
	display: block
	flex: 0 0 85%
	max-width: 360px
	scroll-snap-align: start
	border-radius: var(--radius-md)
	overflow: hidden

	.image
		aspect-ratio: 1

@media (min-width: 768px)
	.single
		max-height: 280px

	.image-link
		max-width: 280px
</style>
