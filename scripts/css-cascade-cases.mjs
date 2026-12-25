import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dump, dynamicSources, expression, readManifest, sha256, writeJson } from './css-cascade-dump.mjs';
import { compare } from './css-cascade-verify.mjs';

const sheet = (text, order = 0, extra = {}) => ({ id: `sheet-${order}`, order, source: `input-${order}.css`,
  kind: 'static', media: '', disabled: false, text, sha256: sha256(text), ...extra });
const build = (text, extra) => ({ version: 1, mode: 'build', styles: [sheet(text, 0, extra)] });
const verify = (a, b) => compare(dump(build(a)), dump(build(b)), { symbolicOnly: true });
const resource = child => `.panel-dock .resource-panel ${child}`;
const sidebar = '.sidebar-shell > .sidebar, .sidebar-shell > .left-console';
const panels = '.file-shell > .file-panel, .resource-shell > .resource-panel';
const joinedPanels = `${sidebar}, ${panels}`;
const rule = (selector, property, value) => `${selector} { ${property}: ${value}; }`;
const candidates = [
  ['.brand-mark', 'width', '26px', '24px'],
  ['.brand-mark', 'height', '26px', '24px'],
  [sidebar, 'width', '100%', '100%', joinedPanels],
  [panels, 'width', '100%', '100%', joinedPanels],
  [panels, 'height', '100%', '100%', joinedPanels],
  [resource('.resource-card-title strong'), 'font-size', '12px', '13px'],
  [resource('.resource-live-heading'), 'font-size', '11px', '12px'],
  [resource('.resource-metric > span'), 'font-size', '10px', '10px'],
  [resource('.resource-metric > strong'), 'font-size', '18px', '18px', null, '16px'],
  [resource('.resource-metric > small'), 'font-size', '10px', '10px'],
  [resource('.resource-network strong'), 'font-size', '15px', '16px'],
  [resource('.resource-process-heading'), 'font-size', '11px', '12px'],
  [resource('.resource-process-columns'), 'font-size', '9px', '10px'],
  [resource('.resource-process-row'), 'min-height', '34px', '36px'],
  [resource('.resource-process-row'), 'font-size', '10px', '11px'],
  [resource('.resource-process-command strong'), 'font-size', '11px', '12px'],
  [resource('.resource-process-command small'), 'font-size', '9px', '11px', null, '10px'],
];
const a = '.a{width:1px}';
const b = '.a{width:2px}';
const negatives = [
  ['overlap is not identical coverage', a, '.a.b{width:2px}'],
  ['one group branch is uncovered', '.a,.b{width:1px}', b],
  ['invalid fallback', a, '.a{width:2bogus}'],
  ['invalid original not guessed away', '.a{width:1bogus}', b],
  ['relative unit outside validated grammar', a, '.a{width:1dvw}'],
  ['shorthand font reset is not a longhand', '.a{font:12px sans-serif}', '.a{font-size:13px}'],
  ['shorthand font does not prove coverage', '.a{font-size:13px}', '.a{font:12px sans-serif}'],
  ['all reset is not a longhand', '.a{all:unset}', b],
  ['important original', '.a{width:1px!important}', b],
  ['important cover outside grammar', a, '.a{width:2px!important}'],
  ['conditional cover', a, `@media print{${b}}`],
  ['conditional deletion outside grammar', `@supports(display:grid){${a}${b}}`, '', `@supports(display:grid){${b}}`],
  ['layer priority', a, `@layer x{${b}}`],
  ['scope priority', a, `@scope (.x){${b}}`],
  ['variable fallback', a, '.a{width:var(--w,2px)}'],
  ['inheritance fallback', a, '.a{width:inherit}'],
  ['unknown declaration', '.a{future-width:2px}', b],
  ['unknown at-rule statement', '@future test;', b],
  ['keyframes unaffected', '@keyframes x{from{width:1px}}', '@keyframes x{to{width:2px}}'],
  ['logical write outside grammar', a, '.a{inline-size:2px}'],
  ['third-party specific selector is not dominance', a, '.third-party .a{width:2px}'],
  ['unsupported grouped branch', a, '.a,:future-unknown{width:2px}'],
  ['empty grouped branch', a, '.a,,.b{width:2px}'],
  ['unsupported punctuation', a, '.a,@invalid{width:2px}'],
  ['trailing comma', a, '.a,{width:2px}'],
  ['non-CSS whitespace in selector', a, '\u00a0.a{width:2px}'],
  ['property hack', a, '.a{*width:2px}'],
  ['value hack', a, '.a{width:2px\\9}'],
  ['namespace scope is not inferred', a, '@namespace url(example);.a{width:2px}'],
];

