# Paper cut-out story

A hand-drawn explainer in the manner of Common Craft: paper pieces on a white page, plain words, stick
figures. The owner chose this look. The reference is `website/remotion/compositions/paper-sign-up.tsx`;
its building blocks are in `website/remotion/paper.tsx`.

## When to use it

Use it to make a stranger think "I have had this problem" and then see what Lynq does about it. One
video tells one person's problem. For how a feature works inside, use a silent state diagram
(`../SKILL.md`) instead.

## The story

Write the script first, show it to the owner as a list of lines, and only then draw.

1. **A person with a job to do** (about 4 lines). Start at their desk, not at Lynq or a database: a
   ticket, a question, the gap between what comes in and what must come out. "So what goes in the
   middle?"
2. **They solve it the usual way, and it grows** (about 6 lines). Each new problem adds one part: "It
   stops halfway. So you add retries." Then parts arrive faster than they can be read, the camera
   backs away, and the person gets small.
3. **It breaks, then everything stops.** One failure spreads. Then a still, quiet line: "What if you
   built none of it?"
4. **The turn.** One Lynq card lands and the parts fly off the page. What came in and what must come
   out do not move: the viewer sees that only the middle changed.
5. **How, then proof** (about 8 lines). Two lines on what the reader gives Lynq. Then the problems of
   part 2 again, in the same order. Each time, its part comes back, is struck out and drops away.

The turn is the point of the video. Find the one image that makes the old way look absurd, and one
action that ends it. A list of benefits is not a turn.

## Words

- One line per change, up to about 46 characters so it fits on one row, 4 to 6 seconds each. No limit
  on the total length.
- Say "company", "sign-up", "list", "example". Not row, LynqForm, reconcile or provision.
- It must make sense with the sound off.
- Claims follow `website/POSITIONING.md`. Lynq polls: never say or show "instantly". Cross out only a
  part that Lynq really replaces.
- No real company as an example, by name or logo: it would read as a customer.

## People

- **No face, no fill, no icon look.** A blank oval head, thin lines, real feet. Use `Person` as it is.
- **Posture is the mood**: `stand`, `think`, `point`, `cheer`, `stress`. Add a pose to `POSES` as fixed
  joints. Nothing bends freely, so a figure never looks broken.
- The reader is one figure through the whole video, reacting to what happens. Other people wear a name
  plate (`Customer`).
- If a moment is about a person, draw the person. Do not stand in a building or an icon for them.

## Pieces

| Piece | For |
|---|---|
| `PaperScene say={SAY}` | The white page and the line under it |
| `Paper x y at from out to` | Any loose piece: slides in at `at`, out at `out`, slightly crooked (`rot`) |
| `Stroke d at until` | A marker line or arrow that draws itself |
| `Word` | Handwriting |
| `Space`, `Form`, `Part`, `LynqCard`, `Customer`, `Person` | Objects; place them inside a `Paper` |
| `useStopFrame`, `ramp` | Time, at 10 positions a second. Never animate from the raw frame |

A machine wired together, a zoom out, a slam and a burst are in `paper-sign-up.tsx` (`MACHINE`,
`MachinePart`, `zoom`, `SLAM`). Copy them; move one into `paper.tsx` when a second video needs it.

- Page: 1280×720, white. Keep objects above y 640, where the line of narration starts.
- Colors come from `theme('light')`, softened with `mix`. Crisp lines, no wobble filter.
- Name the start of every line as a constant (`GROW`, `SLAM`) and time everything in that scene from it.
- Between scenes, keep what stays the same in the same place.

## Make it

1. Write `website/remotion/compositions/paper-<id>.tsx` and register it in `registry.ts`, like any
   illustration. On the site the handwriting is a web font per language
   (`components/illustration-fonts/`); Studio and renders use a macOS font.
2. Render a still in the middle of **every** line and look at each one:
   `npx remotion still remotion/index.ts paper-<id>-light out.png --frame=<s*30>`. No piece hides a head, a
   word or another piece; no empty half page; every line has its picture.
3. List its texts in `website/i18n/video.en.json` and translate them (`lynq-translate` skill).
4. To play it in the repository README, render it on a Mac, in `website/`
   (`npm run visuals:paper -- paper-<id>` prints where the mp4 is), and attach the mp4 (10 MB at most) to a pull request comment on
   GitHub and put the `https://github.com/user-attachments/assets/…` address on a line of its own in
   `README.md`. GitHub does not play an mp4 from the repository, and a changed video gets a new
   address. The comment need not be posted. Orca's browser can do it if the owner is signed in there.
