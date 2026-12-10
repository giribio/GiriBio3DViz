"""Ground truth: antibodies whose CDRs are published. Sequences are from the PDB (RCSB FASTA); the expected
CDRs are the IMGT/Kabat CDRs from the literature, i.e. NOT derived from this code."""
import pytest

from vizu_numbering.engine import NumberingError, number_sequences

# Trastuzumab (Herceptin) Fab, PDB 1N8Z chains A (light) and B (heavy)
TRAS_VL = "DIQMTQSPSSLSASVGDRVTITCRASQDVNTAVAWYQQKPGKAPKLLIYSASFLYSGVPSRFSGSRSGTDFTLTISSLQPEDFATYYCQQHYTTPPTFGQGTKVEIKRTVAAPSVFIFPPSDEQLKSGTASVVCLLNNFYPREAKVQWKVDNALQSGNSQESVTEQDSKDSTYSLSSTLTLSKADYEKHKVYACEVTHQGLSSPVTKSFNRGEC"
TRAS_VH = "EVQLVESGGGLVQPGGSLRLSCAASGFNIKDTYIHWVRQAPGKGLEWVARIYPTNGYTRYADSVKGRFTISADTSKNTAYLQMNSLRAEDTAVYYCSRWGGDGFYAMDYWGQGTLVTVSSASTKGPSVFPLAPSSKSTSGGTAALGCLVKDYFPEPVTVSWNSGALTSGVHTFPAVLQSSGLYSLSSVVTVPSSSLGTQTYICNVNHKPSNTKVDKKVEP"


def regions(seq, scheme):
    (res,) = number_sequences([("x", seq)], scheme)
    assert len(res["domains"]) == 1, res
    d = res["domains"][0]
    return d["chain_type"], {k: v["sequence"] for k, v in d["regions"].items()}


def test_trastuzumab_imgt_cdrs_match_published():
    ct, h = regions(TRAS_VH, "imgt")
    assert ct == "H"
    assert (h["CDR1"], h["CDR2"], h["CDR3"]) == ("GFNIKDTY", "IYPTNGYT", "SRWGGDGFYAMDY")
    ct, l = regions(TRAS_VL, "imgt")
    assert ct == "K"
    assert (l["CDR1"], l["CDR2"], l["CDR3"]) == ("QDVNTA", "SAS", "QQHYTTPPT")


def test_trastuzumab_kabat_cdrs_match_published():
    _, h = regions(TRAS_VH, "kabat")
    assert (h["CDR1"], h["CDR2"], h["CDR3"]) == ("DTYIH", "RIYPTNGYTRYADSVKG", "WGGDGFYAMDY")
    _, l = regions(TRAS_VL, "kabat")
    assert (l["CDR1"], l["CDR2"], l["CDR3"]) == ("RASQDVNTAVA", "SASFLYS", "QQHYTTPPT")


def test_trastuzumab_chothia_heavy_cdrs():
    _, h = regions(TRAS_VH, "chothia")
    # Chothia H1 is positions 26-32 (GFNIKDT); H2 is 52-56 INCLUDING the 52A insertion (Y52 P52A T N G Y56); H3 as Kabat
    assert (h["CDR1"], h["CDR2"], h["CDR3"]) == ("GFNIKDT", "YPTNGY", "WGGDGFYAMDY")