let positiveCount = 0;
let negativeCount = 0;
let contractCount = 0;
function guard(name, condition) { assert.ok(condition, name); negativeCount++; }
function contract(name, condition) { assert.ok(condition, name); contractCount++; }
for (const [selector, property, old, next, coverSelector, intermediate] of candidates) {
  const tail = (intermediate ? rule(selector, property, intermediate) : '') + rule(coverSelector ?? selector, property, next);
  const result = verify(rule(selector, property, old) + tail, tail);
  assert.equal(result.equivalent, true, `${selector} ${property}`);
  assert.equal(result.liveEquivalent, false);
  assert.equal(result.deleted.length, 1);
  assert.equal(result.deleted[0].declaration.original, `${property}: ${old};`);
  assert.equal(result.deleted[0].covers.length, selector.split(',').length);
  assert.ok(result.deleted[0].covers.every(c => c.declaration.value === next));
  positiveCount++;
}
for (const [name, remove, tail, target = tail] of negatives) guard(name, !verify(remove + tail, target).equivalent);
guard('earlier cover cannot prove later deletion', !verify(b + a, b).equivalent);
guard('reordering different values', !verify(a + b, b + a).equivalent);
guard('unknown value change', !verify('.a{color:red}', '.a{color:blue}').equivalent);
guard('raw custom property tokens must stay intact', !verify('.a{--x:1  ;}', '.a{--x:1;}').equivalent);
guard('unknown reset must stay ordered', !verify(a + '.b{all:unset}', '.b{all:unset}' + a).equivalent);
guard('missing live capture by default', !compare(dump(build(a + b)), dump(build(b))).equivalent);
guard('different stylesheet media', !compare(dump(build(a + b)), dump(build(b, { media: 'print' })), { symbolicOnly: true }).equivalent);
guard('cross-sheet cover not inferred', !compare(
  dump({ ...build(a), styles: [sheet(a), sheet(b, 1)] }),
  dump({ ...build(a), styles: [sheet(''), sheet(b, 1)] }), { symbolicOnly: true }).equivalent);
assert.throws(() => dump({ ...build(a), styles: [sheet(a, 1), sheet(b)] }), /invalid order/);
negativeCount++;
assert.throws(() => dump(build(a, { sha256: sha256(b) })), /stylesheet hash/);
negativeCount++;

