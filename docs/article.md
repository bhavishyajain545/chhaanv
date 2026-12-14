# Chhaanv: moving a day's work into the shade of the clock

**Category: #social-good** · Live app: LIVE_URL · Code: https://github.com/bhavishyajain545/chhaanv · Demo video: VIDEO_URL

## The problem

On 29 May 2024, New Delhi's afternoon reached 45.7 °C. I took the hourly weather for that day and asked a simple question: if a road-repair crew of twelve worked the usual 9-to-5 shift, how much of it was above the occupational heat limit? The answer was 6 hours 18 minutes per worker. Not "a hot afternoon". Most of the shift.

The people who carry this risk are construction labourers, loaders, street vendors and farm workers. Most are paid by the day, so stopping work means losing wages. The person who can change their day is the site supervisor or labour contractor, and that person has no tool. India's national heat-wave guidelines tell employers to "schedule strenuous jobs to cooler times of the day" and to give longer and more frequent rest breaks. They cannot say which hours, or how long the breaks should be, for this town, this day and this kind of work.

## What I built

Chhaanv (छाँव, "shade" in Hindi) is a web app for that supervisor. They pick a town, say what kind of work it is, how many workers, and how many hours of work the job needs. Chhaanv reads the hourly forecast and estimates heat stress as WBGT, using the heat-balance model of Liljegren and colleagues, the same model behind the US OSHA outdoor heat calculator. It applies the NIOSH recommended limit for that workload and returns a plan with work and rest minutes for every hour. For that Delhi day: work 5 to 8 am, stop, come back from 4 to 9 pm. The same seven hours of work, with none of it over the limit.

Then it gets the plan to the people who need it:

- A WhatsApp-ready message in Hindi or English, with a listen button for workers who do not read.
- A crew link and QR code. Workers need no account. They open the page, see the timings in big type, and tap one of four buttons: I am fine, need water, feeling unwell, I stopped work.
- A dashboard where the supervisor sees an alert within seconds while it is open, with a sound and a browser notification if they turn them on.
- An impact page that counts, live from the database, the worker-hours of usual shifts that were above the limit.

Four real 2024 heat-wave days are built in as replays, so the app shows something true even in January.

It runs on the new AWS Amplify: a Next.js app, two small route handlers that cache and rate-limit the weather API, managed Postgres with row level security, sign-in, and the Data API. One `amplify.jsonc`, three SQL migrations, no other AWS service.

## The aha moment

My first version assumed the fix was always rescheduling: same work, cooler hours. For dry Delhi that is true. Then I replayed 30 April 2024 in Kolkata, a humid day, and the planner refused. Between 5 am and 9 pm there were less than five hours of safe work for moderate labour, almost all of it in the evening, not the seven the job needed. My instinct was to tune the planner until it "worked".

That would have been a lie in the one place a lie hurts someone. So the product changed. When a day cannot hold the job, Chhaanv says so and turns it into a decision a contractor can make: bring 18 workers instead of 12, put up shade, widen the hours, or split the job over two days. A planner that says "not like this" turned out to be the feature.

The second surprise was about the numbers themselves. The first version's heat formulas had been written from memory. Before trusting them I had every source read again, and one formula could not be verified at all. I replaced it with the published model that OSHA itself uses, had the original program translated line by line, and tested the translation against 34 results from OSHA's calculator. They agree to a thousandth of a degree. That check also found a small quirk in the original: it places the sun one day ahead in leap years. My version uses the true date, and a test measures the difference (under 0.05 °C).

The third was on the Amplify side. Workers have no accounts, so my first idea was a table that anonymous users can insert into. The Amplify skill pushed back: the publishable key is public, so row level security is the only thing between a stranger and the data. The tables stayed owner-only, and I wrote four narrow database functions instead. One returns a plan to whoever holds its unguessable code. One accepts a check-in after validating it and applying a rate limit. Two return counts only. Worker names never leave the supervisor's dashboard.

## A tip for other builders

Install the skill before you write anything, and update the AWS CLI first, or you get an "invalid choice" error:

```
aws agent-toolkit add-skill --skill-name aws-amplify
aws amplifygen3 local init --type fullstack
aws amplifygen3 local run
```

`local run` needs Docker but no AWS account. I built and tested the whole app, sign-in and database included, with empty AWS credentials, and only needed an account on deploy day. Before deploying, run `aws amplifygen3 local db lint`: it catches a table that is reachable without row level security. And test your policies through the Data API as two different users and as a signed-out visitor, not through SQL, because SQL runs as an admin and bypasses them.

A free resource that made this possible: Open-Meteo. It serves hourly temperature, humidity, wind, pressure and solar radiation, forecast and historical, with no API key.

## What I learned, and what I would do differently

- Check your formulas against something official before you build on them. The 34 reference cases were quick to collect and are the reason I trust the plan.
- Keep the important logic boring. The heat model and the planner are plain TypeScript with no dependencies and 106 unit tests. They run in the browser, so replay days work with no network at all.
- Plan the access rules before the screens. Deciding who may read what gave me the schema, the functions and half the UI.
- Get a second, hostile reader, twice. Independent reviews found that my headline number was labelled "worker-hours avoided" when it only measured the usual shift, that the crew page read the phone's clock instead of the site's, and that a flood of fake check-ins could hide a real "I feel unwell". All of it is fixed, and each fix has a test.
- I used an AI coding agent (Claude Code) with the Amplify skill for most of the build. It was fastest when I gave it a rule to follow and a test to pass, and the skill kept it on current Amplify commands instead of older habits.
- What I would do differently: put a real WBGT meter on a real site and compare. My numbers are estimates from forecast data, and the app says so on every page. I would also add SMS for phones without data, and regional languages beyond Hindi.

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

Sources for the method, with what was checked against each, are in the README.

Built for the AWS Amplify Your Ideas competition. #social-good #aws-amplify
