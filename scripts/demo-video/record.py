"""Drive the Compliance Curve demo in Chrome and capture it with the CDP screencast.

Outputs frames/NNNNN.jpg + frames.json (timestamps) and timeline.json (scene start times),
which assemble.py turns into the final MP4 with the narration laid on top.
"""
import asyncio
import base64
import json
import re
import shutil
import time
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).parent
FRAMES = HERE / "frames"
APP = "http://localhost:5173"
CHROME = str(Path.home() / ".agent-browser/browsers/chrome-157.0.8103.38/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing")
INVESTOR_B = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"
GAP = 0.6  # silence between scenes

SCENES = {s["id"]: s for s in json.loads((HERE / "scenes.json").read_text())}
for sid, s in SCENES.items():
    s.update(json.loads((HERE / "tts" / f"{sid}.json").read_text()))

HELPER = r"""
(() => {
  if (window.__demo) return;
  const css = `
  #demo-cursor{position:fixed;left:0;top:0;width:30px;height:30px;z-index:2147483647;pointer-events:none;
    transition:transform 750ms cubic-bezier(.25,.8,.25,1);transform:translate(1300px,620px);filter:drop-shadow(1px 2px 1.5px rgba(0,0,0,.35))}
  .demo-ripple{position:fixed;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:3px solid #c8973a;
    z-index:2147483646;pointer-events:none;animation:demo-ripple 520ms ease-out forwards}
  @keyframes demo-ripple{from{transform:scale(.6);opacity:1}to{transform:scale(3.2);opacity:0}}
  #demo-caption{position:fixed;left:50%;bottom:34px;transform:translateX(-50%);max-width:1180px;z-index:2147483645;
    background:rgba(36,23,15,.9);color:#f4e6c6;font:500 25px/1.4 Bitter,Georgia,serif;padding:10px 22px;border-radius:5px;
    text-align:center;pointer-events:none;opacity:0;transition:opacity 160ms}
  #demo-chapter{position:fixed;left:28px;top:118px;z-index:2147483645;display:flex;align-items:center;gap:10px;
    background:#3b2517;color:#f4e6c6;font:22px/1 Rye,serif;padding:11px 18px 12px;border-radius:4px;
    border:2px solid #c8973a;box-shadow:4px 4px 0 rgba(36,23,15,.35);pointer-events:none;opacity:0;
    transition:opacity 260ms, transform 260ms;transform:translateX(-12px)}
  #demo-chapter.on{opacity:1;transform:none}`;
  const install = () => {
    if (document.getElementById('demo-cursor')) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    const c = document.createElement('div'); c.id = 'demo-cursor';
    c.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2.5 L4 19 L8.6 14.9 L11.6 21.4 L14.4 20.1 L11.5 13.7 L17.6 13.4 Z" fill="#fff" stroke="#24170f" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(c);
    const cap = document.createElement('div'); cap.id = 'demo-caption'; document.body.appendChild(cap);
    const ch = document.createElement('div'); ch.id = 'demo-chapter'; document.body.appendChild(ch);
  };
  let timers = [];
  window.__demo = {
    install,
    move(x, y, ms = 750) {
      const c = document.getElementById('demo-cursor');
      c.style.transitionDuration = ms + 'ms';
      c.style.transform = `translate(${x - 4}px, ${y - 3}px)`;
    },
    ripple(x, y) {
      const r = document.createElement('div'); r.className = 'demo-ripple';
      r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.appendChild(r);
      setTimeout(() => r.remove(), 600);
    },
    captions(cues) {
      timers.forEach(clearTimeout); timers = [];
      const cap = document.getElementById('demo-caption');
      cues.forEach((q, i) => {
        timers.push(setTimeout(() => { cap.textContent = q.text; cap.style.opacity = 1; }, q.start * 1000));
        const next = cues[i + 1];
        const hideAt = next ? null : (q.end + 0.5) * 1000;
        if (hideAt) timers.push(setTimeout(() => { cap.style.opacity = 0; }, hideAt));
      });
    },
    chapter(text) {
      const ch = document.getElementById('demo-chapter');
      if (ch.dataset.text === text) return;
      ch.classList.remove('on');
      setTimeout(() => {
        ch.dataset.text = text;
        ch.innerHTML = '<svg width="20" height="20" viewBox="0 0 32 32"><path d="M16,3.5 L19.29,11.47 L27.89,12.14 L21.33,17.73 L23.35,26.11 L16,21.6 L8.65,26.11 L10.67,17.73 L4.11,12.14 L12.71,11.47 Z" fill="#c8973a"/></svg>' + text;
        ch.classList.add('on');
        clearTimeout(window.__chTimer);
        window.__chTimer = setTimeout(() => ch.classList.remove('on'), 3400);
      }, 280);
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
})();
"""


