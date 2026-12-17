# WaterWorld (web)

A calm first-person ocean to drift and wander in. Gerstner swell, a sky that
takes its time, a wreck on a reef, and an island on the horizon. Built with
Vite + Three.js.

Follow the coast at your own pace, meet the islanders or look for a way off
the island with the duffel. Choose a place and time from the World button.

## The world

- **The arrival.** Glide toward the landing cove under a parachute, or choose
  **Begin on the beach**. Clouds leave a clear window onto the island. A brief
  title and contextual movement hints fade away as you settle in.
- **Coral gardens.** Choose **World → Coral gardens** to dive into the sandy
  channel between the beach and the reef wreck. Watch the turtle cross overhead.
  Swim through the bannerfish, surgeonfish and anthias, then turn to see them
  regroup. Approach a pair of bright spirals on a rock and back away to see
  the worms emerge again. After dark the polyps glow along the ridges.
- **The lagoon.** Dive below the **Lagoon** arrival point to find the second,
  smaller garden. In both gardens you can ease off the controls underwater
  without bobbing back up. The duffel still pulls you gently down. Use Rise or
  Space to surface.
- **The tidal caves.** Two tide pools open in a basalt outcrop off the landing
  cove. Choose **World → Tidal caves** and dive about six metres. The pale
  channel leads straight to the second pool. Take the left arch past the
  shrimp to surface inside a hidden air chamber. Listen for dripping water,
  then dive through its far arch to rejoin the second pool and the sea.
  At night, glowworms light the ceiling and blue plankton wakes around your
  hands. Release the dive control to hold depth in either passage.
- **The islanders.** Look for Tala fishing at high tide or gathering shellfish
  as the sand emerges. Stand still and listen for the float to dip. At camp,
  sparks rise as Oru stirs the fire. In a squall the islanders head for the
  thatched roof, where Kael keeps watch. A short shower can pass before
  everyone gets there. When the sky clears they follow the tide and clock again.
- **The ocean.** In calm weather the setting sun lays a trail of gold across
  the waves. Occasionally a bank of low clouds rolls in. Rain blows across
  the cove and lightning reflects off the swell. Listen for the thunder.
  The farther away the strike, the longer it takes to reach you.
- **The day.** A full day is about 20 minutes. Dawn, noon and dusk each have
  room to be looked at; the evening lingers gold and rose before the stars come
  out. Jellies and coral glow after dark.
- **The tide.** Two per day. The foreshore bares and floods, and seals haul out on the cove rocks at low water — fish gather under
  them while they swim.
- **The wreck.** The *Wanderer* lies on a reef off the spawn heading, with a
  climbable rock spire beside her. Swim over her, dive her hull, drift through
  the kelp.
- **The island.** A volcanic island about a kilometre out: a landing cove, a
  palm grove, scrub, cliffs and a worn path inland. Wade up the beach and you
  climb out of the swim into a walk. Gulls, lizards, crabs and butterflies keep
  it alive.
- **The wildlife.** A humpback and her calf cross the deep channel, rising now
  and then to blow a tall mist into the wind before they sound. Spotted eagle
  rays glide in formation over the lagoon sand, blacktip reef sharks patrol both
  wrecks, and flying fish break from the swell. White-tailed tropicbirds wheel
  over the cove; dragonflies dip the inland rain pools. After dark, fireflies
  drift under the palms and every stroke stirs blue sparks in the water.
- **Nothing is signposted.** The wreck, the spar buoy partway across, and the
  island are all found by looking.

A single quiet line of text appears now and then to name something the world is
already doing ("The tide is turning."). Near a busy islander you can watch,
choose **Wave**, or choose **Interact** (E on desktop) to talk.

## Controls

- **Touch** — Use the left stick to walk or swim. Move it slightly for small
  steps. Drag to look and set swipe sensitivity in **World**.
  Tap **Crouch** or **Stand** on land. Hold **Rise** or **Dive** in the water.
- **Desktop** — Use WASD to move, C to crouch or stand, and click to look around.
  Esc releases the mouse. Space/E raises you in the water and Shift/Q dives.
- **Under the canopy:** A/D steer · W/S speed/brakes · Space (touch: Flare)
  for a soft landing. Enter begins on the beach.
- **Help:** tap **?** or press **H** to recover the controls for where you are.
  Touch controls change with flight, walking and swimming; resizing or rotating
  the screen updates the interface.
- **World:** tap **World** beside Help or press **G** during mouse-look. Choose
  dawn, noon, dusk or night, or set the clock with the slider. Pick a destination
  to arrive there on foot or swimming. Time continues from the hour you choose.
- **Island life** - In **World**, choose **Fishing**, **Gathering** or
  **Storm camp** to jump to a scene. Each visit sets the time and weather
  and puts the islanders in place. Select **Natural** to resume changing weather.
- **Weather** - Choose **Sunset view** in **World** to face the sea at 17:57.
  Keep watching the horizon and select **World** → **Storm**. **Clear** brings
  back the light and **Natural** resumes the island's weather cycle. Changing
  the time or using **Travel to** keeps your weather selection.
