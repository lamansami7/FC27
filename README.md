# FC27 · Night League

A 3D seven-a-side football game that runs in the browser. Neon night arena, real
ball physics, an articulated squad you can actually see running, and a full
league season to play through.

```bash
npm install
npm run dev      # http://localhost:5173
```

Requires **Node 20.19+ or 22.12+** (Vite 8). No GPU prerequisites — it uses
WebGL 2 and falls back to SwiftShader if hardware acceleration is unavailable.

---

## Controls

Movement is **camera-relative**: `W` is always "up the screen", whatever the
camera is doing. That one decision is what makes the game feel like a game
rather than a top-down sim.

| Action | Keyboard | Mouse | Gamepad | Touch |
| --- | --- | --- | --- | --- |
| Move | `W A S D` / arrows | — | Left stick | Drag anywhere |
| Sprint | `Shift` | — | `RT` | Sprint button |
| Pass | `Space` | Right click | `A` / cross | Pass button |
| Shoot | `J` or `X` (hold to charge) | Left click (hold) | `X` / square | Shoot button |
| Tackle | `K` or `Z` | — | `B` / circle | — |
| Switch player | `Q` or `Tab` | — | `LB` | Switch button |
| Camera | `C` | — | — | Toolbar |
| Pause | `Esc` / `P` | — | `Start` | Toolbar |
| Mute | `M` | — | — | Toolbar |
| Fullscreen | `F` | — | — | Toolbar |
| Help | `H` | — | — | Toolbar |

**Aiming.** Passes and shots follow the stick. Point the stick at a teammate to
pass to him; with no input, passes go forward. Push laterally while shooting to
pick a corner — the game reads the side you are leaning toward and puts the ball
the other side of the keeper.

**Power.** Hold `J` / the shoot button to charge. The power bar under the
scoreboard fills; release to strike. A tap is a placed side-foot, a full charge
is a drive.

---

## Game modes

- **Friendly** — one-off match against a random club.
- **League** — a ten-match season against a five-club table. Your results update
  the standings and the other fixtures are simulated as the season unfolds.
  Points carry across sessions. Finish top to lift the title.
- **Practice** — open pitch with no pressure, for learning the controls.

## Camera modes

Four rigs, cycled with `C`:

- **Broadcast** (default) — the long-lens TV angle from the far touchline.
- **Tactical** — higher and further back, the whole pitch in frame.
- **Dynamic** — lower and closer, follows the ball into the box.
- **Behind Player** — over-the-shoulder, trailing your controlled player.

Each rig is aspect-aware: portrait phones get a wider lens and pull back so the
pitch still frames properly.

The side rigs sit in the apron between the touchline and the first row. That is
the only position outside the bowl that is neither inside the seating deck nor
clipping the perimeter wall — parking them further back puts the camera inside
the near stand, and the near slope fills both edges of the frame.

The match opens on an aerial approach: the camera starts high and outside the
building, arcs in over the roof and settles into the match rig.

## Presentation

**The stadium**

- Raked seating on all four sides, generated from a custom geometry profile —
  21 m from pitch level to the back row, with the corners closed.
- ~22,000 instanced spectators on a custom shader with per-instance phase, tint
  and bob speed. Each one is carved into a head-and-shoulders silhouette, so the
  stand reads as people rather than confetti. Depth-shaded row by row, with a
  rare phone flash in the crowd.
- Cantilevered roof with lit fascia and neon trim, four floodlight pylons, TIFO
  banners in the front rows, continuous perimeter wall.
- Centre-hung four-sided scoreboard, volumetric floodlight shafts, drifting motes.
- A full exterior: concourse facade with lit glazing, corner returns and ground
  slab, so the building holds up from the aerial intro camera.

**Players**

- Articulated: hips, knees, ankles, shoulders, elbows, with a proper stride cycle,
  kick follow-through, slide tackling, keeper dives and goal celebrations.
- Lathed body profiles — a torso that tapers shoulders to waist, deltoids, a
  pelvis tying the legs in, calf muscles below the knee, shaped boots and a face.
- Kit patterns are thin shells generated from the same profile as the torso, so
  stripes, hoops, sashes and pinstripes sit on the surface.

**Ball and pitch**

- Ball with Magnus curve, spin, bounce, post/crossbar rebounds and net capture.
- Goal nets are subdivided and ripple outward from where the ball crossed the line.
- Wet night pitch: a blade-level normal map plus a wetness roughness map with
  damp patches and worn goalmouths, so the floodlights skate across the surface.
