import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { version } from '../package.json';

// scripts/publish-mac-app.sh posts the install file with GitHub's "gh" program. Here "gh" is a
// stand-in that writes down what it was asked and answers as if the version were missing, posted
// or half posted, so nothing is ever sent to GitHub.
const root = resolve(__dirname, '..');
const script = join(root, 'scripts', 'publish-mac-app.sh');

const STAND_IN = `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_GH_DIR/asked.txt"
if [ "$1 $2" = "release view" ]; then
  # The real gh answers with one word only when asked for that one field.
  if [ "$*" != "release view $3 --json isDraft --jq .isDraft" ]; then echo "a page of text about the release"; exit 0; fi
  case "$FAKE_GH_RELEASE" in
    posted) echo false ;;
    half-posted) echo true ;;
    *) echo "release not found" >&2; exit 1 ;;
  esac
  exit 0
fi
if [ "$1 $2" = "release delete" ]; then exit "\${FAKE_GH_DELETE_EXIT:-0}"; fi
if [ "$1 $2" = "release create" ]; then
  while [ $# -gt 0 ]; do
    if [ "$1" = "--notes-file" ]; then cp "$2" "$FAKE_GH_DIR/notes.txt"; fi
    shift
  done
  exit "\${FAKE_GH_CREATE_EXIT:-0}"
fi
exit 0
`;

let dir: string;
let installFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'publish-mac-app-'));
  writeFileSync(join(dir, 'gh'), STAND_IN);
  chmodSync(join(dir, 'gh'), 0o755);
  installFile = join(dir, 'Slingin-Equipment-HUB-mac.dmg');
  writeFileSync(installFile, 'not a real install file');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Run {
  status: number;
  output: string;
  asked: string[];
  notes: string | undefined;
}

function publish(release: 'missing' | 'posted' | 'half-posted', args: string[], extra: Record<string, string> = {}): Run {
  let status = 0;
  let output = '';
  try {
    output = execFileSync('bash', [script, ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH ?? ''}`,
        FAKE_GH_DIR: dir,
        FAKE_GH_RELEASE: release,
        GITHUB_SHA: 'abc123',
        ...extra,
      },
    });
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    status = failed.status ?? 1;
    output = `${failed.stdout ?? ''}${failed.stderr ?? ''}`;
  }
  const askedFile = join(dir, 'asked.txt');
  const notesFile = join(dir, 'notes.txt');
  return {
    status,
    output,
    asked: existsSync(askedFile) ? readFileSync(askedFile, 'utf8').trim().split('\n') : [],
    notes: existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : undefined,
  };
}

const requests = (run: Run, what: string): string[] => run.asked.filter((line) => line.startsWith(`release ${what} `));

describe('publish-mac-app.sh', () => {
  test('posts a version that is not on the Releases page yet', () => {
    const run = publish('missing', [installFile, '12.0']);

    expect(run.status).toBe(0);
    const created = requests(run, 'create');
    expect(created).toHaveLength(1);
    expect(created[0]).toContain(`release create v${version} ${installFile} `);
    expect(created[0]).toContain('--target abc123');
    expect(created[0]).toContain(`--title Slingin Equipment HUB ${version}`);
    expect(created[0]).toContain('--latest');
    // Posted for everyone to see, not kept back as a draft.
    expect(created[0]).not.toContain('--draft');
    expect(requests(run, 'delete')).toEqual([]);
  });

  test('heads the notes with the oldest macOS it was told, then the install steps', () => {
    const run = publish('missing', [installFile, '12.0']);

    const steps = readFileSync(join(root, 'docs', 'install-on-a-mac.md'), 'utf8');
    expect(run.notes).toBe(`For Macs with macOS 12.0 or newer, Apple silicon or Intel.\n\n${steps}`);
  });

  test('leaves the macOS line out when it was not told one', () => {
    const run = publish('missing', [installFile]);

    expect(run.status).toBe(0);
    expect(run.notes).toBe(readFileSync(join(root, 'docs', 'install-on-a-mac.md'), 'utf8'));
  });

  test('leaves a version that is already posted alone', () => {
    const run = publish('posted', [installFile, '12.0']);

    expect(run.status).toBe(0);
    expect(run.output).toContain(`Version ${version} is already posted`);
    expect(requests(run, 'create')).toEqual([]);
    expect(requests(run, 'delete')).toEqual([]);
  });

  test('clears away a half-posted version, then posts it again', () => {
    const run = publish('half-posted', [installFile, '12.0']);

    expect(run.status).toBe(0);
    const order = run.asked.filter((line) => /^release (delete|create) /.test(line)).map((line) => line.split(' ')[1]);
    expect(order).toEqual(['delete', 'create']);
    expect(requests(run, 'delete')[0]).toBe(`release delete v${version} --yes`);
  });

  test('fails, and posts nothing, when a half-posted version cannot be cleared away', () => {
    const run = publish('half-posted', [installFile, '12.0'], { FAKE_GH_DELETE_EXIT: '1' });

    expect(run.status).not.toBe(0);
    expect(requests(run, 'create')).toEqual([]);
  });

  test('fails when GitHub refuses the post', () => {
    const run = publish('missing', [installFile, '12.0'], { FAKE_GH_CREATE_EXIT: '1' });

    expect(run.status).not.toBe(0);
    expect(run.output).not.toContain('Posted version');
  });

  test('asks GitHub for nothing when the install file is not there', () => {
    const run = publish('missing', [join(dir, 'no-such-file.dmg'), '12.0']);

    expect(run.status).not.toBe(0);
    expect(run.output).toContain('no install file at');
    expect(run.asked).toEqual([]);
  });

  test('asks GitHub for nothing when it is not told which file to post', () => {
    const run = publish('missing', []);

    expect(run.status).not.toBe(0);
    expect(run.asked).toEqual([]);
  });
});
