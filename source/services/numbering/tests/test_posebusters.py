"""PoseBusters checks on a real pose: retinoic acid in CRABP-II (PDB 1CBS, public data from RCSB).
tests/data holds the 20 Å pocket and the ligand atoms as written by the viewer; bond orders come from the known structure of
retinoic acid, as the viewer takes them from the component dictionary."""
from pathlib import Path

import pytest

pytest.importorskip("posebusters")
from rdkit import Chem  # noqa: E402
from rdkit.Chem import AllChem  # noqa: E402
from rdkit.Geometry import Point3D  # noqa: E402

from vizu_numbering import posebusters_check as pb  # noqa: E402

DATA = Path(__file__).parent / "data"
RETINOIC_ACID = "CC1=C(C(CCC1)(C)C)/C=C/C(=C/C=C/C(=C/C(=O)O)/C)/C"
POCKET = (DATA / "1cbs-pocket.pdb").read_text()


def ligand(shift=(0.0, 0.0, 0.0)):
    m = Chem.MolFromPDBFile(str(DATA / "1cbs-rea.pdb"), proximityBonding=True, removeHs=False, sanitize=False)
    m = AllChem.AssignBondOrdersFromTemplate(Chem.MolFromSmiles(RETINOIC_ACID), m)
    Chem.SanitizeMol(m)
    c = m.GetConformer()
    for i in range(m.GetNumAtoms()):
        p = c.GetAtomPosition(i)
        c.SetAtomPosition(i, Point3D(p.x + shift[0], p.y + shift[1], p.z + shift[2]))
    return Chem.MolToMolBlock(m)


def test_the_crystal_pose_passes_every_check():
    r = pb.check_pose(POCKET, ligand())
    failed = [c["label"] for c in r["checks"] if not c["ok"]]
    assert failed == [], failed
    assert r["all_passed"] and r["passed"] == r["total"] == len(pb.CHECKS)
    m = r["metrics"]
    assert m["clashes_protein"] == 0
    # the closest ligand-protein pair is the O...O hydrogen bond to Tyr134 at 2.57 A (measured from the file)
    assert m["smallest_distance_protein"] == pytest.approx(2.57, abs=0.02)
    assert r["version"]


def test_a_pose_pushed_into_the_protein_fails_the_clash_checks():
    r = pb.check_pose(POCKET, ligand(shift=(0.0, 2.5, 0.0)))
    ok = {c["id"]: c["ok"] for c in r["checks"]}
    assert not r["all_passed"]
    assert ok["minimum_distance_to_protein"] is False or ok["volume_overlap_with_protein"] is False
    assert r["metrics"]["clashes_protein"] > 0 or r["metrics"]["smallest_distance_protein"] < 2.4


def test_a_pose_far_from_the_protein_is_reported_as_out_of_reach():
    r = pb.check_pose(POCKET, ligand(shift=(40.0, 40.0, 40.0)))
    ok = {c["id"]: c["ok"] for c in r["checks"]}
    assert ok["protein-ligand_maximum_distance"] is False


def test_bad_input_says_what_is_wrong():
    with pytest.raises(pb.PoseCheckError, match="ligand could not be read"):
        pb.check_pose(POCKET, "not a molfile at all")
    with pytest.raises(pb.PoseCheckError, match="protein could not be read"):
        pb.check_pose("not a pdb file at all", ligand())
    flat = Chem.MolToMolBlock(Chem.MolFromSmiles("CCO"))  # no coordinates
    with pytest.raises(pb.PoseCheckError, match="no 3D coordinates"):
        pb.check_pose(POCKET, flat)


def test_http_endpoint_and_health_flag():
    # the route functions are called directly (the HTTP test client needs a package this service does not otherwise use)
    from fastapi import HTTPException

    from vizu_numbering import app as service

    assert service.health()["features"]["posebusters"] is True
    ok = service.posebusters(service.PoseRequest(protein_pdb=POCKET, ligand_molblock=ligand()))
    assert ok["all_passed"] is True
    with pytest.raises(HTTPException) as e:
        service.posebusters(service.PoseRequest(protein_pdb=POCKET, ligand_molblock="x" * 20))
    assert e.value.status_code == 422 and "ligand" in e.value.detail
