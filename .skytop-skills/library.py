#!/usr/bin/env python3
"""On-demand skill library for a project (stdlib only; also copied to <project>/.skytop-skills/library.py).

Claude Code puts the name and description of every `.claude/skills/*/SKILL.md` in the context of every
session. Reference packs (dozens of third-party guides) cost thousands of tokens there even when unused.
`apply` moves such skills, byte for byte, to `.claude/skill-library/<name>/` (not loaded at startup) and
writes one small index skill per group that tells the agent which guide to read. `check` proves that the
moved skills are unchanged (folder hash, the same v2 hash as `skills-lock.json` of vercel-labs/skills),
that none is back in `.claude/skills/`, that each appears in its index and that nothing else is in the
library.

  python3 tools/skill_library.py apply  --project ../repo --spec libraries/<profile>.json [--dry-run]
  python3 tools/skill_library.py check  --project ../repo
  python3 -I .skytop-skills/library.py check            (inside the project, e.g. in CI)

After an upstream update re-installs a skill in `.claude/skills/` (e.g. `npx skills add`), `check` fails until
`apply` is run again with the same spec: it replaces the library copy and records the new hash.

`apply` refuses projects with their own skill system, registry-managed skills (they are verified in
place), skills that a subagent preloads (`skills:` in `.claude/agents/*.md`) and skills that the project
reaches by path (`.claude/skills/<name>/...` outside the skill) unless the spec sets `rewrite_paths`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess  # nosec B404 - fixed git argv, no shell
import sys

SKILLS = ".claude/skills"
LIBRARY = ".claude/skill-library"
MANIFEST = ".skytop-skills/library.json"
OWN_SKILL_SYSTEMS = ("tools/skills.lock.json", "orchestrator/config/skills.json", "orchestrator/config/skills.lock.json")
EXCLUDED_DIRS = {".git", "__pycache__", "__pypackages__"}


def folder_hash(folder: pathlib.Path) -> str:
    """sha256 over path-sorted files framed as `path NUL len NUL content` (CRLF->LF in text); symlinks refused."""
    entries = []
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDED_DIRS)
        for d in dirs:
            if (pathlib.Path(root) / d).is_symlink():
                raise ValueError(f"symlink in skill: {pathlib.Path(root) / d}")
        for f in files:
            p = pathlib.Path(root) / f
            if p.is_symlink():
                raise ValueError(f"symlink in skill: {p}")
            if f == "metadata.json":
                continue
            data = p.read_bytes()
            if b"\0" not in data:
                data = data.replace(b"\r\n", b"\n")
            entries.append((p.relative_to(folder).as_posix().encode(), data))
    h = hashlib.sha256()
    for path, data in sorted(entries):
        h.update(path + b"\0" + str(len(data)).encode() + b"\0" + data)
    return h.hexdigest()


def frontmatter(md: pathlib.Path) -> dict:
    text = md.read_text(errors="replace")
    if not text.startswith("---"):
        return {}
    out, key = {}, None
    for line in text.split("\n---", 1)[0].splitlines()[1:]:
        m = re.match(r"^([A-Za-z_-]+):\s*(.*)$", line)
        if m:
            key = m.group(1)
            out[key] = m.group(2).strip()
        elif key and line[:1] in (" ", "\t"):
            out[key] = (out[key] + " " + line.strip()).strip()
    for k, v in out.items():
        v = re.sub(r"^[>|][-+]?\s*", "", v)
        out[k] = v[1:-1] if len(v) > 1 and v[0] == v[-1] and v[0] in "\"'" else v
    return out


def summary(description: str, limit: int = 110) -> str:
    first = re.split(r"(?<=[.!?])\s", description, maxsplit=1)[0].strip()
    if len(first) > limit:
        first = first[:limit].rsplit(" ", 1)[0].rstrip(",;:-") + "…"
    return first.replace("|", "/")


def index_markdown(name: str, spec: dict, rows: list[tuple[str, str]]) -> str:
    lines = ["---", f"name: {name}", f"description: {json.dumps(spec['description'], ensure_ascii=False)}", "---", "",
             f"# {spec.get('title', name)} (índex)", "",
             f"Aquestes guies són a `{LIBRARY}/<tema>/SKILL.md` i no es carreguen a l'inici. Llegeix només la del tema "
             f"de la tasca. Si una guia en cita una altra («la skill X», `../X/`), és `{LIBRARY}/X/SKILL.md`; els "
             "fitxers i scripts que esmenta són a la seva carpeta.", ""]
    if spec.get("note"):
        lines += [spec["note"], ""]
    lines += ["| Tema | Quan |", "| --- | --- |"]
    lines += [f"| `{skill}` | {text} |" for skill, text in rows]
    return "\n".join(lines) + "\n"


def tracked_text_files(project: pathlib.Path) -> list[pathlib.Path]:
    r = subprocess.run(["git", "-C", str(project), "ls-files", "-z"], capture_output=True, check=True)  # nosec B603 B607
    return [project / p for p in r.stdout.decode().split("\0") if p]


def agent_preloads(project: pathlib.Path) -> set[str]:
    names: set[str] = set()
    for md in (project / ".claude" / "agents").glob("*.md"):
        head = md.read_text(errors="replace").split("\n---", 1)[0]
        m = re.search(r"^skills:\s*(.*)$((?:\n[ \t]+-.*)*)", head, re.M)
        if m:
            names |= {x.strip(" -'\"[]") for x in re.split(r"[,\n]", m.group(1) + m.group(2)) if x.strip(" -'\"[]")}
    return names


def apply(project: pathlib.Path, spec: dict, dry_run: bool = False) -> int:
    errors = []
    for marker in OWN_SKILL_SYSTEMS:
        if (project / marker).exists():
            print(f"REFUSED: {project} has its own skill system ({marker}); optimise it with its own tools")
            return 2
    lock = project / ".skytop-skills.lock.json"
    managed = {e["dest"] for e in json.loads(lock.read_text())["installed"]} if lock.is_file() else set()
    preloaded = agent_preloads(project)
    manifest_path = project / MANIFEST
    manifest = json.loads(manifest_path.read_text()) if manifest_path.is_file() else {"version": 1, "library": LIBRARY, "indexes": {}, "skills": {}}
    rewrite = bool(spec.get("rewrite_paths"))
    moves: dict[str, str] = {}
    for index, ispec in spec["indexes"].items():
        if (project / SKILLS / index).exists() and index not in manifest["indexes"]:
            errors.append(f"{index}: an index cannot replace an existing skill")
        for skill in ispec["skills"]:
            src = project / SKILLS / skill
            if not (src / "SKILL.md").is_file():
                errors.append(f"{skill}: not in {SKILLS}")
            elif f"{SKILLS}/{skill}" in managed:
                errors.append(f"{skill}: registry-managed, verified in place by .skytop-skills/verify.py")
            elif skill in preloaded:
                errors.append(f"{skill}: preloaded by a subagent (skills: in .claude/agents)")
            moves[skill] = index
    refs: dict[pathlib.Path, list[str]] = {}
    for f in tracked_text_files(project):
        rel = f.relative_to(project).as_posix()
        if not f.is_file():
            continue
        try:
            text = f.read_text()
        except (UnicodeDecodeError, OSError):
            continue
        inside = next((s for s in moves if rel.startswith(f"{SKILLS}/{s}/")), None)
        if inside:
            # Third-party content is moved byte for byte: a skill that reaches itself or another skill by an
            # absolute .claude/skills path would break, so it stays where it is.
            if re.search(r"\.claude/skills/", text):
                errors.append(f"{inside}: {rel} uses .claude/skills/ paths, keep it in {SKILLS}")
            continue
        hit = [s for s in moves if f"{SKILLS}/{s}/" in text or f"{SKILLS}/{s}`" in text]
        if hit:
            refs[f] = hit
    if refs and not rewrite:
        for f, hit in refs.items():
            errors.append(f"{f.relative_to(project)} reaches {', '.join(hit)} by path (set rewrite_paths)")
    if errors:
        print("REFUSED:\n  " + "\n  ".join(errors))
        return 2
    if dry_run:
        print(f"would move {len(moves)} skill(s) into {len(spec['indexes'])} index(es); paths rewritten in {len(refs)} file(s)")
        return 0
    rows: dict[str, list[tuple[str, str]]] = {i: [] for i in spec["indexes"]}
    (project / LIBRARY).mkdir(parents=True, exist_ok=True)
    for skill, index in moves.items():
        fm = frontmatter(project / SKILLS / skill / "SKILL.md")
        text = spec["indexes"][index].get("rows", {}).get(skill) or summary(fm.get("description", ""))
        rows[index].append((skill, text))
        if (project / LIBRARY / skill).exists():  # re-applied after an upstream update re-installed it
            subprocess.run(["git", "-C", str(project), "rm", "-r", "-q", f"{LIBRARY}/{skill}"], check=True)  # nosec B603 B607
            shutil.rmtree(project / LIBRARY / skill, ignore_errors=True)
        subprocess.run(["git", "-C", str(project), "mv", f"{SKILLS}/{skill}", f"{LIBRARY}/{skill}"], check=True)  # nosec B603 B607
        manifest["skills"][skill] = {"index": index, "sha256": folder_hash(project / LIBRARY / skill)}
    for f, hit in refs.items():
        text = f.read_text()
        for s in hit:
            text = text.replace(f"{SKILLS}/{s}/", f"{LIBRARY}/{s}/").replace(f"{SKILLS}/{s}`", f"{LIBRARY}/{s}`")
        f.write_text(text)
    for index, ispec in spec["indexes"].items():
        merged = {s: t for s, t in manifest["indexes"].get(index, {}).get("rows", [])}
        merged.update(dict(rows[index]))
        all_rows = sorted(merged.items())
        manifest["indexes"][index] = {"rows": all_rows}
        d = project / SKILLS / index
        d.mkdir(parents=True, exist_ok=True)
        (d / "SKILL.md").write_text(index_markdown(index, ispec, all_rows))
    manifest_path.parent.mkdir(exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    shutil.copyfile(pathlib.Path(__file__).resolve(), project / ".skytop-skills" / "library.py")
    print(f"moved {len(moves)} skill(s) into {len(spec['indexes'])} index(es); paths rewritten in {len(refs)} file(s)")
    return check(project)


def check(project: pathlib.Path) -> int:
    manifest_path = project / MANIFEST
    if not manifest_path.is_file():
        print("no on-demand skill library")
        return 0
    manifest = json.loads(manifest_path.read_text())
    lib = project / manifest.get("library", LIBRARY)
    upstream = {}
    if (project / "skills-lock.json").is_file():
        upstream = json.loads((project / "skills-lock.json").read_text()).get("skills", {})
    errors = []
    indexes = {}
    for index in manifest["indexes"]:
        md = project / SKILLS / index / "SKILL.md"
        if md.is_file():
            indexes[index] = md.read_text()
        else:
            errors.append(f"index {index}: missing {SKILLS}/{index}/SKILL.md")
    for skill, entry in manifest["skills"].items():
        if (project / SKILLS / skill).exists():
            errors.append(f"{skill}: is in {SKILLS} and would load at startup")
        folder = lib / skill
        if not (folder / "SKILL.md").is_file():
            errors.append(f"{skill}: missing from the library")
            continue
        try:
            digest = folder_hash(folder)
        except ValueError as e:
            errors.append(f"{skill}: {e}")
            continue
        if digest != entry["sha256"]:
            errors.append(f"{skill}: content changed")
        if skill in upstream and upstream[skill].get("computedHash") not in (None, "", digest):
            errors.append(f"{skill}: does not match skills-lock.json")
        if entry["index"] in indexes and f"| `{skill}` |" not in indexes[entry["index"]]:
            errors.append(f"{skill}: not listed in index {entry['index']}")
    if lib.is_dir():
        for d in lib.iterdir():
            if d.name not in manifest["skills"]:
                errors.append(f"{lib.relative_to(project)}/{d.name}: not in {MANIFEST}")
    if errors:
        print("\n".join(errors))
        return 1
    print(f"on-demand skill library: {len(manifest['skills'])} skill(s) intact, outside startup, indexed in {len(indexes)}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("command", choices=["apply", "check"], nargs="?", default="check")
    ap.add_argument("--project", default=".")
    ap.add_argument("--spec")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    project = pathlib.Path(a.project).resolve()
    if a.command == "apply":
        if not a.spec:
            ap.error("apply needs --spec")
        return apply(project, json.loads(pathlib.Path(a.spec).read_text()), a.dry_run)
    return check(project)


if __name__ == "__main__":
    sys.exit(main())