class Demo:
    def __init__(self, page):
        self.page = page
        self.timeline = []
        self.scene_t0 = 0.0
        self.scene = None

    async def wait(self, s):
        await self.page.wait_for_timeout(int(s * 1000))

    # ---- scene timing
    async def begin(self, sid):
        sc = SCENES[sid]
        self.scene = sc
        self.scene_t0 = time.time()
        self.timeline.append({"id": sid, "t": self.scene_t0, "duration": sc["duration"]})
        await self.page.evaluate("(c) => window.__demo.chapter(c)", sc["chapter"])
        await self.page.evaluate("(q) => window.__demo.captions(q)", sc["cues"])

    async def at_cue(self, i, offset=0.0):
        """Wait until cue i of the current scene starts (plus offset)."""
        target = self.scene_t0 + self.scene["cues"][i]["start"] + offset
        if (d := target - time.time()) > 0:
            await self.wait(d)

    async def end(self):
        target = self.scene_t0 + self.scene["duration"] + GAP
        if (d := target - time.time()) > 0:
            await self.wait(d)

    # ---- cursor and input
    async def scroll_into_view(self, loc):
        box = await loc.bounding_box()
        vh = self.page.viewport_size["height"]
        if box and 90 < box["y"] and box["y"] + box["height"] < vh - 110:
            return box
        await loc.evaluate("el => el.scrollIntoView({behavior: 'smooth', block: 'center'})")
        await self.wait(0.9)
        return await loc.bounding_box()

    async def point(self, loc, ms=750, dx=0.5, dy=0.5):
        await loc.wait_for(state="visible", timeout=20000)
        box = await self.scroll_into_view(loc)
        x, y = box["x"] + box["width"] * dx, box["y"] + box["height"] * dy
        await self.page.evaluate("([x, y, ms]) => window.__demo.move(x, y, ms)", [x, y, ms])
        await self.wait(ms / 1000 + 0.12)
        return x, y

    async def click(self, loc, pause=0.35):
        x, y = await self.point(loc)
        await self.page.evaluate("([x, y]) => window.__demo.ripple(x, y)", [x, y])
        await self.page.mouse.click(x, y)
        await self.wait(pause)

    async def type(self, loc, text, delay=75):
        await self.click(loc, pause=0.15)
        await loc.press("ControlOrMeta+a")
        await loc.press("Backspace")
        await loc.press_sequentially(text, delay=delay)

    async def smooth_scroll(self, y, wait=1.1):
        await self.page.evaluate("(y) => window.scrollTo({top: y, behavior: 'smooth'})", y)
        await self.wait(wait)

    async def scroll_to(self, loc, block="start", wait=1.1):
        await loc.evaluate(f"el => el.scrollIntoView({{behavior: 'smooth', block: '{block}'}})")
        await self.wait(wait)

    # ---- app helpers
    def nav(self, label):
        return self.page.locator("header nav[aria-label='Main'] a", has_text=label)

    async def switch_to(self, role):
        btn = self.page.locator("header button").filter(has_text=re.compile(r"Connect wallet|0x"))
        await self.click(btn, pause=0.5)
        await self.click(self.page.get_by_role("menuitem", name=re.compile(role)), pause=1.2)

    async def wait_text(self, text, timeout=30000):
        await self.page.get_by_text(text).first.wait_for(state="visible", timeout=timeout)


