# How the Amplify skill was used

The competition asks for proof that the AWS Amplify skill from the Agent Toolkit for AWS was installed and used to build the app.

**Installed.** `01-skill-install.txt` is the terminal output of `aws agent-toolkit add-skill --skill-name aws-amplify --agent claude-code` (skill version 3, AWS CLI 2.43.7) and of `aws agent-toolkit list-installed-skills`.

**Used.** The app was built with Claude Code with that skill loaded. What the skill decided:

| Step | Skill reference followed | Result in this repo |
|---|---|---|
| Choose Gen 3 and scaffold | `SKILL.md`, `backend-start.md`, `backend-local-setup.md` | `aws amplifygen3 local init --type fullstack` (`02-local-init.txt`) wrote `amplify.jsonc` and `migrations/`; each schema change is a new file made with `aws amplifygen3 local migration create`, never an edit of an applied one |
| Table design | `backend-migrations-create.md`, `backend-auth-grants-rls.md` | `text` owner column with `default auth.uid()`, `enable row level security`, one policy per operation, column-level `insert` grant so `owner_id` and `share_code` can only come from defaults |
| Public access without accounts | `backend-auth-policies.md` ("public counts over private rows") | four narrow `security definer` functions with `set search_path = ''`, `revoke ... from public`, explicit grants; tables themselves stay owner-only |
| Browser client | `backend-page-with-login.md`, `backend-sdk-client.md`, `backend-sdk-auth.md` | `next.config.ts` inlines `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`; one lazily created client in `src/lib/backend.ts`, called only from browser code |
| Sign-in settings | `backend-auth-config.md` | `backend.auth` keeps `emailAndPassword` on and sets `appName` |
| Local stack | `backend-local-run.md` | `aws amplifygen3 local run`, migration applied, CORS preflight checked, `local db lint` returns no findings |
| Deploy | `deployment-deploy.md`, `backend-deploy.md` | `aws amplifygen3 deploy` to `preview`, then `--env production` |
