import { describe, expect, it } from 'vitest';
import { readPhoneLayout, type PhoneDebugger } from './phone-layout.js';

/** A window that records what it is told, and answers the scale question with `scale` */
async function read(scale: number | null, attached = true) {
  const sent: Array<[string, unknown]> = [];
  const devtools = {
    attach: () => void sent.push(['attach', null]),
    isAttached: () => attached,
    sendCommand: async (method: string, params?: unknown) => void sent.push([method, params]),
  } as unknown as PhoneDebugger;
  await readPhoneLayout(devtools, async (script) => (script.includes('initial-scale') ? scale : undefined));
  return sent;
}

describe('phone layout in the desktop render', () => {
  it("gives the open window a phone's screen before it reads the page", async () => {
    const sent = await read(null);
    expect(sent.map(([method]) => method)).toEqual(['Emulation.setDeviceMetricsOverride', 'Emulation.setTouchEmulationEnabled']);
    expect(sent[0]![1]).toMatchObject({ width: 393, mobile: true, deviceScaleFactor: 3 });
  });

  it('opens the page at the scale its viewport names, as a phone does', async () => {
    expect((await read(1)).at(-1)).toEqual(['Emulation.setPageScaleFactor', { pageScaleFactor: 1 }]);
    // Out of what a phone accepts
    expect((await read(9)).map(([method]) => method)).not.toContain('Emulation.setPageScaleFactor');
  });

  it('attaches the debugger when the collector did not', async () => {
    expect((await read(null, false))[0]).toEqual(['attach', null]);
  });
});
