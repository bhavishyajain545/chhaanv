# Submission checklist (Amplify Your Ideas, deadline 15 Jan 2027, 11:59 PM PST)

Steps marked **YOU** need your password, your billing details or your consent. Everything else Claude can do once those are done.

## 1. Builder Center (YOU, 2 minutes)

The Gmail starting `jainbhavishya43` already has an AWS Builder ID that signs in with email + password, so "Continue with Google" is refused.

1. Open https://builder.aws.com and choose **Sign in**. Type the email, press **Continue with Builder ID**, enter the password. If you forgot it, use "Forgot password" on that screen.
2. Open https://builder.aws.com/build/hackathons/f6996585-e410-3e91-911c-cffaf779e7ae/amplify-your-ideas and press **Join**.

## 2. AWS account (YOU, about 10 minutes)

1. Open https://signin.aws.amazon.com/signup?request_type=builderId and sign in with the same Builder ID. This is "Sign up for AWS (new)": no root user, a managed organization, and a spend limit you can set.
2. Fill in contact and billing details. AWS says most new customers are not asked for a card; for an India billing address it may still ask for one. The Amplify Basic plan is USD 0 a month and overage is off by default, so nothing is charged for this app.
3. In a terminal, sign the new CLI in (it opens the browser):

```powershell
C:\tmp\awscli-latest\Amazon\AWSCLIV2\aws.exe login --profile chhaanv
```

Do not use the default profile on this machine: it holds root keys of another account.

## 3. Deploy (Claude, after step 2)

```bash
cd chhaanv
aws amplifygen3 app list --profile chhaanv        # checks the credentials
aws amplifygen3 deploy --profile chhaanv          # preview: creates the app + backend, applies the migration
# check the Visit: URL, run the browser tests against it, then (needs your yes):
aws amplifygen3 deploy --env production --profile chhaanv
```

A first deploy with a new backend can sit in `Queued` for a while as the database is created.

## 4. Repo (YOU, 1 minute)

At https://github.com/new create `chhaanv` under `bhavishyajain545`: **Public**, no README, no .gitignore, no licence (all three are already in the code). Claude was not allowed to press "Create repository" for you. Then, in the `chhaanv` folder, run `git push -u origin main` (the remote is already set). Licence: MIT.

## 5. Video (Claude records, YOU upload)

```bash
DEMO_URL=https://<production URL> python demo/make_video.py all
```

Upload `demo/out/chhaanv-demo.mp4` to YouTube as **Public**. The rules require the description to start with the hashtag, and the narration already says the competition name:

```
#AWSAmplifyCompetition
Chhaanv (छाँव): a heat-safe shift planner for outdoor crews, built on the new AWS Amplify for the AWS Amplify Your Ideas competition.
Live app: <production URL>
Code: https://github.com/bhavishyajain545/chhaanv
```

Title: `Chhaanv: heat-safe shift planner for outdoor crews | AWS Amplify Your Ideas`

## 6. Article and project (YOU press Publish)

1. On the hackathon page press **Create post** and paste `docs/article.md`. Replace `LIVE_URL`, `VIDEO_URL` and the `MEASURED_USAGE` line (use the usage shown by `aws amplifygen3 app get --app chhaanv`).
2. Tags: `social-good`, `aws-amplify`.
3. Under **Your project**, add the live URL, the repo, the video, and point to `docs/amplify-skill/` as proof that the Amplify skill was installed and used.

## 7. After submitting

Judging runs 16 Jan to 12 Feb 2027 and the app must stay live the whole time. The backend sleeps after 5 idle minutes and wakes by itself in seconds. But on the Basic plan a backend that nobody has used for 7 days is **paused**, and a paused backend does not wake on a request: it needs `aws amplifygen3 backend resume --profile chhaanv`. So open the app's Impact page (it calls the database) at least every 5 days until winners are announced, and check `aws amplifygen3 app get --app chhaanv` shows the backend `READY`. The planner itself keeps working even if the backend is paused; saving and check-ins do not.
