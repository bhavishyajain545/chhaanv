# Chhaanv (छाँव) · heat-safe shift planner for outdoor crews

**The same day's work, moved into the shade of the clock.**

On 29 May 2024, New Delhi's afternoon reached 45.7 °C. A road crew on the usual 9-to-5 shift would have spent 7 hours 20 minutes of that day working above the occupational heat limit, each. Chhaanv ("shade" in Hindi) turns the hourly forecast into a plan the supervisor can act on: in open sun, work 5 to 7 am and 6 to 9 pm; put a tarpaulin over the work and the whole 7-hour job fits between 5 am and 5 pm, with work and rest minutes for every hour. One tap sends it to the crew on WhatsApp in Hindi. Workers open a link, hear the plan read aloud, and tap one big button to say how they feel.

Built for the AWS **Amplify Your Ideas** competition, category **#social-good** (climate resilience, health).

- Live app: _added after deployment_
- Demo video: _added after upload_
- Article: _added after publishing_

![Planner](docs/screens/planner.png)

## Who it is for

A site supervisor or labour contractor with a crew of 5 to 50 people doing physical work outdoors: road repair, masonry, loading, harvesting. They already know the heat is dangerous. What they lack is a defensible answer to "so when do we work, and how do I still finish the job?". India's heat action plans say "avoid noon to 3 pm"; on the days that matter that is far too little, and on humid coasts the evening is as bad as the afternoon.

## What it does

1. **Plan.** Pick a town (live forecast for today, tomorrow or the day after) or replay one of four real 2024 heat-wave days. Say what kind of work, how many workers, how many hours of work you need and when you usually work.
2. **See the day.** A 24-hour heat clock shows each hour as normal work, short rests, long rests or stop. The planner picks the shortest day on site (one block, or two with a long break) that delivers the work using only safe hours. If the day is too hot to finish, it says so and tells you how many workers would finish it.
3. **Send it.** A WhatsApp-ready message in Hindi or English, with a read-aloud button for workers who do not read.
4. **Stay in touch.** Save the plan to get a crew link and QR code. Workers need no account: they open the link and tap *I am fine*, *Need water*, *Feeling unwell* or *I stopped work*. The supervisor's dashboard shows an alert within seconds.
5. **Count what matters.** Every saved plan records the worker-hours of the usual shift that were above the limit. The impact page shows the running total for plans made for real days (not replays), live from the database.

## How the plan is worked out

- **WBGT estimate** (ISO 7243): `0.7 × wet-bulb + 0.2 × globe + 0.1 × air temperature`. Wet-bulb and air temperature come from Open-Meteo; globe temperature is estimated from air temperature, humidity and solar radiation (Hajizadeh et al., 2017). In shade, globe = air.
- **Two safety margins**: each working hour is judged on the hotter of its two ends, and in strong sun with still air up to 2 °C is added to the wet-bulb temperature, because natural wet-bulb runs warmer than the forecast's psychrometric value there.
- **Limit** (NIOSH 2016): `REL = 56.7 − 11.5·log10(M)` for regular crews and `RAL = 59.9 − 14.1·log10(M)` for new workers, with `M` the metabolic rate in watts (light 180, moderate 300, heavy 415, very heavy 520, rest 115).
- **Work minutes per hour**: the most minutes that keep the hour's time-weighted metabolic rate under the limit, rounded down to 5. Under 15 minutes means stop.
- **Planner**: exhaustive search over one- and two-block schedules inside the allowed hours, using only hours with at least 30 safe work minutes. It prefers the shortest day on site.

The numbers are estimates from forecast data, not measurements on site, and the app says so on every page. `src/lib/heat.ts` is about 330 lines with no dependencies; `tests/unit/` covers it with 42 tests.

## Architecture

```
Browser (Next.js 16, React 19, Tailwind 4, Motion)
 ├─ heat engine + planner ............ runs in the browser, works offline for replay days
 ├─ /api/weather, /api/places ........ Next.js route handlers on Amplify compute, cached proxy to Open-Meteo
 └─ @aws-amplifygen3/backend-client-js
      ├─ /auth  ...................... email + password sign-in for supervisors (managed Better Auth)
      └─ /rest  ...................... Data API over managed Postgres
            plans      owner-only rows (row level security)
            checkins   readable only by the plan's owner; nobody writes it directly
            rpc get_shared_plan(code)        the crew page, by unguessable code
            rpc submit_checkin(code, …)      validated, rate-limited, no account
            rpc crew_status(code)            counts only, names stay private
            rpc impact_totals()              sums only
```

One `amplify.jsonc`, one SQL migration, no other AWS services. Everything fits the Amplify **Basic plan: USD 0 per month**.

## Run it locally

You need Node.js 24 or later, the latest AWS CLI v2 (it includes `aws amplifygen3`), and Docker running. No AWS account or credentials are needed for local development.

```bash
git clone https://github.com/bhavishyajain545/chhaanv.git
cd chhaanv
npm ci
aws amplifygen3 local run
```

`local run` starts the local backend (Postgres, auth, Data API) in Docker, applies `migrations/`, and starts the dev server with `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` set. Open http://localhost:3000. The planner also works without the backend; saving and check-ins need it.

On Windows with Docker inside WSL instead of Docker Desktop, see `scripts/wsl-backend.sh`.

### Tests

```bash
npm test            # unit tests for the heat engine and planner (Vitest)
npm run test:e2e    # 19 browser and Data API tests against the running local stack (Playwright)
npm run lint && npm run typecheck
```

The browser tests sign up four throwaway users on the local stack and print their emails; delete them with `aws amplifygen3 local backend user delete --email <email> --yes`.

## Deploy

```bash
aws login
aws amplifygen3 deploy                    # preview: creates the app and its backend, applies the migration
aws amplifygen3 deploy --env production   # after checking the preview URL
```

## Running cost

| Item | Cost |
|---|---|
| AWS Amplify Basic plan: hosting, compute, Postgres, auth, Data API | USD 0 per month |
| Weather and geocoding: Open-Meteo (free for non-commercial use, CC BY 4.0) | USD 0 |
| Other AWS services | none used |

Basic plan allowances per month: 5 vCPU-hours of compute including builds, 1 million CDN requests, 100 GB transfer, 100 BCU-hours of backend compute and 1 GB of database storage per branch. A saved plan is about 1.5 KB, so 1 GB holds several hundred thousand plans. The backend sleeps after 5 idle minutes and wakes in seconds. On Basic, a backend unused for 7 days is paused until `aws amplifygen3 backend resume`; the planner keeps working without it.

## Proof the Amplify skill was used

See [`docs/amplify-skill/`](docs/amplify-skill/README.md): install output, the scaffold command, and which skill references shaped which files.

## Limits, stated plainly

- WBGT is estimated from forecast data. It can be off by a degree or more. A handheld WBGT meter on site is better.
- The limits are for healthy adults. Age, illness, medicines and protective clothing lower them. The supervisor decides.
- The impact number counts risk that was flagged in the usual shift. The app cannot verify that a crew followed the plan, and the figures come from the supervisor's browser: the database range-checks and caps them but does not recompute them.
- `/api/weather` and `/api/places` are unauthenticated cached proxies to Open-Meteo with strict parameter checks but no rate limit of their own; Amplify's managed firewall is the only throttle on the Basic plan.

## Credits

Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Limits from NIOSH publication 2016-106. Icons by Lucide. MIT licence.
