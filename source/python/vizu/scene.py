"""Build GiriBio3DViz scenes in Python and turn them into share links.

A scene is the same JSON the viewer saves ("vizu-scene", version 1): structures, selections (stored as *expressions*,
never atom numbers), representations, camera. The share-link token is raw DEFLATE + base64url of the scene's canonical
JSON, prefixed ``z.``, and lives after ``#scene=`` so it never reaches a server. This module needs no dependencies.
"""
from __future__ import annotations

import base64
import json
import re
import zlib
from typing import Any, Optional

SCENE_KIND = "vizu-scene"
SCENE_VERSION = 1
DEFAULT_VIEWER = "http://localhost:4173/"

REPRESENTATIONS = ("cartoon", "ball-and-stick", "spacefill", "surface", "line", "backbone", "carbohydrate")
DIALECTS = ("semantic", "pymol", "chimerax", "vmd", "jmol", "smarts", "mvs")
_PDB_ID = re.compile(r"^[0-9][A-Za-z0-9]{3}$")
_UNIPROT = re.compile(r"^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$")
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


class SceneError(ValueError):
    """The scene is not valid; ``issues`` lists every problem as ``path: message``."""

    def __init__(self, issues: list[str]):
        super().__init__("; ".join(issues))
        self.issues = issues


