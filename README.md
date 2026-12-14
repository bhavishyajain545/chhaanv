# Chhaanv (छाँव) · heat-safe shift planner for outdoor crews

**The same day's work, moved into the shade of the clock.**

On 29 May 2024, New Delhi's afternoon reached 45.7 °C. For a road crew doing moderate work on the usual 9-to-5 shift, 6 hours 18 minutes of that day were above the occupational heat limit, for every worker. Chhaanv ("shade" in Hindi) turns the hourly forecast into a plan the supervisor can act on: work 5 to 8 am, stop, come back 4 to 9 pm, with work and rest minutes for every hour. That split holds the whole 7-hour job inside the limit. One tap sends it to the crew on WhatsApp in Hindi. Workers open a link, hear the plan read aloud, and tap one big button to say how they feel.

Built for the AWS **Amplify Your Ideas** competition, category **#social-good** (climate resilience, health).

- Live app: _added after deployment_
- Demo video: _added after upload_
- Article: _added after publishing_

![Planner](docs/screens/planner.png)

## Who it is for

A site supervisor or labour contractor with a crew of 5 to 50 people doing physical work outdoors: road repair, masonry, loading, harvesting. They already know the heat is dangerous. What they lack is a defensible answer to "so when do we work, and how do I still finish the job?".

India's national heat-wave guidelines tell employers to "schedule strenuous jobs to cooler times of the day" and to increase "the frequency and length of rest breaks for outdoor activities" (NDMA, 2019, Annexure 4). They do not say which hours, or how long the breaks should be, for this town, this day and this kind of work. Chhaanv does.

## What it does

1. **Plan.** Pick a town (live forecast for today, tomorrow or the day after) or replay one of four real 2024 heat-wave days. Say what kind of work, how many workers, how many hours of work you need and when you usually work.
2. **See the day.** A 24-hour heat clock shows each hour as normal work, short rests, long rests or stop, with the estimated WBGT, globe and wet-bulb temperatures behind it. The planner picks the shortest day on site that delivers the work using only safe hours: one block of at least two hours, or two with a long break. Only when that cannot deliver the job does it add one-hour blocks and a third block.
3. **Hear the truth.** If the day cannot hold the job, it says so and turns it into a decision: on the humid Kolkata day of 30 April 2024 the evening and one early-morning hour are all there is, and the answer is "bring 18 workers instead of 12, put up shade, widen the hours, or split the job".
4. **Send it.** A WhatsApp-ready message in Hindi or English, with a read-aloud button for workers who do not read.
5. **Stay in touch.** Save the plan to get a crew link and QR code. Workers need no account: they open the link, see the timings and the advice for the current hour by the site's clock, and tap *I am fine*, *Need water*, *Feeling unwell* or *I stopped work*. The supervisor's dashboard shows an alert within seconds while it is open (within a minute when they are away or in another tab), with a sound and a browser notification if they turn them on. The crew page shows the plan exactly as it was sent, and India's emergency numbers only for sites in India.
6. **Count what matters.** Every saved plan records the worker-hours of the usual shift that were above the limit. The impact page shows the running total for plans made for real days (not replays), live from the database.

## How the plan is worked out