// Schema tests only; these fixtures never stand in for observed LucasTerm page input.
function live(text, dynamic = '.third{width:4px}') {
  const manifest = build(text);
  const source = dynamicSources[0];
  const inline = 'color-scheme:dark;--terminal:#101010';
  return { ...manifest, mode: 'live', styles: [...manifest.styles,
    sheet(dynamic, 1, { kind: 'dynamic', source, lifecycleId: 'fixture-0', insertionOrder: 2 })], capture: {
    stateId: 'synthetic fixture', documentStyleOrderRecorded: true, inlineStylesRecorded: true,
    dynamicLifecycleRecorded: true, rootAttributes: { 'data-theme': 'dark' },
    inline: [{ element: 'documentElement', text: inline, sha256: sha256(inline) }],
    lifecycle: dynamicSources.map((source, i) => ({ source, lifecycleId: `fixture-${i}`,
      status: i === 0 ? 'present' : 'never-mounted', ...(i === 0 && { insertionOrder: 2 }) })),
  } };
}
const base = live(a + b);
const target = live(b);
contract('schema-complete synthetic live document', compare(dump(base), dump(target)).liveEquivalent);
const changedTheme = { ...target, capture: { ...target.capture, rootAttributes: { 'data-theme': 'daylight' } } };
guard('changed inline theme', !compare(dump(base), dump(changedTheme)).equivalent);
guard('changed runtime style expected opaque', !compare(dump(base), dump(live(b, '.third {width:4px}'))).equivalent);
const missing = { ...target, capture: { ...target.capture, lifecycle: target.capture.lifecycle.slice(0, -1) } };
guard('missing dynamic lifecycle even in symbolic flag', !compare(dump(base), dump(missing), { symbolicOnly: true }).equivalent);
const reordered = { ...target, styles: target.styles.toReversed().map((s, order) => ({ ...s, order })) };
guard('wrong document style order', !compare(dump(base), dump(reordered)).equivalent);
contract('safe spelling, offset and minification metadata ignored', verify('.x > .y { width : 1px; }', '.x>.y{width:1px}').equivalent);
const prunedArm = verify('.a,.b{width:1px}' + b, '.b{width:1px}' + b);
contract('minifier group arm can disappear only with a later retained cover', prunedArm.equivalent &&
  prunedArm.deleted.length === 1 && !prunedArm.deleted[0].wholeDeclaration && prunedArm.deleted[0].covers[0].branch === '.a');
guard('group arm must not disappear without a cover', !verify('.a,.b{width:1px}', '.b{width:1px}').equivalent);
const input = dump(build('.a{width:2px}.third{width:3px}.b{all:unset}.a{font-size:var(--f, 12px)}'));
const symbolic = expression(input);
contract('third-party selector and all reset still appear as ordered terms', symbolic.byProperty.width.length === 2 && symbolic.wildcard.length === 1 &&
  symbolic.ordered[symbolic.byProperty.width[1]].group.branches[0].key === '.third');
contract('variable and inheritance dependency preserved', input.events[3].dependencies.variables[0] === '--f' &&
  input.events[3].dependencies.inheritance === 'possible');
const simpleLive = live('.a{width:1px}');
simpleLive.styles[1] = sheet('', 1, { kind: 'dynamic', source: dynamicSources[0], lifecycleId: 'fixture-0', insertionOrder: 2 });
contract('single safe value is marked only with explicit origin/inline caveat',
  expression(dump(simpleLive), new Set(), true).views[0].effectiveValue === '1px');
const repairChecks = [];
function checked(name, evidence = {}) { repairChecks.push({ name, ...evidence }); }
function closed(text, raw = '.third{width:4px}') {
  const manifest = live(text, raw);
  const { text: original, sha256: hash, media, disabled } = manifest.styles.pop();
  Object.assign(manifest.capture.lifecycle[0], { status: 'removed', removalOrder: 7, text: original, sha256: hash, media, disabled });
  return manifest;
}

for (const raw of ['.third{width:4px}', '']) {
  const result = compare(dump(closed(a + b, raw)), dump(closed(b, raw)));
  assert.equal(result.liveEquivalent, true);
  checked(raw ? 'matching removed CSS is accepted' : 'observed empty removed CSS is accepted');
}
const reopened = closed(a + b);
reopened.capture.lifecycle.push({ source: dynamicSources[0], lifecycleId: 'remount', status: 'present', insertionOrder: 11 });
reopened.styles.push(sheet('.third{width:4px}', 1, { kind: 'dynamic', source: dynamicSources[0], lifecycleId: 'remount', insertionOrder: 11 }));
const reorderedHistory = structuredClone(reopened);
reorderedHistory.capture.lifecycle.reverse();
assert.equal(compare(dump(reopened), dump(reorderedHistory)).liveEquivalent, true);
checked('gapped event sequence and remount are valid; row array order is not an event sequence');