- **Motion** - Untick **Lightning flashes** to keep the thunder without the
  flash. Reduced motion turns flashes off by default and hides nearby rain
  streaks. It also removes extra head bob, sway and camera banking.
- **Detail:** the World panel shows whether this machine is drawing the full
  island or the lighter one, and why, with **Auto / Full / Lighter** to
  overrule it (the world reloads). Auto times the graphics chip for a few
  milliseconds at start: phones, small processors and slow built-in graphics
  get the lighter island. Either way the picture's resolution is trimmed live
  to hold the frame rate, and restored when there is room.

## Local

```powershell
npm install
npm run dev
```

For a single file to open in Chrome, run `npm run build:offline` and open
`review/WaterWorld-Island.html`. It includes the models, clouds, recorded
voices and sound effects. Islanders use the built-in dialogue. This preview
is separate from the normal web build.

For a visit with Tala, run `npm run build:offline -- --life` and open
`review/life-local/WaterWorld-Island-Life.html`. On a development server,
use `?place=fishing`, `?place=gathering` or `?place=shelter&flashes=0`.
Run `node scripts/check-island-life.mjs` for greetings, work sounds, fire
timing and the walk to shelter and back on both detail settings.

For the sunset preview, run `npm run build:offline -- --weather` and open
`review/weather-local/WaterWorld-Weather.html`. On a development server, use
`?place=sunset&weather=clear` or `?place=sunset&weather=storm&flashes=0`.
Run `node scripts/check-weather.mjs` to check transitions, flash preferences
and thunder timing at four frame rates.

For a morning dive, run `npm run build:offline -- --reef` and open
`review/reef-local/WaterWorld-Reef.html`. On a development server, use
`?place=reef&hour=10`. Run `node scripts/check-shoals.mjs` to check both
detail settings and `node scripts/check-controls.mjs` for the touch route.

For the character preview, run `npm run build:offline -- --islanders` and
open `review/tribe-local/WaterWorld-Islanders.html`. Use the arrows to switch
islanders, drag to turn them, or choose **Full figure**. The three gestures
use local dialogue and leave the player's story alone. **Play on the beach**
enters the game. On a development server, use `?cast=tala`, `?cast=kael`
or `?cast=oru` for the same view.

To regenerate the hair meshes in Blender 5, run
`blender --background --factory-startup --python scripts/sculpt-hair.py`.
This writes the packed rings to `src/tribe/hair-data.ts` and saves the
editable lofts in `review/tribe-local/Island-Hair.blend`.

## Dev

- `?quality=full|light|auto` picks the island budget for one load;
  `?governor=0|1` turns the live resolution scaling off or on. Automated runs
  (the screenshot scripts) get the full island with the governor off, so shots
  stay comparable; `?quality=auto&governor=1` tests the real behaviour.
- In a dev build `ww.quality` and `ww.governor` (console) show what was chosen
  and the current resolution scale.

- `node scripts/check-expression.mjs` checks gaze, jaw movement, facial
  expressions and resets on both graphics settings.
- `node scripts/check-voices.mjs` checks timing for the recorded and
  synthetic calls at 44.1 and 48 kHz. Both checks run in local Chrome.
- `node scripts/check-coastmesh.mjs` — checks tidal-band surface accuracy,
  upward face winding, finite normals and bounded phone/desktop geometry.
  Uses Node's built-in TypeScript support (Node 22.18+).
- `node scripts/check-arrival.mjs` - starts a temporary local server and checks
  the approach, touch controls, intro layout and landing in Chrome. Set
  `CHROME_PATH` if Chrome is outside the default Windows install folder.
- `npm run shot` — headless vantage points into `shots/`, fails loudly on
  console or shader errors. Needs `npm run dev` running.
  `SHOT_BASE=http://localhost:5174` follows the dev server if it moved port;
  `SHOT_ONLY=dusk,night` re-shoots matching views (comma-separated).
- `npm run shot:look` — the look-around check.
- `npm run icons` — rasterises `public/favicon.svg` into the install icons.
- `?x=&z=&yaw=&pitch=&depth=` spawns anywhere.
- `?hour=18` starts at that time of day · `?storm=1` locks a full squall ·
  `?calm=1` pins a glass-off.
- In dev, `window.ww` exposes the player, camera, climate, sea, island, wreck,
  shore, littoral and underwater world.

## Assets

Everything in the scene is generated — hands (own Blender script → GLB, with a
procedural fallback), swimmer, ocean, wreck, textures. The app icon is our own
SVG. No third-party models or textures, so there are no licence restrictions on
commercial use.

**Audio** is mostly live Web Audio (`src/audio.ts`): surface/underwater
crossfade, shore lap, rain and wind, footsteps, lightning→thunder. Optional MP3
SFX under `public/audio/` layer in when present (`npm run audio` — see
`public/audio/MANIFEST.md` and `docs/audio-handoff.md`). AI-generated clips
credit ElevenLabs per their terms; keys stay in `.env`, never in the client.
