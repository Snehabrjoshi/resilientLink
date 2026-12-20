import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const FOLDER = 'test-results/recording';

/** `make demo-recording` sets this. Without it, the demo runs at full speed and saves nothing. */
export const RECORDING = Boolean(process.env.RECORD_DEMO);

/** Saves every frame Chromium draws, with its time. scripts/demo_gif.py joins them. */
export class Recorder {
  private events: { time: number; page?: string; file?: string; caption?: string }[] = [];
  private writes: Promise<void>[] = [];

  async start(pages: Record<string, Page>): Promise<void> {
    if (!RECORDING) return;
    await rm(FOLDER, { recursive: true, force: true });
    await mkdir(FOLDER, { recursive: true });
    for (const [name, page] of Object.entries(pages)) {
      const chromium = await page.context().newCDPSession(page);
      chromium.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
        const file = `${name}-${this.events.length}.png`;
        this.events.push({ time: metadata.timestamp! * 1000, page: name, file });
        this.writes.push(writeFile(join(FOLDER, file), data, 'base64'));
        chromium.send('Page.screencastFrameAck', { sessionId }).catch(() => {}); // Page closed.
      });
      await chromium.send('Page.startScreencast', { format: 'png' });
    }
  }

  /** Names the step that follows, and leaves time to read it. */
  async caption(text: string): Promise<void> {
    if (!RECORDING) return;
    this.events.push({ time: Date.now(), caption: text });
    await this.hold(1200);
  }

  async hold(ms: number): Promise<void> {
    if (RECORDING) await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async save(): Promise<void> {
    if (!RECORDING) return;
    this.events.push({ time: Date.now() });
    await Promise.all(this.writes);
    await writeFile(join(FOLDER, 'events.json'), JSON.stringify(this.events));
  }
}
