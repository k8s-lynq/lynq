---
name: lynq-visuals
description: Create or change Lynq concept videos and illustrations — narrated, skeleton-style Remotion compositions in website/remotion/. Use whenever a docs page, blog post, landing section or OG image needs a picture or animation that explains an idea (Hub/Form/Node flow, policies, dependencies, rollouts, drift, cleanup), when porting an old animation, or when asked for a "diagram", "animation", "video", "illustration", "개념 이미지", "설명 영상". Not for real output (terminal, YAML, screenshots) — that is captured, never drawn.
---

# Lynq visuals

Every concept video on lynq.sh is a Remotion composition built from `website/remotion/kit.tsx`,
in one skeleton style, in both themes. It must be understood **without sound and without
squinting**: a viewer who glances at it for three seconds at any point should know what is
happening.

This skill sits on top of the official **`remotion-best-practices`** skill (installed in
`.claude/skills/`). Load it first for Remotion APIs, timing, transitions and the Player; this
file adds Lynq's storytelling rules and visual grammar.

Read before starting:
- `website/remotion/kit.tsx` — the building blocks. **Minimal flow first:** `Tile` (color = state),
  `Zone`, `Gate`, `Chevron`, `Callout`. Use `Box`/`Field`/`Table`/`StatusPill` only when a name or
  value is the point of the step.
- `website/remotion/compositions/rollout-maxskew.tsx` — **the reference** for the style (the user
  chose it): unlabeled tinted tiles, one metaphor, a short contrast first, 4–6 word narration, open space.
- `website/tokens/lynq.json` — every color. Never write a hex value in a composition.

## Illustration or capture?

| The picture shows… | Make it with |
|---|---|
| An idea, a mechanism, a sequence over time, a comparison | **This skill** |
| What Lynq actually printed or created (kubectl, YAML, status, events, Dashboard) | Phase 3 capture scripts. Never redraw real output. |

Field names, condition reasons and event reasons shown must be real (`Ready`, `Degraded`,
`ReadinessTimeout`, `DependencySkipped`, `maxSkew`). Check them in `api/v1/` or `internal/` first.

## Storytelling rules

1. **Write the script first.** A list of steps; each step is one plain sentence (the narration)
   and exactly **one change** on screen. 4–8 steps, 2.5–4 s each. If a step needs two changes,
   it is two steps.
2. **Narration carries the meaning.** The `Scene` shows the current step's sentence at the top in
   large type. Write it as the viewer's question answered: "Each active row becomes a LynqNode."
   Not "Reconciliation".
3. **One world, moving camera.** Lay out all objects once, in world coordinates, left → right in
   the order data flows (rows → Hub/Form → Node → resources). Each step sets a camera `focus` on
   the area that changes. Do not cut between unrelated layouts.
4. **Show cause → effect with motion.** New objects spring out of the object that created them
   (`Box from=`). Data and applies travel as a packet along a `Wire`. Deletion shrinks objects
   away (`leave`). The viewer must see *where* something came from.
5. **Make every change unmissable.**
   - Status: a `StatusPill` that pops when it changes (`changedAt`). Never a lone small dot.
   - Values: a `Field` with `was` — old value struck through, new value outlined and colored
     (red for a bad change, green for a fix).
   - Moments: a `Callout` badge ("kubectl edit", "reverted by Lynq", "timed out") for 1–2 s.
   - Focus: the changing object gets `focus`; others may `dim`.
6. **Show the failure path when the concept has one** (timeouts, conflicts, cycles): the reader
   learns the rule from its edge.
7. **End where it started** so the loop is seamless (the `Scene` fades out and in).
8. **Shapes before labels.** If a state can be shown by color, position or motion, do not also label
   it. A landing-page video needs almost no words inside the world: e.g. maxSkew is nine plain
   tiles (gray v1 → amber updating → teal v2) passing through a gate of three slots
   (`rollout-maxskew.tsx`). Labels are for names the reader must learn (`maxSkew: 3`), not for
   what the picture already shows.
9. **Leave room.** At most ~40% of the world should be covered by objects. If a scene feels full,
   remove objects or split the step — never shrink text to fit.

## Visual grammar (skeleton style)

