import fs from 'node:fs';
import path from 'node:path';

// Diagnostics never include model payloads, error messages, URLs or credentials.
export function runtimeDiagnostic(error, context = {}) {
  const token = value => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value) ? value : undefined;
  const causes = [];
  for (let cause = error; cause && causes.length < 4; cause = cause.cause) {
    causes.push({ name: token(cause.name), reason: token(cause.reason), code: token(cause.code),
      frames: String(cause.stack || '').split('\n').slice(1, 5).flatMap(line => {
        const frame = /[/\\]([a-zA-Z0-9_.-]+):(\d+):(\d+)\)?$/.exec(line);
        return frame ? [frame.slice(1).join(':')] : [];
      }) });
  }
  return { at: new Date().toISOString(), ...context, causes };
}

export function monitorRuntimeExit(directory, runtime = process) {
  const monitor = error => writeRuntimeDiagnostic(directory, error, { phase: 'uncaught', pid: runtime.pid });
  const exit = code => writeRuntimeDiagnostic(directory, null, { phase: 'exit', pid: runtime.pid, code });
  runtime.on('uncaughtExceptionMonitor', monitor);
  runtime.on('exit', exit);
  return () => { runtime.off('uncaughtExceptionMonitor', monitor); runtime.off('exit', exit); };
}

export function writeRuntimeDiagnostic(directory, error, context) {
  const record = runtimeDiagnostic(error, context);
  try { fs.appendFileSync(path.join(directory, 'agent-runtime-events.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 }); }
  catch { console.error('agent-host: runtime diagnostic unavailable'); }
}
