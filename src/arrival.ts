/** Small, recoverable instructions. The world takes over once you can move. */
export type TravelMode = 'glide' | 'walk' | 'swim' | 'dive'

export function createArrival(app: HTMLElement, opts: { drop: boolean; touch: () => boolean; enabled: boolean }) {
  const hint = document.createElement('div')
  hint.id = 'control-hint'
  hint.setAttribute('role', 'status')
  hint.setAttribute('aria-live', 'polite')
  hint.innerHTML = '<span class="control-context"></span><span class="control-copy"></span>'
  const context = hint.querySelector<HTMLElement>('.control-context')!
  const copy = hint.querySelector<HTMLElement>('.control-copy')!

  const help = document.createElement('button')
  help.id = 'sea-help'
  help.type = 'button'
  help.textContent = '?'
  help.setAttribute('aria-label', 'Show movement controls')
  help.title = 'Movement controls · H'
  if (opts.enabled) app.append(hint, help)

  let mode: TravelMode | '' = ''
  let wasTouch = opts.touch()
  let remaining = 0
  let alive = 0
  const seen = new Set<TravelMode>()
  let automatic = false

  function show(seconds = 9) {
    if (!opts.enabled) return
    remaining = seconds
    automatic = false
    hint.classList.add('on')
    hint.removeAttribute('aria-hidden')
  }

  function describe(next: TravelMode) {
    const touch = opts.touch()
    context.textContent = next === 'glide' ? 'THE WAY DOWN' : next === 'walk' ? 'ASHORE' : next === 'dive' ? 'BELOW THE SURFACE' : 'ON THE WATER'
    const instructions = touch ? {
      glide: 'Stick to steer · drag to look · hold Flare near the sand',
      walk: 'Ease the stick to walk slowly · drag to look',
      swim: 'Use the stick to swim · hold Dive to go under',
      dive: 'Hold Rise to surface · drag to look around',
    } : {
      glide: 'A / D steer · W / S change speed · Space flares near the sand',
      walk: 'WASD to walk · C to crouch or stand · click to look · Esc to release',
      swim: 'WASD to swim · Shift to dive · click to look',
      dive: 'Space to rise · Shift to dive · WASD to swim',
    }
    copy.textContent = instructions[next]
    wasTouch = touch
  }

  help.addEventListener('click', () => show(12))
  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return
    if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) show(12)
  })

  function update(dt: number, next: TravelMode, moving: boolean) {
    alive += dt
    if (next !== mode || wasTouch !== opts.touch()) {
      if (wasTouch !== opts.touch()) seen.clear()
      mode = next
      describe(next)
      if (!seen.has(next)) {
        show(next === 'glide' ? 16 : 8)
        seen.add(next)
        automatic = true
      } else remaining = 0
    }
    // Let players see their feet and the reef once they're underway.
    if (moving && automatic && next !== 'glide') remaining = Math.min(remaining, 1.5)
    // Keep the opening landscape free for a moment before teaching the controls.
    hint.classList.toggle('on', remaining > 0 && (!automatic || !opts.drop || next !== 'glide' || alive > 3.5))
    remaining = Math.max(0, remaining - dt)
    if (!remaining) hint.setAttribute('aria-hidden', 'true')
  }

  function dismiss() {
    remaining = 0
    hint.classList.remove('on')
    hint.setAttribute('aria-hidden', 'true')
  }
  return { update, show, dismiss }
}
