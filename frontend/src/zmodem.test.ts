import { describe, expect, it, vi } from "vitest";
import Zmodem from "zmodem.js/src/zsentry";
import { createZmodemHandler, DEFAULT_ZMODEM_MAX_FILE_BYTES, type ZmodemFile } from "./zmodem";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function initialRequest(): Uint8Array {
  return Uint8Array.from(Zmodem.Header.build("ZRQINIT").to_hex());
}

function uploadRequest(): Uint8Array {
  return Uint8Array.from(
    Zmodem.Header.build("ZRINIT", ["CANFDX", "CANOVIO", "CANFC32"], 0).to_hex(),
  );
}

function createTestHandler(save: any = vi.fn(), maxFileBytes?: number) {
  const sent: number[][] = [];
  const output: number[][] = [];
  const errors: Error[] = [];
  const progress: Array<{ receivedBytes: number; totalBytes?: number }> = [];
  let peer: { consume(data: number[]): void } | undefined;

  const handler = createZmodemHandler({
    enabled: true,
    maxFileBytes,
    send(data) {
      const octets = Array.from(data);
      if (peer) peer.consume(octets);
      else sent.push(octets);
    },
    save,
    onOutput: (data) => output.push(Array.from(data)),
    onProgress: (event) => progress.push(event),
    onError: (error) => errors.push(error),
  });

  return { handler, sent, output, errors, progress, save, setPeer: (value: typeof peer) => { peer = value; } };
}

async function sendFile(
  context: ReturnType<typeof createTestHandler>,
  name: string,
  payload: Uint8Array,
  fragment = false,
  allowSkip = false,
) {
  expect(context.handler.consume(initialRequest())).toBe(true);
  const response = context.sent.shift();
  expect(response).toBeDefined();
  const parsed = Zmodem.Header.parse(response!.slice());
  expect(parsed).toBeDefined();

  const sender = new Zmodem.Session.Send(parsed![0]);
  context.setPeer(sender);
  sender.set_sender((octets) => {
    if (fragment) {
      for (const octet of octets) context.handler.consume(Uint8Array.of(octet));
    } else {
      context.handler.consume(Uint8Array.from(octets));
    }
  });

  let transfer: Awaited<ReturnType<typeof sender.send_offer>>;
  try {
    transfer = await sender.send_offer({ name, size: payload.length });
    if (!transfer) {
      if (!allowSkip) expect(transfer).toBeDefined();
      return;
    }
    await transfer.end(payload);
    await sender.close();
  } catch (error) {
    if (!allowSkip) throw error;
  } finally {
    context.setPeer(undefined);
  }
}

