import * as THREE from 'three'
import { fallbackDecision } from '../ai/fallback-brain'
import { spokenLine } from './expression'
import type { IslanderRig } from './npc-mesh'
import type { TribeCue } from './tribe-sim'
import type { NpcId } from './types'
import './islanders.css'

const cast = [
  { id: 'tala', name: 'Tala', role: 'Reef diver', intro: 'She learnt English from the cargo crews. She knows what went down with the ship.' },
  { id: 'kael', name: 'Kael', role: 'Path guardian', intro: 'Watch the tip of his spear. He’ll lower it when he trusts your hands.' },
  { id: 'oru', name: 'Oru', role: 'Village elder', intro: 'He knows when the tide opens a path through the reef. Bring him something worth trading.' },
] as const

type Sound = { ready: boolean; cue(id: NpcId, cue: TribeCue): void; voiceLevel(id: NpcId): number }
type Actor = { id: NpcId; rig: IslanderRig }
type Stage = { x: number; z: number; yaw: number; ground: number; normal: THREE.Vector3 }

const icon = (path: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`

/** A portrait sitting on the actual beach. Reuse the three game rigs, the
 * daylight and the local encounter rules, without touching a player's story. */
export function createIslanders(app: HTMLElement, scene: THREE.Scene, actors: readonly Actor[], stage: Stage,
  start: string, sound: Sound, unlock: () => void) {
  const ui = document.createElement('section')
  ui.className = 'cast'
  ui.setAttribute('aria-label', 'Meet the islanders')
  ui.innerHTML = `
    <header>
      <div class="cast-brand"><svg viewBox="0 0 44 34" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <path d="M10 17a12 12 0 0 1 24 0M1 18q5-4 10 0t11 0t11 0t10 0M5 24q4-3 9 0t9 0t9 0t7 0M13 30q5 3 10 0t8 0"/></svg>
        <span>WaterWorld</span></div>
      <a href="?place=beach">Play on the beach ${icon('M4 12h16m-6-6 6 6-6 6')}</a>
    </header>
    <div class="cast-copy">
      <div class="cast-kicker">Islanders <i></i> <span></span></div>
      <div class="cast-title">
        <h1></h1>
        <button aria-label="Previous islander">${icon('m14 6-6 6 6 6')}</button>
        <button aria-label="Next islander">${icon('m10 6 6 6-6 6')}</button>
      </div>
      <div class="cast-role"></div>
      <p aria-live="polite"></p>
      <div class="cast-actions">
        <button>${icon('M3 21 16 8m-1-1 6-4-4 6-3 1-1-1zM8 14l2 2M6 16l2 2')}Show spear</button>
        <button>${icon('M2 5h20v12H2zM4 20h16M5 9v4m14-4v4M9 11a3 3 0 1 0 6 0 3 3 0 1 0-6 0')}Offer cash</button>
        <button>${icon('M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M7 17l3-7 7-3-3 7zM10 10l4 4')}Give compass</button>
      </div>
    </div>
    <div class="cast-lens"><span>${icon('M5 8C1 9 1 14 10 14m9-6c4 1 4 6-5 6M7 11l3 3-3 3M12 4v5m0 8v3')}Drag to turn</span>
    <button>${icon('M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5')}<span>Full figure</span></button></div>`
  app.append(ui)
  const find = (s: string) => ui.querySelector<HTMLElement>(s)!
  const actions = Array.from(ui.querySelectorAll<HTMLButtonElement>('.cast-actions button'))
  const [prev, next] = Array.from(ui.querySelectorAll('button'))
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const focus = new THREE.Vector3()
  const shot = { x: 0, y: 0, z: 0, yaw: stage.yaw, pitch: 0 }
  const light = new THREE.PointLight(0xffe1bb, 5.4, 5)
  scene.add(light)
  // A soft contact shadow on the sand, even on the phone's small shadow map.
  const shade = document.createElement('canvas')
  shade.width = shade.height = 64
  const paint = shade.getContext('2d')!
  const fade = paint.createRadialGradient(32, 32, 0, 32, 32, 32)
  fade.addColorStop(0, 'rgba(23,16,6,.59)')
  fade.addColorStop(0.45, 'rgba(23,16,6,.31)')
  fade.addColorStop(1, 'rgba(23,16,6,0)')
  paint.fillStyle = fade
  paint.fillRect(0, 0, 64, 64)
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 0.87), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(shade), transparent: true, depthWrite: false,
  }))
  shadow.position.set(stage.x, stage.ground + 0.012, stage.z)
  shadow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), stage.normal)
  scene.add(shadow)
  let current = 0, full = false, zoom = 0, turn = 0, remaining = 0
  let actor: Actor
  let pending: TribeCue | undefined

  function describe() {
    find('p').textContent = cast[current].intro
    for (const button of actions) button.classList.remove('active')
  }

  function select(i: number) {
    current = (i + cast.length) % cast.length
    const bio = cast[current]
    actor = actors.find(n => n.id === bio.id)!
    for (const n of actors) n.rig.root.visible = n === actor
    pending = undefined
    turn = remaining = 0
    actor.rig.setPose('idle')
    actor.rig.snapPose()
    find('.cast-kicker span').textContent = '0' + (current + 1) + ' / 03'
    find('h1').textContent = bio.name
    find('.cast-role').textContent = bio.role
    describe()
  }

  function respond(which: number) {
    unlock()
    turn = 0
    const { id, rig } = actor
    const answer = fallbackDecision({
      npcId: id, heldItem: which === 0 ? 'spear' : which === 1 ? 'cash_wad' : 'salvage_compass',
      gesture: which === 0 ? undefined : which === 1 ? 'offer_cash' : 'offer_item',
      relationship: { met: false, trust: 0, suspicion: 0, history: [] },
      talaTranslating: false, talaTrust: 0, gossip: [],
    })
    const line = spokenLine(answer.caption, answer.utterance)
    rig.setPose(answer.pose)
    rig.react(answer.action, line)
    pending = which === 0 ? (id === 'kael' ? 'warn' : id === 'oru' ? 'notice' : 'wary') : which === 1 ? 'laugh' : 'accept'
    find('p').textContent = id === 'tala' && line ? '“' + line + '”' : answer.caption
    actions.forEach((button, i) => button.classList.toggle('active', which === i))
    remaining = 5
  }

  prev.onclick = () => select(current - 1)
  next.onclick = () => select(current + 1)
  actions.forEach((button, i) => { button.onclick = () => respond(i) })
  find('.cast-lens button').onclick = () => {
    full = !full
    find('.cast-lens button span').textContent = full ? 'Close up' : 'Full figure'
  }
  window.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') next.click()
    if (e.key === 'ArrowLeft') prev.click()
    if (e.key === 'Home') turn = 0
  })
  let last = 0
  ui.onpointerdown = e => {
    if (!e.isPrimary || (e.target as Element).closest('button,a')) return
    ui.setPointerCapture(e.pointerId)
    last = e.clientX
  }
  ui.onpointermove = e => {
    if (!ui.hasPointerCapture(e.pointerId)) return
    turn = THREE.MathUtils.euclideanModulo(turn - (e.clientX - last) * 6 / Math.min(innerWidth, 750) + Math.PI, 2 * Math.PI) - Math.PI
    last = e.clientX
  }
  select(Math.max(0, cast.findIndex(c => c.id === start)))

  return {
    shot,
    update(dt: number, time: number, aspect: number) {
      const { id, rig } = actor
      if (remaining > 0) {
        remaining -= dt
        if (remaining < 2) rig.setPose('idle')
        if (remaining <= 0) describe()
      }
      const tall = aspect < 1
      shot.yaw = stage.yaw - (tall ? Math.min(0.115, 0.217 * aspect) : 0.13)
      const sn = Math.sin(shot.yaw), cs = Math.cos(shot.yaw)
      zoom = reduced.matches ? Number(full) : THREE.MathUtils.damp(zoom, Number(full), 7, dt)
      const mix = (a: number, b: number) => THREE.MathUtils.lerp(a, b, zoom)
      const span = mix(tall ? Math.max(0.91, 0.39 / aspect) : 0.68, rig.height * (tall ? 2.14 : 1.48))
      const distance = span / (2 * Math.tan(THREE.MathUtils.degToRad(15)))
      const side = tall ? 0 : span * aspect * 0.165
      const centre = mix(rig.height * 0.92 - (tall ? 0.179 : 0.076), rig.height * (tall ? 0.19 : 0.555))
      // Frame by moving the camera, leaving the actor's feet planted through the zoom.
      shot.x = stage.x + sn * distance - cs * side
      shot.z = stage.z + cs * distance + sn * side
      const lift = mix(tall ? 0.17 : 0.09, tall ? 0.58 : 0.36)
      shot.y = stage.ground + centre + span * lift
      shot.pitch = -Math.atan(lift * span / distance)
      focus.set(shot.x, shot.y, shot.z)
      light.position.set(stage.x + sn * 1.24 - cs * 0.78, stage.ground + rig.height + 0.42, stage.z + cs * 1.24 + sn * 0.78)
      rig.root.position.set(stage.x, stage.ground + 0.004, stage.z)
      rig.root.rotation.y = shot.yaw + Math.PI + turn - (tall ? 0.32 : 0.64)
      rig.lookAt(Math.abs(turn) < 0.94 ? focus : null)
      const nx = -stage.normal.x / stage.normal.y, nz = -stage.normal.z / stage.normal.y
      const sin = Math.sin(rig.root.rotation.y), cos = Math.cos(rig.root.rotation.y)
      rig.update(dt, time, { speed: 0, voice: sound.voiceLevel(id), contact: Math.abs(turn) < 0.94,
        slope: -nx * sin - nz * cos, crossSlope: nx * cos - nz * sin })
    },
    afterAudio() {
      if (pending && remaining <= 0) pending = undefined
      if (pending && sound.ready) {
        sound.cue(actor.id, pending)
        pending = undefined
      }
    },
  }
}