# Bevacizumab Fab (PDB 1BJ1, humanised) and rituximab Fab (PDB 2OSL, mouse variable domains): published CDRs.
BEVA_VH = "EVQLVESGGGLVQPGGSLRLSCAASGYTFTNYGMNWVRQAPGKGLEWVGWINTYTGEPTYAADFKRRFTFSLDTSKSTAYLQMNSLRAEDTAVYYCAKYPHYYGSSHWYFDVWGQGTLVTVSSASTKGPSVFPLAPSSKSTSGGTAALGCLVKDYFPEPVTVSWNSGALTSGVHTFPAVLQSSGLYSLSSVVTVPSSSLGTQTYICNVNHKPSNTKVDKKVEPKSCDKTHT"
BEVA_VL = "DIQMTQSPSSLSASVGDRVTITCSASQDISNYLNWYQQKPGKAPKVLIYFTSSLHSGVPSRFSGSGSGTDFTLTISSLQPEDFATYYCQQYSTVPWTFGQGTKVEIKRTVAAPSVFIFPPSDEQLKSGTASVVCLLNNFYPREAKVQWKVDNALQSGNSQESVTEQDSKDSTYSLSSTLTLSKADYEKHKVYACEVTHQGLSSPVTKSFNRGEC"
RITU_VH = "QVQLQQPGAELVKPGASVKMSCKASGYTFTSYNMHWVKQTPGRGLEWIGAIYPGNGDTSYNQKFKGKATLTADKSSSTAYMQLSSLTSEDSAVYYCARSTYYGGDWYFNVWGAGTTVTVSAASTKGPSVFPLAPSSKSTSGGTAALGCLVKDYFPEPVTVSWNSGALTSGVHTFPAVLQSSGLYSLSSVVTVPSSSLGTQTYICNVNHKPSNTKVDKKVEPKSC"
RITU_VL = "QIVLSQSPAILSASPGEKVTMTCRASSSVSYIHWFQQKPGSSPKPWIYATSNLASGVPVRFSGSGSGTSYSLTISRVEAEDAATYYCQQWTSNPPTFGGGTKLEIKRTVAAPSVFIFPPSDEQLKSGTASVVCLLNNFYPREAKVQWKVDNALQSGNSQESVTEQDSKDSTYSLSSTLTLSKADYEKHKVYACEVTHQGLSSPVTKSFNRGEC"

PUBLISHED = {  # (heavy, light) CDR1/2/3 per scheme
    "bevacizumab": (BEVA_VH, BEVA_VL, {
        "imgt":  (("GYTFTNYG", "INTYTGEP", "AKYPHYYGSSHWYFDV"), ("QDISNY", "FTS", "QQYSTVPWT")),
        "kabat": (("NYGMN", "WINTYTGEPTYAADFKR", "YPHYYGSSHWYFDV"), ("SASQDISNYLN", "FTSSLHS", "QQYSTVPWT")),
    }),
    "rituximab": (RITU_VH, RITU_VL, {
        "imgt":  (("GYTFTSYN", "IYPGNGDT", "ARSTYYGGDWYFNV"), ("SSVSY", "ATS", "QQWTSNPPT")),
        "kabat": (("SYNMH", "AIYPGNGDTSYNQKFKG", "STYYGGDWYFNV"), ("RASSSVSYIH", "ATSNLAS", "QQWTSNPPT")),
    }),
}


@pytest.mark.parametrize("name", sorted(PUBLISHED))
@pytest.mark.parametrize("scheme", ["imgt", "kabat"])
def test_more_antibodies_match_published_cdrs(name, scheme):
    vh, vl, expected = PUBLISHED[name]
    want_h, want_l = expected[scheme]
    ct, h = regions(vh, scheme)
    assert ct == "H"
    assert (h["CDR1"], h["CDR2"], h["CDR3"]) == want_h
    ct, l = regions(vl, scheme)
    assert ct == "K"
    assert (l["CDR1"], l["CDR2"], l["CDR3"]) == want_l


def test_species_is_reported():
    (mouse,) = number_sequences([("r", RITU_VH)], "imgt")
    (human,) = number_sequences([("t", TRAS_VH)], "imgt")
    assert mouse["domains"][0]["species"] == "mouse"
    assert human["domains"][0]["species"] == "human"


def test_scfv_gives_two_domains_in_sequence_order():
    scfv = TRAS_VH[:120] + "GGGGSGGGGSGGGGS" + TRAS_VL[:108]
    (res,) = number_sequences([("scfv", scfv)], "imgt")
    assert [d["chain_type"] for d in res["domains"]] == ["H", "K"]
    assert res["domains"][0]["seq_end"] < res["domains"][1]["seq_start"]


def test_domain_ends_before_the_constant_region():
    (res,) = number_sequences([("x", TRAS_VH)], "imgt")
    d = res["domains"][0]
    assert TRAS_VH[d["seq_start"] : d["seq_end"] + 1].endswith("VTVSS")
    assert d["seq_end"] < 125


