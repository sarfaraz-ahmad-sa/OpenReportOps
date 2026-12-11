#!/usr/bin/env node
/**
 * Asserts that a clean actually removed every generated `dist/` directory.
 *
 * Why this exists: `verify:clean` is only meaningful if the clean step really emptied the tree. If a
 * workspace member were added without a `clean` script, or with one that pointed somewhere else, the
 * clean would silently do nothing, `verify` would pass against stale artifacts, and the command would
 * look like it had detected nothing wrong — which is the opposite of its purpose.
 *
 * So the check is two assertions, both fail-loud:
 *
 * 1. Every workspace member declares a `clean` script, so nothing can be skipped.
 * 2. No `dist/` directory remains after cleaning, so a clean script that does not work is caught.
 *
 * Written with no dependencies and no shell calls, so it behaves identically on macOS, Linux, and
 * Windows.
 */
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const WORKSPACE_GROUPS = ['packages', 'apps', 'adapters'];
const repoRoot = path.resolve(import.meta.dirname, '..');

/** Reads the workspace members that are expected to declare a clean script. */
function workspaceMembers() {
  const members = [];
  for (const group of WORKSPACE_GROUPS) {
    const groupPath = path.join(repoRoot, group);
    if (!existsSync(groupPath)) continue;
    for (const entry of readdirSync(groupPath)) {
      const manifestPath = path.join(groupPath, entry, 'package.json');
      if (!existsSync(manifestPath)) continue;
      members.push({
        dir: `${group}/${entry}`,
        absolute: path.join(groupPath, entry),
        manifest: JSON.parse(readFileSync(manifestPath, 'utf8')),
      });
    }
  }
  return members.sort((left, right) => left.dir.localeCompare(right.dir));
}

const members = workspaceMembers();
const problems = [];

if (members.length === 0) {
  problems.push('No workspace members were found. Is this the repository root?');
}

for (const member of members) {
  const clean = member.manifest.scripts?.clean;
  if (typeof clean !== 'string' || clean.trim() === '') {
    problems.push(
      `${member.dir}: has no "clean" script, so its build output would survive a clean.`,
    );
  }

  if (existsSync(path.join(member.absolute, 'dist'))) {
    problems.push(`${member.dir}: dist/ still exists after cleaning.`);
  }
}

if (problems.length > 0) {
  process.stderr.write(
    [
      'Clean verification cannot be trusted: the tree is not actually clean.',
      '',
      ...problems.map((problem) => `  - ${problem}`),
      '',
      'verify:clean is designed to run the gates against a tree with no build output, so that a gate',
      'which depends on a prior build is reported as a failure instead of passing silently. Each',
      'problem above defeats that, so this check fails rather than continue.',
      '',
    ].join('\n'),
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Confirmed a clean tree: ${members.length} workspace members, none with a dist/ directory.\n`,
  );
}
