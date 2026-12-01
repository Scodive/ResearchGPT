import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveWindowsHost } from '../skills/researchgpt/scripts/lib/windows-host.mjs';
import { runProcess } from '../skills/researchgpt/scripts/lib/agent.mjs';

function nodeShim(relative, current) {
  const ext = 'SET PATHEXT=%PATHEXT:;.JS;=;%';
  return [
    '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b',
    ':start', 'SETLOCAL', 'CALL :find_dp0', '', 'IF EXIST "%dp0%\\node.exe" (',
    '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"',
    ...(current ? [] : ['  ' + ext]), ')', '',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ' +
      (current ? ext.toLowerCase() + ' & ' : '') + '"%_prog%"  "%dp0%\\' + relative + '" %*'
  ].join('\r\n') + '\r\n';
}

for (const [command, current] of [['codex', true], ['dsh', false]]) {
  test('npm ' + command + ' wrapper forwards exact arguments and stdin to Node', async t => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt windows '));
    t.after(() => fs.rm(temp, { recursive: true, force: true }));
    const base = current ? temp : path.join(temp, 'node_modules', '.bin');
    const relative = (current ? 'node_modules' : '..') + '\\@vendor\\' + command + '\\entry.cjs';
    const target = path.resolve(base, ...relative.split('\\'));
    await fs.mkdir(base, { recursive: true });
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, 'let input="";process.stdin.on("data",d=>input+=d);process.stdin.on("end",()=>console.log(JSON.stringify({args:process.argv.slice(2),input})));');
    await fs.writeFile(path.join(base, command + '.cmd'), nodeShim(relative, current));
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
    env.Path = '"' + base + '"';
    const args = ['exec', '--output-last-message', 'folder with spaces&characters', '-'];
    const launch = await resolveWindowsHost(command, args, { cwd: temp, env });
    assert.deepEqual(launch, { command: process.execPath, args: [target, ...args] });
    // Exercise the actual host entry point in the Windows CI matrix.
    const result = process.platform === 'win32'
      ? await runProcess(command, args, { env, cwd: temp, input: 'quoted idea' })
      : await runProcess(launch.command, launch.args, { env, cwd: temp, input: 'quoted idea' });
    assert.deepEqual(JSON.parse(result.stdout), { args, input:'quoted idea' });
  });
}

test('unrecognized batch scripts are declined and a native executable takes precedence', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'researchgpt-native-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const options = { cwd: dir, env: { PATH: dir } };
  await fs.writeFile(path.join(dir, 'codex.cmd'), '@echo off\r\necho custom wrapper\r\n');
  await assert.rejects(resolveWindowsHost('codex', [], options), /Unsupported Windows launcher/);
  const exe = path.join(dir, 'codex.exe');
  await fs.writeFile(exe, '');
  assert.deepEqual(await resolveWindowsHost('codex', ['--version'], options), { command:exe, args:['--version'] });
});