def test_every_residue_numbered_in_order_with_sequence_agreement():
    (res,) = number_sequences([("x", TRAS_VH)], "imgt")
    r = res["domains"][0]["residues"]
    assert [x["i"] for x in r] == list(range(r[0]["i"], r[0]["i"] + len(r)))
    assert [x["a"] for x in r] == list(TRAS_VH[r[0]["i"] : r[-1]["i"] + 1])
    nums = [int("".join(c for c in x["p"] if c.isdigit())) for x in r]
    assert nums == sorted(nums)
    # IMGT conserved positions: Cys23, Trp41, Cys104
    by = {x["p"]: x["a"] for x in r}
    assert (by["23"], by["41"], by["104"]) == ("C", "W", "C")


def test_not_an_antibody_returns_no_domains():
    (res,) = number_sequences([("ubq", "MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG")], "imgt")
    assert res["domains"] == []


def test_input_validation():
    with pytest.raises(NumberingError):
        number_sequences([("x", "")], "imgt")
    with pytest.raises(NumberingError):
        number_sequences([("x", "EVQL123")], "imgt")
    with pytest.raises(NumberingError):
        number_sequences([("x", TRAS_VH)], "wolfguy")
    with pytest.raises(NumberingError):
        number_sequences([], "imgt")
    with pytest.raises(NumberingError):
        number_sequences([("x", "A" * 2001)], "imgt")


# ---- Martin, AHo, nanobodies, TCR (sequences from PDB 1AO7 TCR A6, 3K1K / 1MEL nanobodies)
TCR_A = "KEVEQNSGPLSVPEGAIASLNCTYSDRGSQSFFWYRQYSGKSPELIMSIYSNGDKEDGRFTAQLNKASQYVSLLIRDSQPSDSATYLCAVTTDSWGKLQFGAGTQVVVTPDIQNPDPAVYQLRDSKSSDKSVCLFTDFDSQTNVSQSKDSDVYITDKTVLDMRSMDFKSNSAVAWSNKSDFACANAFNNSIIPEDTFFPSPESS"
TCR_B = "NAGVTQTPKFQVLKTGQSMTLQCAQDMNHEYMSWYRQDPGMGLRLIHYSVGAGITDQGEVPNGYNVSRSTTEDFPLRLLSAAPSQTSVYFCASRPGLAGGRPEQYFGPGTRLTVTEDLKNVFPPEVAVFEPSEAEISHTQKATLVCLATGFYPDHVELSWWVNGKEVHSGVSTDPQPLKEQPALNDSRYALSSRLRVSATFWQNPRNHFRCQVQFYGLSENDEWTQDRAKPVTQIVSAEAWGRAD"
VHH_3K1K = "QVQLVESGGALVQPGGSLRLSCAASGFPVNRYSMRWYRQAPGKEREWVAGMSSAGDRSSYEDSVKGRFTISRDDARNTVYLQMNSLKPEDTAVYYCNVNVGFEYWGQGTQVTVSS"
VHH_1MEL = "DVQLQASGGGSVQAGGSLRLSCAASGYTIGPYCMGWFRQAPGKEREGVAAINMGGGITYYADSVKGRFTISQDNAKNTVYLLMNSLEPEDTAIYYCAADSTIYASYYECGHGLSTGGYGYDSWGQGTQVTVSS"


def _dom(seq, scheme="imgt"):
    (r,) = number_sequences([("x", seq)], scheme)
    assert len(r["domains"]) == 1
    return r["domains"][0]


def test_martin_cdrs_equal_chothia_cdrs():
    for seq in (TRAS_VH, TRAS_VL, BEVA_VH, BEVA_VL, RITU_VH, RITU_VL):
        c, m = _dom(seq, "chothia"), _dom(seq, "martin")
        for k in ("CDR1", "CDR2", "CDR3"):
            assert c["regions"][k]["sequence"] == m["regions"][k]["sequence"]
    assert _dom(TRAS_VH, "martin")["regions"]["CDR3"]["sequence"] == "WGGDGFYAMDY"


def test_aho_is_numbering_only():
    d = _dom(TRAS_VH, "aho")
    assert d["scheme"] == "aho" and d["regions"] == {}
    pos = [int("".join(ch for ch in r["p"] if ch.isdigit())) for r in d["residues"]]
    assert pos == sorted(pos) and max(pos) <= 149  # AHo has 149 positions
    assert "".join(r["a"] for r in d["residues"]) == TRAS_VH[d["seq_start"] : d["seq_end"] + 1]


