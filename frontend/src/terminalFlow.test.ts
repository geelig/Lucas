import { describe, expect, it } from 'vitest';
import { TerminalOutputFlow, type FlowFlags } from './terminalFlow';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const bytes = (length: number, fill = 65) => new Uint8Array(length).fill(fill);

function harness(options: Partial<ConstructorParameters<typeof TerminalOutputFlow>[0]> = {}) {
  const written: { text: string; length: number; flags: FlowFlags }[] = [];
  const pending = new Map<number, () => void>();
  let nextHandle = 1;
  let clock = 0;
  const flow = new TerminalOutputFlow({
    write: (data, flags) => written.push({ text: decoder.decode(data), length: data.length, flags }),
    schedule: (callback) => { const handle = nextHandle++; pending.set(handle, callback); return handle; },
    cancel: (handle) => { pending.delete(handle); },
    now: () => clock,
    ...options,
  });
  const tick = () => {
    clock += 16;
    const entries = [...pending.entries()];
    pending.clear();
    for (const [, callback] of entries) callback();
  };
  const advance = (ms: number) => { clock += ms; };
  return { flow, written, tick, pending, advance };
}

describe('TerminalOutputFlow', () => {
  it('writes interactive output immediately while idle', () => {
    const { flow, written, pending } = harness();
    flow.push(encoder.encode('hello'));
    expect(written).toHaveLength(1);
    expect(written[0].text).toBe('hello');
    expect(pending.size).toBe(0);
  });

  it('drains a flood in budgeted slices instead of one giant write', () => {
    const { flow, written, tick } = harness({ budgetBytes: 100 });
    flow.push(bytes(50));
    flow.push(bytes(400));
    expect(written).toHaveLength(1); // only the first interactive chunk
    tick();
    expect(written[1].length).toBe(100);
    tick(); tick(); tick();
    expect(written.map((item) => item.length)).toEqual([50, 100, 100, 100, 100]);
    expect(flow.pendingBytes).toBe(0);

    const tiny = harness();
    for (let index = 0; index < 50_000; index += 1) tiny.flow.push(bytes(1));
    tiny.tick();
    expect(tiny.flow.pendingBytes).toBe(0);
    expect(tiny.written.reduce((total, item) => total + item.length, 0)).toBe(50_000);
  });

  it('drops the oldest backlog above the high-water mark and reports once', () => {
    const { flow, written, tick } = harness({ budgetBytes: 1024, highWaterBytes: 4096, keepBytes: 1024 });
    flow.push(bytes(10));
    for (let index = 0; index < 10; index += 1) flow.push(bytes(1024));
    expect(flow.pendingBytes).toBeLessThanOrEqual(4096);
    expect(flow.skippedBytes).toBeGreaterThan(0);
    const skipped = flow.skippedBytes;
    for (let index = 0; index < 20 && flow.pendingBytes > 0; index += 1) tick();
    const notice = written.find((item) => item.text.includes('已跳过'));
    expect(notice?.text).toContain(skipped.toLocaleString('zh-CN'));
    expect(written.filter((item) => item.text.includes('已跳过'))).toHaveLength(1);
    expect(flow.skippedBytes).toBe(0);
  });

  it('keeps the newest tail when trimming', () => {
    const { flow, written, tick } = harness({ budgetBytes: 8192, highWaterBytes: 1024, keepBytes: 512 });
    flow.push(bytes(1));
    flow.push(bytes(2048, 66));
    flow.push(bytes(256, 67)); // newest tail
    while (flow.pendingBytes > 0) tick();
    const tail = written.filter((item) => !item.text.includes('[')).map((item) => item.text).join('');
    expect(tail.endsWith('C'.repeat(256))).toBe(true);
  });

  it('cuts exactly the excess from a partial head and keeps HIJK', () => {
    const { flow, written, tick } = harness({ budgetBytes: 2, highWaterBytes: 8, keepBytes: 4 });
    flow.push(encoder.encode('idle'));
    flow.push(encoder.encode('ABCDEFGHIJK'), { replay: true });
    expect(flow.pendingBytes).toBe(4);
    expect(flow.skippedBytes).toBe(7);
    tick(); tick();
    expect(written.filter((item) => item.flags.replay).map((item) => item.text).join('')).toBe('HIJK');
    expect(written.filter((item) => item.text.includes('已跳过'))).toHaveLength(1);
    expect(flow.pendingBytes).toBe(0);
    flow.dispose();
  });

  it('interrupt discards the backlog at once and reports the discarded bytes', () => {
    const { flow, written, pending, advance } = harness({ budgetBytes: 64 });
    flow.push(bytes(4));
    flow.push(bytes(5000));
    flow.interrupt();
    expect(flow.pendingBytes).toBe(0);
    expect(pending.size).toBe(0);
    const notice = written.find((item) => item.text.includes('已中断输出'));
    expect(notice?.text).toContain((5000).toLocaleString('zh-CN'));
    // After the interrupt new output is interactive again.
    advance(100);
    flow.push(encoder.encode('prompt$ '));
    expect(written[written.length - 1].text).toBe('prompt$ ');
  });

  it('interrupt at an idle prompt writes nothing', () => {
    const { flow, written } = harness();
    flow.push(encoder.encode('ok'));
    flow.interrupt();
    expect(written).toHaveLength(1);
  });

  it('resynchronizes the escape parser after dropping bytes mid-sequence', () => {
    const { flow, written, tick } = harness({ budgetBytes: 4096, highWaterBytes: 1024, keepBytes: 512 });
    flow.push(bytes(1));
    flow.push(bytes(4096));
    tick();
    const resync = written.find((item) => item.text.startsWith('\x1b\\\x1b[0m'));
    expect(resync).toBeDefined();
  });

  it('preserves per-chunk flags through the queue', () => {
    const { flow, written, tick } = harness({ budgetBytes: 10 });
    flow.push(bytes(1));
    flow.push(bytes(20), { zmodem: true });
    tick(); tick();
    expect(written[1].flags).toEqual({ zmodem: true });
    expect(written[2].flags).toEqual({ zmodem: true });
  });

  it('dispose cancels scheduled drains and ignores later pushes', () => {
    const { flow, written, pending } = harness();
    flow.push(bytes(1));
    flow.push(bytes(100));
    flow.dispose();
    expect(pending.size).toBe(0);
    flow.push(bytes(100));
    expect(written).toHaveLength(1);
  });
});
