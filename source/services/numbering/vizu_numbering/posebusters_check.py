"""Pose validity checks with PoseBusters (https://github.com/maabuu/posebusters, BSD-3-Clause).

PoseBusters asks whether a ligand pose is physically plausible: sane bond lengths and angles, flat aromatic rings, no clash
with the protein, little volume overlap. It does not name interactions (hydrogen bonds, stacking ...); the viewer does that.
The protein and ligand are held in memory only; nothing is written to disk.
"""
from __future__ import annotations

import warnings
from typing import Any

MAX_PROTEIN_CHARS = 6_000_000
MAX_LIGAND_ATOMS = 500

# PoseBusters column -> what it means in plain words, in the order shown to a person.
# Checks on cofactors and waters are left out: the viewer does not send them, so they would pass without testing anything.
CHECKS: list[tuple[str, str]] = [
    ("sanitization", "Chemically valid (RDKit accepts the valences)"),
    ("all_atoms_connected", "One connected molecule"),
    ("bond_lengths", "Bond lengths in a normal range"),
    ("bond_angles", "Bond angles in a normal range"),
    ("internal_steric_clash", "No clash inside the ligand"),
    ("aromatic_ring_flatness", "Aromatic rings flat"),
    ("non-aromatic_ring_non-flatness", "Saturated rings not forced flat"),
    ("double_bond_flatness", "Double bonds flat"),
    ("internal_energy", "Internal strain not extreme"),
    ("protein-ligand_maximum_distance", "Ligand within reach of the protein"),
    ("minimum_distance_to_protein", "No clash with the protein"),
    ("volume_overlap_with_protein", "Little volume overlap with the protein"),
]


def available() -> bool:
    try:
        import posebusters  # noqa: F401
        return True
    except Exception:  # not installed
        return False


def version() -> str | None:
    try:
        import importlib.metadata as m
        return m.version("posebusters")
    except Exception:
        return None


class PoseCheckError(ValueError):
    """The input could not be read; the message says what to fix."""


def _num(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f else round(f, 3)  # NaN becomes None


def check_pose(protein_pdb: str, ligand_molblock: str) -> dict[str, Any]:
    if len(protein_pdb) > MAX_PROTEIN_CHARS:
        raise PoseCheckError("The protein is too large to send; only the pocket around the ligand is needed.")
    from rdkit import Chem  # imported here so the service starts without them
    from rdkit import RDLogger

    RDLogger.DisableLog("rdApp.*")
    lig = Chem.MolFromMolBlock(ligand_molblock, removeHs=False, sanitize=True)
    if lig is None:  # keep it, unsanitised: PoseBusters then reports the sanitisation check as failed
        lig = Chem.MolFromMolBlock(ligand_molblock, removeHs=False, sanitize=False)
    if lig is None or lig.GetNumAtoms() == 0:
        raise PoseCheckError("The ligand could not be read.")
    if lig.GetNumAtoms() > MAX_LIGAND_ATOMS:
        raise PoseCheckError(f"The ligand has more than {MAX_LIGAND_ATOMS} atoms; PoseBusters is for drug-sized molecules.")
    if lig.GetNumConformers() == 0 or not lig.GetConformer().Is3D():
        raise PoseCheckError("The ligand has no 3D coordinates (a flat drawing cannot be checked as a pose).")
    prot = Chem.MolFromPDBBlock(protein_pdb, sanitize=False, removeHs=False, proximityBonding=True)
    if prot is None or prot.GetNumAtoms() == 0:
        raise PoseCheckError("The protein could not be read.")

    from posebusters import PoseBusters

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        df = PoseBusters(config="dock").bust([lig], None, prot, full_report=True)
    row = df.iloc[0]

    if not bool(row.get("mol_pred_loaded", False)):
        raise PoseCheckError("PoseBusters could not load the ligand.")
    if not bool(row.get("mol_cond_loaded", False)):
        raise PoseCheckError("PoseBusters could not load the protein.")

    checks = [{"id": col, "label": label, "ok": bool(row[col])} for col, label in CHECKS if col in row.index and row[col] == row[col]]
    metrics = {
        "smallest_distance_protein": _num(row.get("smallest_distance_protein")),
        "clashes_protein": int(row.get("num_pairwise_clashes_protein", 0) or 0),
        "volume_overlap_protein": _num(row.get("volume_overlap_protein")),
        "energy_ratio": _num(row.get("energy_ratio")),
    }
    passed = sum(1 for c in checks if c["ok"])
    return {"version": version(), "passed": passed, "total": len(checks), "all_passed": passed == len(checks), "checks": checks, "metrics": metrics}
