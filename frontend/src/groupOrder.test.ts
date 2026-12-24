import { describe, expect, it } from 'vitest';
import type { Group } from './types';
import { mergeSiblingGroupOrder } from './groupOrder';

const group = (id: string, parentId: string, order: number): Group => ({ id, name: id, parentId, order });

describe('mergeSiblingGroupOrder', () => {
  it('sends a complete order without moving children or unrelated roots', () => {
    const groups = [group('a', '', 0), group('child', 'a', 1), group('b', '', 2), group('other', 'b', 3)];
    expect(mergeSiblingGroupOrder(groups, '', ['b', 'a'])).toEqual(['b', 'child', 'a', 'other']);
  });

  it('reorders only the requested nested siblings', () => {
    const groups = [group('root', '', 0), group('a', 'root', 1), group('b', 'root', 2), group('outside', '', 3)];
    expect(mergeSiblingGroupOrder(groups, 'root', ['b', 'a'])).toEqual(['root', 'b', 'a', 'outside']);
  });
});
