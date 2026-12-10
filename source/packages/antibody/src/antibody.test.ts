import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CDRS, NumberingClient, NumberingError, SCHEMES, cdrLabel, domainName, isTcr, looksLikeVDomain, regionResidues, regionSequence,
  type NumberResponse,
} from './index';

const fixture = (scheme: string): NumberResponse => JSON.parse(fs.readFileSync(path.resolve(__dirname, `__fixtures__/1n8z-${scheme}.json`), 'utf8'));

const TRAS_VH = 'EVQLVESGGGLVQPGGSLRLSCAASGFNIKDTYIHWVRQAPGKGLEWVARIYPTNGYTRYADSVKGRFTISADTSKNTAYLQMNSLRAEDTAVYYCSRWGGDGFYAMDYWGQGTLVTVSSASTKGPSVFPLAPSSKSTSGGTAALGCLVKDYFPEPVTVSWNSGALTSGVHTFPAVLQSSGLYSLSSVVTVPSSSLGTQTYICNVNHKPSNTKVDKKVEP';
const TRAS_VL = 'DIQMTQSPSSLSASVGDRVTITCRASQDVNTAVAWYQQKPGKAPKLLIYSASFLYSGVPSRFSGSRSGTDFTLTISSLQPEDFATYYCQQHYTTPPTFGQGTKVEIKRTVAAPSVFIFPPSDEQLKSGTASVVCLLNNFYPREAKVQWKVDNALQSGNSQESVTEQDSKDSTYSLSSTLTLSKADYEKHKVYACEVTHQGLSSPVTKSFNRGEC';
const UBIQUITIN = 'MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG';

const respond = (status: number, body: unknown) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

describe('recorded responses from the real numbering service (trastuzumab Fab, PDB 1N8Z)', () => {
  it('IMGT CDRs are the published ones, as read through the client helpers', () => {
    const r = fixture('imgt');
    const [h, l, ub] = r.results;
    expect(h!.domains).toHaveLength(1);
    const hd = h!.domains[0]!;
    expect(CDRS.map((c) => regionSequence(hd, c))).toEqual(['GFNIKDTY', 'IYPTNGYT', 'SRWGGDGFYAMDY']);
    expect(CDRS.map((c) => regionSequence(l!.domains[0]!, c))).toEqual(['QDVNTA', 'SAS', 'QQHYTTPPT']);
    expect(ub!.domains).toEqual([]); // a non-antibody comes back with no domains
    expect(r.engine.name).toBe('ANARCI');
  });

  it('Kabat and Chothia give different boundaries on the same chain', () => {
    expect(CDRS.map((c) => regionSequence(fixture('kabat').results[0]!.domains[0]!, c))).toEqual(['DTYIH', 'RIYPTNGYTRYADSVKG', 'WGGDGFYAMDY']);
    expect(regionSequence(fixture('chothia').results[0]!.domains[0]!, 'CDR1')).toBe('GFNIKDT');
  });

  it('residue records map back to the submitted sequence', () => {
    const hd = fixture('imgt').results[0]!.domains[0]!;
    for (const r of hd.residues) expect(TRAS_VH[r.i]).toBe(r.a);
    expect(regionResidues(hd, 'CDR3').map((r) => r.a).join('')).toBe('SRWGGDGFYAMDY');
    // the conserved IMGT positions are where they should be
    const at = (p: string) => hd.residues.find((r) => r.p === p)?.a;
    expect([at('23'), at('41'), at('104')]).toEqual(['C', 'W', 'C']);
    // this CDR3 has 13 residues, which exactly fills IMGT positions 105-117, so there are no insertion codes here
    expect(regionResidues(hd, 'CDR3').every((r) => /^\d+$/.test(r.p) && +r.p >= 105 && +r.p <= 117)).toBe(true);
  });

  it('names and labels domains', () => {
    const r = fixture('imgt');
    expect(domainName(r.results[0]!.domains[0]!)).toBe('VH');
    expect(domainName(r.results[1]!.domains[0]!)).toBe('VL (kappa)');
    expect(cdrLabel({ chain_type: 'H' }, 'CDR3')).toBe('CDR-H3');
    expect(cdrLabel({ chain_type: 'K' }, 'CDR1')).toBe('CDR-L1');
    expect(cdrLabel({ chain_type: 'L' }, 'CDR2')).toBe('CDR-L2');
  });
});

describe('looksLikeVDomain (decides whether to ask the service)', () => {
  it('accepts heavy and light variable domains, even with the constant region attached', () => {
    expect(looksLikeVDomain(TRAS_VH)).toBe(true);
    expect(looksLikeVDomain(TRAS_VL)).toBe(true);
    expect(looksLikeVDomain(TRAS_VH.slice(0, 120))).toBe(true);
  });
  it('rejects short peptides, ubiquitin and a generic protein', () => {
    expect(looksLikeVDomain('EVQLVESGGG')).toBe(false);
    expect(looksLikeVDomain(UBIQUITIN)).toBe(false);
    expect(looksLikeVDomain('MKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQAPILSRVGDGTQDNLSGAEKAVQVKVKALPDAQFEVVHSLAKWKRQTLGQHDFSAGEGLYTHMKALRPDEDRLSPLHSVYVDQWDWERVMGDGERQFSTLKSTVEAIWAGIKATEAAVSEEFGLAPFLPDQIHFVHSQELLSRYPDLDAKGRERAIAKDLGAVFLVGIGGKLSDGHRHDVRAPDYDDWSTPSELGHAGLNGDILVWNPVLEDAFELSSMGIRVDADTLKHQLALTGDEDRLELEWHQALLRGEMPQTIGGGIGQSRLTMLLLQLPHIGQVQAGVWPAAVRESVAGLL')).toBe(false);
  });
});

