"""Build the demo video: narration (text-to-speech) + a real browser session.

    python demo/make_video.py narrate    one audio file per scene (edge-tts)
    python demo/make_video.py record     drive the app and record the screen, timed to the narration
    python demo/make_video.py build      join video and narration into demo/out/chhaanv-demo.mp4
    python demo/make_video.py all

Set DEMO_URL to record against the deployed app (default http://localhost:3000).
The recording signs up one throwaway supervisor account; its email is printed at the end.
"""

import asyncio
import json
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
AUDIO, RAW, OUT = HERE / "audio", HERE / "raw", HERE / "out"
TIMELINE = HERE / "timeline.json"
SIZE = {"width": 1440, "height": 810}
VOICE = os.environ.get("DEMO_VOICE", "en-IN-NeerjaExpressiveNeural")
BASE = os.environ.get("DEMO_URL", "http://localhost:3000").rstrip("/")
GAP = 0.5
STATE = {}


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"command failed: {' '.join(map(str, cmd))}\n{r.stderr[-1500:]}")
    return r.stdout


def duration(path):
    return float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)]).strip())


def scroll_to(page, selector, offset=90):
    page.evaluate(
        """([sel, off]) => { const el = document.querySelector(sel); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - off, behavior: 'smooth' }); }""",
        [selector, offset],
    )
    page.wait_for_timeout(900)


def s_intro(page, need):
    page.goto(BASE + "/", wait_until="networkidle")
    page.wait_for_timeout(int(need * 1000 * 0.55))
    scroll_to(page, "[data-testid=plan-result]")


def s_plan(page, need):
    scroll_to(page, "[data-testid=plan-result]")
    page.wait_for_timeout(5000)
    for hour in (6, 8, 12, 14, 17, 19):
        page.locator("svg [role=button]").nth(hour).hover()
        page.wait_for_timeout(900)
    page.mouse.move(700, 300)
    page.wait_for_timeout(1500)
    scroll_to(page, "#compare-h", 140)


def s_inputs(page, need):
    scroll_to(page, "#crew-h", 110)
    page.get_by_text("Heavy", exact=True).click()
    page.wait_for_timeout(1000)
    scroll_to(page, "[data-testid=plan-result]")
    page.wait_for_timeout(4200)
    scroll_to(page, "#crew-h", 110)
    page.get_by_text("Moderate", exact=True).click()
    scroll_to(page, "#place-h", 110)
    page.get_by_role("button", name="Kolkata").click()
    page.wait_for_timeout(800)
    scroll_to(page, "[data-testid=plan-result]")
    page.wait_for_timeout(4200)


def s_live(page, need):
    scroll_to(page, "#place-h", 110)
    box = page.get_by_placeholder("Search a town or city")
    box.click()
    box.press_sequentially("Nagpur", delay=110)
    page.get_by_test_id("place-results").get_by_role("button").first.click()
    page.get_by_role("button", name="Tomorrow").wait_for(timeout=20000)
    page.wait_for_timeout(1200)
    page.get_by_role("button", name="Tomorrow").click()
    scroll_to(page, "[data-testid=plan-result]")
    page.wait_for_timeout(1500)
    scroll_to(page, "#place-h", 110)
    page.get_by_role("button", name="New Delhi").click()


def s_share(page, need):
    scroll_to(page, "#share-h", 100)
    page.wait_for_timeout(int(need * 1000 * 0.5))
    page.get_by_role("group", name="Message language").get_by_role("button", name="English").click()
    page.wait_for_timeout(1800)
    page.get_by_role("group", name="Message language").get_by_role("button", name="हिंदी").click()


def s_save(page, need):
    email = f"demo-{secrets.token_hex(4)}@example.com"
    STATE["email"] = email
    page.get_by_label("Site or crew name").press_sequentially("Ring Road repair, crew 2", delay=45)
    page.get_by_role("button", name="Save and create link").click()
    page.get_by_label("Your name").press_sequentially("Asha Verma", delay=45)
    page.get_by_label("Email").press_sequentially(email, delay=25)
    page.get_by_label("Password").fill(secrets.token_urlsafe(12))  # throwaway, never stored
    page.get_by_role("button", name="Create account").click()
    page.get_by_role("button", name="Save and create link").click()
    page.get_by_test_id("crew-link").wait_for(timeout=20000)
    STATE["link"] = page.get_by_test_id("crew-link").inner_text()
    scroll_to(page, "#share-h", 60)


def s_crew(page, need):
    page.goto(STATE["link"], wait_until="networkidle")
    page.wait_for_timeout(1500)
    page.get_by_role("button", name="हिं", exact=True).click()  # workers read it in Hindi
    page.wait_for_timeout(3500)
    scroll_to(page, "#checkin-h", 160)
    page.get_by_label("आपका नाम").press_sequentially("Sunita", delay=120)
    page.wait_for_timeout(700)
    page.get_by_role("button", name="तबीयत ठीक नहीं").click()
    page.wait_for_timeout(1500)


def s_dashboard(page, need):
    page.goto(BASE + "/dashboard", wait_until="networkidle")
    page.get_by_test_id("plan-alert").wait_for(timeout=20000)


def s_close(page, need):
    page.goto(BASE + "/impact", wait_until="networkidle")
    page.wait_for_timeout(int(need * 1000 * 0.4))
    scroll_to(page, "ol", 120)
    page.wait_for_timeout(int(need * 1000 * 0.3))
    page.goto(BASE + "/", wait_until="networkidle")


