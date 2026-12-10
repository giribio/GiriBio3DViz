"""GiriBio3DViz: Python API for the GiriBio3DViz molecular viewer."""
from .scene import Scene, SceneError, decode_token, encode_token, validate

__all__ = ["Scene", "SceneError", "Viewer", "decode_token", "encode_token", "validate"]
__version__ = "0.1.0"


def __getattr__(name: str):  # the widget needs the optional notebook dependencies, so import it only when asked for
    if name == "Viewer":
        from .widget import Viewer

        return Viewer
    raise AttributeError(name)
