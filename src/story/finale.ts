import * as THREE from 'three'
import './finale.css'
import type { EndingId, StoryState } from '../ai/contract'
import { DAY_LENGTH, type ClimateClock } from '../climate'
import type { IslanderRig } from '../tribe/npc-mesh'
import type { TribePlaces } from '../tribe/places'
import type { IslandLike, NpcId, TribeWeather } from '../tribe/types'
import { createDrawnSea } from './finale-boat'
import { createCanoeScene } from './finale-canoe'
import { createFireScene } from './finale-fire'
import { createActor, type Actor } from './finale-pose'
import { createQuietScene } from './finale-quiet'
import { createFinaleSound, type FinaleSound } from './finale-sound'

/**
 * How a run ends: a short played scene, then the card.
 *
 * main.ts owns the frame. While `active` it holds the camera at `shot`, puts
 * the swimmer away, stops driving the islanders (their rigs are the scene's to
 * pose) and passes no input to the player. The scene calls `done` once, when it
 * has played out or been skipped, and keeps holding its last picture behind the
 * card until main.ts calls `end()`.
 *
 * To add an ending: write a `FinaleScene` in a file of its own and give it a
 * line in `scenes` below. The director looks after the clock, the weather, the
 * bars, the skip button, the caption, the sound and handing the islanders back.
 */
export type FinaleShot = {
  x: number; y: number; z: number; yaw: number; pitch: number; roll: number; fov: number
  /** For a scene by moonlight: times the night's own exposure, and times the moon's strength as the key light. 1 otherwise. */
  exposure?: number
  key?: number
}

export type FinaleDeps = {
  island: IslandLike
  places: TribePlaces
  /** The coaster stranded on the barrier reef beside the pass. */
  reefWreck: { position: THREE.Vector3; yaw: number }
  climate: ClimateClock
  /** The real islanders. Their rigs may be moved and posed while a scene is active, never between. */
  npcs: ReadonlyArray<{ id: NpcId; rig: IslanderRig }>
  /** Height of the sea right now, swell and tide included. */
  seaAt: (x: number, z: number, t: number) => number
  groundAt: (x: number, z: number) => number
  /** The game's world sound bus, once the player has unlocked audio. */
  output: () => { ctx: AudioContext; bus: AudioNode; master: AudioNode } | null
  /** A cut: the next frame re-captures the sky for the new spot. */
  onCut: () => void
  lowPower: boolean
  reducedMotion: () => boolean
  /** The moon: `dir` lights the island and lays the path on the sea, `body` is what is seen in the sky. A scene that moves it puts it back. */
  moon?: { dir: THREE.Vector3; body: THREE.Object3D }
}

export interface Finale {
  readonly active: boolean
  readonly shot: FinaleShot
  /** Endings open to the player right now: anything that should be waiting in the world for them (the canoe at the cove). */
  setReady(endings: readonly EndingId[]): void
  play(id: EndingId, story: StoryState, done: () => void): void
  /** Called every frame. `t` is the sea's clock. Does nothing costly while no scene is playing. */
  update(dt: number, t: number, weather: TribeWeather, aspect: number): void
  /** Put everything back and let the camera go. Safe to call at any time. */
  end(): void
}

/** What a scene is given to work with. */
export type Stage = {
  deps: FinaleDeps
  /** Goes in the scene once, at load. Hide and show meshes in it; never add or remove a light. */
  set: THREE.Group
  /** Borrow a mesh the world already has (its geometry and material), if it is there. */
  borrow: (name: string) => THREE.Mesh | null
  actors: Record<NpcId, Actor>
  sound: FinaleSound
  /** The sea as it is drawn on screen. Float things on this, not on `deps.seaAt`. */
  sea: (x: number, z: number, t: number) => number
  /** 0 on a wide screen, 1 on a phone held upright. */
  tall: number
  /** The player asked for less motion: no sway, no roll. */
  calm: boolean
  /** Hold the island's clock at an hour, today. */
  hour: (h: number) => void
  /** Call on each hard cut. */
  cut: () => void
  /** The line at the foot of the picture, and who says it. Empty clears it. */
  line: (text: string, who?: string) => void
  /** Point the camera from one place at another. A swell lifts it rather than going over it. */
  look: (from: THREE.Vector3, to: THREE.Vector3, fov: number, roll?: number) => void
  /** By night: how much longer to expose, and how much stronger the moon. The director puts both back to 1. */
  night?: (exposure: number, key: number) => void
}

export interface FinaleScene {
  /** Seconds until the card comes up. The scene is updated past it, for as long as the card stays. */
  readonly length: number
  /** The ending has become available, or stopped being: what waits in the world for it. */
  ready?(on: boolean): void
  /** Every frame while no ending is playing, so that what waits can lie right. */
  wait?(dt: number, t: number): void
  play(story: StoryState): void
  /**
   * `s` is seconds since the start. It may jump forward (a skip lands on
   * `length`), so work out where everything is from `s`, not from the last frame.
   */
  update(s: number, dt: number, t: number): void
  /** Put every prop away. The director hands back the islanders and the clock. */
  end(): void
}

