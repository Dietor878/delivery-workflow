#!/usr/bin/env bash
# Comprueba en Git Bash que un worktree con espacios lee el .env principal.
set -euo pipefail

project=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/windows-worktree-XXXXXX")
trap 'rm -rf -- "$work"' EXIT

git init -q --bare -b staging "$work/origin.git"
git clone -q "$work/origin.git" "$work/repo with spaces" 2>/dev/null
cd "$work/repo with spaces"
git config user.name Test
git config user.email test@example.com
git switch -q -c staging
printf '.env\n' >.gitignore
git add .gitignore
git commit -q -m init
git push -q origin staging

destination="$work/worktree with spaces"
bash "$project/.apm/skills/manage-branch/scripts/manage-branch.sh" 12 test windows-worktree --worktree="$destination" >/dev/null
test "$(git -C "$destination" branch --show-current)" = 12-test-windows-worktree
test ! -e "$destination/.env"

# El token aparece después de crear el worktree y debe seguir la copia principal.
printf 'FORGE_TOKEN=first-fixture\n' >.env
cd "$destination"
source "$project/.apm/skills/check-status/scripts/gh.sh"
load_github_token
test "$GH_TOKEN" = first-fixture
printf 'FORGE_TOKEN=second-fixture\n' >"$work/repo with spaces/.env"
load_github_token
test "$GH_TOKEN" = second-fixture

echo 'Windows worktree smoke test passed.'
