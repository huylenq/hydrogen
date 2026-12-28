#!/usr/bin/env python3
"""Preview a T3 merge without changing the index, checkout or branch."""

import argparse
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
CATALOG = re.compile(r"apps/(web|mobile|desktop)/src/i18n/translations/[a-zA-Z0-9-]+\.json")
ENTRY_POINTS = {
    "apps/web/src/components/ChatView.tsx": (
        "useHuyChatIntegration(", "useHuyChatFocus(", "useLiveVoice(",
        "voice.onShortcut", "voice.startButton", "voice.pill",
    ),
    "apps/web/src/components/chat/ChatComposer.tsx": ("props.liveVoiceStart", "props.liveVoicePill"),
    "apps/web/src/components/CommandPalette.tsx": ("liveVoiceAction(",),
    "apps/web/src/components/ModalKeyboard.tsx": ("toggleModalVoice(",),
    "apps/server/src/orchestration-v2/Orchestrator.ts": ("voice.start", "voice.stop"),
}


def git(*args, allowed=(0,)):
    result = subprocess.run(["git", *args], cwd=ROOT, stdout=subprocess.PIPE, text=True)
    if result.returncode not in allowed:
        result.check_returncode()
    return result.stdout


def commit(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").strip()


def merge_catalog(base, ours, theirs):
    """A deletion counts as a change. Keep upstream ordering and add fork-only keys last."""
    missing = object()
    merged = {}
    conflicts = []
    for key in dict.fromkeys([*theirs, *ours, *base]):
        before = base.get(key, missing)
        left = ours.get(key, missing)
        right = theirs.get(key, missing)
        if left == right or left == before:
            value = right
        elif right == before:
            value = left
        else:
            conflicts.append(key)
            continue
        if value is not missing:
            merged[key] = value
    return merged, conflicts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", help="fetched T3 commit, branch or tag")
    parser.add_argument("--ours", default="HEAD", help="committed Hydrogen revision")
    parser.add_argument("--catalogs", type=Path, help="export cleanly merged catalogs to a NEW directory")
    args = parser.parse_args()
    ours, theirs = commit(args.ours), commit(args.upstream)
    base = git("merge-base", ours, theirs).strip()
    result = git("merge-tree", "--write-tree", "--name-only", "--no-messages", "-z",
                 ours, theirs, allowed=(0, 1))
    tree, *paths = result.rstrip("\0").split("\0")
    conflicts = set(paths)
    clean = {}
    divergent = {}
    for path in sorted(conflicts):
        if not CATALOG.fullmatch(path):
            continue
        # Whole-file additions and deletions require a decision about the locale.
        if not all(git("ls-tree", ref, "--", path) for ref in (base, ours, theirs)):
            continue
        merged, keys = merge_catalog(*(json.loads(git("show", f"{ref}:{path}"))
                                       for ref in (base, ours, theirs)))
        if keys:
            divergent[path] = keys
        else:
            clean[path] = merged

    if args.catalogs:
        args.catalogs.mkdir()
        for path, values in clean.items():
            target = args.catalogs / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(values, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # A clean textual merge may still leave imports of the retired contracts barrel.
    exports = json.loads(git("show", f"{theirs}:packages/contracts/package.json"))["exports"]
    imports = []
    if "." not in exports:
        # Inspect only the fork's additions to the merged tree. Searching an entire
        # partial clone can fetch thousands of unrelated upstream blobs.
        changed = git("diff", "--name-only", "--no-renames", "--diff-filter=AM", "-z", theirs, tree,
                      "--", "apps/**/*.ts", "apps/**/*.tsx", "packages/**/*.ts", "packages/**/*.tsx")
        candidates = sorted(set(changed.split("\0")) - conflicts - {""})
        if candidates:
            hits = git("grep", "-l", "-z", "-E", """['"]@t3tools/contracts['"]""", tree,
                       "--", *candidates, allowed=(0, 1))
            imports = [hit.removeprefix(tree + ":") for hit in hits.split("\0") if hit]

    # Look for calls and mounted controls, not just their imports. A conflict marker
    # can preserve both versions, so always require review of a conflicted host.
    entries = {}
    for path, needles in ENTRY_POINTS.items():
        if path in conflicts:
            entries[path] = "review conflict"
            continue
        source = git("show", f"{tree}:{path}") if git("ls-tree", tree, "--", path) else ""
        absent = [text for text in needles if text not in source]
        entries[path] = {"missing": absent} if absent else "present"

    print(json.dumps({
        "ours": ours, "upstream": theirs, "base": base,
        "conflictCount": len(conflicts),
        "manualConflicts": sorted(conflicts - clean.keys()),
        "mergeableCatalogs": list(clean),
        "divergentTranslationKeys": divergent,
        "removedContractsImportsOutsideConflicts": sorted(imports),
        "entryPoints": entries,
    }, indent=2))


if __name__ == "__main__":
    main()
