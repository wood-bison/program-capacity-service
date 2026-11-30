import { spawn, type ChildProcess } from 'node:child_process';
import { PROJECT_ROOT } from './example-env.js';

export type LogLine = Record<string, unknown>;

export interface RunningService {
  child: ChildProcess;
  lines: LogLine[];
  waitForLog(
    predicate: (line: LogLine) => boolean,
    timeoutMs?: number,
  ): Promise<void>;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

export function runService(
  env: Record<string, string>,
  nodeArgs: string[] = [],
): RunningService {
  const child = spawn(process.execPath, [...nodeArgs, 'dist/main.js'], {
    cwd: PROJECT_ROOT,
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines: LogLine[] = [];
  const onNewLine: Array<() => void> = [];
  let buffer = '';
  const collectLines = (chunk: Buffer) => {
    buffer += chunk.toString();
    let newlineIndex: number;
    while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
      const raw = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      try {
        lines.push(JSON.parse(raw) as LogLine);
      } catch {
        lines.push({ raw });
      }
      onNewLine.forEach((check) => check());
    }
  };
  child.stdout?.on('data', collectLines);
  child.stderr?.on('data', collectLines);

  const exited = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) =>
    child.on('exit', (code, signal) => resolve({ code, signal })),
  );

  return {
    child,
    lines,
    exited,
    waitForLog(predicate, timeoutMs = 10_000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              new Error(
                'log line not seen:\n' +
                  lines.map((line) => JSON.stringify(line)).join('\n'),
              ),
            ),
          timeoutMs,
        );
        const check = () => {
          if (lines.some(predicate)) {
            clearTimeout(timer);
            resolve();
          }
        };
        onNewLine.push(check);
        check();
      });
    },
  };
}
