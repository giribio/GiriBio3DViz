"""Antibody variable-domain numbering and CDR/framework regions, via ANARCI on pyhmmer."""
from __future__ import annotations

import importlib
import importlib.metadata as md
import re
from functools import lru_cache

from . import hmmer_shim

hmmer_shim.install()
_anarci = importlib.import_module("anarci.anarci")

SCHEMES = ("imgt", "kabat", "chothia", "martin", "aho")

# Region start positions: [CDR1, FR2, CDR2, FR3, CDR3, FR4]. A region runs from its start up to the next
# start (insertion codes like 35A belong to their integer position). Copied from AbNumber 0.4.4
# (MIT licence, abnumber/common.py SCHEME_BORDERS) rather than written from memory.
BORDERS: dict[str, dict[str, list[int]]] = {
    # IMGT's definition is the same for every V domain, including T-cell receptors (A, B, D, G).
    "imgt":    {c: [27, 39, 56, 66, 105, 118] for c in ("H", "K", "L", "A", "B", "D", "G")},
    "kabat":   {"H": [31, 36, 50, 66, 95, 103],  "K": [24, 35, 50, 57, 89, 98],   "L": [24, 35, 50, 57, 89, 98]},
    "chothia": {"H": [26, 33, 52, 57, 95, 103],  "K": [24, 35, 50, 57, 89, 98],   "L": [24, 35, 50, 57, 89, 98]},
    # Martin (enhanced Chothia) keeps the Chothia CDR definition. Checked on 6 chains (trastuzumab, bevacizumab,
    # rituximab VH+VL): the CDR residues are identical under Chothia and Martin numbering; only framework insertion
    # codes differ.
    "martin":  {"H": [26, 33, 52, 57, 95, 103],  "K": [24, 35, 50, 57, 89, 98],   "L": [24, 35, 50, 57, 89, 98]},
}
# AHo is numbering only: its authors give no single CDR range per chain that we could verify (published tables
# disagree), so no CDR/framework regions are returned for it rather than guessing.
NO_REGIONS = {"aho"}

# ANARCI's own default. Numbering with a model of another species can shift positions (e.g. the extra framework
# residue of the rhesus kappa model moved the Cys23 of a humanised light chain to 24), so human and mouse models are
# preferred; ANARCI falls back to any species (llama/alpaca VHH, ...) when neither scores high enough.
ALLOWED_SPECIES = ["human", "mouse"]

TCR_TYPES = {"A", "B", "D", "G"}  # TCR alpha, beta, delta, gamma: ANARCI numbers them with IMGT only

MAX_SEQUENCES = 50
MAX_LENGTH = 2000
_VALID = re.compile(r"^[A-Za-z]+$")


class NumberingError(ValueError):
    pass


def region_of(scheme: str, chain_type: str, position: int) -> str:
    if scheme in NO_REGIONS:
        return ""
    b = BORDERS[scheme][chain_type]
    if position < b[0]: return "FR1"
    if position < b[1]: return "CDR1"
    if position < b[2]: return "FR2"
    if position < b[3]: return "CDR2"
    if position < b[4]: return "FR3"
    if position < b[5]: return "CDR3"
    return "FR4"


def engine_info() -> dict:
    return {
        "name": "ANARCI",
        "version": md.version("anarci"),
        "hmmer": f"pyhmmer {md.version('pyhmmer')}",
        "schemes": list(SCHEMES),
        "note": "T-cell receptor V domains are recognised too (IMGT numbering only). CDR boundaries from AbNumber's published tables (IMGT, Kabat, Chothia); Martin uses the Chothia CDR definition (checked on six chains); AHo is numbering only, with no CDR regions.",
    }


def validate(sequence: str) -> str:
    s = sequence.strip().upper()
    if not s:
        raise NumberingError("empty sequence")
    if len(s) > MAX_LENGTH:
        raise NumberingError(f"sequence longer than {MAX_LENGTH} residues")
    if not _VALID.match(s):
        raise NumberingError("sequence must contain letters only")
    return s


@lru_cache(maxsize=2048)
def _number_one(sequence: str, scheme: str) -> tuple:
    numbered, details, _ = _anarci.anarci(
        [("q", sequence)], scheme=scheme, allow={"H", "K", "L"}, allowed_species=ALLOWED_SPECIES, bit_score_threshold=80
    )
    doms = numbered[0]
    if not doms:
        # Not an antibody domain: it may be a T-cell receptor, which only has IMGT numbering
        scheme = "imgt"
        numbered, details, _ = _anarci.anarci(
            [("q", sequence)], scheme="imgt", allow=TCR_TYPES, allowed_species=ALLOWED_SPECIES, bit_score_threshold=80
        )
        doms = numbered[0]
    if not doms:
        return ()
    out = []
    for (domain, start, end), det in zip(doms, details[0]):
        chain_type = det["chain_type"]
        residues, idx = [], start
        for (num, ins), aa in domain:
            if aa == "-":
                continue
            residues.append({"i": idx, "p": f"{num}{ins.strip()}", "a": aa, "r": region_of(scheme, chain_type, num)})
            idx += 1
        assert all(sequence[r["i"]] == r["a"] for r in residues), "numbering does not match the input sequence"
        regions: dict[str, dict] = {}
        for r in residues:
            if not r["r"]:
                continue
            g = regions.setdefault(r["r"], {"start": r["i"], "end": r["i"]})
            g["end"] = r["i"]
        for g in regions.values():
            g["sequence"] = sequence[g["start"] : g["end"] + 1]
        out.append({
            "chain_type": chain_type, "species": det["species"], "scheme": scheme,
            "seq_start": start, "seq_end": end, "bitscore": round(float(det["bitscore"]), 1), "evalue": float(det["evalue"]),
            "residues": residues, "regions": regions,
        })
    return tuple(out)


def number_sequences(items: list[tuple[str, str]], scheme: str = "imgt") -> list[dict]:
    """[(id, sequence)] -> [{id, length, domains: [...]}]. A sequence that is not an antibody V domain gets `domains: []`."""
    if scheme not in SCHEMES:
        raise NumberingError(f"unknown scheme '{scheme}' (use one of {', '.join(SCHEMES)})")
    if not items:
        raise NumberingError("no sequences")
    if len(items) > MAX_SEQUENCES:
        raise NumberingError(f"at most {MAX_SEQUENCES} sequences per request")
    out = []
    for i, seq in items:
        s = validate(seq)
        out.append({"id": i, "length": len(s), "domains": list(_number_one(s, scheme))})
    return out
