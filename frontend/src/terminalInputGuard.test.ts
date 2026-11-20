import { describe, expect, it } from 'vitest';
import { findHighRiskCommand, isMultiLinePaste } from './terminalInputGuard';

describe('terminal input safety', () => {
  it('blocks dangerous commands, including chained and sudo forms', () => {
    expect(findHighRiskCommand('rm -rf /tmp/example')).toContain('rm');
    expect(findHighRiskCommand('cd / && sudo mv a b')).toContain('mv');
    expect(findHighRiskCommand('echo rm && ls')).toBeUndefined();
  });

  it('distinguishes Enter from a multiline paste', () => {
    expect(isMultiLinePaste('\r')).toBe(false);
    expect(isMultiLinePaste('printf one\nprintf two\n')).toBe(true);
  });
});
