const widgetColorPattern =
  /^(?:#[0-9a-f]{6}(?:[0-9a-f]{2})?|rgba\(\s*(?:\d{1,3}\s*,\s*){3}(?:0(?:\.\d+)?|1(?:\.0+)?)\s*\))$/i
const tickerKeys = Array.from({ length: 20 }, (_, index) =>
  index ? 'message' + (index + 1) : 'message',
)

function tickerMessages(settings = {}) {
  return tickerKeys
    .map(
      (key) =>
        settings[key] ??
        (key === 'message'
          ? 'Chegou agora? Siga o canal e participe do chat!'
          : undefined),
    )
    .filter((value) => value !== undefined)
}

export function mountTicker(canvas, settings) {
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    Object.values(settings).some((v) => typeof v !== 'string')
  )
    throw Error('Faixa inválida')

  const number = (key, fallback, min, max) => {
    const value = Number(settings[key])
    return Number.isFinite(value)
      ? Math.max(min, Math.min(max, value))
      : fallback
  }
  const color = (key, fallback) =>
    widgetColorPattern.test(settings[key]) ? settings[key] : fallback
  const accent = color('accent', '#ff904d')
  const messages = tickerMessages(settings)
    .map((text) => text.trim().replace(/[\r\n]+/g, ' '))
    .filter(Boolean)
  const node = document.createElement('div')
  node.id = 'ticker'
  let observer, animation
  const dispose = () => {
    observer?.disconnect()
    animation?.cancel()
    node.replaceWith(canvas)
  }
  canvas.replaceWith(node)
  Object.assign(node.style, {
    display: 'flex',
    whiteSpace: 'pre',
    color: color('color', '#ffffff'),
    backgroundColor:
      settings.background === '0' ? 'transparent' : color('fill', '#100f20eb'),
    borderRadius: number('radius', 0, 0, 40) + 'px',
    fontFamily: ['Arial', 'Georgia', 'Impact', 'monospace'].includes(
      settings.font,
    )
      ? settings.font
      : 'system-ui',
    fontSize: number('size', 32, 10, 64) + 'px',
    lineHeight: '1.15',
    fontWeight: settings.bold === '0' ? '400' : '700',
    fontStyle: settings.italic === '1' ? 'italic' : 'normal',
  })
  if (settings.badge?.trim()) {
    const badge = document.createElement('span')
    badge.textContent = settings.badge.slice(0, 32)
    Object.assign(badge.style, {
      backgroundColor: accent,
      color: color('badgeColor', '#15121c'),
      display: 'grid',
      alignItems: 'center',
      paddingInline: '0.8em',
      maxWidth: '40%',
      overflow: 'hidden',
      fontSize: '0.85em',
    })
    node.append(badge)
  }
  const clip = document.createElement('div')
  Object.assign(clip.style, {
    flex: '1',
    display: 'flex',
    overflow: 'hidden',
    alignItems: 'center',
    textShadow: settings.shadow === '0' ? 'none' : '0 2px 4px #000b',
  })
  node.append(clip)
  if (!messages.length) {
    if (!settings.badge?.trim()) node.style.display = 'none'
    return dispose
  }
  const fixed = settings.direction === 'fixed'
  const track = document.createElement('div')
  clip.append(track)
  const period = document.createElement('div')
  const separator = document.createElement('span')
  separator.textContent = (settings.separator ?? '✦').slice(0, 16)
  separator.style.color = accent
  separator.style.paddingInline = number('gap', 80, 0, 400) / 2 + 'px'
  messages.forEach((message, index) => {
    period.append(message)
    if (!fixed || index < messages.length - 1)
      period.append(separator.cloneNode(true))
  })
  track.append(period)
  if (fixed) {
    track.style.width = '100%'
    Object.assign(period.style, {
      textAlign: 'center',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    })
    return dispose
  }
  track.style.flex = 'none'
  track.style.display = 'flex'
  period.style.flex = 'none'
  observer = new ResizeObserver(() => {
    track.replaceChildren(period)
    const width = parseFloat(getComputedStyle(period).width)
    if (!(width > 0) || !clip.clientWidth) return
    for (
      let i = 0;
      i < Math.min(2048, Math.ceil(clip.clientWidth / width));
      i++
    ) {
      const copy = period.cloneNode(true)
      copy.setAttribute('aria-hidden', 'true')
      track.append(copy)
    }
    if (animation) return
    animation = track.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-' + width + 'px)' },
      ],
      {
        duration: (width * 1000) / number('speed', 100, 10, 600),
        iterations: Infinity,
        direction: settings.direction === 'right' ? 'reverse' : 'normal',
      },
    )
  })
  observer.observe(clip)

  return dispose
}