describe('NumberingClient', () => {
  const body = fixture('imgt');
  const items = [{ id: 'B', sequence: TRAS_VH }];

  it('posts sequences and the scheme, and returns the parsed response', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const c = new NumberingClient('http://svc:8765/', { fetchImpl: (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(JSON.stringify(body)); }) as unknown as typeof fetch });
    const r = await c.number(items, 'kabat');
    expect(seen!.url).toBe('http://svc:8765/v1/number'); // trailing slash normalised
    expect(JSON.parse(seen!.init.body as string)).toEqual({ sequences: items, scheme: 'kabat' });
    expect(r.results).toHaveLength(3);
  });

  it.each([
    ['unreachable', () => { throw new TypeError('Failed to fetch'); }, /could not be reached/],
    ['timeout', () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }, /did not answer/],
  ])('maps a %s network failure to a clear error', async (kind, thrower, msg) => {
    const c = new NumberingClient('http://svc', { fetchImpl: (async () => thrower()) as unknown as typeof fetch });
    await expect(c.number(items)).rejects.toMatchObject({ name: 'NumberingError', kind, message: expect.stringMatching(msg) });
  });

  it('maps HTTP errors: 422 carries the service message, 500 is a server failure, garbage is a bad response', async () => {
    await expect(new NumberingClient('http://s', { fetchImpl: respond(422, { detail: "unknown scheme 'aho'" }) as never }).number(items)).rejects.toMatchObject({ kind: 'bad-request', message: "unknown scheme 'aho'" });
    await expect(new NumberingClient('http://s', { fetchImpl: respond(500, 'boom') as never }).number(items)).rejects.toMatchObject({ kind: 'server', message: expect.stringContaining('500') });
    await expect(new NumberingClient('http://s', { fetchImpl: respond(200, 'not json') as never }).number(items)).rejects.toMatchObject({ kind: 'bad-response' });
    await expect(new NumberingClient('http://s', { fetchImpl: respond(200, { nope: 1 }) as never }).number(items)).rejects.toBeInstanceOf(NumberingError);
  });

  it('times out instead of hanging forever', async () => {
    const hang = ((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => { const e = new Error('x'); e.name = 'AbortError'; rej(e); }))) as unknown as typeof fetch;
    await expect(new NumberingClient('http://s', { timeoutMs: 30, fetchImpl: hang }).number(items)).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('V-domain pre-filter and naming for T-cell receptors and nanobodies', () => {
  const TRA = 'KEVEQNSGPLSVPEGAIASLNCTYSDRGSQSFFWYRQYSGKSPELIMSIYSNGDKEDGRFTAQLNKASQYVSLLIRDSQPSDSATYLCAVTTDSWGKLQFGAGTQVVVTPDIQNPDPAVYQLRDSKSSDKSVCLFTDFDSQTNVSQSKDSDVYITDKTVLDMRSMDFKSNSAVAWSNKSDFACANAFNNSIIPEDTFFPSPESS';
  const TRB = 'NAGVTQTPKFQVLKTGQSMTLQCAQDMNHEYMSWYRQDPGMGLRLIHYSVGAGITDQGEVPNGYNVSRSTTEDFPLRLLSAAPSQTSVYFCASRPGLAGGRPEQYFGPGTRLTVTEDLKNVFPPEVAVFEPSEAEISHTQKATLVCLATGFYPDHVELSWWVNGKEVHSGVSTDPQPLKEQPALNDSRYALSSRLRVSATFWQNPRNHFRCQVQFYGLSENDEWTQDRAKPVTQIVSAEAWGRAD';
  const VHH = 'DVQLQASGGGSVQAGGSLRLSCAASGYTIGPYCMGWFRQAPGKEREGVAAINMGGGITYYADSVKGRFTISQDNAKNTVYLLMNSLEPEDTAIYYCAADSTIYASYYECGHGLSTGGYGYDSWGQGTQVTVSS';
  it('sends TCR alpha, TCR beta and a nanobody to the service', () => {
    expect(looksLikeVDomain(TRA)).toBe(true);
    expect(looksLikeVDomain(TRB)).toBe(true); // Cys-Trp spacing is 10 here, shorter than in antibodies
    expect(looksLikeVDomain(VHH)).toBe(true);
  });
  it('does not send a non-V-domain protein (ubiquitin, GFP)', () => {
    expect(looksLikeVDomain('MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG')).toBe(false);
    expect(looksLikeVDomain('MGKGEELFTGVVPILVELDGDVNGHKFSVSGEGEGDATYGKLTLKFICTTGKLPVPWPTLVTTFXVQCFSRYPDHMKRHDFFKSAMPEGYVQERTISFKDDGNYKTRAEVKFEGDTLVNRIELKGIDFKEDGNILGHKLEYNYNSHNVYITADKQKNGIKANFKIRHNIEDGSVQLADHYQQNTPIGDGPVLLPDNHYLSTQSALSKDPNEKRDHMVLLEFVTAAGITHGMDELYK')).toBe(false);
  });
  it('names the domains and CDRs', () => {
    expect(SCHEMES).toContain('martin');
    expect(SCHEMES).toContain('aho');
    expect(domainName({ chain_type: 'A' })).toBe('TCR Vα');
    expect(cdrLabel({ chain_type: 'B' }, 'CDR3')).toBe('CDR-β3');
    expect(cdrLabel({ chain_type: 'K' }, 'CDR1')).toBe('CDR-L1');
    expect(cdrLabel({ chain_type: 'H' }, 'CDR3')).toBe('CDR-H3');
    expect(isTcr('G')).toBe(true);
    expect(isTcr('H')).toBe(false);
  });
});
