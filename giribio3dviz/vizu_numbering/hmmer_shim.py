"""Run ANARCI's own parsing and numbering on pyhmmer results.

ANARCI normally shells out to the `hmmscan` executable (not available natively on Windows) and parses
its text output. Only `run_hmmer` does that. This module replaces just that function: it searches the
same HMM database (ANARCI's ALL.hmm) with pyhmmer and builds the small objects ANARCI's parser needs, so
everything downstream (_parse_hmmer_query, state vectors, the numbering schemes) is ANARCI's own code.

The only non-trivial part is the two per-column annotation strings ANARCI reads from HMMER's alignment
display:
  RF: 'x' on match/delete columns, '.' on insert columns
  PP: '.' where the target has a gap (a deleted model state), a digit otherwise
which are reconstructed exactly from pyhmmer's alignment strings.
"""
from __future__ import annotations

import importlib
import os
import threading
from types import SimpleNamespace

import pyhmmer
from pyhmmer.easel import Alphabet, TextSequence
from pyhmmer.plan7 import HMMFile

_anarci = importlib.import_module("anarci.anarci")  # NB: `anarci.anarci` the attribute is a function, so import by name
_ALPHABET = Alphabet.amino()
_LOCK = threading.Lock()  # one search at a time: keeps memory flat and avoids re-entrancy surprises
_installed = False


def _annotation_strings(aln) -> tuple[str, str]:
    """RF and PP strings for one domain alignment (see module docstring)."""
    rf, pp = [], []
    for m, t in zip(aln.hmm_sequence, aln.target_sequence):
        insert = m == "."          # target residue with no model column
        delete = t == "-"          # model column with no target residue
        rf.append("." if insert else "x")
        pp.append("." if delete else "9")
    return "".join(rf), "".join(pp)


def _hsp(hit, dom) -> SimpleNamespace:
    aln = dom.alignment
    rf, pp = _annotation_strings(aln)
    return SimpleNamespace(
        hit_id=hit.name.decode() if isinstance(hit.name, bytes) else hit.name,
        hit_description=(hit.description.decode() if isinstance(hit.description, bytes) else hit.description) or "",
        evalue=dom.i_evalue,
        bitscore=dom.score,
        bias=dom.bias,
        # python slice conventions, as ANARCI expects (HMMER prints 1-based inclusive)
        hit_start=aln.hmm_from - 1,
        hit_end=aln.hmm_to,
        query_start=aln.target_from - 1,
        query_end=aln.target_to,
        aln_annotation={"RF": rf, "PP": pp},
    )


def run_hmmer_pyhmmer(sequence_list, hmm_database="ALL", hmmerpath="", ncpu=None, bit_score_threshold=80, hmmer_species=None):
    """Drop-in replacement for anarci.anarci.run_hmmer."""
    assert hmm_database in ["ALL"], f"Unknown HMM database {hmm_database}"
    hmm_path = os.path.join(_anarci.HMM_path, f"{hmm_database}.hmm")
    queries = [TextSequence(name=str(i).encode(), sequence=seq).digitize(_ALPHABET) for i, (_, seq) in enumerate(sequence_list)]
    results = []
    with _LOCK, HMMFile(hmm_path) as hmms:
        profiles = hmms.optimized_profiles() if hmms.is_pressed() else hmms
        all_hits = list(pyhmmer.hmmscan(queries, profiles, cpus=ncpu or 1))
    for q, hits in zip(queries, all_hits):
        hsps = [_hsp(hit, dom) for hit in hits if hit.reported for dom in hit.domains if dom.reported]
        query = SimpleNamespace(hsps=hsps, seq_len=len(q))
        results.append(_anarci._parse_hmmer_query(query, bit_score_threshold=bit_score_threshold, hmmer_species=hmmer_species))
    return results


def install() -> None:
    """Point ANARCI at pyhmmer. Idempotent."""
    global _installed
    if not _installed:
        _anarci.run_hmmer = run_hmmer_pyhmmer
        _installed = True
