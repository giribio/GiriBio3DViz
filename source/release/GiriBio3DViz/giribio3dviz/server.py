"""One local server for GiriBio3DViz: the viewer (a built web app) and the optional service (antibody numbering, SMILES to 3D,
PoseBusters pose checks) on the same address, so nothing needs cross-origin settings. Everything stays on this computer except
the structures the viewer fetches from the RCSB PDB and the AlphaFold database when you open them.
"""
from __future__ import annotations

import mimetypes
import os
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parent / "web"

# Python's table of file types differs between systems (on Windows it is read from the registry): be explicit for what the app serves.
for ext, kind in {".wasm": "application/wasm", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
                  ".json": "application/json", ".svg": "image/svg+xml", ".task": "application/octet-stream",
                  ".bcif": "application/octet-stream", ".pdb": "chemical/x-pdb"}.items():
    mimetypes.add_type(kind, ext)


class IncompleteRelease(RuntimeError):
    """a part of the release folder is missing"""


def require_service() -> None:
    """The service is the folder giribio3dviz/vizu_numbering; say plainly when a copy of the release lacks it."""
    if not (Path(__file__).resolve().parent / "vizu_numbering" / "app.py").is_file():
        raise IncompleteRelease(
            "GiriBio3DViz is incomplete: the folder giribio3dviz/vizu_numbering (the local service) is missing.\n"
            "Download or copy the whole release again (all folders), then start it again.")


def create_app(web_dir: Path = WEB_DIR, public_url: str | None = None):
    """The service's FastAPI app with the viewer mounted at "/". `public_url` is where it will be reached (for server-side stills)."""
    if public_url:
        os.environ.setdefault("VIZU_VIEWER_URL", public_url)  # read by the service when it starts
    from fastapi.responses import HTMLResponse, Response
    from fastapi.staticfiles import StaticFiles
    require_service()
    from .vizu_numbering.app import app

    index_file = web_dir / "index.html"
    if not index_file.is_file():
        raise FileNotFoundError(f"The viewer is missing: {index_file} not found. Reinstall GiriBio3DViz or rebuild the release.")
    # mark the page so the viewer uses this same address for the service (see apps/web/src/main.ts)
    index = index_file.read_text(encoding="utf-8").replace("<head>", '<head>\n    <meta name="giribio3dviz-service" content="same-origin">', 1)

    @app.get("/", include_in_schema=False)
    @app.get("/index.html", include_in_schema=False)
    def viewer() -> Response:
        return HTMLResponse(index, headers={"cache-control": "no-cache"})

    app.mount("/", StaticFiles(directory=str(web_dir)), name="viewer")
    return app
