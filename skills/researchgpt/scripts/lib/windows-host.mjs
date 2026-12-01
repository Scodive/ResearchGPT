import path from 'node:path';
import { promises as fs } from 'node:fs';

// npm's cmd-shim moved its PATHEXT adjustment from the ELSE branch onto the
// final command line. Recognize both Node launchers, without interpreting CMD.
const pathExt = 'SET PATHEXT=%PATHEXT:;.JS;=;%';
const nodeLauncher = [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start',
  'SETLOCAL', 'CALL :find_dp0', 'IF EXIST "%dp0%\\node.exe" (',
  'SET "_prog=%dp0%\\node.exe"', ') ELSE (', 'SET "_prog=node"', ')'
].join('\n').toLowerCase();

function npmTarget(text) {
  const lines = text.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const call = lines.pop() || '';
  const header = lines.filter(line => line.toLowerCase() !== pathExt.toLowerCase());
  if (header.join('\n').toLowerCase() !== nodeLauncher) return;
  const forward = /^endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & (?:set PATHEXT=%PATHEXT:;\.JS;=;% & )?"%_prog%"\s+"%dp0%\\([^"\r\n]+)" %\*$/i.exec(call);
  if (!forward) return;
  const parts = forward[1].split('\\');
  if (parts.length < 3 || !['node_modules', '..'].includes(parts[0])) return;
  if (parts.slice(1).some(part => !part || part === '.' || part === '..' || /[<>:"/|?*%\x00-\x1f]/.test(part))) return;
  return parts;
}

async function fileInfo(filename) {
  try { return await fs.stat(filename); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
    throw error;
  }
}

export async function resolveWindowsHost(command, args, { cwd, env }) {
  const pathKey = Object.keys(env).sort().find(key => key.toUpperCase() === 'PATH');
  for (const entry of (env[pathKey] || '').split(';').filter(Boolean)) {
    const dir = path.resolve(cwd || process.cwd(), entry.replace(/^"(.*)"$/, '$1'));
    const exe = path.join(dir, command + '.exe');
    if ((await fileInfo(exe))?.isFile()) return { command: exe, args };
    const shim = path.join(dir, command + '.cmd');
    const info = await fileInfo(shim);
    if (!info?.isFile()) continue;
    const parts = info.size <= 16384 && npmTarget(await fs.readFile(shim, 'utf8'));
    if (!parts) throw new Error('Unsupported Windows launcher for ' + command + '. Use the npm CLI or a native .exe.');
    const target = path.resolve(dir, ...parts);
    if (!(await fileInfo(target))?.isFile()) throw new Error('The npm entry point for ' + command + ' is missing. Reinstall the host CLI.');
    return { command: process.execPath, args: [target, ...args] };
  }
  return { command, args };
}
