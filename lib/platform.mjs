// OS-specific bits the bridge needs at run time.
import { spawn } from 'node:child_process';

/**
 * Keep the computer from sleeping while the bridge runs. The helper watches the bridge's
 * PID and exits with it.
 * - macOS: `caffeinate -s` holds the system awake on AC power only, never on battery.
 * - Windows: SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) from a hidden
 *   PowerShell. Closing a laptop lid can still sleep it, depending on the power plan.
 */
export function keepAwake(log) {
  const pid = process.pid;
  let child;
  if (process.platform === 'darwin') {
    child = spawn('/usr/bin/caffeinate', ['-s', '-w', String(pid)], { stdio: 'ignore' });
  } else if (process.platform === 'win32') {
    const ps = [
      "$sig='[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'",
      '$k=Add-Type -MemberDefinition $sig -Name Power -Namespace Consuella -PassThru',
      '$null=$k::SetThreadExecutionState([uint32]"0x80000001")',
      `while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 60 }`,
    ].join('; ');
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps],
      { stdio: 'ignore', windowsHide: true });
  } else {
    return;
  }
  child.on('error', (e) => log.warn({ err: String(e) }, 'keep-awake helper failed to start'));
  child.unref();
  log.info('keep-awake helper running');
}
