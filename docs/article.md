# Chhaanv: moving a day's work into the shade of the clock

**Category: #social-good** · Live app: LIVE_URL · Code: https://github.com/bhavishyajain545/chhaanv · Demo video: VIDEO_URL

## The problem

On 29 May 2024, New Delhi's afternoon reached 45.7 °C. I took the hourly weather for that day and asked a simple question: if a road-repair crew of twelve worked the usual 9-to-5 shift, how much of it was above the occupational heat limit? The answer was 7 hours 20 minutes per worker. Not "a hot afternoon". Almost the whole shift.

The people who carry this risk are construction labourers, loaders, street vendors and farm workers. Most are paid by the day, so stopping work means losing wages. The person who can change their day is the site supervisor or labour contractor, and that person has no tool. India's heat advisories say "avoid noon to 3 pm". On the days that matter, that is far too little. On the humid coast it is also wrong: in Chennai the evening can be as dangerous as the afternoon.

## What I built

Chhaanv (छाँव, "shade" in Hindi) is a web app for that supervisor. They pick a town, say what kind of work it is, how many workers, and how many hours of work the job needs. Chhaanv reads the hourly forecast, estimates wet-bulb globe temperature for each hour, applies the NIOSH recommended limit for that workload, and returns a plan with work and rest minutes for every hour. For that Delhi day in open sun: work 5 to 7 am, stop, come back from 6 to 9 pm.

Then it gets the plan to the people who need it:

- A WhatsApp-ready message in Hindi or English, with a listen button for workers who do not read.
- A crew link and QR code. Workers need no account. They open the page, see the timings in big type, and tap one of four buttons: I am fine, need water, feeling unwell, I stopped work.
- A dashboard where the supervisor sees an alert within seconds.
- An impact page that counts, live from the database, the worker-hours of usual shifts that were above the limit.

Four real 2024 heat-wave days are built in as replays, so the app shows something true even in January.

It runs on the new AWS Amplify: a Next.js app, two small route handlers that cache the weather API, managed Postgres with row level security, sign-in, and the Data API. One `amplify.jsonc`, one SQL migration, no other AWS service.

## The aha moment

My first version assumed the fix was rescheduling: same work, cooler hours. Then I ran the planner on the Delhi day and it refused. Between 5 am and 9 pm, in open sun, there were only 4 hours 30 minutes of safe work for moderate labour, not the 7 the job needed. My instinct was to tune the planner until it "worked".

That would have been a lie in the one place a lie hurts someone. So the product changed. When a day cannot hold the job, Chhaanv says so, and turns it into a decision a contractor can make: bring 19 workers instead of 12, widen the hours, split the job, or put up shade. That last one surprised me: tick "work is under shade" and the same 7-hour job fits, 5 to 10 am and 1 to 5 pm. A tarpaulin is cheaper than seven extra workers. A planner that says "not like this" turned out to be the feature.

The second surprise was on the Amplify side. Workers have no accounts, so my first idea was a table that anonymous users can insert into. The Amplify skill pushed back: the publishable key is public, so row level security is the only thing between a stranger and the data. The tables stayed owner-only, and I wrote four narrow database functions instead. One returns a plan to whoever holds its unguessable code. One accepts a check-in after validating it and applying a rate limit. Two return counts only. Worker names never leave the supervisor's dashboard.

## A tip for other builders

Install the skill before you write anything, and update the AWS CLI first, or you get an "invalid choice" error:

```
aws agent-toolkit add-skill --skill-name aws-amplify
aws amplifygen3 local init --type fullstack
aws amplifygen3 local run
```

`local run` needs Docker but no AWS account. I built and tested the whole app, sign-in and database included, with empty AWS credentials, and only needed an account on deploy day. Before deploying, run `aws amplifygen3 local db lint`: it catches a table that is reachable without row level security. And test your policies through the Data API as two different users and as a signed-out visitor, not through SQL, because SQL runs as an admin and bypasses them.

A free resource that made this possible: Open-Meteo. It serves hourly wet-bulb temperature and solar radiation, forecast and historical, with no API key.

## What I learned, and what I would do differently

- Keep the important logic boring. The heat engine is about 330 lines of plain TypeScript with no dependencies and its own unit tests. It runs in the browser, so replay days work with no network at all.
- Plan the access rules before the screens. Deciding who may read what gave me the schema, the functions and half the UI.
- Get a second, hostile reader. An independent review found that my headline number was labelled "worker-hours avoided" when it only measured the usual shift, that the crew page gave "right now" advice from a plan made for another day, and that I was rating each hour by its cooler end. All three are fixed, and each has a test.
- I used an AI coding agent (Claude Code) with the Amplify skill for most of the build. It was fastest when I gave it a rule to follow and a test to pass, and the skill kept it on current Gen 3 commands instead of older Amplify habits.
- What I would do differently: put a real WBGT meter on a real site and compare. My numbers are estimates from forecast data. They can be off by a degree or more, and the app says so on every page. I would also add SMS for phones without data, and regional languages beyond Hindi.

## What it costs to run

| Item | Monthly cost |
|---|---|
| AWS Amplify Basic plan: hosting, server compute, Postgres, sign-in, Data API | USD 0 |
| Open-Meteo weather and geocoding, non-commercial use | USD 0 |
| Other AWS services | none |

MEASURED_USAGE

The Basic plan allows 5 vCPU-hours of compute including builds, 1 million CDN requests, 100 GB of transfer, 100 BCU-hours of backend compute and 1 GB of database storage per branch each month. A saved plan is about 1.5 KB. The backend sleeps after five idle minutes and wakes in seconds, and compute is not counted while it sleeps. One thing to know on the free plan: a backend nobody has used for 7 days is paused and needs `aws amplifygen3 backend resume`, so the dashboard stops polling when the supervisor is away and the planner works without the backend. If Chhaanv outgrew the allowances, the next step is the Pro plan at USD 20 a month, flat.

## Try it

- Live app: LIVE_URL (open "See a crew page without signing in" to try the worker side)
- Code (MIT): https://github.com/bhavishyajain545/chhaanv
- Demo video: VIDEO_URL

Built for the AWS Amplify Your Ideas competition. #social-good #aws-amplify
