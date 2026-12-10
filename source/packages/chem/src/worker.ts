/// <reference lib="webworker" />
// RDKit runs here, off the UI thread, so a 5k-ligand SMARTS scan never drops viewer frames.
import initRDKitModule from '@rdkit/rdkit';
import wasmUrl from '@rdkit/rdkit/RDKit_minimal.wasm?url';
import { analyzeMolecule, type AnalyzeRequest } from './analyze';
import { depict, layout2d, matchSmarts, perceive, type RDKit } from './core';
import type { DepictOptions, MolInput } from './types';

export type ChemRequest =
  | { id: number; method: 'init' }
  | ({ id: number; method: 'analyze' } & AnalyzeRequest)
  | { id: number; method: 'perceive'; input: MolInput }
  | { id: number; method: 'matchSmarts'; input: MolInput; smarts: string }
  | { id: number; method: 'depict'; input: MolInput; opts?: DepictOptions }
  | { id: number; method: 'layout2d'; input: MolInput };

/** `fatal`: the WASM module trapped and is unusable. RDKit cannot be re-initialised in the same
 *  JS realm ("Cannot register public name twice"), so the client must replace the whole Worker. */
export type ChemResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string; fatal?: boolean };

let rdkit: Promise<RDKit> | undefined;
const load = () => (rdkit ??= initRDKitModule({ locateFile: () => wasmUrl }));

self.onmessage = async (e: MessageEvent<ChemRequest>) => {
  const req = e.data;
  try {
    const R = await load();
    let result: unknown;
    switch (req.method) {
      case 'init': result = { version: R.version() }; break;
      case 'analyze': result = analyzeMolecule(R, req); break;
      case 'perceive': result = perceive(R, req.input); break;
      case 'matchSmarts': result = matchSmarts(R, req.input, req.smarts); break;
      case 'depict': result = depict(R, req.input, req.opts); break;
      case 'layout2d': result = layout2d(R, req.input); break;
    }
    self.postMessage({ id: req.id, ok: true, result } satisfies ChemResponse);
  } catch (err) {
    const fatal = err instanceof Error && (err.name === 'RuntimeError' || /abort|out of memory/i.test(err.message));
    self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err), ...(fatal ? { fatal } : {}) } satisfies ChemResponse);
  }
};
