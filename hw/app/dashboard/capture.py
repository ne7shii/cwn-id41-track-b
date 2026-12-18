"""Run locally against the SSH-forwarded dashboard, starting in setup."""
import argparse
import base64
import os
import shlex
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright, Error

URL = "http://127.0.0.1:7860/"
INTERVAL = 20
# Run the same writer locally or on the SSH target. Never expose partial JPEGs
# to the recorder. Reuse a name on retry only for byte-identical data.
WRITE = """
import os, sys, tempfile
from pathlib import Path
directory = Path.home() / 'evidence/evidence/live/timelapse/frames'
directory.mkdir(parents=True, exist_ok=True)
phase = sys.argv[1]
existing = list(directory.glob(phase + '_[0-9][0-9][0-9][0-9].jpg'))
number = max((int(p.stem[-4:]) for p in existing), default=0) + 1
data = sys.stdin.buffer.read()
if existing and (directory / f'{phase}_{number-1:04}.jpg').read_bytes() == data:
    number -= 1
elif number > 180 or len(data) > 150000 or sum(p.stat().st_size for p in directory.glob('*.jpg')) + len(data) > 30000000:
    sys.exit('Timelapse size or frame limit exceeded')
else:
    with tempfile.NamedTemporaryFile(dir=directory) as f:
        f.write(data)
        f.flush()
        os.link(f.name, directory / f'{phase}_{number:04}.jpg')
print(f'{phase}_{number:04}.jpg')
"""


def deliver(host, phase, jpeg):
    cmd = [sys.executable, "-c", WRITE, phase]
    if host:
        cmd = ["ssh", "-oBatchMode=yes", "-oConnectTimeout=5", "--", host,
               shlex.join(["python3", "-c", WRITE, phase])]
    for attempt in range(2):
        try:
            subprocess.run(cmd, input=jpeg, check=True, timeout=8)
            return
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            if attempt:
                raise
            time.sleep(1)


def instance_image(vast, selector, tag):
    # Mask the whole account, then expose only validated text nodes in the
    # matching row. No account HTML or cookies go to the GPU host.
    # Host fix (not agent · 2026-12-18): the Vast Instances page renders each instance as a card, not a
    # tr/[role=row], so the selector filter never matched. Start from the exact tag text and take its
    # nearest row-like ancestor (same approach as track A); fall back to the selector.
    label = vast.get_by_text(tag, exact=True).first
    label.wait_for(state="visible", timeout=8000)
    row = label.locator("xpath=ancestor::*[self::tr or @role='row' or self::article"
                        " or contains(@class,'MuiCard-root')][1]")
    if not row.count():
        row = vast.locator(selector).filter(has_text=tag).last
        if not row.count():
            row = label.locator("../..")
    mark = r"""(root, tag) => {
      const parts=[]
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
      const patterns=[
        /^\d+\s*[x×]\s*(?:(?:NVIDIA|GeForce|RTX|GTX|Tesla|Quadro|Ti|SUPER|SXM|PCIe|[AHBL]\d+[A-Z]*|\d+(?:GB)?)\s*)*$/i,
        /^(?:uptime[: ]*)?(?:\d+\s*(?:days?|hours?|mins?|secs?|[dhms])\s*)+$/i,
        /^\$\s*\d+(?:\.\d+)?\s*\/\s*(?:h|hr|hour)$/i,
        /^(?:running|uptime|active|GPU|GPUs)$/i
      ]
      while(walker.nextNode()){
        const n=walker.currentNode, text=n.data.trim()
        if(text!==tag&&!patterns.some(p=>p.test(text)))continue
        if(n.parentElement.checkVisibility() && n.parentElement.getClientRects().length)
          parts.push(n)
      }
      if(!parts.some(n=>n.data.trim()===tag))return false
      for(const n of parts){
        const span=document.createElement('span')
        span.setAttribute('data-if-public','')
        n.replaceWith(span);span.appendChild(n)
      }
      return true
    }"""
    mask = """
      html {background:#111e30!important}
      body, body * {
        visibility:hidden!important; background-image:none!important;
        box-shadow:none!important; text-shadow:none!important;
        transition:none!important; animation:none!important
      }
      body *:before, body *:after {content:none!important}
      input, textarea, iframe, canvas, img, svg, video {filter:blur(32px)!important}
      span[data-if-public] {
        visibility:visible!important; color:#ecf3ff!important;
        -webkit-text-fill-color:#ecf3ff!important; background:none!important
      }
    """
    if not row.evaluate(mark, tag):
        raise ValueError("Missing instance label")
    try:
        row.scroll_into_view_if_needed(timeout=3000)
        box = row.bounding_box(timeout=3000)
        if not box:
            raise ValueError("Instance row unavailable")
        return vast.screenshot(clip=box, style=mask, timeout=4000)
    finally:
        vast.evaluate("""document.querySelectorAll('span[data-if-public]').forEach(
          span=>span.replaceWith(...span.childNodes))""")


def capture(page, vast, selector):
    if vast:
        png = instance_image(vast, selector, page.locator("#tag").inner_text())
        page.evaluate("""async src=>{
          const img=document.querySelector('#vast');img.src=src;await img.decode()
          img.style.display='block';document.querySelector('#preview').hidden=true
        }""", "data:image/png;base64," + base64.b64encode(png).decode())
    page.evaluate("refresh()")
    if page.locator("#warning").inner_text() == "Disconnected":
        raise RuntimeError("No current metrics")
    phase = page.locator("#phase").text_content()
    if phase not in ("train", "eval"):
        return phase, None
    jpeg = page.screenshot(type="jpeg", quality=70, timeout=4000)
    if len(jpeg) > 150000:
        raise RuntimeError("JPEG exceeds 150 KB")
    return phase, jpeg


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ssh", help="SSH config alias of the rental host, otherwise save locally")
    parser.add_argument("--storage-state", type=Path, help="Local Playwright Vast.ai storage state")
    parser.add_argument("--row", default='tr, [role="row"]', help="CSS selector of an instance row")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
        page.goto(URL)
        page.wait_for_function("document.querySelector('#tag').textContent.length>0", timeout=10000)
        vast = None
        if args.storage_state:
            vast = browser.new_page(storage_state=args.storage_state, viewport={"width": 1600, "height": 900})
            vast.goto("https://cloud.vast.ai/instances/", wait_until="domcontentloaded")
        else:
            print("No Vast.ai storage state supplied. Dashboard-only mode.", file=sys.stderr)
        deadline = time.monotonic()
        previous = None
        while True:
            try:
                phase, jpeg = capture(page, vast, args.row)
                if jpeg:
                    deliver(args.ssh, phase, jpeg)
                    previous = phase
                elif phase in ("serve", "load", "failover", "teardown"):
                    break
                if args.once:
                    break
                deadline += INTERVAL if jpeg else 2
            except (Error, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
                print(f"Capture failed ({type(exc).__name__}), check tunnel and instance row", file=sys.stderr)
                if args.once:
                    return 1
                deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                time.sleep(min(1, max(0, deadline - time.monotonic())))
                if previous and page.locator("#phase").text_content() != previous:
                    deadline = time.monotonic()
                    previous = None
                    break
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
