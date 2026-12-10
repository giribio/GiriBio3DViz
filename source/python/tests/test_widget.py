import pytest

anywidget = pytest.importorskip("anywidget")

from vizu import Scene, Viewer  # noqa: E402


@pytest.fixture
def viewer():
    v = Viewer()
    v.sent = []
    v.send = lambda msg, buffers=None: v.sent.append(msg)  # no kernel in a unit test: capture what would go to the browser
    return v


def test_defaults_and_traits():
    v = Viewer()
    assert v.viewer_url.startswith("http") and v.height == 600
    assert v.ready is False and v.state == {} and v.selection == {} and v.errors == []
    assert Viewer(viewer_url="https://v.example/", height=420).height == 420


def test_commands_are_sent_in_the_bridge_protocol(viewer):
    viewer.load(" 5T35 ")
    viewer.select("ternary:interface")
    viewer.style("ab(H):cdr3", type="cartoon", color="#d55e00")
    viewer.style("protac:linker")
    viewer.clear_styles()
    viewer.show_ligand("D")
    viewer.take_screenshot()
    assert viewer.sent == [
        {"cmd": "load", "args": {"id": "5T35"}},
        {"cmd": "select", "args": {"expr": "ternary:interface"}},
        {"cmd": "style", "args": {"expr": "ab(H):cdr3", "type": "cartoon", "color": "#d55e00"}},
        {"cmd": "style", "args": {"expr": "protac:linker", "type": "ball-and-stick"}},
        {"cmd": "style.clear", "args": {}},
        {"cmd": "ligand", "args": {"id": "D"}},
        {"cmd": "screenshot", "args": {}},
    ]


def test_apply_scene_validates_before_sending(viewer):
    viewer.apply_scene(Scene.pdb("2FAP").show("pymol{chain B}"))
    assert viewer.sent[0]["cmd"] == "scene.apply" and viewer.sent[0]["args"]["scene"]["structures"][0]["source"]["id"] == "2FAP"
    with pytest.raises(ValueError, match="scene is not valid"):
        viewer.apply_scene({"kind": "nope"})
    assert len(viewer.sent) == 1


def test_the_front_end_talks_only_to_the_viewer_origin_and_passes_its_own_origin_to_the_viewer():
    esm = (__import__('pathlib').Path(__file__).parent.parent / 'vizu' / 'widget.js').read_text(encoding='utf8')
    assert "searchParams.set('bridge', origin)" in esm  # the viewer is told which origin to trust
    assert "postMessage({ vizu: 1, id, cmd, args: args || {} }, target)" in esm  # never '*'
    assert "e.origin !== target" in esm and "e.source !== frame.contentWindow" in esm  # replies are checked both ways
    assert "'*'" not in esm


def test_screenshot_is_saved_from_the_data_uri(viewer, tmp_path):
    import base64

    with pytest.raises(RuntimeError, match="no screenshot yet"):
        viewer.save_screenshot(str(tmp_path / "x.png"))
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 10
    viewer.screenshot_png = "data:image/png;base64," + base64.b64encode(png).decode()
    viewer.save_screenshot(str(tmp_path / "x.png"))
    assert (tmp_path / "x.png").read_bytes() == png
