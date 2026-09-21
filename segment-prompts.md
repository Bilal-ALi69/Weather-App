# Claude Code prompts — weather app build

Three segments. Paste one at a time. Do not paste segment 2 until segment 1 is
actually done and verified, because segments 2 and 3 will need adjusting based on
how 1 turns out.

`CLAUDE.md` should be in the repo root before you run any of these.

---

## Segment 1 — Data layer

```
Build the data layer for a weather + air quality web app. Data layer ONLY —
no UI components, no styling, no animation, no chatbot. Read CLAUDE.md first.

Stack: React + Vite + TypeScript, with a small local Express server. All
backend code lives in a top-level `backend/` folder. Local only — this is
not deployed anywhere.

Build:

1. A typed Open-Meteo client covering:
   - Current conditions and hourly + daily forecast: temperature, apparent
     temperature, precipitation probability, wind speed and direction,
     pressure, humidity, weather code, sunrise/sunset
   - Air quality from the air-quality endpoint: PM2.5, PM10, AQI
   - Geocoding (city name -> lat/lon) and reverse geocoding
   Fully typed. No `any`.

2. A local proxy route that fetches from Open-Meteo and caches responses
   — forecast ~10 minutes, air quality ~30 minutes. The client calls our
   route, never Open-Meteo directly, so that caching and (later) the Groq API
   key both live server-side in one place.

3. A normalization layer converting raw API responses into the shapes the UI
   will want: an hourly series, a daily series, and a `current` object. It
   should also derive the values the motion layer will need later — wind as a
   vector, normalized 0-1 intensity values for wind and precipitation, and
   day/night state derived from sunrise/sunset.

4. Explicit typed loading and error states — not booleans scattered through
   components. Network failure, location-not-found, and partial data must each
   be representable, so the UI can say "we don't have this" instead of
   rendering a zero.

Constraints:
- No component files. No CSS. No animation. Next segment.
- Never fabricate a value. If a field is absent from the API response it is
  absent in our types — do not default missing data to 0.
- Include a small script that hits the real API for Karachi and Lahore and
  prints the normalized output, so the shapes can be verified before any UI
  exists.

Done when: that script runs and prints clean, correctly typed current +
hourly + daily + air quality data for both cities, and repeat calls hit cache.
```

---

## Segment 2 — Interface and motion

```
Build the interface for the weather app. Read CLAUDE.md first — the motion
rules there are non-negotiable, especially springs-not-durations,
interruptibility, and transform/opacity only.

Use the existing data layer. Do not modify it unless something is genuinely
missing, and say so if it is.

Start with ONE screen for ONE location. Do not build a full app. The screen
shows current conditions and an hourly forecast strip.

Requirements:
- Motion library: Motion (motion.dev). Spring physics only.
- Every animation interruptible — mid-flight interaction re-targets from the
  current position and velocity, it does not queue or finish first.
- Animate only transform and opacity. No animated width/height/top/left.
- Motion derives from data: wind speed drives the speed of anything drifting,
  temperature transitions ease the way real temperature eases. Decorative
  motion that ignores the data is a bug.
- Full prefers-reduced-motion path that is genuinely static, not just faster.
- Must hold 60fps on a mid-range Android. Assume the user is on one.

Invoke the apple-design skill for the visual language.

Build one component at a time and stop after each so I can look at it in the
browser. Do not generate the whole screen in one pass — motion quality is
tuned by feel, not specified up front.

Done when: the single screen feels good enough that I want to keep looking at
it.
```

---

## Segment 3 — Assistant and integration

```
Add the conversational assistant to the weather app. Read CLAUDE.md first.

Architecture: tool calling, not fine-tuning. Groq model, given the existing
weather/air-quality data layer as callable functions. It decides what to
fetch, fetches it, reasons over real returned data.

Hard rules:
- Every number in an answer traces to a tool result. The model never produces
  a weather figure from its own weights.
- API key stays server-side. It never reaches the browser.

Scope it to judgment questions, not lookups — "will I need a jacket at 7",
"best window to dry clothes this week", "is the air bad enough to skip my
run". Reasoning over a forecast, not retrieval. A user asking the current
temperature should just look at the screen.

Key feature: tool calls drive the interface. When the assistant answers about
Thursday evening, the timeline animates to Thursday evening using the existing
spring motion. The conversation and the visuals are one system, not a chat
panel bolted onto a dashboard.

Then: write a README that opens with a looping GIF of the motion, plus
run instructions. The app stays on this machine — no deployment.
```
