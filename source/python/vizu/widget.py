"""Jupyter widget: the GiriBio3DViz viewer in a notebook cell, driven from Python.

    from vizu import Viewer
    v = Viewer()                      # shows the viewer (served at VIZU_VIEWER_URL, default http://localhost:4173/)
    v.load("5T35")
    v.select("ternary:interface")
    v.style("ternary:interface", color="#d55e00")
    v.state                           # what is loaded: ligands, ternary/glue status ... (updates after each command)
    v.selection                       # {'ok': True, 'count': 212, 'residues': [...], ...}

The viewer runs in an iframe in the browser; commands travel over window.postMessage. The viewer only talks to the
notebook page's own origin (it is told so in its URL), and replies go back to that origin only. Commands are fire and
forget: results arrive as widget state (``state``, ``selection``, ``errors``) a moment later, which is also what
lets this work while a cell is still running. Needs ``pip install vizu[notebook]``.
"""
from __future__ import annotations

import os
import pathlib
from typing import Any, Callable, Optional

try:
    import anywidget
    import traitlets
except ImportError as e:  # pragma: no cover - exercised only without the optional dependency
    raise ImportError("The notebook widget needs anywidget: pip install 'vizu[notebook]'") from e

from .scene import Scene, canonical_json, validate

_ESM = pathlib.Path(__file__).parent / "widget.js"  # the front-end, a plain ES module (also loaded by the browser tests)


class Viewer(anywidget.AnyWidget):
    _esm = _ESM

    viewer_url = traitlets.Unicode(os.environ.get("VIZU_VIEWER_URL", "http://localhost:4173/")).tag(sync=True)
    height = traitlets.Int(600).tag(sync=True)
    #: True once the viewer in the browser has started and can take commands
    ready = traitlets.Bool(False).tag(sync=True)
    #: summary of what is loaded (see the bridge's "state" command); refreshed after loads and style changes
    state = traitlets.Dict({}).tag(sync=True)
    #: result of the last select(): ok, count, canonical expression, residues, issues
    selection = traitlets.Dict({}).tag(sync=True)
    #: the scene of the current view, after scene_get()
    scene = traitlets.Dict({}).tag(sync=True)
    #: PNG data URI after screenshot()
    screenshot_png = traitlets.Unicode("").tag(sync=True)
    #: the last 20 errors the viewer reported ("command: message")
    errors = traitlets.List([]).tag(sync=True)

    def __init__(self, viewer_url: Optional[str] = None, **kwargs: Any):
        if viewer_url:
            kwargs["viewer_url"] = viewer_url
        super().__init__(**kwargs)

    # -- commands (fire and forget; answers arrive as traits)
    def _cmd(self, cmd: str, **args: Any) -> None:
        self.send({"cmd": cmd, "args": args})

    def load(self, entry: str) -> None:
        """Open a PDB entry (``"5T35"``) or an AlphaFold model (``"P04637"``)."""
        self._cmd("load", id=entry.strip())

    def select(self, expression: str) -> None:
        """Select atoms with the viewer's selection language (semantic terms, or pymol{...} / chimerax{...} / vmd{...})."""
        self._cmd("select", expr=expression)

    def style(self, expression: str, *, type: str = "ball-and-stick", color: Optional[str] = None) -> None:
        """Draw what an expression selects. ``color``: ``#rrggbb`` or None for element colours."""
        self._cmd("style", expr=expression, type=type, **({"color": color} if color else {}))

    def clear_styles(self) -> None:
        self._cmd("style.clear")

    def show_ligand(self, ligand_id: str) -> None:
        """Make one of ``state['ligands']`` the ligand in focus (its 2D drawing, contacts and roles)."""
        self._cmd("ligand", id=ligand_id)

    def apply_scene(self, scene: "Scene | dict") -> None:
        data = scene.to_dict() if isinstance(scene, Scene) else scene
        issues = validate(data)
        if issues:
            raise ValueError("scene is not valid: " + "; ".join(issues[:3]))
        self._cmd("scene.apply", scene=data)

    def scene_get(self) -> None:
        """Ask the viewer for the scene of what is on screen; it lands in ``self.scene``."""
        self._cmd("scene.get")

    def take_screenshot(self) -> None:
        """PNG of the 3D view; it lands in ``self.screenshot_png`` as a data URI."""
        self._cmd("screenshot")

    def save_screenshot(self, path: str) -> None:
        import base64

        if not self.screenshot_png.startswith("data:image/png;base64,"):
            raise RuntimeError("no screenshot yet: call take_screenshot() and wait for it to arrive")
        with open(path, "wb") as f:
            f.write(base64.b64decode(self.screenshot_png.split(",", 1)[1]))