describe("createZmodemHandler", () => {
  it("passes ordinary bytes through unchanged and honors disabled mode", () => {
    const plain = encoder.encode("plain \u001b[31mtext\r\n");
    const enabled = createTestHandler();
    expect(enabled.handler.consume(plain)).toBe(false);
    expect(enabled.output).toEqual([]);
    expect(enabled.sent).toEqual([]);

    const errors: Error[] = [];
    const disabled = createZmodemHandler({
      enabled: false,
      send: vi.fn(),
      save: vi.fn(),
      onError: (error) => errors.push(error),
    });
    expect(disabled.consume(initialRequest())).toBe(false);
    expect(errors).toEqual([]);
    expect(DEFAULT_ZMODEM_MAX_FILE_BYTES).toBe(64 * 1024 * 1024);
  });

  it("buffers a fragmented offer and never displays its control sequence", () => {
    const context = createTestHandler();
    const initial = initialRequest();
    expect(decoder.decode(initial)).toContain("**\u0018B00000000000000");

    for (const octet of initial) {
      expect(context.handler.consume(Uint8Array.of(octet))).toBe(true);
    }

    expect(context.sent.length).toBe(1);
    expect(context.output).toEqual([]);
    expect(context.errors).toEqual([]);
  });

  it("releases a buffered false positive as ordinary terminal output", () => {
    const context = createTestHandler();
    const source = encoder.encode("**not-zmodem");
    expect(context.handler.consume(source.subarray(0, 2))).toBe(true);
    expect(context.handler.consume(source.subarray(2))).toBe(true);
    expect(decoder.decode(Uint8Array.from(context.output.flat()))).toBe("**not-zmodem");
  });

  it("receives a fragmented file, reports progress, and saves its bytes", async () => {
    const context = createTestHandler();
    const payload = Uint8Array.from([0, 1, 2, 13, 10, 24, 127, 128, 255]);

    await sendFile(context, "binary.dat", payload, true);
    await vi.waitFor(() => expect(context.save).toHaveBeenCalledTimes(1));

    const file = context.save.mock.calls[0][0];
    expect(file.name).toBe("binary.dat");
    expect(file.data).toEqual(payload);
    expect(context.progress.some((event) => event.receivedBytes === payload.length)).toBe(true);
    expect(context.progress.at(-1)).toMatchObject({
      fileName: "binary.dat",
      receivedBytes: payload.length,
      totalBytes: payload.length,
      percent: 100,
      phase: "saved",
    });
    expect(context.errors).toEqual([]);
    expect(decoder.decode(Uint8Array.from(context.output.flat()))).not.toContain("B00000000000000");

    const actualOverflow = createTestHandler(vi.fn(), 8);
    await sendFile(actualOverflow, "actual-overflow.bin", Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]), false, true);
    await vi.waitFor(() => expect(actualOverflow.errors.some((error) => error.message.includes("8-byte limit"))).toBe(true));
    expect(actualOverflow.save).not.toHaveBeenCalled();
  });

  it("reports rz/upload as unsupported and aborts the request", () => {
    const context = createTestHandler();
    expect(context.handler.consume(uploadRequest())).toBe(true);
    expect(context.errors).toHaveLength(1);
    expect(context.errors[0].message).toMatch(/rz|upload/i);
    expect(context.sent.flat()).toEqual([24, 24, 24, 24, 24]);
    expect(context.save).not.toHaveBeenCalled();
  });

  it("routes save failures to onError", async () => {
    const failure = new Error("disk full");
    const save = vi.fn<(file: ZmodemFile) => Promise<void>>().mockRejectedValue(failure);
    const context = createTestHandler(save);

    await sendFile(context, "failure.txt", encoder.encode("content"));
    await vi.waitFor(() => expect(context.errors).toContain(failure));

    const declaredOverflow = createTestHandler(vi.fn(), 8);
    await sendFile(declaredOverflow, "declared-overflow.bin", Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8]), false, true);
    await vi.waitFor(() => expect(declaredOverflow.errors.some((error) => error.message.includes("8-byte limit"))).toBe(true));
    expect(declaredOverflow.save).not.toHaveBeenCalled();
  });

  function createFlushHarness() {
    const output: number[][] = [];
    const sent: number[][] = [];
    const scheduled: Array<{ flush: () => void; delayMs: number; cancelled: boolean }> = [];
    const handler = createZmodemHandler({
      enabled: true,
      send: (data) => sent.push(Array.from(data)),
      save: vi.fn(),
      onOutput: (data) => output.push(Array.from(data)),
      onError: (error) => { throw error; },
      schedulePendingFlush: (flush, delayMs) => {
        const entry = { flush, delayMs, cancelled: false };
        scheduled.push(entry);
        return () => { entry.cancelled = true; };
      },
    });
    const fire = () => {
      const entry = scheduled.at(-1);
      expect(entry).toBeDefined();
      expect(entry!.cancelled).toBe(false);
      entry!.flush();
    };
    return { handler, output, sent, scheduled, fire, text: () => decoder.decode(Uint8Array.from(output.flat())) };
  }

  it("flushes a lone typed star to the terminal after the idle window", () => {
    const context = createFlushHarness();
    expect(context.handler.consume(Uint8Array.of(42))).toBe(true);
    expect(context.output).toEqual([]);
    expect(context.handler.isActive()).toBe(true);
    expect(context.scheduled).toHaveLength(1);
    expect(context.scheduled[0].delayMs).toBeGreaterThan(0);
    context.fire();
    expect(context.text()).toBe("*");
    expect(context.handler.isActive()).toBe(false);
  });

  it("flushes a buffered double star without waiting for more input", () => {
    const context = createFlushHarness();
    expect(context.handler.consume(encoder.encode("ls **"))).toBe(true);
    expect(context.text()).toBe("ls ");
    context.fire();
    expect(context.text()).toBe("ls **");
  });

  it("cancels the idle flush when follow-up bytes resolve the prefix", () => {
    const context = createFlushHarness();
    expect(context.handler.consume(Uint8Array.of(42))).toBe(true);
    expect(context.handler.consume(encoder.encode("x"))).toBe(true);
    expect(context.text()).toBe("*x");
    expect(context.scheduled[0].cancelled).toBe(true);
    context.scheduled[0].flush();
    expect(context.text()).toBe("*x");
  });

  it("keeps waiting once the full ZMODEM magic has matched", () => {
    const context = createFlushHarness();
    const initial = initialRequest();
    expect(context.handler.consume(initial.subarray(0, 4))).toBe(true);
    expect(context.scheduled.every((entry) => entry.cancelled)).toBe(true);
    expect(context.output).toEqual([]);
    expect(context.handler.consume(initial.subarray(4))).toBe(true);
    expect(context.sent.length).toBe(1);
    expect(context.output).toEqual([]);
  });

  it("never arms the idle flush while a session is active", () => {
    const context = createFlushHarness();
    expect(context.handler.consume(initialRequest())).toBe(true);
    const armedBefore = context.scheduled.length;
    expect(context.handler.consume(Uint8Array.of(42))).toBe(true);
    expect(context.scheduled.length).toBe(armedBefore);
  });

  it("dispose cancels the idle flush and drops the pending star", () => {
    const context = createFlushHarness();
    expect(context.handler.consume(Uint8Array.of(42))).toBe(true);
    context.handler.dispose();
    expect(context.scheduled[0].cancelled).toBe(true);
    context.scheduled[0].flush();
    expect(context.output).toEqual([]);
    expect(context.handler.isActive()).toBe(false);
  });
});
