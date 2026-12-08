import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

function normalizeFsPath(p) {
  const resolved = path.resolve(p);
  if (process.platform === 'win32' && /^[a-z]:/.test(resolved)) {
    return resolved[0].toUpperCase() + resolved.slice(1);
  }
  return resolved;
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
    const rawPaths = Array.isArray(payload.workspacePaths)
      ? payload.workspacePaths.filter((p) => typeof p === 'string' && p.trim().length > 0)
      : [];
    const cwd = typeof payload.cwd === 'string' && payload.cwd.trim().length > 0 ? payload.cwd.trim() : null;

    const seen = new Set();
    const workspacePaths = [];
    for (const p of rawPaths) {
      const normalized = normalizeFsPath(p.trim());
      const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
      if (!seen.has(key)) {
        seen.add(key);
        workspacePaths.push(normalized);
      }
    }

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
      const record = {
        conversationId: typeof payload.conversationId === 'string' ? payload.conversationId : null,
        workspacePaths,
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
