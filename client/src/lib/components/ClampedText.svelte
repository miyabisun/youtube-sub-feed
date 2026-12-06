<script>
  import { splitTextLinks } from '$lib/linkify.js'
  import { handOver } from '$lib/video-host.js'

  // Plain text with its line breaks kept, clamped to a few lines behind an
  // inline expand link. The link appears only when the text actually overflows.
  let { text } = $props()

  let parts = $derived(splitTextLinks(text))
  let body = $state(null)
  let clamped = $state(false)
  let expanded = $state(false)

  $effect(() => {
    if (!body || expanded) return
    const measure = () => (clamped = body.scrollHeight > body.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    return () => observer.disconnect()
  })
</script>

<p class="content" class:expanded bind:this={body}>
  {#each parts as part, i (i)}{#if part.type === 'link'}<a
        class="link"
        href={part.href}
        target="_blank"
        rel="noopener noreferrer"
        onclick={part.video ? (event) => handOver(event, part.video) : undefined}>{part.text}</a
      >{:else}{part.text}{/if}{/each}
</p>
{#if clamped || expanded}
  <button class="more" onclick={() => (expanded = !expanded)} aria-expanded={expanded}>
    {expanded ? '閉じる' : '続きを読む'}
  </button>
{/if}

<style lang="sass">
.content
	margin: 0
	white-space: pre-wrap
	overflow-wrap: anywhere
	line-height: 1.6
	display: -webkit-box
	-webkit-line-clamp: 6
	-webkit-box-orient: vertical
	overflow: hidden

	&.expanded
		display: block
		-webkit-line-clamp: unset

.link
	position: relative
	z-index: 2
	color: var(--c-link)
	text-decoration: underline
	text-underline-offset: 2px

.more
	position: relative
	z-index: 2
	align-self: flex-start
	padding: 0
	background: none
	border: none
	color: var(--c-link)
	font-size: var(--fs-sm)
	cursor: pointer

@media (min-width: 768px)
	.content:not(.expanded)
		-webkit-line-clamp: 4
</style>
