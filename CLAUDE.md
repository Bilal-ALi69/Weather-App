# CLAUDE.md

## What this project is

A weather + air quality web app whose defining quality is **interface craft**. The
data is ordinary; the experience is not. The bar is "this feels like Apple built
it" — motion that feels physical, restraint in the visual language, and a level
of polish that makes people realize a web app can feel this good.

If a change makes the app more capable but less beautiful, it is the wrong change.
Beauty is the feature here, not the finish.

## Non-negotiable motion rules

These are the difference between "Apple-grade" and "nice CSS transitions." Do not
violate them without being asked to.

**Springs, never durations.** Use spring physics (mass / stiffness / damping) for
anything that moves. Never write `transition: 300ms ease-in-out` or any
duration-and-easing pair for UI motion. Duration-based easing is the single
clearest tell that something was made on the web. Library: Motion (`motion`,
formerly Framer Motion).

**Animations must be interruptible.** If a user interacts mid-animation, the
element responds from wherever it currently is — it does not finish its animation
first and then react. Structure state so that a new target can be set at any time
and the spring re-targets from its current position and velocity. Uninterruptible
motion feels like video playback, not like an object.

**Only animate `transform` and `opacity`.** These run on the compositor. Never
animate `width`, `height`, `top`, `left`, `margin`, or `padding` — they trigger
layout and drop frames on mid-range Android, which is what most users are on. Use
`scale` and `translate` instead. For layout changes, use Motion's layout
animations rather than animating box properties directly.

**Motion encodes data.** Animation speed, weight, and direction should derive
from the actual values being shown. Wind speed sets the speed of anything
drifting. A temperature curve eases the way real temperature eases. Pressure
affects apparent weight. Decorative motion that ignores the data is a downgrade —
the point is that you can feel the weather, not just read it.

**Restraint.** Three perfect animations beat twenty adequate ones. Every
animation must justify itself. When in doubt, remove it.

**Respect `prefers-reduced-motion`.** Provide a genuinely static alternative, not
a faster version of the same movement.

## Data rules

Weather and air quality data come from **Open-Meteo** (no API key, free for
non-commercial use). Both forecast and air-quality endpoints are used.

**Never display a number that did not come from an API response.** No estimates,
no interpolation presented as measurement, no model output shown as observation.
If data is missing, the UI says so — it does not fill the gap.

## Chatbot rules (later phase — do not build this until the UI is done)

The assistant uses **tool calling**, not fine-tuning. An off-the-shelf model
(Groq) is given the weather/air-quality API as callable functions. It decides what
to fetch, fetches it, and reasons over real returned data.

**Every figure in an answer must trace to a tool result.** The model must never
produce a weather number from its own weights. Hallucinated weather is worse than
no weather.

**The assistant is for judgment questions, not lookups.** "What's the temperature"
is better served by glancing at the screen. Aim it at things the UI cannot
answer: "will I need a jacket at 7", "best window to dry clothes this week", "is
the air bad enough to skip my run". Reasoning over a forecast, not retrieval.

**Tool calls drive the interface.** When the assistant answers about Thursday
evening, the timeline animates to Thursday evening. The conversation and the
visuals are one system, not a chat panel bolted onto a dashboard.

The API key lives server-side. It never reaches the browser.

## Stack

- React + Vite
- Motion (motion.dev) for all animation
- Open-Meteo for weather and air quality
- A minimal local server layer (Express): response caching, and holding the Groq key
- Runs locally only — not deployed. No hosting, no live link.

## Build order

Build a **vertical slice first**: one location, one screen, real data, real spring
motion, working end to end. Confirm the feel is right before building anything
on top of it. Then widen — more views, more data, richer motion. The chatbot is
last; it is the easiest piece and it must not shape the architecture.

Do not build the full backend before any UI exists. The server here is thin, and
the uncertain part of this project is whether the motion hits the bar. De-risk
that first.

## Working style

- Small, scoped changes. Not "build the frontend" — "build the hourly strip with
  spring-driven scroll snapping."
- Motion quality is iterated by feel, not specified up front. Expect to tune
  spring constants by hand, repeatedly. Do not generate a whole animated UI in one
  pass and declare it done.
- Commit often, with real messages. This repo is meant to be read by other people.
- Every visual change gets looked at in a browser before it is called finished.
