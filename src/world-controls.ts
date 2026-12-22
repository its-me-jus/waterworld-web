import './world-controls.css'
import type { ClimateClock, WeatherChoice } from './climate'
import { quality, setDetailChoice, type DetailChoice } from './quality'

const destinations = {
  beach: 'Landing cove', reef: 'Coral gardens', camp: 'Campfire', forest: 'Rainforest',
  lagoon: 'Lagoon', wreck: 'Wanderer wreck', rock: 'Wanderer’s rock', caves: 'Tidal caves', sunset: 'Sunset view',
}
const visits = { fishing: 'Fishing', gathering: 'Gathering', shelter: 'Storm camp' }
export type Destination = keyof typeof destinations | keyof typeof visits

export function readDestination(name: string | null): Destination | undefined {
  return name && (Object.hasOwn(destinations, name) || Object.hasOwn(visits, name)) ? name as Destination : undefined
}

export function createWorldControls(app: HTMLElement, actions: {
  touch: { readonly lookSpeed: number; setLookSpeed: (speed: number) => void }
  getMinutes: () => number
  setMinutes: (minutes: number) => void
  climate: Pick<ClimateClock, 'getWeather' | 'setWeather' | 'flashesOn' | 'setFlashes'>
  travelTo: (place: Destination) => void
  setTracking: (on: boolean) => void
}) {
  const toggle = document.createElement('button')
  toggle.id = 'world-toggle'
  toggle.type = 'button'
  toggle.textContent = 'World'
  toggle.title = 'World controls · G'
  toggle.setAttribute('aria-haspopup', 'dialog')
  toggle.setAttribute('aria-controls', 'world-panel')
  toggle.setAttribute('aria-expanded', 'false')

  const panel = document.createElement('dialog')
  panel.id = 'world-panel'
  panel.setAttribute('aria-labelledby', 'world-heading')
  panel.innerHTML = `
    <header><div><small>WATERWORLD</small><h2 id="world-heading">World controls</h2></div>
      <button type="button" class="world-close" aria-label="Close world controls">×</button></header>
    <section><div class="world-clock"><label for="world-hour">Time of day</label><output for="world-hour"></output></div>
      <input id="world-hour" type="range" min="0" max="1439" step="1">
      <div class="world-times"></div></section>
    <section class="weather-controls">
      <div class="world-clock"><h3>Weather</h3>
        <label class="flash-choice"><input type="checkbox" id="lightning-flashes">Lightning flashes</label>
      </div>
      <div class="world-weather" role="group" aria-label="Weather"></div>
    </section>
    <section><h3>Island life</h3>
      <p class="world-note">Jump to high tide, dusk or a rainy evening.</p>
      <div class="world-visits"></div></section>
    <section><h3>Travel to</h3><div class="world-places"></div></section>
    <section><h3>Camera</h3><div class="world-places">
      <button type="button" id="track-diver" aria-pressed="false">Track diver</button>
    </div>
    <div class="world-look">
      <div class="world-clock"><label for="look-speed">Swipe sensitivity</label><output for="look-speed"></output></div>
      <input id="look-speed" type="range" min="50" max="160" step="5">
    </div></section>
    <section><h3>Detail</h3><p id="world-quality-note" class="world-note"></p><div class="world-detail"></div></section>`
  app.append(toggle, panel)
  const slider = panel.querySelector<HTMLInputElement>('#world-hour')!
  const readout = panel.querySelector<HTMLOutputElement>('output[for="world-hour"]')!
  const sensitivity = panel.querySelector<HTMLInputElement>('#look-speed')!
  const percent = panel.querySelector<HTMLOutputElement>('output[for="look-speed"]')!
  sensitivity.value = String(actions.touch.lookSpeed)
  const showSpeed = () => {
    percent.value = sensitivity.value + '%'
    sensitivity.setAttribute('aria-valuetext', percent.value)
  }
  showSpeed()
  sensitivity.oninput = () => {
    showSpeed()
    actions.touch.setLookSpeed(sensitivity.valueAsNumber)
  }
  let editing = false
  function showMinutes(minutes: number) {
    const time = [Math.floor(minutes / 60), minutes % 60].map(v => String(v).padStart(2, '0')).join(':')
    slider.value = String(minutes)
    readout.value = time
    slider.setAttribute('aria-valuetext', time)
  }
  function setTime(minutes: number) {
    actions.setMinutes(minutes)
    showMinutes(minutes)
  }
  slider.oninput = () => { editing = true; showMinutes(slider.valueAsNumber) }
  slider.onchange = () => { setTime(slider.valueAsNumber); editing = false }
  slider.onpointercancel = () => { editing = false }
  function addButton(group: Element, label: string, act: () => void) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.onclick = act
    group.append(button)
    return button
  }
  const times = panel.querySelector('.world-times')!
  const dusk = 1077
  for (const [label, minutes] of Object.entries({ Dawn: 375, Noon: 720, Dusk: dusk, Night: 1320 })) {
    addButton(times, label, () => setTime(minutes))
  }
  const weather = panel.querySelector('.world-weather')!
  const { climate } = actions
  const flashes = panel.querySelector<HTMLInputElement>('#lightning-flashes')!
  flashes.onchange = () => climate.setFlashes(flashes.checked)
  const choices: [WeatherChoice, string][] = [['auto', 'Natural'], ['clear', 'Clear'], ['storm', 'Storm']]
  for (const [choice, label] of choices) {
    const button = addButton(weather, label, () => {
      climate.setWeather(choice)
      panel.close()
    })
    button.dataset.weather = choice
  }
  const places = panel.querySelector('.world-places')!
  const track = panel.querySelector<HTMLButtonElement>('#track-diver')!
  track.onclick = () => {
    const on = track.getAttribute('aria-pressed') !== 'true'
    track.setAttribute('aria-pressed', String(on))
    track.textContent = on ? 'First person' : 'Track diver'
    actions.setTracking(on)
    panel.close()
  }
  for (const place of Object.keys(visits) as (keyof typeof visits)[]) {
    addButton(panel.querySelector('.world-visits')!, visits[place], () => {
      if (track.getAttribute('aria-pressed') === 'true') {
        track.setAttribute('aria-pressed', 'false')
        track.textContent = 'Track diver'
        actions.setTracking(false)
      }
      actions.travelTo(place)
      panel.close()
    })
  }
  for (const place of Object.keys(destinations) as (keyof typeof destinations)[]) {
    addButton(places, destinations[place], () => {
      if (place === 'sunset') setTime(dusk)
      actions.travelTo(place)
      panel.close()
    })
  }

  // How much island this machine is drawing, and a way to overrule the guess.
  // The world is built once at one budget, so a change reloads it.
  const picked = quality()
  panel.querySelector('#world-quality-note')!.textContent =
    `${picked.detail === 'full' ? 'Full island' : 'Lighter island'} (${picked.reason}). Changing this reloads the world.`
  const detail = panel.querySelector('.world-detail')!
  for (const [choice, label] of Object.entries({ auto: 'Auto', full: 'Full', light: 'Lighter' }) as [DetailChoice, string][]) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.setAttribute('aria-pressed', String(picked.choice === choice))
    button.onclick = () => { if (picked.choice !== choice) setDetailChoice(choice) }
    detail.append(button)
  }

  let clockTick = 0
  function open() {
    if (document.pointerLockElement) document.exitPointerLock()
    showMinutes(actions.getMinutes())
    flashes.checked = climate.flashesOn()
    weather.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.weather === climate.getWeather())))
    panel.showModal()
    panel.scrollTop = 0
    toggle.setAttribute('aria-expanded', 'true')
    clockTick = window.setInterval(() => { if (!editing) showMinutes(actions.getMinutes()) }, 900)
  }
  toggle.onclick = open
  panel.querySelector<HTMLButtonElement>('.world-close')!.onclick = () => panel.close()
  panel.onclose = () => {
    window.clearInterval(clockTick)
    editing = false
    toggle.setAttribute('aria-expanded', 'false')
    toggle.focus({ preventScroll: true })
  }
  panel.onclick = e => {
    if (e.target !== panel) return
    const rect = panel.getBoundingClientRect()
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) panel.close()
  }
  // Keep arrows, Space and Enter inside the dialog, including during the opening drop.
  panel.onkeydown = e => e.stopPropagation()
  window.addEventListener('keydown', e => {
    if (e.code !== 'KeyG' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
    // Not over an ending (src/story/finale.ts)
    if (document.body.classList.contains('finale') || document.body.classList.contains('finale-last')) return
    e.preventDefault()
    if (panel.open) panel.close()
    else open()
  }, true)
  return panel
}
