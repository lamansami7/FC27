# FC27 · Night League ⚽

A 3D football game that runs in the browser. Seven-a-side, neon night arena,
instant kick-off. Built with Three.js and a custom deterministic simulation —
no art assets, no audio files, no backend required to play.

```bash
npm install
npm run dev      # http://localhost:5173
```

## What's in it

**Football that actually plays.** A real match engine, not a scripted demo:
possession changes hands, the AI presses and passes into space, keepers commit
to dives, shots curve, posts save goals.

- **Physics** — gravity, air/ground drag, bouncing, Magnus curve from spin,
  post and crossbar collisions, net capture. The pitch is a boarded arena, so
  the ball never stops for throw-ins and the tempo stays high.
- **Player model** — acceleration-limited movement, turning, sprint stamina,
  kick cooldowns, tackle lunges, keeper dives.
- **AI** — formation shape that shifts with the ball, presser selection,
  lane-clearance passing, off-ball runs, shot selection that aims away from the
  keeper, keepers that narrow the angle and gamble on corners.
- **Fair difficulty** — Rookie / Pro / Legendary change reaction time, shooting
  accuracy, pressing aggression and keeper skill. No rubber-banding.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | `W A S D` / arrows | left stick |
| Sprint | `Shift` | Sprint |
| Pass | `Space` | Pass |
| Shoot (hold to charge) | `J` or left click | Shoot |
| Tackle / press | `K` | — |
| Switch player | `Q` | auto |
| Camera | `C` | — |
| Mute | `M` | ◊ |
| Pause | `Esc` | ❚❚ |
| Fullscreen | `F` | ⤢ |

Gamepad works too (left stick + A/B/RT). Your controlled player is always the
one nearest the ball — the glowing ring shows who you have.

## The arena

Fully procedural, generated at load with no downloads:

- Mown grass with mowing stripes, wear patches and grain
- Regulation markings: boxes, six-yard areas, centre and penalty arcs
- Goals with woven nets, posts and crossbars that the ball genuinely hits
- Animated LED hoardings, tiered stands with 14,000-dot crowd texture
- A covered bowl with neon trim, four-corner floodlight rigs, night sky with stars
- Post-processing bloom, ACES tone mapping, soft shadows, camera shake

Three camera modes (`C`): **Broadcast**, **Tactical**, **Dynamic**.

## Persistence

Results and settings are stored locally (`localStorage`), so the game works
completely offline and the leaderboard survives refreshes.

A shared online leaderboard is wired up but optional. To enable it:

1. Run [`supabase/schema.sql`](supabase/schema.sql) in your Supabase project.
2. Expose the project URL and anon key to the game, either by adding this to
   `index.html` before the module script:

   ```html
   <script>
     window.FC27_CONFIG = {
       supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
       supabaseKey: 'YOUR-ANON-KEY',
       table: 'fc27_scores',
     };
   </script>
   ```

   or by injecting it at build time from env vars in `vite.config.js`.

When configured, finished matches are also published to the shared table and
the menu shows "Shared online". If the network is unavailable the game falls
back to local records silently — it never blocks play.

## Project layout

```
src/
  game/            pure simulation (no DOM, no WebGL — unit testable in Node)
    constants.js   pitch, ball, player and difficulty tuning
    math.js        vectors, angles, seeded RNG
    ball.js        ball physics, posts, net, wall collisions
    player.js      player entity, movement, stamina, animation state
    ai.js          tactical brain: passing, shooting, pressing, keeper AI
    keeper.js      shot-stopping duels
    teams.js       clubs, kits, formations, squad generation
    match.js       the match engine: states, possession, goals, stats
  render/          three.js presentation layer
    world.js       scene owner, render loop, quality management
    stadium.js     pitch, markings, goals, stands, roof, floodlights, sky
    players.js     player and ball models, kit patterns, nameplates
    effects.js     pooled particles, shockwaves, goal beams, confetti
    camera.js      broadcast / tactical / dynamic cameras
    postfx.js      bloom + output pass
    materials.js   procedural canvas textures (grass, ball, net, crowd)
  core/
    input.js       keyboard, mouse, gamepad and touch in one interface
    audio.js       fully synthesised crowd, kicks, whistles, posts
    storage.js     local settings/history + optional Supabase client
  ui/ui.js         HUD, scoreboard, radar, menus, result screen
  main.js          app wiring
```

The `game/` folder has zero dependencies on three.js or the DOM. That's
deliberate: it means the match engine can be simulated headlessly at thousands
of frames per second, which is how the balance below was tuned.

## Tests

```bash
npm test               # headless engine simulation (no browser)
node test/visual.mjs   # screenshots of menu + match + cameras (needs Chromium)
```

`npm test` plays full matches at every difficulty across several seeds and
asserts the ball and players stay inside the arena, no NaN creeps into the
physics, matches reach full time, and goals/chances are actually produced.
It currently averages ~3.9 goals per match across 12 simulated games.

## Tuning

Most of the feel lives in `src/game/constants.js`:

- `PLAYER.runSpeed` / `sprintSpeed` — pace of the game
- `BALL.magnus` — how much shots curve
- `BALL.controlRadius` — how sticky dribbling feels
- `DIFFICULTY.*` — reaction, accuracy, aggression, keeper skill
- `MATCH_LENGTHS` — Blitz (2 min) → Epic (10 min)

## Performance

Designed to hold 60 fps, and to degrade gracefully when it can't:

- The simulation runs on a fixed 60 Hz timestep driven by real elapsed time, so
  the match never runs in slow motion on a slow machine — frames are skipped
  instead.
- An adaptive ladder drops bloom, then resolution, then shadows as frame rate
  falls.
- One shadow-casting light; the rest of the rig is fill lighting.
- All textures are generated once and shared; particles and confetti are pooled.

---

Made for the browser. No plugins, no downloads, no accounts.
