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
| Through ball | `V` | — | `Y` / triangle | — |
| Shoot | `J` or `X` (hold to charge) | Left click (hold) | `X` / square | Shoot button |
| Finesse shot | `B` | — | — | — |
| Tackle | `K` or `Z` | — | `B` / circle | — |
| Substitute | `T` | — | — | — |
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

**Through balls and finesse.** `V` rolls a pass into the grass ahead of the
striker instead of at his feet, so he can run onto it. `B` curls a slower shot
around the keeper and into the far corner — use it when the near post is closed.

---

## Game modes

- **Friendly** — one-off match against a random club.
- **League** — a ten-match season against a five-club table. Your results update
  the standings and the other fixtures are simulated as the season unfolds.
  Points carry across sessions. Finish top to lift the title.
- **Practice** — open pitch with no pressure, for learning the controls.

## The rules

This is a full football match, not a kickabout. The pitch is enclosed by
advertising boards, so the ball never goes out for a throw-in or a corner — it
comes back off the hoarding and stays in play. Every other law is called:

- **Fouls** — mistimed tackles and shoulder charges are judged on recklessness,
  aggression and fatigue. The referee can play an advantage if the victim keeps
  the ball.
- **Free kicks** — the ball is placed, the wall retreats and the defence has to
  hold its line.
- **Penalties** — a foul inside the box gives a one-on-one from the spot, with
  every other player frozen outside the area.
- **Cards** — yellows and reds, straight reds for denying a clear goalscoring
  opportunity, and a second yellow sends a player off. Sent-off players leave
  the pitch and their team plays a man short.
- **Offside** — policed in the attacking third only, with a boot's width of
  tolerance. A goal scored by a player who was offside when the ball was played
  is disallowed.
- **Substitutions** — three per match. The manager uses the bench at half-time
  and whenever a starter's stamina drops; `T` asks him to bring a tired starter
  off now (if nobody needs a rest yet, the game says so).
- **Stoppage time** — each half runs to 45 minutes plus the time added for
  goals, cards and injuries. The scoreboard shows the real clock.

## Camera modes

Four rigs, cycled with `C`:

- **Broadcast** (default) — the TV angle from the apron behind the touchline.
- **Tactical** — higher and further back, most of the pitch in frame.
- **Dynamic** — lower and closer, follows the ball into the box.
- **Behind Player** — over-the-shoulder, trailing your controlled player.

The lens is solved every frame from the distance to the ball, not fixed: the
rig keeps roughly 22 m of pitch in front of the ball, so the players stay a
readable size (60–90 px on a laptop) instead of shrinking to specks as the ball
runs away. An older build used a fixed 36° lens from 19 m up and framed almost
the entire 105 m pitch — great for a tactics board, bad for playing. Each rig is
aspect-aware: portrait drops a little and sits over the pitch instead, because
from the apron the near stand wrapped around the edges of a narrow frame as a
blank grey wall.

The match opens on a crane shot: the camera starts low by the corner flag and
rises to the broadcast box, inside the bowl the whole way, so the pitch and the
players are in frame from the first second. Goals cut to a slow orbit around the
scorer before returning to the match rig.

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
  slab, so the building holds up from outside the bowl.
- Corner flags that wave, two dugouts with seated substitutes on the far
  touchline, and a painted FC27 centre-circle crest.
- The crowd is not a loop: excitement rises with ball speed and set pieces, and
  the stand bounces harder, bobs faster and lights more phone flashes on a goal.
- Night rain: GPU-wrapped streaks over the whole bowl, off on the low preset.
- A referee in black runs the diagonal, follows the ball and holds up a yellow
  or red card for the camera.

**Players**

- Articulated: hips, knees, ankles, shoulders, elbows, with a proper stride cycle,
  kick follow-through, slide tackling, keeper dives and goal celebrations.
- The legs are driven by **two-bone inverse kinematics**: the rig decides where
  the ankle has to be, then solves the thigh and shin backwards. Stride length
  and cadence come from ground speed, so at walking and jogging pace the planted
  foot covers exactly the ground the body covers. A 0.82 m leg cannot stride
  1.5 m at sprint speed, so the stride is capped at the leg's reach and the
  residual slip at full sprint is about 20%.
- Lathed body profiles — a torso that tapers shoulders to waist, deltoids, a
  pelvis tying the legs in, calf muscles below the knee, shaped boots and a face
  with eyes, brows, nose, mouth, ears and five hair variants.
- Kit patterns are thin shells generated from the same profile as the torso, so
  stripes, hoops, sashes and pinstripes sit on the surface. Sashes are built as
  a conforming band that follows the elliptical chest instead of a floating ring.
- Shirt numbers are canvas decals projected onto the curved back, rebuilt when a
  substitute takes the pitch. Captains wear an armband; keepers wear gloves.
- The head tracks the ball, and every player casts a contact shadow.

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
- Quality: **Auto** (the default) probes the GPU at startup and picks a preset.
  Low drops to Lambert materials, 7k spectators instead of 22k, seven lights
  instead of eleven, no shadows, bloom or rain, a 0.85× render scale and
  shorter player detail — which is what lets a Celeron Chromebook hold a smooth
  frame. Auto also steps bloom, crowd and resolution down live if the frame
  rate stays under 28 fps, and never fights a preset you picked in Settings.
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
    rules.js       offside, fouls, cards, last man, substitution picks
    match.js       state machine, possession, kick resolution, events
  render/
    world.js       renderer, scene, resize, quality ladder, event → effects
    stadium.js     pitch, stands, roof, goals, lighting rig, flags, dugouts
    players.js     articulated player and ball models
    gait.js        pure two-bone IK, stride/cadence, kick trajectory
    referee.js     the official: positioning and cards
    camera.js      four camera rigs, shake, intro, goal orbit, screen→pitch mapping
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

`npm test` runs three suites. The simulation test plays nine AI-vs-AI matches
across three difficulties plus three scripted human matches, and asserts:

- no NaN positions, ever
- players and ball stay inside the arena
- matches reach full time instead of stalling
- possession is a sane percentage
- the scripted human can actually shoot and pass
- aggregate scoring stays in a football-like range

`gait.test.mjs` checks the leg solver headlessly: the IK reaches every reachable
ankle target, knees never bend backwards, the stance covers exactly the body's
travel at walking and jogging pace, the stride never exceeds the leg's reach, the
kick passes through the ball at the right height and the idle pose stays subtle.

`rules.test.mjs` covers the referee: the offside line and tolerance, penalty
areas for both teams, foul gates, last-man reds, and substitution selection.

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
