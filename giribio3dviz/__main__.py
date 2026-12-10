"""Start GiriBio3DViz: `giribio3dviz` (after `pip install .`) or `python -m giribio3dviz` (from this folder).

  giribio3dviz                 start on http://127.0.0.1:8765 and open the browser
  giribio3dviz --port 9000     another port
  giribio3dviz --no-browser    do not open a browser (e.g. on a server; then open the address yourself)
  giribio3dviz --check         check the installation and exit (no server)
"""
from __future__ import annotations

import argparse
import socket
import sys
import threading
import webbrowser

from . import __version__


def check() -> int:
    """Import every part and run the chemistry, numbering and pose checks on small built-in examples."""
    ok = True

    def step(name: str, fn) -> None:
        nonlocal ok
        try:
            detail = fn()
            print(f"  ok    {name}{': ' + detail if detail else ''}")
        except Exception as e:  # report every failure, then exit non-zero
            ok = False
            print(f"  FAIL  {name}: {type(e).__name__}: {e}")

    print(f"GiriBio3DViz {__version__}, Python {sys.version.split()[0]}")
    from .server import WEB_DIR, require_service
    step("service files", lambda: require_service() or "giribio3dviz/vizu_numbering")

    def viewer() -> str:
        if not (WEB_DIR / "index.html").is_file():
            raise FileNotFoundError(f"{WEB_DIR / 'index.html'} (reinstall, or rebuild with scripts/build-release.mjs)")
        return f"{sum(1 for f in WEB_DIR.rglob('*') if f.is_file())} files in {WEB_DIR}"
    step("viewer files", viewer)
    step("web server (FastAPI, Uvicorn)", lambda: __import__("uvicorn").__version__)
    step("RDKit: SMILES to 3D", lambda: f"{len(__import__('giribio3dviz.vizu_numbering.embed', fromlist=['embed3d']).embed3d('CC(=O)Nc1ccc(O)cc1', 2)['conformers'])} conformers of paracetamol")

    def numbering() -> str:
        from .vizu_numbering.engine import number_sequences
        vh = "EVQLVESGGGLVQPGGSLRLSCAASGFNIKDTYIHWVRQAPGKGLEWVARIYPTNGYTRYADSVKGRFTISADTSKNTAYLQMNSLRAEDTAVYYCSRWGGDGFYAMDYWGQGTLVTVSS"
        (r,) = number_sequences([("vh", vh)], "imgt")
        cdr3 = r["domains"][0]["regions"]["CDR3"]["sequence"]
        if cdr3 != "SRWGGDGFYAMDY":
            raise AssertionError(f"trastuzumab CDR-H3 came out as {cdr3}")
        return "trastuzumab CDR-H3 = SRWGGDGFYAMDY (as published)"
    step("ANARCI antibody numbering", numbering)

    def posebusters() -> str:
        from .vizu_numbering import posebusters_check as pb
        if not pb.available():
            raise ImportError("PoseBusters is not installed")
        return f"PoseBusters {pb.version()} importable"
    step("PoseBusters pose checks", posebusters)
    print("Everything works." if ok else "Some parts failed: see INSTALL.md, 'Troubleshooting'.")
    return 0 if ok else 1


def free(host: str, port: int) -> bool:
    with socket.socket() as s:
        try:
            s.bind((host, port))
            return True
        except OSError:
            return False


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="giribio3dviz", description="GiriBio3DViz: 3D molecular viewer with a local chemistry and numbering service.")
    p.add_argument("--host", default="127.0.0.1", help="address to listen on (default 127.0.0.1: this computer only)")
    p.add_argument("--port", type=int, default=8765, help="port (default 8765)")
    p.add_argument("--no-browser", action="store_true", help="do not open a web browser")
    p.add_argument("--check", action="store_true", help="check the installation and exit")
    p.add_argument("--version", action="version", version=f"GiriBio3DViz {__version__}")
    a = p.parse_args(argv)
    if a.check:
        return check()
    if not free(a.host, a.port):
        print(f"Port {a.port} is in use (is GiriBio3DViz already running? then open http://{a.host}:{a.port}/). Or choose another: --port 9000")
        return 1
    url = f"http://{'127.0.0.1' if a.host in ('0.0.0.0', '::') else a.host}:{a.port}/"
    import uvicorn
    from .server import IncompleteRelease, create_app
    try:
        app = create_app(public_url=url.rstrip("/"))
    except (IncompleteRelease, FileNotFoundError) as e:
        print(e)
        return 1
    print(f"GiriBio3DViz {__version__} is running at {url}  (press Ctrl+C to stop)")
    if a.host not in ("127.0.0.1", "localhost", "::1"):
        print("Note: listening beyond this computer. Anyone who can reach this address can use the service.")
    if not a.no_browser:
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=a.host, port=a.port, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
