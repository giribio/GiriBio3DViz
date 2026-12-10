import json
import pathlib

import pytest

from vizu import Scene, SceneError, decode_token, encode_token, validate

FIX = pathlib.Path(__file__).parent / "fixtures"


def make() -> Scene:
    return (
        Scene.pdb("5t35", title="MZ1 ternary complex")
        .show("ternary:interface", color="#D55E00", label="Target-ligase interface")
        .show("pymol{polymer within 5 of organic}", type="surface", dialect="semantic")
        .camera((40, 30, 90), (5, 6, 7))
    )


def test_builds_a_valid_scene_with_labels_and_expressions_not_atom_numbers():
    d = make().to_dict()
    assert d["kind"] == "vizu-scene" and d["version"] == 1
    assert d["structures"] == [{"id": "s1", "source": {"type": "pdb-id", "id": "5T35"}}]
    assert [s["expr"]["text"] for s in d["selections"]] == ["ternary:interface", "pymol{polymer within 5 of organic}"]
    assert d["selections"][0]["label"] == "Target-ligase interface"
    assert d["representations"][0]["color"] == {"kind": "uniform", "color": "#d55e00"}
    assert d["representations"][1]["color"] == {"kind": "element"}
    assert d["camera"]["position"] == [40, 30, 90]
    assert validate(d) == []


def test_alphafold_and_model_sources():
    assert Scene.alphafold("p04637").to_dict()["structures"][0]["source"] == {"type": "alphafold", "accession": "P04637"}
    assert Scene.pdb("1D3Z", model=2).to_dict()["structures"][0]["model"] == 2


def test_rejects_bad_input_early_with_a_reason():
    with pytest.raises(SceneError, match="not a PDB ID"):
        Scene.pdb("hello")
    with pytest.raises(SceneError, match="UniProt"):
        Scene.alphafold("5T35")
    with pytest.raises(SceneError, match="type must be"):
        Scene.pdb("5T35").show("x", type="blobs")
    with pytest.raises(SceneError, match="#rrggbb"):
        Scene.pdb("5T35").show("x", color="red")


def test_validate_reports_every_problem_like_the_viewer_does():
    bad = {"kind": "nope", "version": 7, "structures": [{"id": "a"}, {"id": "a", "source": {"type": "pdb-id", "id": "zz"}}],
           "selections": [{"id": "s", "label": "", "structure": "missing", "expr": {"dialect": "x", "text": ""}}],
           "representations": [{"id": "r", "structure": "a", "selection": "nope", "type": "blobs"}], "parts": [], "comments": []}
    issues = validate(bad)
    text = "\n".join(issues)
    for needle in ("kind:", "version:", "duplicate id", "structures[0].source", "4-character PDB ID", "label", "unknown structure", "needs a dialect", "unknown selection", "must be one of"):
        assert needle in text, needle


def test_token_round_trip_and_canonical_form():
    d = make().to_dict()
    token = encode_token(d)
    assert token.startswith("z.") and "=" not in token and "+" not in token and "/" not in token  # base64url, no padding
    assert decode_token(token) == d
    # key order does not matter: the text that is compressed is canonical
    shuffled = json.loads(json.dumps(d, sort_keys=False))
    assert encode_token(dict(reversed(list(shuffled.items())))) == token


def test_link_puts_the_scene_after_the_hash():
    s = make()
    link = s.link("https://viewer.example/vizu/")
    assert link.startswith("https://viewer.example/vizu/#scene=z.")
    assert "5T35" not in link  # compressed: the scene is not readable in the URL
    assert s.link("http://localhost:4173", embed=True).startswith("http://localhost:4173/?embed=1#scene=")
    assert decode_token(link.split("#scene=")[1]) == s.to_dict()


def test_plain_j_tokens_decode_too():
    import base64

    d = make().to_dict()
    raw = json.dumps(d, sort_keys=True, separators=(",", ":")).encode()
    assert decode_token("j." + base64.urlsafe_b64encode(raw).decode().rstrip("=")) == d
    with pytest.raises(SceneError):
        decode_token("x.abc")


def test_a_token_made_by_the_viewer_(tmp_path=None):
    """Written by the TypeScript encoder (packages/scene): Python must read it."""
    fx = json.loads((FIX / "ts-scene-token.json").read_text(encoding="utf8"))
    assert decode_token(fx["token"]) == fx["scene"]
    assert validate(fx["scene"]) == []


def test_python_token_fixture_is_current():
    """tests/fixtures/py-scene-token.json is what the TypeScript test reads; keep it in step with this encoder."""
    fx = json.loads((FIX / "py-scene-token.json").read_text(encoding="utf8"))
    scene = make().to_dict()
    assert fx["scene"] == scene
    assert decode_token(fx["token"]) == scene