SCENES = [
    ("intro", s_intro,
     "On the twenty-ninth of May 2024, New Delhi reached forty-five point seven degrees. For a road crew on the usual nine to five shift, "
     "more than six hours of that day were above the occupational heat limit. This is Chhaanv, the Hindi word for shade. "
     "I built it for the A W S Amplify Your Ideas competition, in the social good category."),
    ("plan", s_plan,
     "Chhaanv reads the hourly forecast and estimates heat stress with the model behind the O S H A heat calculator. Then it applies the NIOSH limit for the kind of work. "
     "The answer for this crew: work five to eight in the morning, stop, and come back from four to nine in the evening. "
     "The same seven hours of work, with none of it over the limit. Every hour gets its own work and rest minutes."),
    ("inputs", s_inputs,
     "And it stays honest. Heavier work on the same day does not fit, so it says: bring sixteen workers, not twelve. "
     "On a humid day in Kolkata, the evening and one early hour are all there is: eighteen workers, or split the job."),
    ("live", s_live,
     "For real use, search any town and get a live forecast for today, tomorrow and the day after."),
    ("share", s_share,
     "The plan becomes a WhatsApp message in Hindi or English, with a listen button for workers who do not read."),
    ("save", s_save,
     "A supervisor signs up in ten seconds, saves the plan, and gets a crew link with a Q R code."),
    ("crew", s_crew,
     "Workers need no account. They open the link, see today's timings in big type, and with one tap they say how they feel. Sunita is not feeling well."),
    ("dashboard", s_dashboard,
     "Her supervisor sees the alert within seconds."),
    ("close", s_close,
     "Everything runs on the new A W S Amplify: Next J S hosting, managed Postgres with row level security, sign-in, and the data A P I. "
     "The heat model is tested against thirty-four results from O S H A's own calculator. "
     "It was built with the Amplify skill from the Agent Toolkit, on the free Basic plan. Zero dollars a month. "
     "Chhaanv. The same day's work, moved into the shade of the clock."),
]


def narrate():
    import edge_tts

    AUDIO.mkdir(exist_ok=True)
    durations = {}
    for sid, _, text in SCENES:
        path = AUDIO / f"{sid}.mp3"
        for attempt in range(5):
            try:
                asyncio.run(edge_tts.Communicate(text, VOICE, rate="+2%").save(str(path)))
                break
            except Exception as error:  # the speech service now and then returns nothing
                if attempt == 4:
                    raise
                print(f"  retrying {sid} ({type(error).__name__})")
                time.sleep(3 * (attempt + 1))
        durations[sid] = round(duration(path), 2)
        print(f"{sid:<10} {durations[sid]:>6.2f}s")
    total = sum(durations.values()) + GAP * (len(SCENES) - 1)
    print(f"total narration with gaps: {total:.1f}s ({total / 60:.2f} min)")
    (AUDIO / "durations.json").write_text(json.dumps(durations, indent=2))


def record():
    from playwright.sync_api import sync_playwright

    durations = json.loads((AUDIO / "durations.json").read_text())
    RAW.mkdir(exist_ok=True)
    for old in RAW.glob("*.webm"):
        old.unlink()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport=SIZE, record_video_dir=str(RAW), record_video_size=SIZE, device_scale_factor=1)
        context.add_init_script("try { localStorage.setItem('chhaanv.lang', 'en') } catch (e) {}")
        page = context.new_page()
        started = time.time()
        timeline = []
        for sid, act, _ in SCENES:
            scene_start = time.time() - started
            need = durations[sid]
            print(f"scene {sid} at {scene_start:.1f}s (narration {need:.1f}s)")
            try:
                act(page, need)
            except Exception:
                page.screenshot(path=str(HERE / f"stuck-{sid}.png"))
                context.close()
                raise
            used = time.time() - started - scene_start
            if used < need + GAP:
                page.wait_for_timeout(int((need + GAP - used) * 1000))
            timeline.append({"id": sid, "start": round(scene_start, 2), "narration": need})
        page.wait_for_timeout(1200)
        video = page.video
        context.close()
        browser.close()
        path = Path(video.path())
    TIMELINE.write_text(json.dumps({"video": str(path), "scenes": timeline}, indent=2))
    print(f"recorded {path.name}, {duration(path):.1f}s")
    if "email" in STATE:
        print(f"throwaway account to delete afterwards: {STATE['email']}")


def build():
    data = json.loads(TIMELINE.read_text())
    OUT.mkdir(exist_ok=True)
    target = OUT / "chhaanv-demo.mp4"
    cmd = ["ffmpeg", "-y", "-i", data["video"]]
    filters, labels = [], []
    for i, scene in enumerate(data["scenes"], start=1):
        cmd += ["-i", str(AUDIO / f"{scene['id']}.mp3")]
        filters.append(f"[{i}:a]adelay={int(scene['start'] * 1000) + 350}:all=1[a{i}]")
        labels.append(f"[a{i}]")
    filters.append(f"{''.join(labels)}amix=inputs={len(labels)}:normalize=0[aout]")
    cmd += [
        "-filter_complex", ";".join(filters), "-map", "0:v", "-map", "[aout]",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(target),
    ]
    run(cmd)
    length = duration(target)
    print(f"built {target} ({length:.1f}s, {target.stat().st_size / 1e6:.1f} MB)")
    if length >= 180:
        print("WARNING: 3 minutes or longer; the competition asks for under 3 minutes.")


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else "help"
    steps = {"narrate": [narrate], "record": [record], "build": [build], "all": [narrate, record, build]}
    if step not in steps:
        print(__doc__)
    else:
        for fn in steps[step]:
            fn()