def test_nanobodies_keep_the_imgt_landmarks():
    """IMGT landmarks: Cys23, Trp41, Cys104 (conserved in every V domain, nanobodies included)."""
    for seq in (VHH_3K1K, VHH_1MEL):
        d = _dom(seq)
        assert d["chain_type"] == "H"
        by = {r["p"]: r["a"] for r in d["residues"]}
        assert (by["23"], by["41"], by["104"]) == ("C", "W", "C")
        assert d["regions"]["CDR3"]["sequence"].startswith("NV") or d["regions"]["CDR3"]["sequence"].startswith("AA")
    # the long, extra-disulphide CDR3 of cAb-Lys3 is much longer than a typical human CDR3
    assert len(_dom(VHH_1MEL)["regions"]["CDR3"]["sequence"]) >= 15


def test_tcr_chains_are_recognised_with_imgt_numbering():
    a, b = _dom(TCR_A), _dom(TCR_B)
    assert (a["chain_type"], b["chain_type"]) == ("A", "B")
    for d in (a, b):
        by = {r["p"]: r["a"] for r in d["residues"]}
        assert (by["23"], by["41"], by["104"]) == ("C", "W", "C")
        assert set(d["regions"]) >= {"CDR1", "CDR2", "CDR3"}
    assert a["regions"]["CDR3"]["sequence"].startswith("AVT")  # CDR3 starts after Cys104: "C|AVTTDSWGKLQ|F"
    assert b["regions"]["CDR3"]["sequence"].startswith("ASRP")


def test_tcr_requested_with_another_scheme_falls_back_to_imgt_and_says_so():
    d = _dom(TCR_A, "kabat")
    assert d["scheme"] == "imgt"


# ---- SMILES -> 3D
def test_embed3d_gives_conformers_with_the_smiles_atom_order():
    from rdkit import Chem
    from vizu_numbering.embed import embed3d

    smi = "CC(=O)Nc1ccc(O)cc1"  # paracetamol
    r = embed3d(smi, 5)
    assert r["forcefield"] == "MMFF94" and 1 <= len(r["conformers"]) <= 5
    energies = [c["energy"] for c in r["conformers"]]
    assert energies == sorted(energies) and r["conformers"][0]["rel_energy"] == 0
    ref = Chem.MolFromSmiles(smi)
    for c in r["conformers"]:
        m = Chem.MolFromMolBlock(c["molblock"])
        assert m.GetNumAtoms() == ref.GetNumAtoms()
        assert [a.GetSymbol() for a in m.GetAtoms()] == [a.GetSymbol() for a in ref.GetAtoms()]
        assert m.GetConformer().Is3D()
        # real geometry: the aromatic C-C bond is about 1.4 A, not 0
        pos = m.GetConformer().GetPositions()
        d = ((pos[3] - pos[4]) ** 2).sum() ** 0.5  # C3 (amide N) ... check any bonded pair length is chemical
        b = m.GetBondWithIdx(0)
        i, j = b.GetBeginAtomIdx(), b.GetEndAtomIdx()
        assert 1.3 < ((pos[i] - pos[j]) ** 2).sum() ** 0.5 < 1.7


def test_embed3d_is_deterministic_and_keeps_specified_stereo():
    from rdkit import Chem
    from vizu_numbering.embed import embed3d

    smi = "C[C@H](N)C(=O)O"  # L-alanine
    a, b = embed3d(smi, 3), embed3d(smi, 3)
    assert a["conformers"][0]["molblock"] == b["conformers"][0]["molblock"]
    m = Chem.MolFromMolBlock(a["conformers"][0]["molblock"])
    Chem.AssignStereochemistryFrom3D(m)
    assert Chem.MolToSmiles(m) == Chem.MolToSmiles(Chem.MolFromSmiles(smi))
    assert a["notes"] == []


def test_embed3d_warns_about_unspecified_stereo_and_rejects_bad_input():
    import pytest
    from vizu_numbering.embed import EmbedError, embed3d

    assert any("stereocentre" in n for n in embed3d("CC(N)C(=O)O", 2)["notes"])
    for bad in ("", "not a smiles", "CC.O", "C" * 300):
        with pytest.raises(EmbedError):
            embed3d(bad, 2)
    with pytest.raises(EmbedError):
        embed3d("CCO", 99)
