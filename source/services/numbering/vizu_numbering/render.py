"""Server-side still rendering for devices that cannot draw 3D (no WebGL2): the viewer itself, run headless here.

Not interactive: it returns one PNG of the same view the browser would have drawn. The service only ever opens the
viewer URL you configure (VIZU_VIEWER_URL) with a short whitelist of parameters, so it cannot be used to fetch
arbitrary pages. It needs Chromium or Edge on the machine running the service (set VIZU_BROWSER_CHANNEL, default
"msedge"; use "chrome" or a Playwright-installed "chromium" elsewhere).
"""
from __future__ import annotations

import os
import re
import threading
from urllib.parse import urlencode

PDB_ID = re.compile(r"^[0-9][A-Za-z0-9]{3}$")
SCENE_TOKEN = re.compile(r"^[jz]\.[A-Za-z0-9_-]{1,60000}$")
RELATIVE_URL = re.compile(r"^/[A-Za-z0-9._~/-]{1,200}$")  # a file served by the viewer itself, e.g. /fixtures/mini.pdb

VIEWER_URL = os.environ.get("VIZU_VIEWER_URL", "").rstrip("/")
BROWSER_CHANNEL = os.environ.get("VIZU_BROWSER_CHANNEL", "msedge")
MIN_SIZE, MAX_SIZE = 200, 2000

_lock = threading.Lock()  # one render at a time: it is a full browser, not a function call


class RenderError(ValueError):
    pass


class RenderUnavailable(RuntimeError):
    pass


def viewer_query(pdb: str | None, url: str | None) -> str:
    if pdb:
        if not PDB_ID.match(pdb):
            raise RenderError("pdb must be a 4-character PDB ID such as 5T35")
        return urlencode({"embed": "1", "gov": "0", "pdb": pdb.upper()})
    if url:
        if not RELATIVE_URL.match(url) or ".." in url:
            raise RenderError("url must be a path on the viewer itself, e.g. /fixtures/mini.pdb")
        return urlencode({"embed": "1", "gov": "0", "url": url})
    raise RenderError("give pdb=<PDB ID> or scene=<share token>, or url=<viewer path>")


def render_png(pdb: str | None = None, scene: str | None = None, url: str | None = None, width: int = 900, height: int = 600) -> bytes:
    if not VIEWER_URL:
        raise RenderUnavailable("server-side rendering is not configured: set VIZU_VIEWER_URL to where the viewer is served")
    if not (MIN_SIZE <= width <= MAX_SIZE and MIN_SIZE <= height <= MAX_SIZE):
        raise RenderError(f"width and height must be between {MIN_SIZE} and {MAX_SIZE}")
    if scene:
        if not SCENE_TOKEN.match(scene):
            raise RenderError("scene is not a share-link token")
        target = f"{VIEWER_URL}/?embed=1&gov=0#scene={scene}"
    else:
        target = f"{VIEWER_URL}/?{viewer_query(pdb, url)}"

    from playwright.sync_api import Error as PlaywrightError, sync_playwright  # imported late: only this feature needs it

    with _lock, sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(
                channel=BROWSER_CHANNEL,
                args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],  # works without a GPU
            )
        except PlaywrightError as e:
            raise RenderUnavailable(f"no browser to render with ({BROWSER_CHANNEL}): {str(e).splitlines()[0]}") from e
        try:
            page = browser.new_page(viewport={"width": width, "height": height})
            page.goto(target, timeout=60_000)
            page.wait_for_function("document.documentElement.dataset.vizuState === 'ready'", timeout=90_000)
            page.wait_for_timeout(2500)  # let the structure and the first quality refinement draw
            return page.locator("#viewer").screenshot(timeout=30_000)
        except PlaywrightError as e:
            raise RenderUnavailable(f"the viewer at {VIEWER_URL} could not be rendered: {str(e).splitlines()[0]}") from e
        finally:
            browser.close()