const closedModel = dump(closed(b));
for (const [name, mutate] of [
  ['different removed CSS with correct new hash', ({ capture }) => {
    const row = capture.lifecycle[0]; row.text = '.third {width:4px}'; row.sha256 = sha256(row.text);
  }],
  ['different removal-time media', ({ capture }) => { capture.lifecycle[0].media = 'print'; }],
  ['different removal-time disabled flag', ({ capture }) => { capture.lifecycle[0].disabled = true; }],
  ['different removal event sequence', ({ capture }) => { capture.lifecycle[0].removalOrder++; }],
]) {
  const changed = closed(b);
  mutate(changed);
  const result = compare(closedModel, dump(changed));
  assert.deepEqual(result.unresolved, [], name);
  assert.equal(result.equivalent, false, name);
  assert.deepEqual(result.differences, ['captured stylesheet lifecycle or removal-time content changed'], name);
  checked(name, { differences: result.differences });
}

for (const [name, make, mutate, problem] of [
  ['removed CSS text missing', closed, rows => { delete rows[0].text; }, /removal-time text/],
  ['removed CSS hash missing', closed, rows => { delete rows[0].sha256; }, /removal-time text/],
  ['removed CSS hash incorrect', closed, rows => { rows[0].sha256 = sha256(''); }, /removal-time text/],
  ['removed media missing', closed, rows => { delete rows[0].media; }, /removal-time text/],
  ['removed disabled flag not boolean', closed, rows => { rows[0].disabled = 'false'; }, /removal-time text/],
  ['present row includes removal event', live, rows => { rows[0].removalOrder = 7; }, /unexpected fields for present/],
  ['present row includes removal text', live, rows => { rows[0].text = ''; }, /unexpected fields for present/],
  ['never-mounted row includes null removal event', live, rows => { rows[1].removalOrder = null; }, /unexpected fields for never-mounted/],
  ['never-mounted row includes null insertion event', live, rows => { rows[1].insertionOrder = null; }, /unexpected fields for never-mounted/],
  ['never-mounted row includes history', live, rows => { rows[1].text = ''; }, /unexpected fields for never-mounted/],
  ['never-mounted source includes another mounted lifecycle', closed, rows => {
    rows.push({ ...rows[1], source: rows[0].source, lifecycleId: 'extra' });
  }, /never-mounted source has mounted history/],
  ['removal precedes insertion', closed, rows => { rows[0].removalOrder = 1; }, /inconsistent removal/],
  ['removal equals insertion', closed, rows => { rows[0].removalOrder = 2; }, /duplicated removalOrder/],
  ['removal sequence missing', closed, rows => { delete rows[0].removalOrder; }, /invalid or duplicated removalOrder/],
  ['removal sequence is not a safe integer', closed, rows => { rows[0].removalOrder = Number.MAX_SAFE_INTEGER + 1; }, /invalid or duplicated removalOrder/],
  ['insertion sequence is negative', closed, rows => { rows[0].insertionOrder = -1; }, /invalid or duplicated insertionOrder/],
  ['reuse insertion sequence', closed, rows => { rows[1] = { ...rows[0], ...rows[1], status: 'removed', removalOrder: 9 }; }, /duplicated insertionOrder/],
  ['reuse removal sequence', closed, rows => { rows[1] = { ...rows[0], ...rows[1], status: 'removed', insertionOrder: 3 }; }, /duplicated removalOrder/],
  ['removal sequence reused by another insertion', closed, rows => {
    rows[1] = { ...rows[0], ...rows[1], status: 'removed', insertionOrder: 7, removalOrder: 9 };
  }, /duplicated insertionOrder/],
  ['duplicate lifecycle identifier', closed, rows => { rows[1].lifecycleId = rows[0].lifecycleId; }, /duplicated lifecycle entry/],
  ['current style has no lifecycle record', live, rows => { rows[0].lifecycleId = 'orphan'; }, /unreconciled dynamic sheets/],
  ['present source disagrees with current sheet', live, rows => { rows[0].source = 'Other'; }, /lifecycle mismatch/],
  ['present insertion differs from current sheet', live, rows => { rows[0].insertionOrder++; }, /lifecycle mismatch/],
  ['removed lifecycle still has a current sheet', live, rows => { Object.assign(rows[0], closed(b).capture.lifecycle[0]); }, /inconsistent removal/],
  ['never-mounted lifecycle still has a current sheet', live, rows => {
    rows[0].status = 'never-mounted'; delete rows[0].insertionOrder;
  }, /current style for never-mounted lifecycle/],
  ['multiple current sheets share one lifecycle', live, (_rows, manifest) => {
    manifest.styles.push({ ...manifest.styles[1], order: 2, id: 'duplicate-instance' });
  }, /unreconciled dynamic sheets/],
]) {
  const capture = make(b);
  mutate(capture.capture.lifecycle, capture);
  const model = dump(capture);
  // Two identical contradictions are still rejected, even with --symbolic-only.
  const result = compare(model, model, { symbolicOnly: true });
  assert.equal(result.equivalent, false, name);
  assert.match(result.unresolved.join('\n'), problem, name);
  checked(name, { unresolved: result.unresolved });
}
const currentContradiction = live(b);
currentContradiction.styles[1].removalOrder = null;
assert.throws(() => dump(currentContradiction), /contradictory dynamic lifecycle/);
checked('current dynamic sheet includes removal event');