export function createFinale(app: HTMLElement, scene: THREE.Scene, deps: FinaleDeps) {
  const shot: FinaleShot = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 50 }
  const set = new THREE.Group()
  set.name = 'Finale'
  scene.add(set)

  // —— the words, the bars and the way past them ——
  const frame = document.createElement('div')
  frame.className = 'finale'
  frame.hidden = true
  const line = document.createElement('p')
  line.className = 'finale-line'
  line.setAttribute('role', 'status')
  const who = document.createElement('b')
  const words = document.createElement('span')
  line.append(who, words)
  const skip = document.createElement('button')
  skip.type = 'button'
  skip.className = 'finale-skip'
  skip.textContent = 'Skip'
  frame.append(line, skip)
  app.append(frame)
  let said = ''

  /**
   * A low camera by the water rides up over a big set. Under it, the whole
   * picture would turn to the diver's blue. Eased, so nothing snaps.
   */
  let now = 0
  const CLEAR = 0.34
  const EASE = 0.26
  function dryHeight(eye: THREE.Vector3) {
    const least = Math.max(deps.seaAt(eye.x, eye.z, now), stage.sea(eye.x, eye.z, now)) + CLEAR
    const over = eye.y - least
    if (over >= EASE) return eye.y
    return over <= -EASE ? least : least + (over + EASE) ** 2 / (4 * EASE)
  }

  const actors = {} as Record<NpcId, Actor>
  for (const { id, rig } of deps.npcs) actors[id] = createActor(id, rig)
  const sound = createFinaleSound(deps.output)
  const cell = deps.lowPower ? 900 / 150 : 1400 / 300
  const stage: Stage = {
    deps,
    set,
    borrow: name => (scene.getObjectByName(name) as THREE.Mesh | undefined) ?? null,
    actors,
    sound,
    sea: createDrawnSea(deps.seaAt, cell),
    tall: 0,
    calm: false,
    hour(h) {
      deps.climate.setElapsed((Math.floor(clock / DAY_LENGTH) + h / 24) * DAY_LENGTH)
    },
    cut: () => deps.onCut(),
    line(text, by = '') {
      if (text === said) return
      said = text
      line.classList.toggle('on', !!text)
      if (!text) return
      who.textContent = by
      words.textContent = text
    },
    look(from, to, fov, roll = 0) {
      const y = dryHeight(from)
      const dx = to.x - from.x
      const dy = to.y - y
      const dz = to.z - from.z
      shot.x = from.x
      shot.y = y
      shot.z = from.z
      shot.yaw = Math.atan2(-dx, -dz)
      shot.pitch = Math.atan2(dy, Math.hypot(dx, dz))
      shot.roll = stage.calm ? 0 : roll
      shot.fov = fov
    },
    night(exposure, key) {
      shot.exposure = exposure
      shot.key = key
    },
  }

  const scenes: Partial<Record<EndingId, FinaleScene>> = {
    smart_escape: createCanoeScene(stage),
    stealth_heist: createQuietScene(stage),
    burn_the_bag: createFireScene(stage),
  }

  let playing: FinaleScene | null = null
  let tell: (() => void) | null = null
  let s = 0
  /** The island's own clock and weather, to be given back. */
  let clock = 0
  let weatherWas: ReturnType<ClimateClock['getWeather']> = 'auto'

  /** The scene is over, or has been waved past: hold its last picture and bring up the card. */
  function finish() {
    const done = tell
    if (!done) return
    tell = null
    window.removeEventListener('keydown', onKey, true)
    stage.line('')
    frame.classList.remove('on')
    document.body.classList.add('finale-last')
    document.body.classList.remove('finale')
    done()
  }
  function wave() {
    if (!playing || !tell) return
    s = Math.max(s, playing.length)
    finish()
  }
  function onKey(e: KeyboardEvent) {
    if (e.code !== 'Enter' && e.code !== 'NumpadEnter' && e.code !== 'Escape') return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (!e.repeat) wave()
  }
  skip.addEventListener('click', wave)

  return {
    get active() {
      return playing !== null
    },
    shot,

    setReady(endings: readonly EndingId[]) {
      for (const id of Object.keys(scenes) as EndingId[]) scenes[id]?.ready?.(endings.includes(id))
    },

    play(id: EndingId, story: StoryState, done: () => void) {
      this.end()
      const next = scenes[id]
      if (!next) return done()
      clock = deps.climate.getElapsed()
      weatherWas = deps.climate.getWeather()
      deps.climate.setWeather('clear', true)
      for (const actor of Object.values(actors)) actor.take()
      stage.calm = deps.reducedMotion()
      playing = next
      tell = done
      s = 0
      said = ''
      line.classList.remove('on')
      frame.hidden = false
      document.body.classList.add('finale')
      requestAnimationFrame(() => { if (playing && tell) frame.classList.add('on') })
      window.addEventListener('keydown', onKey, true)
      next.play(story)
    },

    update(dt: number, t: number, _weather: TribeWeather, aspect: number) {
      if (!playing) {
        for (const id in scenes) scenes[id as EndingId]?.wait?.(dt, t)
        return
      }
      stage.tall = THREE.MathUtils.smoothstep(1 / aspect, 0.84, 1.9)
      s += dt
      now = t
      playing.update(s, dt, t)
      if (s >= playing.length) finish()
    },

    end() {
      if (!playing) return
      const was = playing
      playing = null
      tell = null
      window.removeEventListener('keydown', onKey, true)
      was.end()
      shot.exposure = shot.key = 1
      sound.stop()
      for (const actor of Object.values(actors)) actor.release()
      deps.climate.setWeather(weatherWas, true)
      deps.climate.setElapsed(clock)
      stage.line('')
      frame.classList.remove('on')
      frame.hidden = true
      document.body.classList.remove('finale', 'finale-last')
      deps.onCut()
    },

    /** Jump to a moment of the scene that is playing (scripts/finale-shot.mjs). */
    seek(to: number) {
      s = to
    },
    get time() {
      return s
    },
  } satisfies Finale & { seek(to: number): void; readonly time: number }
}