- Camera-facing motion trail ribbon on struck balls, sprint streaks, contact shadows.

**Look**

- Bloom plus a cinematic finish pass: vignette, edge chromatic aberration,
  animated grain and radial speed blur driven by ball speed.
- Night sky with a city glow on the horizon and two twinkling star layers.
- Camera shake on tackles and goals, celebration lens push, confetti and shockwaves.
- Nameplates projected to the DOM, so they stay crisp at any resolution and fade
  with distance.
- Adaptive quality: the renderer drops resolution and effects if frames get slow.
- Synthesised audio: crowd swell, kicks by power, woodwork, whistle, goals.

## Difficulty

| | Reaction | Accuracy | Aggression | Keeper |
| --- | --- | --- | --- | --- |
| Rookie | slow | loose | passive | weak |
| Pro | moderate | good | balanced | solid |
| Legendary | fast | clinical | relentless | strong |

The AI plays real football: strikers make runs in behind and stay onside,
full-backs overlap, midfielders offer passing angles, defenders hold a zonal
shape and mark runners instead of standing on fixed dots, and the presser
funnels the carrier toward the touchline.

---

## Architecture

```
src/
  game/        pure simulation, no Three.js — runs headless in tests
    constants.js   pitch, ball, player, difficulty tuning
    math.js        clamp/lerp/rng helpers
    ball.js        physics: gravity, drag, Magnus, bounces, frame hits
    player.js      movement, stamina, facing, cooldowns
    teams.js       12 fictional clubs, formations, squad generation
    ai.js          pass selection, shooting, off-ball movement, keeper
    keeper.js      save resolution (one duel per shot id)
    match.js       state machine, possession, kick resolution, events
  render/
    world.js       renderer, scene, resize, quality ladder
    stadium.js     pitch, stands, roof, goals, lighting rig
    players.js     articulated player and ball models
    camera.js      four camera rigs, shake, intro, screen→pitch mapping
    materials.js   procedural grass, crowd, net and glow textures
    effects.js     particles, rings, beams, confetti
    postfx.js      bloom composer
  core/
    input.js       keyboard, mouse, gamepad, touch → normalised intent
    audio.js       WebAudio synthesis
    storage.js     localStorage + optional Supabase leaderboard
    season.js      league table, fixtures, persistence
  ui/
    ui.js          HUD, menus, settings, help, panels
    labels.js      DOM nameplate layer
  main.js          game orchestration, fixed-step loop, event handling
```

The simulation and the renderer never touch each other's data. `game/` has zero
Three.js imports, which is why `npm test` can play a thousand matches a second
without a GPU.

**Loop.** Fixed 1/60 s simulation steps, accumulated from real elapsed time, so
the match runs at the right speed regardless of frame rate. Rendering is
skipped when a frame overruns its budget — the simulation degrades gracefully
instead of stalling.

---

## Tests

```bash
npm test            # headless simulation: balance, NaN, stuck states
npm run test:visual # screenshots into test/shots/
```

`npm test` plays nine AI-vs-AI matches across three difficulties plus three
scripted human matches, and asserts:

- no NaN positions, ever
- players and ball stay inside the arena
- matches reach full time instead of stalling
- possession is a sane percentage
- the scripted human can actually shoot and pass
- aggregate scoring stays in a football-like range

The visual test drives a real browser and takes screenshots of the menu and all
four camera modes.

---

## Supabase leaderboard (optional)

The game is fully playable offline; the leaderboard is additive.

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the SQL editor.
3. Add `public/fc27-config.js`:

```js
window.FC27_CONFIG = {
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseKey: 'YOUR-ANON-KEY',
};
```

and reference it from `index.html`, or set the same keys at build time. Results
are published after each match and the top scores are read back for the menu.
Row-level security in `schema.sql` allows inserts and public reads only.

---

## Tuning the game

Nearly every feel knob lives in `src/game/constants.js`:

- `PITCH` — dimensions; the pitch is 105×68 with boards instead of throw-ins.
- `BALL` — gravity, restitution, drag, Magnus coefficient.
- `PLAYER` — speeds, acceleration, turn rate, stamina, tackle radius.
- `MATCH` — substep cap, pause lengths, celebration time.
- `DIFFICULTY` — per-level AI multipliers.

Change a number, run `npm test`, and check the balance is still sane.