const testDir = mkdtempSync(join(process.env.CSS_CASCADE_TEST_TMPDIR || tmpdir(), 'css-cascade-cases-'));
try {
  const baselinePath = join(testDir, 'baseline.json');
  const targetPath = join(testDir, 'target.json');
  const wrongPath = join(testDir, 'wrong.json');
  const cssPath = join(testDir, 'relative.css');
  const fileManifest = file => {
    const manifest = closed(b);
    delete manifest.styles[0].text;
    manifest.styles[0].file = file;
    return manifest;
  };
  writeFileSync(cssPath, b);
  writeJson(baselinePath, closed(a + b));
  writeJson(targetPath, fileManifest('relative.css'));
  for (const [name, file] of [['absolute', cssPath], ['empty', ''], ['whitespace-only', '  '], ['drive-qualified', 'C:relative.css']]) {
    writeJson(wrongPath, fileManifest(file));
    assert.throws(() => readManifest(wrongPath), /nonempty relative path/, name);
    checked(`${name} stylesheet file path rejected`);
  }
  writeJson(wrongPath, closed(b, '.third{width:9px}'));
  const cli = (input, output, expectedStatus, before = baselinePath) => {
    const script = fileURLToPath(new URL('./css-cascade-verify.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script, before, input, output], { encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
    return result;
  };
  const accepted = join(testDir, 'accepted');
  const success = cli(targetPath, accepted, 0);
  const reportPath = join(accepted, 'comparison.json');
  const oldReport = readFileSync(reportPath, 'utf8');
  assert.equal(JSON.parse(oldReport).liveEquivalent, true);
  checked('fresh CLI accepts matching history and a relative CSS file', { exit: success.status, summary: JSON.parse(success.stdout) });

  const rejected = join(testDir, 'rejected');
  const mismatch = cli(wrongPath, rejected, 1);
  assert.equal(JSON.parse(mismatch.stdout).equivalent, false);
  assert.ok(!readdirSync(rejected).includes('reduced-effective.json'));
  const proof = JSON.parse(readFileSync(join(rejected, 'proof.json'), 'utf8'));
  assert.deepEqual(proof.differences, ['captured stylesheet lifecycle or removal-time content changed']);
  checked('fresh CLI rejects differing removal-time CSS', { exit: mismatch.status, differences: proof.differences });

  const missingInput = join(testDir, 'does-not-exist.json');
  const beforeEntries = readdirSync(accepted);
  const reused = cli(wrongPath, accepted, 1, missingInput);
  assert.match(reused.stderr, /EEXIST/);
  assert.equal(reused.stdout, '');
  assert.equal(readFileSync(reportPath, 'utf8'), oldReport);
  assert.deepEqual(readdirSync(accepted), beforeEntries);
  checked('CLI refuses output reuse before reading a missing input and leaves prior reports intact', { exit: reused.status, error: 'EEXIST' });

  const invalid = join(testDir, 'invalid');
  writeJson(wrongPath, fileManifest(cssPath));
  const absolute = cli(wrongPath, invalid, 1);
  assert.match(absolute.stderr, /nonempty relative path/);
  assert.equal(absolute.stdout, '');
  assert.deepEqual(readdirSync(invalid), []);
  checked('fresh CLI rejects an absolute CSS path without a success report', { exit: absolute.status });
} finally {
  rmSync(testDir, { recursive: true }); // Only the unique directory created by this test.
}
const priorTotal = positiveCount + negativeCount + contractCount + repairChecks.length;
const fixtureOld = '.fixture{width:1px}.fixture{width:2px}';
const fixtureNew = '.fixture{width:2px}';
for (const [index, source] of dynamicSources.entries()) {
  for (const withFields of [false, true]) {
    const name = `${source} cannot be live static ${withFields ? 'with' : 'without'} lifecycle metadata`;
    for (const text of [fixtureOld, fixtureNew]) {
      const manifest = closed(text);
      manifest.styles[0].source = source;
      manifest.capture.lifecycle[index] = { source, lifecycleId: `fixture-${index}`, status: 'never-mounted' };
      if (withFields) Object.assign(manifest.styles[0], { lifecycleId: `fixture-${index}`, insertionOrder: 2 });
      assert.throws(() => dump(manifest), /live static stylesheet has known dynamic source/, name);
    }
    checked(name);
  }
}
for (const [field, value] of [['lifecycleId', 'extra'], ['insertionOrder', 4], ['removalOrder', 7]]) {
  for (const bad of [value, null, undefined]) {
    const manifest = closed(fixtureNew);
    // An own undefined value is not representable in JSON, but dump() also accepts JS callers.
    manifest.styles[0][field] = bad;
    assert.throws(() => dump(manifest), /live static stylesheet has lifecycle metadata/);
    checked(`live static rejects own ${field}=${String(bad)}`);
  }
}
for (const make of [live, closed]) {
  const proof = compare(dump(make(fixtureOld)), dump(make(fixtureNew)));
  assert.equal(proof.liveEquivalent, true);
  assert.equal(proof.deleted.length, 1);
  checked(`ordinary static deletion allowed with valid ${make === live ? 'present' : 'removed'} dynamic evidence`);
}
for (const mode of ['build', 'source']) {
  const make = text => ({ ...build(text, { source: dynamicSources[0] }), mode });
  const proof = compare(dump(make(fixtureOld)), dump(make(fixtureNew)), { symbolicOnly: true });
  assert.equal(proof.equivalent, true);
  assert.equal(proof.liveEquivalent, false);
  checked(`${mode} static schema unchanged`);
}

function rootStyle(text, raw, rootRaw, presence) {
  const manifest = closed(text);
  const { rootAttributes, inline: [row] } = manifest.capture;
  Object.assign(row, { text: raw, sha256: sha256(raw) });
  if (rootRaw !== undefined) rootAttributes.style = rootRaw;
  if (presence !== undefined) row.hasAttribute = presence;
  return manifest;
}
function rejectRootPair(name, make, problem) {
  const models = [fixtureOld, fixtureNew].map(text => dump(make(text)));
  for (const symbolicOnly of [false, true]) {
    const proof = compare(...models, { symbolicOnly });
    assert.equal(proof.equivalent, false, name);
    assert.equal(proof.liveEquivalent, false, name);
    assert.match(proof.unresolved.join('\n'), problem, name);
  }
  checked(name);
}
for (const [name, raw, rootRaw, presence, problem] of [
  ['root raw style disagrees despite correct inline hash', 'color:blue', 'color:red', true, /root style raw text disagrees/],
  ['root raw style is not normalized', 'color:red ', 'color:red', true, /root style raw text disagrees/],
  ['observed empty root style contradicts claimed absence', '', '', false, /root style presence disagrees/],
  ['nonempty inline with absent attribute and omitted duplicate key', 'color:red', undefined, false, /root style presence disagrees/],
  ['non-boolean root style presence', '', undefined, null, /root style presence disagrees/],
]) rejectRootPair(name, text => rootStyle(text, raw, rootRaw, presence), problem);
for (const bad of [null, 1, true, [], {}, undefined]) {
  rejectRootPair(`reject non-string root data-density (${String(bad)}; ${typeof bad})`, text => {
    const manifest = closed(text);
    manifest.capture.rootAttributes['data-density'] = bad;
    return manifest;
  }, /invalid live root attributes/);
}
for (const [name, raw, rootRaw, presence] of [
  ['observed empty style is valid', '', '', true],
  ['omit duplicate nonempty raw style', 'color:red ', undefined, true],
  ['omit duplicate explicitly present empty style', '', undefined, true],
  ['omit duplicate explicitly absent style', '', undefined, false],
  ['legacy optional presence flag may be omitted', '', '', undefined],
]) {
  assert.equal(compare(...[fixtureOld, fixtureNew].map(text => dump(rootStyle(text, raw, rootRaw, presence)))).liveEquivalent, true);
  checked(name);
}
const changedPresence = compare(dump(rootStyle(fixtureNew, '', undefined, true)),
  dump(rootStyle(fixtureNew, '', undefined, false)));
assert.deepEqual(changedPresence.unresolved, []);
assert.equal(changedPresence.liveEquivalent, false);
assert.deepEqual(changedPresence.differences, ['captured inline/theme state changed']);
checked('explicit empty style differs from explicitly absent style even without duplicate root key');

function elementStyle(text, raw, presence, includePresence = true) {
  const manifest = closed(text);
  manifest.capture.inline.push({ element: 'fixture-element', text: raw, sha256: sha256(raw),
    ...(includePresence && { hasAttribute: presence }) });
  return manifest;
}
const attributeSelector = '.a{width:1px}.a[style]{width:2px}';
const elementPresence = compare(dump(elementStyle(attributeSelector, '', true)),
  dump(elementStyle(attributeSelector, '', false)));
assert.deepEqual(elementPresence.unresolved, []);
assert.equal(elementPresence.liveEquivalent, false);
assert.deepEqual(elementPresence.differences, ['captured inline/theme state changed']);
checked('non-root empty style differs from absent style with an attribute selector');
for (const [name, raw, presence, includePresence, problem] of [
  ['non-root empty style presence is required', '', undefined, false, /missing empty inline style presence/],
  ['non-root non-boolean presence is rejected', '', null, true, /inline style presence disagrees/],
  ['non-root absent style cannot have content', 'color:red', false, true, /inline style presence disagrees/],
]) {
  const model = dump(elementStyle(attributeSelector, raw, presence, includePresence));
  for (const symbolicOnly of [false, true]) {
    const proof = compare(model, model, { symbolicOnly });
    assert.equal(proof.liveEquivalent, false, name);
    assert.equal(proof.equivalent, false, name);
    assert.match(proof.unresolved.join('\n'), problem, name);
  }
  checked(name);
}
for (const presence of [false, true]) {
  const model = dump(elementStyle(attributeSelector, '', presence));
  assert.equal(compare(model, model).liveEquivalent, true);
  checked(`matching non-root empty style presence ${presence} is accepted`);
}
assert.equal(compare(dump(elementStyle(attributeSelector, 'color:red', true)),
  dump(elementStyle(attributeSelector, 'color:red', undefined, false))).liveEquivalent, true);
checked('nonempty raw inline style proves presence when the optional flag is omitted');

const originalTotal = positiveCount + negativeCount + contractCount;
console.log(JSON.stringify({ positiveCount, negativeCount, contractCount, originalTotal, priorTotal, repairChecks,
  total: originalTotal + repairChecks.length, result: 'pass' }));