| Element | Rule |
|---|---|
| Canvas | 1280×720 at 30 fps. Narration band on top (128 px); world below. |
| Objects | `Box` for Lynq objects and Kubernetes resources; `Table` for rows. 3–6 objects visible at a time. |
| Color = kind | Hub blue, Form purple, Node teal, Row amber, resource slate (`t.kind`) on tags and borders only. |
| Color = status | Only via `StatusPill` / `Field` tone / `Callout`: ready green, progressing amber, failed rose, skipped slate. |
| Text | Real text is mono: kinds, names, fields, values, reasons. Everything else is a `Skel` bar. |
| Type sizes | Narration 50 px. Names 32 px. Fields 26 px. Tags, pills, labels 22 px. **Nothing under 22 px** inside the world. (The video shows at ~60% in the docs column.) |
| Relations | `Wire`: solid = flow (read, apply); dashed = reference. Packets only while something moves. |
| Layout | Keep 40 px clear at world edges; never let a pill or value overflow its box — widen the box. |
| Camera | A focus may leave other objects partly out of frame, but never cut through text, a pill or a value: if it would, zoom out or recenter. |

## Tone: match the landing hero

A video sits on the page next to the hero, so it uses the hero's quiet surfaces. The kit's
helpers carry the values; use them instead of writing a fill or border by hand.

- **Tint, never solid.** A colored surface is `tint(t, color)`, an opaque pale mix over the page
  color, with an `edge(color)` border. State tiles come from `Tile` / `tileColors`: they are tinted
  more strongly so red, amber and teal read apart at a glance.
- **Thin lines.** Borders 1.5–2 px, wires and chevrons 2–2.5 px. Tile corners are 22% of the size.
- **Colored text is `ink(t, color)`**, so amber and teal stay readable in the light theme.
- **No glow, colored shadow, colored side rail or gradient.** Focus is one faint ring (`ring`), on
  one object at a time.
- **Weight 600 at most.** Hierarchy comes from size and color.
- **Small motion.** Emphasis scales by 6% or less; nothing pulses unless it shows that work is
  stuck or in progress.

Adapted from [unslop](https://x.com/heydamir) by Damir Sokolovsky (@heydamir), CC BY 4.0.

## Motion

- Time everything in **seconds** with the kit helpers: `springIn(frame, s)` for entrances and
  changes (spring, damping 200, no bounce), `between(frame, a, b)` for packets, `pop(frame, s)`
  for emphasis. Follow `remotion-best-practices` → `remotion-markup/timing.md`.
- A change takes ~0.5 s; hold its result ≥ 1 s before the next change.
- No spins, bounces, letter-by-letter text, or number count-ups. No CSS transitions or
  animations (they do not render — Remotion rule).

## Writing a composition

1. `website/remotion/compositions/<id>.tsx` exports:
   - `<name>Meta = { id, title, caption, alt, durationInSeconds, posterSeconds, scenarios? }`
     - `caption`: one line, lower case. `alt`: every step in order with the names and statuses,
       so a screen-reader user learns the same thing.
     - `posterSeconds`: the single most explanatory moment (reduced-motion fallback, renders).
   - The component `({ themeName = 'dark', scenario })`: `const t = theme(themeName)`, a `STEPS`
     array, a `<Scene>` with the world inside.
2. Register it in `website/remotion/registry.ts` (alphabetical).
3. Use it in MDX/TSX: `<Illustration id="<id>" />`.
4. Check it — required, not optional:
   - Render stills at the middle of **every** step, in **both** themes
     (`npx remotion still remotion/index.ts <id>-<theme> out.png --frame=<s*30>`), and look at
     each. Nothing overlaps or overflows; the change in that step is obvious at a glance.
   - Watch it in the site (`npm run dev`) or Remotion Studio (`npm run visuals:studio`).
   - `npm run check` (fails on unregistered ids).
5. If you changed `lynq-loop`, run `npm run visuals:readme`: the repository
   README embeds it as a GIF (GitHub cannot run the Player), light and dark.

## Interactive scenarios

When a concept has variants (each creation policy, each conflict policy), one composition takes a
`scenario` prop and lists `scenarios: [{ id, label }]` in its meta; `<Illustration>` shows tabs.
Scenarios share the world and differ in steps.

## Do not

- Hard-code colors, fonts or sizes outside `theme()` and the kit. If a building block is missing,
  add it to `kit.tsx` for everyone, in the same style.
- Use icons, logos, emoji, photos, 3D or decorative gradients.
- Show a number (count, latency, scale) that is not true and sourced.
- Present an illustration as real output. The in-frame caption strip is hidden inside the site's
  Player (the page shows "Illustration:" under the figure); renders keep it.