| Step | Method | Source |
|---|---|---|
| Heat stress per hour | Wet-bulb globe temperature, `WBGT = 0.7·Tnwb + 0.2·Tg + 0.1·Ta` | ISO 7243:2017 |
| Natural wet-bulb `Tnwb` and globe `Tg` | Heat- and mass-balance model from air temperature, humidity, wind, pressure and solar radiation | Liljegren et al. (2008), the model behind the US OSHA outdoor WBGT calculator |
| Limit | `REL = 56.7 − 11.5·log10(M)` for acclimatised workers, `RAL = 59.9 − 14.1·log10(M)` for new ones; `M` in watts; WBGT and `M` as one-hour averages | NIOSH (2016); the same curves as the ACGIH TLV and action limit |
| Work rates | Rest 115 W, light 180, moderate 300, heavy 415, very heavy 520, for a 70 kg worker | ACGIH work categories |
| Work minutes per hour | The most minutes for which the time-weighted average of the work rate and the resting rate stays under the limit at that hour's WBGT, rounded down to 5. Under 15 minutes means stop | Time-weighted average as the limits define it |
| Plan | Exhaustive search over schedules of one or two work blocks of at least two hours inside the allowed hours, using only hours with at least 30 safe work minutes; shortest day on site wins. One-hour blocks and a third block only when that cannot deliver the job | This project |
| Time over the limit | Minutes of a fully worked hour beyond the limit, counted without the rounding used for scheduling | This project |

`src/lib/liljegren.ts` is a TypeScript translation of the original C program (WBGT, Version 1.1, Argonne National Laboratory). `src/lib/heat.ts` feeds it hourly forecast data and does the rest. Neither has dependencies.

### How the numbers were checked

