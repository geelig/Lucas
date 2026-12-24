import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

const postcss = createRequire(new URL('../frontend/package.json', import.meta.url))('postcss');

export const sha256 = text => createHash('sha256').update(text).digest('hex');
export const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
export const dynamicSources = ['ResourcePanel', 'ResourceHistory', 'CommandDock', 'AppearanceStudio'];

// Deliberately not a general selector parser. Only ASCII class compounds and
// lowercase HTML type names, with descendant/child combinators, can prove a deletion.
const compound = '(?:[a-z][a-z0-9-]*(?:\\.[a-zA-Z_][a-zA-Z0-9_-]*)*|(?:\\.[a-zA-Z_][a-zA-Z0-9_-]*)+)';
const simple = new RegExp(`^${compound}(?:(?: |>)${compound})*$`);
const trimCSS = text => text.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
function selectors(node, text) {
  const branch = s => ({ text: trimCSS(s), key: trimCSS(s).replace(/[\t\n\f\r ]+/g, ' ').replace(/ *> */g, '>') });
  const literal = text.split(',').map(branch);
  const checked = literal.every(b => simple.test(b.key));
  const branches = checked ? literal : node.selectors.map(branch);
  return {
    text,
    key: checked ? branches.map(b => b.key).join(',') : text,
    checked,
    branches: branches.map(({ text: branch, key }) => ({
      text: branch,
      key: checked ? key : branch,
      specificity: checked ? [0, (key.match(/\./g) ?? []).length, key.split(/[ >]/).filter(t => !t.startsWith('.')).length] : null,
    })),
  };
}

