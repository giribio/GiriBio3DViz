"""The service's own tests import it as `vizu_numbering`; in the release it lives inside the launcher package."""
import importlib
import sys

sys.modules.setdefault("vizu_numbering", importlib.import_module("giribio3dviz.vizu_numbering"))