- **The model translation** is tested against 34 cases computed with the code of [OSHA's own calculator](https://www.osha.gov/heat-exposure/wbgt-calculator) (dry heat, humid heat, night, shade, still air, wind, low sun, both hemispheres, high altitude). Globe, natural wet-bulb, psychrometric wet-bulb and WBGT agree to 0.001 °C. See `tests/unit/fixtures/osha-wbgt-reference.csv`.
- **One difference from the original, on purpose:** the original program counts one day too many in leap years after 2000 when it places the sun. This translation uses the true date. The tests measure the effect: under 0.05 °C WBGT.
- **The limit formulas** reproduce four published worked examples (Ricketts, 2022): 270 W gives 28.74 °C and 481 W gives 25.86 °C for acclimatised workers; 270 W gives 25.62 °C and 115 W gives 30.84 °C for unacclimatised ones.
- **Feeding hourly data to a model built for minute readings** is this project's own step, and it is stated in the code: an hour uses the mean of the readings at its two ends, the forecast's mean radiation for that hour, and the sun's position at six instants in the hour. For midday hours the result is within 0.15 °C of the model run at the middle of the hour.
- **The forecast's own wet-bulb temperature** is not used by the model, which computes its own. On all four replay days the two stay within 2 °C of each other, which checks the humidity handling.

Run `npm test` to see all of this pass (106 unit tests).

## Limits, stated plainly

- It measures nothing on site. It is an estimate from a forecast: the forecast can be wrong, and a tin roof, hot asphalt or a windless corner can be hotter than the open ground the model assumes. A WBGT meter on site is better.
- Shade is modelled as no sun at all (the OSHA calculator's convention), with the globe held at or above air temperature. A thin or small canopy gives less.
- Around sunrise and sunset the model tends to overrate a low sun. That errs on the cautious side.
- Wind at 10 m is brought down to 2 m with the model's own stability classes, assuming a built-up site and a stable atmosphere at night.
- The limits are for healthy, hydrated adults in ordinary single-layer work clothes. Age, illness, medicines, pregnancy and protective clothing lower a person's limit, and the app does not adjust for them. In a 2025 laboratory study, staying within the alert limit kept average core temperature at or below 38 °C in 93% of trials with young healthy adults (Hess et al., 2025); older or unwell workers were not studied. The supervisor decides.
- The impact number counts risk that was flagged in the usual shift. The app cannot verify that a crew followed the plan, and the figures come from the supervisor's browser: the database range-checks and caps them (40 plans a day per account; a crew planned more than once counts once) but does not recompute them, and sign-up needs no email check, so they can be inflated.
- `/api/weather` and `/api/places` are unauthenticated proxies to Open-Meteo with strict parameter checks and their own cache (30 minutes for forecasts, a day for place names). Only requests that have to reach Open-Meteo are rate-limited, per caller and per server instance; cached answers are always served. The limits live in the memory of one instance and the caller is identified by `x-forwarded-for`, so a determined script can still use up an instance's allowance for places that are not cached yet.
- Check-ins older than 30 days are deleted at the next check-in (the backend has no scheduled jobs). Plans stay until their owner deletes them or the owner's account is deleted.

## Architecture

```
Browser (Next.js 16, React 19, Tailwind 4, Motion)
 ├─ WBGT model + planner ............. runs in the browser; replay days need no network
 ├─ /api/weather, /api/places ........ Next.js route handlers on Amplify compute: cached, rate-limited proxy to Open-Meteo
 └─ @aws-amplifygen3/backend-client-js
      ├─ /auth  ...................... email + password sign-in for supervisors (managed Better Auth)
      └─ /rest  ...................... Data API over managed Postgres
            plans      owner-only rows (row level security), 40 new plans a day per owner at most; deleted with the owner
            checkins   readable only by the plan's owner; nobody writes it directly
            recent_alerts  view: the latest unwell/stopped check-in per worker, last 2 hours, owner only
            rpc get_shared_plan(code)        the crew page, by unguessable code, with the plan as it was sent
            rpc submit_checkin(code, …)      validated, de-duplicated, capped (urgent alerts almost never refused), no account; also runs retention
            rpc crew_status(code)            counts only, names stay private
            rpc impact_totals()              sums only
```

One `amplify.jsonc`, three SQL migrations, no other AWS services. Everything fits the Amplify **Basic plan: USD 0 per month**.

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
npm test            # 106 unit tests: the WBGT model against OSHA's calculator, the limits, the planner, the plan snapshot, the site clock, the rate limiter
npm run test:e2e    # 21 browser and Data API tests against the running local stack (Playwright)
npm run lint && npm run typecheck
```

The browser tests sign up five throwaway users on the local stack and print their emails; delete them with `aws amplifygen3 local backend user delete --email <email> --yes`.

## Deploy

```bash
aws login
aws amplifygen3 deploy                    # preview: creates the app and its backend, applies the migrations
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

## Sources

- Liljegren JC, Carhart RA, Lawday P, Tschopp S, Sharp R (2008). Modeling the wet bulb globe temperature using standard meteorological measurements. *Journal of Occupational and Environmental Hygiene* 5(10): 645–655. Program: WBGT, Version 1.1, © 2008 UChicago Argonne, LLC.
- US OSHA. [Outdoor WBGT Calculator](https://www.osha.gov/heat-exposure/wbgt-calculator).
- NIOSH (2016). [Criteria for a Recommended Standard: Occupational Exposure to Heat and Hot Environments](https://www.cdc.gov/niosh/docs/2016-106/). DHHS (NIOSH) Publication 2016-106.
- Ricketts M (2022). The case of the heat-stressed tree feller. *Professional Safety* 67(8): 24–29.
- Hess HW, Hite MJ, Heikkinen ME, Tarr ML, Tourula E, Johnson BD, Hostler D, Schlader ZJ (2025). Critical assessment of the recommended alert limit curves for occupational heat exposure. *American Journal of Industrial Medicine* 68(11): 1004–1012. [doi:10.1002/ajim.70022](https://doi.org/10.1002/ajim.70022)
- ISO 7243:2017. Ergonomics of the thermal environment: assessment of heat stress using the WBGT index.
- National Disaster Management Authority, Government of India (2019). [National Guidelines for Preparation of Action Plan – Prevention and Management of Heat Wave](https://ndma.gov.in/sites/default/files/PDF/Guidelines/heatwaveguidelines.pdf). Annexure 4.

## Credits and licences

Code: MIT (see `LICENSE`). The WBGT model translation carries the Argonne open source licence; see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). This product includes software produced by UChicago Argonne, LLC under Contract No. DE-AC02-06CH11357 with the Department of Energy. Weather data by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). Icons by Lucide.
