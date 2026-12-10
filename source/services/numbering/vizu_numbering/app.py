"""HTTP API for antibody numbering. Run:  uvicorn vizu_numbering.app:app --host 127.0.0.1 --port 8765"""
from __future__ import annotations

import os

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import __version__
from .embed import EmbedError, embed3d
from .render import RenderError, RenderUnavailable, render_png
from .engine import NumberingError, engine_info, number_sequences
from . import posebusters_check

# Browsers call this from the viewer's origin. Default: the local dev/preview ports only, never "*".
_DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173"
ORIGINS = [o.strip() for o in os.environ.get("VIZU_NUMBERING_CORS", _DEFAULT_ORIGINS).split(",") if o.strip()]

app = FastAPI(title="GiriBio3DViz antibody numbering", version=__version__)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"], allow_headers=["content-type"])


class Item(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    sequence: str = Field(min_length=1, max_length=2000)


class NumberRequest(BaseModel):
    sequences: list[Item] = Field(min_length=1, max_length=50)
    scheme: str = "imgt"


@app.get("/v1/health")
def health() -> dict:
    from .render import VIEWER_URL

    return {
        "ok": True, "service": "vizu-numbering", "version": __version__, "engine": engine_info(),
        # what this running service can do (the viewer shows these instead of hiding the features)
        "features": {"numbering": True, "embed3d": True, "render": bool(VIEWER_URL), "posebusters": posebusters_check.available()},
    }


@app.post("/v1/number")
def number(req: NumberRequest) -> dict:
    """Number antibody variable domains. Sequences stay in memory only: nothing is logged or stored on disk."""
    try:
        results = number_sequences([(s.id, s.sequence) for s in req.sequences], req.scheme)
    except NumberingError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return {"engine": engine_info(), "scheme": req.scheme, "results": results}


class EmbedRequest(BaseModel):
    smiles: str = Field(min_length=1, max_length=2000)
    conformers: int = Field(default=10, ge=1, le=20)


@app.post("/v1/embed3d")
def embed(req: EmbedRequest) -> dict:
    """SMILES -> up to 20 conformers (ETKDG + MMFF94), lowest energy first, as molfiles with heavy atoms in SMILES order."""
    try:
        return embed3d(req.smiles, req.conformers)
    except EmbedError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e


@app.get("/v1/render")
def render(
    pdb: str | None = Query(default=None, max_length=4),
    scene: str | None = Query(default=None, max_length=60000),
    url: str | None = Query(default=None, max_length=200),
    width: int = 900,
    height: int = 600,
) -> Response:
    """A PNG of the viewer (headless), for devices without WebGL2. Not interactive. Needs VIZU_VIEWER_URL."""
    try:
        png = render_png(pdb=pdb, scene=scene, url=url, width=width, height=height)
    except RenderError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except RenderUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
    return Response(content=png, media_type="image/png", headers={"cache-control": "no-store"})


class PoseRequest(BaseModel):
    # the protein pocket as PDB text and the ligand as a V2000 molfile with 3D coordinates and bond orders
    protein_pdb: str = Field(min_length=10, max_length=posebusters_check.MAX_PROTEIN_CHARS)
    ligand_molblock: str = Field(min_length=10, max_length=400_000)


@app.post("/v1/posebusters")
def posebusters(req: PoseRequest) -> dict:
    """Pose validity checks (PoseBusters): bond lengths and angles, ring flatness, clashes, volume overlap. In memory only."""
    if not posebusters_check.available():
        raise HTTPException(status_code=503, detail="PoseBusters is not installed in this service (uv pip install posebusters).")
    try:
        return posebusters_check.check_pose(req.protein_pdb, req.ligand_molblock)
    except posebusters_check.PoseCheckError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