def canonical_json(value: Any, indent: Optional[int] = None) -> str:
    """JSON with recursively sorted keys, like the viewer's own serializer: identical scenes give identical text."""
    return json.dumps(value, sort_keys=True, indent=indent, separators=(",", ":") if indent is None else None, ensure_ascii=False)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _unb64url(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def encode_token(scene: dict) -> str:
    """Scene dict -> ``z.<token>`` (raw deflate, base64url)."""
    comp = zlib.compressobj(level=9, wbits=-15)
    return "z." + _b64url(comp.compress(canonical_json(scene).encode("utf-8")) + comp.flush())


def decode_token(token: str) -> dict:
    """``z.`` or ``j.`` token (as produced by the viewer or by encode_token) -> scene dict."""
    kind, body = token[:2], token[2:]
    if kind == "j.":
        return json.loads(_unb64url(body).decode("utf-8"))
    if kind == "z.":
        return json.loads(zlib.decompress(_unb64url(body), -15).decode("utf-8"))
    raise SceneError(["unrecognised scene link"])


def validate(scene: dict) -> list[str]:
    """The viewer's rules, in Python. Returns a list of ``path: message`` (empty when valid)."""
    out: list[str] = []
    add = lambda path, msg: out.append(f"{path}: {msg}")  # noqa: E731
    if not isinstance(scene, dict):
        return [": scene must be an object"]
    if scene.get("kind") != SCENE_KIND:
        add("kind", f'must be "{SCENE_KIND}"')
    if scene.get("version") != SCENE_VERSION:
        add("version", f"unsupported version {scene.get('version')!r}")
    lists = {}
    for key in ("structures", "selections", "representations", "parts", "comments"):
        v = scene.get(key)
        if not isinstance(v, list):
            add(key, "must be an array")
            v = []
        lists[key] = v
        seen: set[str] = set()
        for i, item in enumerate(v):
            iid = item.get("id") if isinstance(item, dict) else None
            if not isinstance(iid, str) or not iid:
                add(f"{key}[{i}].id", "id is required")
            elif iid in seen:
                add(f"{key}[{i}].id", f'duplicate id "{iid}"')
            else:
                seen.add(iid)
    struct_ids = {s.get("id") for s in lists["structures"] if isinstance(s, dict)}
    sel_ids = {s.get("id") for s in lists["selections"] if isinstance(s, dict)}
    for i, s in enumerate(lists["structures"]):
        src = s.get("source") if isinstance(s, dict) else None
        if not isinstance(src, dict):
            add(f"structures[{i}].source", "required")
        elif src.get("type") == "pdb-id" and not _PDB_ID.match(str(src.get("id", ""))):
            add(f"structures[{i}].source.id", "must be a 4-character PDB ID")
        elif src.get("type") == "alphafold" and not _UNIPROT.match(str(src.get("accession", ""))):
            add(f"structures[{i}].source.accession", "must be a UniProt accession")
        elif src.get("type") not in ("url", "pdb-id", "alphafold", "inline"):
            add(f"structures[{i}].source.type", "must be url | pdb-id | alphafold | inline")
    for i, s in enumerate(lists["selections"]):
        if not isinstance(s, dict):
            continue
        if not s.get("label"):
            add(f"selections[{i}].label", "a plain-English label is required")
        if s.get("structure") not in struct_ids:
            add(f"selections[{i}].structure", f'unknown structure "{s.get("structure")}"')
        e = s.get("expr")
        if not isinstance(e, dict) or e.get("dialect") not in DIALECTS or not isinstance(e.get("text"), str) or not e.get("text"):
            add(f"selections[{i}].expr", "needs a dialect and non-empty text")
    for i, r in enumerate(lists["representations"]):
        if not isinstance(r, dict):
            continue
        if r.get("structure") not in struct_ids:
            add(f"representations[{i}].structure", f'unknown structure "{r.get("structure")}"')
        if r.get("selection") is not None and r.get("selection") not in sel_ids:
            add(f"representations[{i}].selection", f'unknown selection "{r.get("selection")}"')
        if r.get("type") not in REPRESENTATIONS:
            add(f"representations[{i}].type", f"must be one of {', '.join(REPRESENTATIONS)}")
    return out


class Scene:
    """Chainable builder. ``Scene.pdb("5T35").show("ternary:interface", color="#d55e00").link()``."""

    def __init__(self, title: str = ""):
        self._d: dict = {
            "kind": SCENE_KIND, "version": SCENE_VERSION, "meta": {"generator": "vizu-python", **({"title": title} if title else {})},
            "structures": [], "selections": [], "representations": [], "parts": [], "camera": None, "comments": [],
        }
        self._n = 0

    # -- structures
    @classmethod
    def pdb(cls, pdb_id: str, *, model: Optional[int] = None, title: str = "") -> "Scene":
        if not _PDB_ID.match(pdb_id):
            raise SceneError([f"{pdb_id!r} is not a PDB ID (4 characters, for example 5T35)"])
        s = cls(title)
        s._d["structures"].append({"id": "s1", "source": {"type": "pdb-id", "id": pdb_id.upper()}, **({"model": model} if model else {})})
        return s

    @classmethod
    def alphafold(cls, accession: str, *, title: str = "") -> "Scene":
        acc = accession.upper()
        if not _UNIPROT.match(acc):
            raise SceneError([f"{accession!r} is not a UniProt accession (for example P04637)"])
        s = cls(title)
        s._d["structures"].append({"id": "s1", "source": {"type": "alphafold", "accession": acc}})
        return s

    # -- selections and styles
    def show(self, expr: str, *, type: str = "ball-and-stick", color: Optional[str] = None, label: str = "", dialect: str = "semantic") -> "Scene":
        """Draw the atoms an expression selects. ``color`` is ``#rrggbb`` or None for element colours."""
        if type not in REPRESENTATIONS:
            raise SceneError([f"type must be one of {', '.join(REPRESENTATIONS)}"])
        if color is not None and not _COLOR.match(color):
            raise SceneError(["color must be #rrggbb"])
        if dialect not in DIALECTS:
            raise SceneError([f"dialect must be one of {', '.join(DIALECTS)}"])
        self._n += 1
        n = self._n
        self._d["selections"].append({"id": f"sel{n}", "label": label or expr, "structure": "s1", "expr": {"dialect": dialect, "text": expr}})
        self._d["representations"].append({
            "id": f"r{n}", "structure": "s1", "selection": f"sel{n}", "type": type,
            "color": {"kind": "uniform", "color": color.lower()} if color else {"kind": "element"},
        })
        return self

    def camera(self, position: tuple, target: tuple, up: tuple = (0, 1, 0)) -> "Scene":
        self._d["camera"] = {"position": list(position), "target": list(target), "up": list(up)}
        return self

    # -- output
    def to_dict(self) -> dict:
        issues = validate(self._d)
        if issues:
            raise SceneError(issues)
        return json.loads(json.dumps(self._d))

    def to_json(self, indent: Optional[int] = 2) -> str:
        return canonical_json(self.to_dict(), indent)

    def token(self) -> str:
        return encode_token(self.to_dict())

    def link(self, viewer_url: str = DEFAULT_VIEWER, *, embed: bool = False) -> str:
        """A URL that opens this scene in the viewer at ``viewer_url`` (the scene travels after ``#``)."""
        base = viewer_url if viewer_url.endswith("/") or "?" in viewer_url else viewer_url + "/"
        q = ("&" if "?" in base else "?") + "embed=1" if embed else ""
        return f"{base}{q}#scene={self.token()}"
