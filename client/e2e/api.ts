import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { API_PORT } from '../playwright.config';

const URL = `http://127.0.0.1:${API_PORT}`;

/** Runs the real API on its own database. `reset` starts from an empty one. */
export async function startApi({ reset }: { reset: boolean }): Promise<ChildProcess> {
  const args = ['-m', 'tests.e2e_server', String(API_PORT), ...(reset ? ['--reset'] : [])];
  const child = spawn('.venv/bin/python', args, { cwd: '../server', stdio: 'inherit' });
  for (let attempt = 0; attempt < 150; attempt++) {
    if (child.exitCode !== null) break;
    if (await fetch(`${URL}/health`).then((r) => r.ok, () => false)) return child;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error('The API did not start. Is the database running? Try: make db');
}

export async function stopApi(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await once(child, 'exit');
}

export async function openConflicts(): Promise<Record<string, unknown>[]> {
  return (await fetch(`${URL}/conflicts?status=open`)).json();
}
