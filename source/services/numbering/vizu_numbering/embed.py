"""SMILES -> 3D conformers with RDKit (ETKDG v3 + MMFF94 / UFF). RDKit is BSD-3 licensed.

RDKit's browser build (MinimalLib) has no 3D embedding, so this runs in the same small local service as the
antibody numbering. Nothing is stored or logged; the molecule stays in memory for the request.
"""
from __future__ import annotations

from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, rdDistGeom, rdForceFieldHelpers

RDLogger.DisableLog("rdApp.*")

MAX_HEAVY_ATOMS = 120  # beyond this, embedding takes long and a conformer search is not meaningful
MAX_CONFORMERS = 20
DEFAULT_SEED = 0xF00D


class EmbedError(ValueError):
    pass


def embed3d(smiles: str, conformers: int = 10, seed: int = DEFAULT_SEED) -> dict:
    smiles = smiles.strip()
    if not smiles:
        raise EmbedError("empty SMILES")
    if len(smiles) > 2000:
        raise EmbedError("SMILES longer than 2000 characters")
    if not 1 <= conformers <= MAX_CONFORMERS:
        raise EmbedError(f"conformers must be between 1 and {MAX_CONFORMERS}")
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        raise EmbedError("RDKit could not read this SMILES")
    heavy = mol.GetNumHeavyAtoms()
    if heavy > MAX_HEAVY_ATOMS:
        raise EmbedError(f"{heavy} heavy atoms: 3D generation is limited to {MAX_HEAVY_ATOMS}")
    if len(Chem.GetMolFrags(mol)) > 1:
        raise EmbedError("this SMILES has several separate fragments (salt or mixture); give one molecule")

    unassigned = sum(1 for _, label in Chem.FindMolChiralCenters(mol, includeUnassigned=True, useLegacyImplementation=False) if label == "?")
    mh = Chem.AddHs(mol)
    params = rdDistGeom.ETKDGv3()
    params.randomSeed = seed
    params.pruneRmsThresh = 0.5
    params.numThreads = 1  # deterministic
    cids = list(rdDistGeom.EmbedMultipleConfs(mh, conformers, params))
    if not cids:
        params.useRandomCoords = True  # the usual fallback for large or strained molecules
        cids = list(rdDistGeom.EmbedMultipleConfs(mh, conformers, params))
    if not cids:
        raise EmbedError("RDKit could not build a 3D structure for this molecule")

    if rdForceFieldHelpers.MMFFHasAllMoleculeParams(mh):
        forcefield = "MMFF94"
        res = rdForceFieldHelpers.MMFFOptimizeMoleculeConfs(mh, maxIters=2000, numThreads=1)
    else:
        forcefield = "UFF"
        res = rdForceFieldHelpers.UFFOptimizeMoleculeConfs(mh, maxIters=2000, numThreads=1)
    scored = sorted(((float(e), conv == 0, cid) for cid, (conv, e) in zip(cids, res)), key=lambda t: t[0])
    best = scored[0][0]

    heavy_mol = Chem.RemoveHs(mh)  # heavy atoms keep their order, so atom i matches the 2D analysis of the same SMILES
    out = []
    for e, converged, cid in scored:
        block = Chem.MolToMolBlock(heavy_mol, confId=cid)
        out.append({"molblock": block, "energy": round(e, 2), "rel_energy": round(e - best, 2), "converged": converged})
    notes = []
    if unassigned:
        notes.append(f"{unassigned} stereocentre{'s' if unassigned > 1 else ''} not specified in the SMILES: RDKit picked a configuration, so the shapes may not be the molecule you mean.")
    if not all(c["converged"] for c in out):
        notes.append("Some conformers did not fully converge in the force-field optimisation.")
    return {"heavy_atoms": heavy, "forcefield": forcefield, "seed": seed, "conformers": out, "notes": notes}
