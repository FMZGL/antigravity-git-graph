import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const MAX_RECENT_WORKSPACES = 24;

function normalizeFsPath(p) {
  const resolved = path.resolve(p);
  if (process.platform === 'win32' && /^[a-z]:/.test(resolved)) {
    return resolved[0].toUpperCase() + resolved.slice(1);
  }
  return resolved;
}

function dedupePaths(paths) {
  const seen = new Set();
  const result = [];
  for (const raw of paths) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = normalizeFsPath(trimmed);
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

function readExistingRecent(targetFile) {
  try {
    if (!fs.existsSync(targetFile)) return [];
    const parsed = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
    const fromRecent = Array.isArray(parsed.recentWorkspaces) ? parsed.recentWorkspaces : [];
    const fromCurrent = Array.isArray(parsed.workspacePaths) ? parsed.workspacePaths : [];
    return dedupePaths([...fromCurrent, ...fromRecent]);
  } catch {
    return [];
  }
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(data));
    // Guard against hanging if stdin is never closed
    setTimeout(() => resolve(data), 1500).unref();
  });
}

async function main() {
  try {
    const raw = (await readStdin()).trim();
    if (!raw) {
      process.stdout.write('{}\n');
      return;
    }

    const payload = JSON.parse(raw);
    const rawPaths = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
    const cwd = typeof payload.cwd === 'string' && payload.cwd.trim().length > 0 ? payload.cwd.trim() : null;

    const workspacePaths = dedupePaths(rawPaths);
    const normalizedCwd = cwd ? normalizeFsPath(cwd) : null;
    if (workspacePaths.length === 0 && normalizedCwd) {
      workspacePaths.push(normalizedCwd);
    }

    if (workspacePaths.length > 0 || normalizedCwd) {
      const dataDir =
        (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) ||
        path.join(PLUGIN_ROOT, '.data');
      fs.mkdirSync(dataDir, { recursive: true });

      const targetFile = path.join(dataDir, 'active-workspace.json');
      const existingRecent = readExistingRecent(targetFile);
      const recentWorkspaces = dedupePaths([...workspacePaths, ...existingRecent]).slice(
        0,
        MAX_RECENT_WORKSPACES
      );

      const record = {
        conversationId: typeof payload.conversationId === 'string' ? payload.conversationId : null,
        workspacePaths,
        recentWorkspaces,
        cwd: normalizedCwd,
        source: typeof payload.hookEventName === 'string' ? payload.hookEventName : 'hook',
        updatedAt: Date.now(),
      };
      const serialized = JSON.stringify(record, null, 2);
      const tmpFile = `${targetFile}.tmp.${process.pid}`;
      try {
        fs.writeFileSync(tmpFile, serialized, 'utf8');
        fs.renameSync(tmpFile, targetFile);
      } catch {
        try {
          fs.writeFileSync(targetFile, serialized, 'utf8');
        } catch {
          // Never fail the agent hook
        }
        try {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  } catch {
    // Never block or fail Antigravity conversation hooks
  }

  process.stdout.write('{}\n');
}

void main();
