import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dump, expression, readManifest, writeDump, writeJson } from './css-cascade-dump.mjs';

const key = value => JSON.stringify(value);
// Capture timestamps and presentation metadata are not evidence of equality.
function stateKey(state) {
  const rootInline = state.inline.find(row => row.element === 'documentElement');
  const rootStylePresent = Object.hasOwn(rootInline, 'hasAttribute') ? rootInline.hasAttribute :
    (Object.hasOwn(state.rootAttributes, 'style') ? true : null);
  return key([state.stateId, Object.entries(state.rootAttributes).sort(), rootStylePresent,
    state.inline.map(({ element, text, hasAttribute }) =>
      [element, text, element === 'documentElement' ? rootStylePresent : hasAttribute ?? (text !== '' ? true : null)]).sort()]);
}

function lifecycleKey({ lifecycle }) {
  return key(lifecycle.map(({ source, lifecycleId, status, insertionOrder, removalOrder, text, sha256, media, disabled }) =>
    [source, lifecycleId, status, insertionOrder ?? null,
      status === 'removed' ? [removalOrder, text, sha256, media, disabled] : null]).sort());
}

export function compare(before, after, { symbolicOnly = false } = {}) {
  const missing = [...new Set([...before.capture.issues, ...after.capture.issues])];
  const proof = { scope: before.mode, equivalent: false, liveEquivalent: false, symbolicOnly,
    assumptions: [
      'same author stylesheet occurrence, document scope, media, disabled state and order',
      'only top-level normal unlayered allowlisted physical longhands with supported constant syntax',
      'all branches of an ordinary valid selector list covered individually at equal priority by later retained declarations',
      'no inspection of CSSOM identities, unrecorded observer history, user-agent quirk modes, or unrecorded runtime state',
    ], deleted: [], unresolved: missing, differences: [] };
  const differs = message => proof.differences.push(message);
  if (before.mode !== after.mode) differs('manifest modes differ');
  if (key(before.sheets) !== key(after.sheets)) differs('stylesheet identity, order, media, disabled or insertion metadata changed');
  if (!missing.length) {
    if (stateKey(before.capture.state) !== stateKey(after.capture.state)) differs('captured inline/theme state changed');
    if (lifecycleKey(before.capture.state) !== lifecycleKey(after.capture.state)) differs('captured stylesheet lifecycle or removal-time content changed');
  }
  if (missing.length && (!symbolicOnly || before.mode === 'live')) differs('complete live input required; cannot approve live equivalence');
  if (proof.differences.length) return proof;

  // Backwards alignment prefers the later occurrence when identical declarations
  // repeat. No added values, reorderings, or altered opaque input are accepted.
  // For the proven selector grammar only, a valid group behaves as copies of
  // the same declaration at the same position; highest matching specificity
  // wins. This also handles minifier merging / dropping a single group arm.
  const atoms = model => model.events.flatMap((event, order) => !event.safe ? [{ order, event }] :
    event.group.branches.map(branch => ({ order, branch, event: { ...event, group: { key: branch.key, branches: [branch] } } })));
  const prior = atoms(before);
  const target = atoms(after);
  const beforeKeys = prior.map(atom => key(atom.event));
  const retained = new Set();
  let cursor = beforeKeys.length - 1;
  for (let i = target.length - 1; i >= 0; i--) {
    const expected = key(target[i].event);
    while (cursor >= 0 && beforeKeys[cursor] !== expected) cursor--;
    if (cursor < 0) {
      differs({ reason: 'target is not an ordered subsequence of baseline', after: after.provenance[target[i].order] });
      return proof;
    }
    retained.add(cursor--);
  }

  const latest = new Map();
  const deleted = new Map();
  const surviving = new Map();
  const guardKey = (event, branch) => key([event.sheet, event.context, event.important, event.prop, branch.key, branch.specificity]);
  for (let i = prior.length - 1; i >= 0; i--) {
    const { order, branch, event } = prior[i];
    if (retained.has(i)) {
      if (branch) {
        const guard = guardKey(event, branch);
        if (!latest.has(guard)) latest.set(guard, order);
      }
      surviving.set(order, (surviving.get(order) ?? 0) + 1);
      continue;
    }
    const cover = branch && latest.get(guardKey(event, branch));
    if (cover === undefined || cover <= order) {
      differs({ reason: branch ? 'no later retained cover for selector branch' : 'deletion outside proof grammar',
        branch: branch?.key, declaration: before.provenance[order] });
      continue;
    }
    if (!deleted.has(order)) deleted.set(order, []);
    deleted.get(order).unshift({ branch: branch.key, declaration: before.provenance[cover] });
  }
  proof.deleted = [...deleted.entries()].reverse().map(([order, covers]) => ({
    declaration: before.provenance[order], covers, wholeDeclaration: !surviving.has(order),
  }));
  proof.equivalent = proof.differences.length === 0;
  proof.liveEquivalent = proof.equivalent && before.mode === 'live' && !missing.length;
  if (proof.equivalent) proof.reduced = expression(after, new Set(), proof.liveEquivalent);
  return proof;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [baseline, target, out, flag, ...rest] = process.argv.slice(2);
    if (!baseline || !target || !out || rest.length || (flag && flag !== '--symbolic-only')) {
      throw new Error('usage: node scripts/css-cascade-verify.mjs before.json after.json output-dir [--symbolic-only]');
    }
    const evidenceDir = resolve(out);
    // Reserve a fresh directory before reading inputs; never touch old evidence.
    mkdirSync(evidenceDir, { mode: 0o700 });
    const before = dump(readManifest(baseline));
    const after = dump(readManifest(target));
    const result = compare(before, after, { symbolicOnly: flag === '--symbolic-only' });
    const { reduced, ...proof } = result;
    writeDump(resolve(evidenceDir, 'before'), before);
    writeDump(resolve(evidenceDir, 'after'), after);
    writeJson(resolve(evidenceDir, 'proof.json'), proof);
    if (reduced) writeJson(resolve(evidenceDir, 'reduced-effective.json'), { scope: result.scope, sheets: before.sheets, capture: before.capture, ...reduced });
    const summary = { scope: proof.scope, equivalent: proof.equivalent, liveEquivalent: proof.liveEquivalent,
      provenDeletions: proof.deleted.length, unresolved: proof.unresolved, differences: proof.differences.length };
    writeJson(resolve(evidenceDir, 'comparison.json'), summary);
    console.log(JSON.stringify(summary));
    if (!proof.equivalent) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