const lengths = new Set(['width', 'height', 'min-height', 'font-size']);
const length = /^(?:0|(?:\d{1,4}(?:\.\d{1,4})?|\.\d{1,4})(?:px|%))$/;
const ambient = /\b(?:inherit|initial|unset|revert|revert-layer|currentcolor|[rl]?em|ex|ch|lh)\b/i;
function declaration(node, raw, group, topLevel, sheet) {
  const { prop, value, important = false } = node;
  // Check raw spelling too: parser cleanup must not turn hacks or invalid
  // values into a valid covering declaration. No escapes, comments or hacks.
  const spelling = /^([a-z-]+)[\t\n\f\r ]*:[\t\n\f\r ]*([^;]*?)[\t\n\f\r ]*;?$/.exec(raw);
  const constant = lengths.has(prop) && length.test(value) && spelling?.[1] === prop && spelling[2] === value &&
    !trimCSS(node.raws.before ?? '');
  const variables = Array.from(value.matchAll(/\bvar\(\s*(--[\w-]+)/gi), match => match[1]);
  const safe = constant && !important && group?.checked && topLevel && sheet.kind === 'static' &&
    sheet.media === '' && !sheet.disabled && !sheet.externalSyntax;
  return {
    prop, value, important, safe: Boolean(safe),
    validity: constant ? 'bounded nonnegative length or percentage' : 'not proven',
    writes: lengths.has(prop) && spelling?.[1] === prop ? [prop] : ['*'],
    resets: lengths.has(prop) && spelling?.[1] === prop ? [] : ['* (not expanded)'],
    fallback: safe ? 'valid constant; guard uses later retained cover' : 'preserve ordered; validity/fallback not eliminated',
    dependencies: {
      variables, unresolvedVariableSyntax: /\bvar\(/i.test(value) && !variables.length,
      definesVariable: prop.startsWith('--') ? prop : null,
      inheritance: prop === 'font-size' || prop === 'all' || prop.startsWith('--') || ambient.test(value) ? 'possible' : 'not inferred',
      animation: /^(?:-\w+-)?(?:animation|transition)(?:-|$)/.test(prop) || prop === 'all' ? value : null,
    },
  };
}

function required(ok, message) {
  if (!ok) throw new Error(message);
}

const validSequence = value => Number.isSafeInteger(value) && value >= 0;
const lifecycleFields = {
  'never-mounted': ['source', 'lifecycleId', 'status'],
  present: ['source', 'lifecycleId', 'status', 'insertionOrder'],
  removed: ['source', 'lifecycleId', 'status', 'insertionOrder', 'removalOrder', 'text', 'sha256', 'media', 'disabled'],
};

function documentSheet(sheet, index, mode) {
  required(sheet && sheet.order === index && typeof sheet.id === 'string' && sheet.id &&
    typeof sheet.source === 'string' && sheet.source && ['static', 'dynamic'].includes(sheet.kind) &&
    typeof sheet.media === 'string' && typeof sheet.disabled === 'boolean' && typeof sheet.text === 'string' &&
    sheet.sha256 === sha256(sheet.text), `invalid order, metadata or stylesheet hash at index ${index}`);
  if (sheet.kind === 'dynamic') {
    required(typeof sheet.lifecycleId === 'string' && sheet.lifecycleId && validSequence(sheet.insertionOrder) &&
      !Object.hasOwn(sheet, 'removalOrder'), `missing or contradictory dynamic lifecycle/insertion metadata: ${sheet.id}`);
  } else if (mode === 'live') {
    required(!dynamicSources.includes(sheet.source), `live static stylesheet has known dynamic source: ${sheet.source}`);
    required(!['lifecycleId', 'insertionOrder', 'removalOrder'].some(field => Object.hasOwn(sheet, field)),
      `live static stylesheet has lifecycle metadata: ${sheet.id}`);
  }
  return {
    id: sheet.id, kind: sheet.kind, order: index, media: sheet.media, disabled: sheet.disabled,
    ...(sheet.kind === 'dynamic' && { source: sheet.source, insertionOrder: sheet.insertionOrder,
      lifecycleId: sheet.lifecycleId, rawSha256: sheet.sha256 }),
  };
}

function readCapture(manifest) {
  const issues = [];
  if (manifest.mode !== 'live') return { issues: ['actual dynamic/style order and inline state not captured'], state: null };
  const { capture } = manifest;
  if (!capture || typeof capture.stateId !== 'string' || !capture.stateId ||
      capture.documentStyleOrderRecorded !== true || capture.inlineStylesRecorded !== true ||
      capture.dynamicLifecycleRecorded !== true || !Array.isArray(capture.lifecycle) || !Array.isArray(capture.inline)) {
    return { issues: ['incomplete live capture: state, document order, inline or lifecycle evidence missing'], state: null };
  }
  const { rootAttributes } = capture;
  if (!rootAttributes || typeof rootAttributes !== 'object' || Array.isArray(rootAttributes) ||
      !Object.hasOwn(rootAttributes, 'data-theme') || Object.values(rootAttributes).some(value => typeof value !== 'string')) {
    return { issues: ['invalid live root attributes: expected a map of strings including data-theme'], state: null };
  }
  const dynamicSheets = manifest.styles.filter(s => s.kind === 'dynamic');
  const current = new Map(dynamicSheets.map(s => [s.lifecycleId, s]));
  const lifecycleIds = new Set();
  const sequences = new Set();
  const mountedSources = new Set();
  const neverMountedSources = new Set();
  function recordSequence(order, field, id) {
    if (!validSequence(order) || sequences.has(order)) {
      issues.push(`invalid or duplicated ${field} for ${id}`);
    } else {
      sequences.add(order);
    }
  }
  for (const row of capture.lifecycle) {
    if (!row || typeof row.source !== 'string' || !row.source || typeof row.lifecycleId !== 'string' ||
        !row.lifecycleId || lifecycleIds.has(row.lifecycleId) || typeof row.status !== 'string' ||
        !Object.hasOwn(lifecycleFields, row.status)) {
      issues.push('invalid or duplicated lifecycle entry');
      continue;
    }
    const { source, lifecycleId, status, insertionOrder, removalOrder, text, sha256: hash, media, disabled } = row;
    lifecycleIds.add(lifecycleId);
    const fields = lifecycleFields[status];
    if (fields.some(field => !Object.hasOwn(row, field)) || Object.keys(row).some(field => !fields.includes(field))) {
      issues.push(`missing or unexpected fields for ${status} lifecycle ${lifecycleId}`);
    }
    const style = current.get(lifecycleId);
    if (status === 'never-mounted') {
      if (style) issues.push(`current style for never-mounted lifecycle ${lifecycleId}`);
      if (neverMountedSources.has(source)) issues.push(`duplicated never-mounted source ${source}`);
      neverMountedSources.add(source);
      continue;
    }
    mountedSources.add(source);
    recordSequence(insertionOrder, 'insertionOrder', lifecycleId);
    if (status === 'present') {
      if (!style || source !== style.source || insertionOrder !== style.insertionOrder) issues.push(`lifecycle mismatch for ${lifecycleId}`);
    } else {
      recordSequence(removalOrder, 'removalOrder', lifecycleId);
      if (style || (validSequence(insertionOrder) && validSequence(removalOrder) && removalOrder <= insertionOrder)) {
        issues.push(`inconsistent removal for ${lifecycleId}`);
      }
      if (typeof text !== 'string' || hash !== sha256(text) || typeof media !== 'string' || typeof disabled !== 'boolean') {
        issues.push(`invalid removal-time text, hash or style metadata for ${lifecycleId}`);
      }
    }
  }
  if (current.size !== dynamicSheets.length || dynamicSheets.some(s => !lifecycleIds.has(s.lifecycleId))) issues.push('unreconciled dynamic sheets');
  for (const source of neverMountedSources) {
    if (mountedSources.has(source)) issues.push(`never-mounted source has mounted history: ${source}`);
  }
  for (const source of dynamicSources) {
    if (!mountedSources.has(source) && !neverMountedSources.has(source)) issues.push(`missing lifecycle evidence for ${source}`);
  }
  const inlineIds = new Set();
  for (const row of capture.inline) {
    if (!row || typeof row.element !== 'string' || !row.element || inlineIds.has(row.element) ||
        typeof row.text !== 'string' || sha256(row.text) !== row.sha256) {
      issues.push('invalid or duplicated raw inline style');
      continue;
    }
    inlineIds.add(row.element);
    if (Object.hasOwn(row, 'hasAttribute') && (typeof row.hasAttribute !== 'boolean' ||
        (!row.hasAttribute && row.text !== ''))) {
      issues.push(`inline style presence disagrees for ${row.element}`);
    }
    if (row.element !== 'documentElement' && row.text === '' && !Object.hasOwn(row, 'hasAttribute')) {
      issues.push(`missing empty inline style presence for ${row.element}`);
    }
    if (row.element !== 'documentElement') continue;
    // The duplicate root key may be omitted. An own key, even '', is evidence.
    const recordedStyle = Object.hasOwn(rootAttributes, 'style');
    if (recordedStyle && rootAttributes.style !== row.text) issues.push('root style raw text disagrees with documentElement');
    if (Object.hasOwn(row, 'hasAttribute') && (typeof row.hasAttribute !== 'boolean' ||
        (!row.hasAttribute && (recordedStyle || row.text !== '')))) {
      issues.push('root style presence disagrees with documentElement');
    }
  }
  if (!inlineIds.has('documentElement')) issues.push('missing documentElement raw inline style');
  return { issues, state: capture };
}

export function dump(manifest) {
  required(manifest?.version === 1 && ['build', 'source', 'live'].includes(manifest.mode) &&
    Array.isArray(manifest.styles) && manifest.styles.length, 'expected version 1 style manifest with ordered styles');
  const sheets = manifest.styles.map((sheet, index) => documentSheet(sheet, index, manifest.mode));
  required(new Set(sheets.map(s => s.id)).size === sheets.length, 'duplicate stylesheet id');
  const capture = readCapture(manifest);
  const events = [];
  const provenance = [];
  for (const [index, input] of manifest.styles.entries()) {
    const sheet = sheets[index];
    required(!input.text.startsWith('\uFEFF'), `BOM offsets not supported: ${sheet.id}`);
    const root = postcss.parse(input.text, { from: input.source });
    // Imports and namespace resolution require extra context. They remain opaque.
    const externalSyntax = root.nodes.some(n => n.type === 'atrule' && /^(?:import|namespace)$/i.test(n.name));
    if (manifest.mode === 'live' && externalSyntax) capture.issues.push(`unresolved import/namespace context: ${sheet.id}`);
    const emit = (node, context, data, evidence = {}) => {
      const { start, end } = node.source;
      const event = { sheet: sheet.id, context, ...data };
      const order = events.push(event) - 1;
      provenance.push({ order, source: input.source, contentSha256: input.sha256, sheet, start, end,
        original: input.text.slice(start.offset, end.offset), ...event, ...evidence });
    };
    function visit(node, context, group = null) {
      const original = input.text.slice(node.source.start.offset, node.source.end.offset);
      if (node.type === 'comment') return;
      if (node.type === 'rule') {
        const raw = node.raws.selector?.raw ?? node.selector;
        const next = selectors(node, raw);
        if (!context.length && !group && next.checked && node.nodes.every(n => n.type === 'decl' || n.type === 'comment')) {
          for (const child of node.nodes) visit(child, context, next);
          return;
        }
        const entry = { type: 'rule', selector: next.key };
        emit(node, context, { kind: 'enter', ...entry }, { selectorGroup: next });
        for (const child of node.nodes) visit(child, [...context, entry], next);
        emit(node, context, { kind: 'leave', ...entry });
      } else if (node.type === 'atrule') {
        const entry = { type: 'atrule', name: node.name, params: node.raws.params?.raw ?? node.params };
        if (!node.nodes) emit(node, context, { kind: 'opaque', raw: original });
        else {
          emit(node, context, { kind: 'enter', ...entry });
          for (const child of node.nodes) visit(child, [...context, entry], group);
          emit(node, context, { kind: 'leave', ...entry });
        }
      } else if (node.type === 'decl') {
        const value = declaration(node, original, group, !context.length, { ...sheet, externalSyntax });
        const eventGroup = group && { key: group.key, branches: group.branches.map(({ key, specificity }) => ({ key, specificity })) };
        emit(node, context, { kind: 'declaration', group: eventGroup, ...value,
          ...(!value.safe && { raw: original.replace(/(?<!\\);$/, '') }) }, { selectorGroup: group });
      } else {
        emit(node, context, { kind: 'opaque', raw: original });
      }
    }
    for (const node of root.nodes) visit(node, []);
  }
  return { version: 1, mode: manifest.mode, sheets, capture, events, provenance };
}

export function expression(model, omit = new Set(), proven = false) {
  const ordered = model.events.filter((_, i) => !omit.has(i));
  const keys = new Map();
  const unknownProperties = new Set();
  for (const event of ordered) if (event.kind === 'declaration') {
    if (event.writes.includes('*')) unknownProperties.add(event.prop);
    for (const branch of event.group?.branches ?? [{ key: '<context-only>' }]) {
      const pair = [branch.key, event.prop];
      keys.set(JSON.stringify(pair), pair);
    }
  }
  const byProperty = new Map();
  const wildcard = [];
  ordered.forEach((event, i) => {
    if (event.kind !== 'declaration' || event.writes.includes('*')) wildcard.push(i);
    else for (const prop of event.writes) {
      if (!byProperty.has(prop)) byProperty.set(prop, []);
      byProperty.get(prop).push(i);
    }
  });
  // Every view inherits the wildcard terms (unknown resets, syntax, contexts)
  // as well as the indexed property terms. Intersections are never assumed empty.
  return {
    ordered, wildcard, byProperty: Object.fromEntries(byProperty),
    views: Array.from(keys.values(), ([selector, property]) => {
      const terms = byProperty.get(property) ?? [];
      const sole = terms.length === 1 ? ordered[terms[0]] : null;
      return { selector, property,
        ...(proven && !wildcard.length && sole?.safe && sole.group.branches.some(b => b.key === selector) ?
          { effectiveValue: sole.value, assuming: 'specified author value; UA/user origin, inline and computed context excluded' } :
          { symbolic: { ...(unknownProperties.has(property) ? { includeAll: true } : { propertyIndex: property, includeWildcard: true }),
            mergeBy: 'ascending event index',
            applicability: 'per event: sheet metadata, context, and any matched selector branch; priority uses highest matched specificity' } }),
      };
    }),
  };
}

export function readManifest(path) {
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  return { ...manifest, styles: manifest.styles?.map(sheet => {
    if (sheet?.file === undefined) return sheet;
    required(!Object.hasOwn(sheet, 'text'), 'stylesheet must specify one of text or file');
    const file = sheet.file;
    // Local trusted manifests only; this checks path form, not containment.
    required(typeof file === 'string' && file.trim() && !win32.isAbsolute(file) && !/^[A-Za-z]:/.test(file),
      'stylesheet file must be a nonempty relative path');
    const bytes = readFileSync(resolve(dirname(path), file));
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { ...sheet, text };
  }) };
}

export function writeDump(dir, model) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'provenance.jsonl'), model.provenance.map(row => JSON.stringify(row)).join('\n') + '\n');
  writeJson(resolve(dir, 'effective.json'), { mode: model.mode, sheets: model.sheets, capture: model.capture, ...expression(model, new Set(), model.capture.issues.length === 0) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [manifest, out, ...rest] = process.argv.slice(2);
    required(manifest && out && !rest.length, 'usage: node scripts/css-cascade-dump.mjs manifest.json output-dir');
    writeDump(out, dump(readManifest(manifest)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