async def run():
    if FRAMES.exists():
        shutil.rmtree(FRAMES)
    FRAMES.mkdir()
    frames = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROME, headless=True)
        ctx = await browser.new_context(viewport={"width": 1600, "height": 900}, device_scale_factor=1.2)
        await ctx.add_init_script(HELPER)
        page = await ctx.new_page()
        page.set_default_timeout(30000)
        await page.goto(APP + "/")
        await page.wait_for_load_state("networkidle")
        await page.evaluate("document.fonts.ready")
        await page.wait_for_timeout(1500)

        cdp = await ctx.new_cdp_session(page)

        def on_frame(ev):
            n = len(frames)
            (FRAMES / f"{n:05d}.jpg").write_bytes(base64.b64decode(ev["data"]))
            frames.append(ev["metadata"]["timestamp"])
            asyncio.ensure_future(cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]}))

        cdp.on("Page.screencastFrame", on_frame)
        await cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 88, "everyNthFrame": 1, "maxWidth": 1920, "maxHeight": 1080})
        await page.wait_for_timeout(600)
        rec_start = time.time()

        d = Demo(page)

        # 1. Intro on the home page
        await d.begin("intro")
        await d.at_cue(2)
        await d.scroll_to(page.locator("#wanted"), wait=1.6)
        await d.at_cue(4)
        await d.smooth_scroll(0, wait=1.4)
        await d.point(page.locator("#laws"))
        await d.end()

        # 2. Connect as Investor A and open the launch
        await d.begin("connect")
        await d.switch_to("Investor A")
        await d.at_cue(2)
        await d.click(page.get_by_role("link", name=re.compile("BNB DOGE")), pause=1.5)
        await d.end()

        # 3. Verified buy
        await d.begin("buy")
        await d.point(page.get_by_role("heading", name="Your papers"))
        await d.at_cue(1)
        await d.click(page.get_by_role("button", name="10,000,000"))
        await d.click(page.get_by_role("button", name=re.compile(r"^Buy BDOGE")))
        await d.wait_text("Bought")
        await d.end()

        # 4. Per-wallet cap, then bypass the frontend
        await d.begin("cap")
        await d.type(page.get_by_label(re.compile(r"^Amount")), "60000000")
        await d.wait_text("turn this away")
        await d.at_cue(2)
        await d.point(page.get_by_text("turn this away").first)
        await d.at_cue(3)
        await d.click(page.get_by_role("button", name=re.compile("Send it anyway")))
        await d.wait_text("Reverted on-chain")
        await d.point(page.get_by_text("Reverted on-chain").first)
        await d.end()

        # 5. Wallet-to-wallet transfer to an unverified wallet
        await d.begin("transfer")
        await d.click(page.get_by_role("tab", name="transfer", exact=True))
        await d.type(page.get_by_label(re.compile("Recipient")), INVESTOR_B, delay=22)
        await d.type(page.get_by_label(re.compile(r"^Amount")), "1000000")
        await d.at_cue(1, 0.8)
        await d.click(page.get_by_role("button", name=re.compile("Send it anyway")))
        await d.wait_text("Reverted on-chain")
        await d.point(page.get_by_text("Reverted on-chain").first)
        await d.end()

        # 6. Investor B has no papers
        await d.begin("switchB")
        await d.switch_to("Investor B")
        await d.smooth_scroll(0, wait=0.8)
        await d.point(page.get_by_role("heading", name="Your papers"))
        await d.point(page.get_by_text("Can't buy").first)
        await d.end()

        # 7. B requests verification
        await d.begin("request")
        await d.click(d.nav("Get verified"), pause=1.0)
        sel = page.get_by_label(re.compile("Country of residence"))
        await d.point(sel)
        await sel.select_option("702")
        await d.wait(0.4)
        await d.click(page.get_by_role("button", name="Request verification"))
        await d.wait_text("Request pending")
        await d.point(page.get_by_text("Request pending").first)
        await d.end()

        # 8. Admin approves in the sheriff's office
        await d.begin("approve")
        await d.switch_to("Compliance admin")
        await d.click(d.nav("Sheriff's office"), pause=1.2)
        approve = page.get_by_role("button", name=re.compile(r"^Approve$"))
        await d.at_cue(1, -0.6)
        await d.click(approve)
        await approve.wait_for(state="detached", timeout=40000)
        await d.end()

        # 9. B is stamped and buys
        await d.begin("buyB")
        await d.switch_to("Investor B")
        await d.click(d.nav("Get verified"), pause=0.8)
        await d.point(page.get_by_role("img", name=re.compile("Stamp")))
        await d.wait(0.6)
        await d.click(d.nav("Launches"), pause=0.8)
        await d.click(page.get_by_role("link", name=re.compile("BNB DOGE")), pause=1.2)
        await d.click(page.get_by_role("button", name="10,000,000"))
        await d.end()

        await d.begin("buyB2")
        await d.click(page.get_by_role("button", name=re.compile(r"^Buy BDOGE")))
        await d.wait_text("Bought")
        await d.end()

        # 10. Restricted country
        await d.begin("restricted")
        await d.switch_to("Investor D")
        await d.smooth_scroll(0, wait=0.8)
        await d.point(page.get_by_text("Registered country").first)
        await d.point(page.get_by_text("Can't buy").first)
        await d.end()

        # 11. A creator sets the law: a small launch so it can be sold out on camera
        await d.begin("create")
        await d.switch_to("Creator")
        await d.click(d.nav("Create launch"), pause=1.0)
        await d.type(page.get_by_label("Token name"), "Sheriff Coin", delay=60)
        await d.type(page.get_by_label("Symbol"), "BADGE", delay=90)
        await d.scroll_to(page.get_by_role("heading", name=re.compile("Compliance rules")), wait=1.2)
        await d.point(page.get_by_text("Restricted countries").first)
        await d.point(page.get_by_text("Transfer policy").first)
        await d.at_cue(3, -0.8)
        await d.scroll_to(page.get_by_role("heading", name=re.compile("Token and curve")), wait=0.9)
        await d.type(page.get_by_label("Total supply"), "1250", delay=90)
        await d.type(page.get_by_label("Sale allocation"), "1000", delay=90)
        await d.type(page.get_by_label("Max tokens per wallet"), "600", delay=90)
        await d.scroll_to(page.get_by_role("heading", name=re.compile("Trading limits")), wait=1.0)
        await d.at_cue(6, -0.3)
        await d.click(page.get_by_role("button", name=re.compile("Sign and launch")))
        await page.wait_for_url("**/token/**", timeout=40000)
        await d.wait(0.8)
        await d.point(page.get_by_role("heading", name=re.compile("Sheriff Coin")))
        await d.end()

        # 12. Sell it out: the last buy settles the launch
        await d.begin("settleA")
        await d.switch_to("Investor A")
        await d.type(page.get_by_label(re.compile(r"^Amount")), "500")
        await d.click(page.get_by_role("button", name=re.compile(r"^Buy BADGE")))
        await d.wait_text("Bought")
        await d.end()

        await d.begin("settleC")
        await d.switch_to("Investor C")
        await d.type(page.get_by_label(re.compile(r"^Amount")), "500")
        await d.end()

        await d.begin("settle")
        await d.click(page.get_by_role("button", name=re.compile(r"^Buy BADGE")))
        await d.wait_text("Sold out and settled", timeout=40000)
        await d.smooth_scroll(0, wait=0.9)
        await d.point(page.get_by_text("Settled", exact=True).first)
        await d.at_cue(2, 0.3)
        await d.point(page.get_by_text("Sold out and settled").first)
        await d.at_cue(3)
        await d.point(page.get_by_text("When sold out").first)
        await d.end()

        # 13. The official OpenFour look
        await d.begin("official")
        await d.smooth_scroll(0, wait=0.8)
        await d.at_cue(1, 0.6)
        await d.click(page.get_by_role("button", name=re.compile("official OpenFour look")), pause=1.0)
        await d.point(page.get_by_text("Sold out and settled").first)
        await d.at_cue(2)
        await d.click(d.nav("Launches"), pause=0.8)
        await d.end()

        # 14. Outro, back in the frontier look
        await d.begin("outro")
        await d.click(page.get_by_role("button", name=re.compile("frontier look")), pause=0.8)
        await d.scroll_to(page.locator("#board"), wait=1.4)
        await d.point(page.get_by_role("link", name=re.compile("Sheriff Coin")))
        await d.at_cue(3, -0.4)
        await d.smooth_scroll(0, wait=1.4)
        await page.evaluate("window.__demo.move(1520, 860, 900)")
        await d.end()
        await d.wait(1.5)

        await cdp.send("Page.stopScreencast")
        await page.wait_for_timeout(300)
        rec_end = time.time()
        await browser.close()

    (HERE / "frames.json").write_text(json.dumps({"timestamps": frames, "start": rec_start, "end": rec_end}))
    (HERE / "timeline.json").write_text(json.dumps(d.timeline, indent=1))
    print(f"{len(frames)} frames over {rec_end - frames[0]:.1f}s; scenes: " + ", ".join(f"{s['id']}@{s['t'] - frames[0]:.1f}" for s in d.timeline))


asyncio.run(run())
