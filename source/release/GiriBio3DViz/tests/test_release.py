"""The release itself: the one-port server serves the viewer and the service together, with the right file types, and the
installation check passes. Run from the release folder: python -m pytest tests"""
import json
import socket
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn

from giribio3dviz.__main__ import check
from giribio3dviz.server import WEB_DIR, create_app


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def base():
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(create_app(public_url=f"http://127.0.0.1:{port}"), host="127.0.0.1", port=port, log_level="warning"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    t.join(timeout=5)


def get(url: str):
    with urllib.request.urlopen(url, timeout=20) as r:
        return r.status, r.headers.get("content-type", ""), r.read()


def test_the_viewer_page_is_served_and_points_the_app_at_this_same_address(base):
    status, kind, body = get(base + "/")
    assert status == 200 and kind.startswith("text/html")
    html = body.decode("utf-8")
    assert "<title>GiriBio3DViz</title>" in html
    assert '<meta name="giribio3dviz-service" content="same-origin">' in html


def test_the_service_answers_on_the_same_address(base):
    status, _, body = get(base + "/v1/health")
    h = json.loads(body)
    assert status == 200 and h["ok"] is True
    assert h["features"]["numbering"] and h["features"]["embed3d"] and h["features"]["posebusters"]


def test_webassembly_and_scripts_are_served_with_the_types_browsers_require(base):
    wasm = next(WEB_DIR.rglob("*.wasm"))
    status, kind, _ = get(base + "/" + wasm.relative_to(WEB_DIR).as_posix())
    assert status == 200 and kind == "application/wasm"
    js = next((WEB_DIR / "assets").glob("*.js"))
    status, kind, _ = get(base + "/assets/" + js.name)
    assert status == 200 and kind.startswith("text/javascript")


def test_the_hand_model_ships_with_the_viewer(base):
    status, _, body = get(base + "/models/hand_landmarker.task")
    assert status == 200 and len(body) > 1_000_000


def test_an_unknown_path_is_a_404(base):
    with pytest.raises(urllib.error.HTTPError) as e:
        get(base + "/no-such-file.txt")
    assert e.value.code == 404


def test_the_installation_check_passes():
    assert check() == 0
