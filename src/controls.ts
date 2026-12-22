import type { InputState } from './input'

type Mode = 'glide' | 'walk' | 'swim'

const LOOK_KEY = 'ww-look-speed'
function savedSpeed() {
  try {
    const speed = Number(localStorage.getItem(LOOK_KEY))
    if (speed >= 50 && speed <= 160) return speed
  } catch { /* Browsing with storage blocked. */ }
  return 100
}

/** One owner per control. A second finger can look or change stance without
 * stealing the stick, and a cancelled touch must never trigger an action. */
function bindHold(button: HTMLButtonElement) {
  let id: number | null = null
  const release = () => {
    id = null
    button.classList.remove('active')
  }
  button.addEventListener('pointerdown', e => {
    // A disabled button still hears pointers, so it has to turn them down itself
    if (id !== null || e.button !== 0 || button.disabled) return
    e.preventDefault()
    id = e.pointerId
    button.setPointerCapture(id)
    button.classList.add('active')
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    button.addEventListener(type, e => { if (id === e.pointerId) release() })
  }
  return { release, get held() { return id !== null } }
}

export function createTouchControls(parent: HTMLElement, toggleStance: () => void) {
  const wrap = document.createElement('div')
  wrap.id = 'touch-controls'
  wrap.innerHTML = `
    <div class="look-pad" aria-label="Look"></div>
    <div class="stick stick-move" aria-label="Move">
      <svg class="stick-dial" viewBox="0 0 112 112" aria-hidden="true">
        <circle cx="56" cy="56" r="49" stroke-dasharray="1 8.621" />
        <path d="M49 13 L56 7 L63 13 M7 56h6 M99 56h6 M56 99v6" />
      </svg>
      <div class="stick-bearing"></div>
      <div class="stick-knob"></div><span class="stick-label">MOVE</span>
    </div>
    <div class="touch-actions">
      <button type="button" class="touch-btn" data-act="stance" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <g class="lower"><circle cx="15" cy="4" r="2"/><path d="M16 12l-4-4-6 5 7 3-5 5H3m3-8 11 1 3 7"/></g>
          <g class="stand"><circle cx="12" cy="4" r="2"/><path d="M12 8v6l-4 7m4-7 4 7M5 13l7-5 7 5"/></g>
        </svg>
        <small></small>
      </button>
      <button type="button" class="touch-btn" data-act="rise" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path class="up" d="M6 10l6-6 6 6M12 4v10M3 19q2.25-2 4.5 0t4.5 0 4.5 0 4.5 0"/>
          <path class="flare" d="M2 11a10 8 0 0 1 20 0H2zm1 0 7 8h4l7-8m-14 0 4 8m6-8-4 8"/>
        </svg>
        <small></small>
      </button>
      <button type="button" class="touch-btn touch-dive" data-act="dive" aria-label="Dive" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6 6 6-6M12 20V10M3 5q2.25-2 4.5 0t4.5 0 4.5 0 4.5 0"/></svg>
        <small>Dive</small>
      </button>
    </div>`
  parent.appendChild(wrap)
  const lookPad = wrap.querySelector<HTMLElement>('.look-pad')!
  const stick = wrap.querySelector<HTMLElement>('.stick-move')!
  const label = stick.querySelector<HTMLElement>('.stick-label')!
  const knob = stick.querySelector<HTMLElement>('.stick-knob')!
  const bearing = stick.querySelector<HTMLElement>('.stick-bearing')!
  const riseButton = wrap.querySelector<HTMLButtonElement>('[data-act="rise"]')!
  const diveButton = wrap.querySelector<HTMLButtonElement>('[data-act="dive"]')!
  const stance = wrap.querySelector<HTMLButtonElement>('[data-act="stance"]')!
  const rise = bindHold(riseButton)
  const dive = bindHold(diveButton)
  let mode: Mode | undefined
  let low = false
  let speed = savedSpeed()
  let moveId: number | null = null
  let originX = 0, originY = 0, strafe = 0, forward = 0
  let lookId: number | null = null
  let lookLastX = 0, lookLastY = 0, lookDeltaX = 0, lookDeltaY = 0

  const releaseMove = () => {
    moveId = null
    strafe = forward = 0
    stick.classList.remove('active', 'moving')
    knob.style.transform = ''
  }
  function moveStick(e: PointerEvent) {
    if (moveId !== e.pointerId) return
    const x = e.clientX - originX, y = e.clientY - originY
    const length = Math.hypot(x, y)
    // Six quiet pixels, then a progressively longer stride. Preserve the
    // angle through the full circle so a diagonal never gets a speed boost.
    const throwRatio = Math.min(1, Math.max(0, (length - 6) / 44))
    const strength = throwRatio * (0.46 + 0.54 * throwRatio)
    const scale = strength / Math.max(1, length)
    strafe = x * scale
    forward = -y * scale
    const travel = Math.min(0.68, 34 / Math.max(1, length))
    knob.style.transform = `translate(calc(-50% + ${x * travel}px), calc(-50% + ${y * travel}px))`
    stick.classList.toggle('moving', strength > 0)
    bearing.style.transform = `rotate(${Math.atan2(x, -y)}rad)`
  }
  stick.addEventListener('pointerdown', e => {
    if (moveId !== null || e.button !== 0) return
    e.preventDefault()
    const rect = stick.getBoundingClientRect()
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2
    // A thumb landing near centre starts at rest. A tap on the rim still
    // moves immediately, even before the first drag.
    const bias = Math.min(1, Math.max(0, (50 - Math.hypot(e.clientX - cx, e.clientY - cy)) / 34))
    originX = cx + (e.clientX - cx) * bias
    originY = cy + (e.clientY - cy) * bias
    moveId = e.pointerId
    stick.setPointerCapture(moveId)
    stick.classList.add('active')
    moveStick(e)
  })
  stick.addEventListener('pointermove', moveStick)
  lookPad.addEventListener('pointerdown', e => {
    if (lookId !== null || e.button !== 0) return
    e.preventDefault()
    lookId = e.pointerId
    lookLastX = e.clientX
    lookLastY = e.clientY
    lookPad.setPointerCapture(lookId)
  })
  lookPad.addEventListener('pointermove', e => {
    if (lookId !== e.pointerId) return
    lookDeltaX += e.clientX - lookLastX
    lookDeltaY += e.clientY - lookLastY
    lookLastX = e.clientX
    lookLastY = e.clientY
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    stick.addEventListener(type, e => { if (moveId === e.pointerId) releaseMove() })
    lookPad.addEventListener(type, e => { if (lookId === e.pointerId) lookId = null })
  }

  // Browsers can omit click for a second thumb while the first is walking.
  let stanceId: number | null = null
  stance.addEventListener('pointerdown', e => {
    if (stanceId !== null || e.button !== 0) return
    stanceId = e.pointerId
    stance.setPointerCapture(stanceId)
  })
  stance.addEventListener('pointerup', e => {
    if (stanceId !== e.pointerId) return
    stanceId = null
    const r = stance.getBoundingClientRect()
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) toggleStance()
  })
  stance.addEventListener('lostpointercapture', e => { if (stanceId === e.pointerId) stanceId = null })
  stance.addEventListener('click', e => { if (e.detail === 0) toggleStance() })

  function reset() {
    releaseMove()
    rise.release()
    dive.release()
    stanceId = lookId = null
    lookDeltaX = lookDeltaY = 0
  }
  window.addEventListener('blur', reset)
  window.addEventListener('orientationchange', reset)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() })

  let settle = 0
  function setMode(next: Mode, crouched: boolean) {
    if (mode === next && low === crouched) return
    if (mode === 'glide') {
      // Coming down on water, Dive appears where Flare is being pressed. It waits for that thumb to finish.
      window.clearTimeout(settle)
      diveButton.disabled = true
      settle = window.setTimeout(() => { diveButton.disabled = false }, 1500)
    }
    mode = next
    low = crouched
    rise.release()
    dive.release()
    stanceId = null
    wrap.dataset.mode = mode
    label.textContent = mode === 'glide' ? 'Steer' : mode === 'swim' ? 'Swim' : low ? 'Sneak' : 'Walk'
    stance.hidden = mode !== 'walk'
    stance.classList.toggle('low', low)
    stance.querySelector('small')!.textContent = low ? 'Stand' : 'Crouch'
    riseButton.hidden = mode === 'walk'
    diveButton.hidden = mode !== 'swim'
    riseButton.setAttribute('aria-label', mode === 'glide' ? 'Flare for a soft landing' : 'Swim up')
    riseButton.querySelector('small')!.textContent = mode === 'glide' ? 'Flare' : 'Rise'
  }

  function apply(input: InputState) {
    input.moveStrafe = strafe
    input.moveForward = forward
    // Horizontal turns need more travel than looking up or down. Use summed
    // CSS pixels, independent of display density and rendering frame rate.
    input.lookDeltaX = lookDeltaX * 1.68 * speed / 100
    input.lookDeltaY = lookDeltaY * 1.08 * speed / 100
    lookDeltaX = lookDeltaY = 0
    input.rise = rise.held
    input.dive = dive.held
  }

  function setVisible(on: boolean) {
    if (!on) reset()
    wrap.classList.toggle('visible', on)
    document.body.classList.toggle('touch-ui', on)
  }

  function setLookSpeed(percent: number) {
    speed = percent
    try { localStorage.setItem(LOOK_KEY, String(speed)) } catch { /* Session only. */ }
  }

  return { apply, setVisible, setMode, reset, setLookSpeed, get lookSpeed() { return speed }, root: wrap }
}
