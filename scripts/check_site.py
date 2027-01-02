"""Pre-publish checks for the static site.

Run before merging to main (CI runs it too):

    uv run python scripts/check_site.py            # checks every page listed in PAGES

It fails (exit code 1) and lists every problem when:
- a placeholder is still on a page: any element with a ``data-todo`` attribute,
  or text such as ``$[set price]`` (square-bracket placeholders);
- a required head tag is missing (title, description, canonical, Open Graph image,
  Twitter card, favicon) or the JSON-LD block isn't valid JSON;
- an in-page link (``href="#id"``) points at an id that doesn't exist;
- a local file (a relative or root-relative ``src``/``href``) doesn't exist in the repo.
  Relative paths resolve from the page's own folder, root-relative ones from the repo root,
  and a link to a folder (``lab/``) needs that folder's ``index.html``;
- an image has no ``alt`` attribute;
- ``sitemap.xml`` is missing a page's canonical address, or lists an address with no
  matching file (search engines find new pages through the sitemap, so a page left out
  is slower to show up in search).

Anything inside a ``<template>`` element is ignored: templates are drafts that the
browser never shows (the proof and resources sections live there until they're ready).
"""
from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path

PLACEHOLDER_RE = re.compile(r"\$?\[(?:set|paste|add|your)[^\]]*\]", re.IGNORECASE)
SCHEME_RE = re.compile(r"^[a-z][a-z0-9+.-]*:", re.IGNORECASE)
VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


@dataclass
class PageScan:
    """Everything the checks need from one HTML page, outside <template> elements."""

    ids: set[str] = field(default_factory=set)
    fragment_links: list[str] = field(default_factory=list)
    local_refs: list[str] = field(default_factory=list)
    todos: list[str] = field(default_factory=list)
    placeholders: list[str] = field(default_factory=list)
    images_without_alt: list[str] = field(default_factory=list)
    meta: dict[str, str] = field(default_factory=dict)
    link_rels: dict[str, str] = field(default_factory=dict)
    title: str = ""
    json_ld: list[str] = field(default_factory=list)


class _Scanner(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.scan = PageScan()
        self._template_depth = 0
        self._in_title = False
        self._in_json_ld = False
        self._json_buf: list[str] = []

    # HTMLParser calls this for <tag/> too; treat it like a start tag.
    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "template":
            self._template_depth += 1
            return
        if self._template_depth:
            return
        a = {k: (v or "") for k, v in attrs}
        if "id" in a:
            self.scan.ids.add(a["id"])
        if "data-todo" in a:
            self.scan.todos.append(a["data-todo"] or f"<{tag}> placeholder")
        for attr in ("href", "src"):
            value = a.get(attr, "")
            if value.startswith("#"):
                if len(value) > 1:
                    self.scan.fragment_links.append(value[1:])
            elif value and not SCHEME_RE.match(value) and not value.startswith("//"):
                path = value.split("#", 1)[0].split("?", 1)[0]
                if path.strip("/"):
                    self.scan.local_refs.append(path)
        if tag == "img" and "alt" not in a:
            self.scan.images_without_alt.append(a.get("src", "(no src)"))
        if tag == "meta":
            key = a.get("name") or a.get("property")
            if key:
                self.scan.meta[key] = a.get("content", "")
        if tag == "link" and a.get("rel"):
            for rel in a["rel"].split():
                self.scan.link_rels.setdefault(rel, a.get("href", ""))
        if tag == "title":
            self._in_title = True
        if tag == "script" and a.get("type") == "application/ld+json":
            self._in_json_ld = True
            self._json_buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag == "template":
            self._template_depth = max(0, self._template_depth - 1)
            return
        if self._template_depth:
            return
        if tag == "title":
            self._in_title = False
        if tag == "script" and self._in_json_ld:
            self._in_json_ld = False
            self.scan.json_ld.append("".join(self._json_buf))

    def handle_data(self, data: str) -> None:
        if self._template_depth:
            return
        if self._in_title:
            self.scan.title += data
        if self._in_json_ld:
            self._json_buf.append(data)
            return
        self.scan.placeholders.extend(m.group(0) for m in PLACEHOLDER_RE.finditer(data))


def scan_html(html: str) -> PageScan:
    scanner = _Scanner()
    scanner.feed(html)
    scanner.close()
    return scanner.scan


REQUIRED_META = ("description", "og:title", "og:description", "og:image", "twitter:card")
REQUIRED_LINKS = ("canonical", "icon")


def resolve_ref(ref: str, page: Path, repo_root: Path) -> Path:
    """Map a local src/href to the file it serves: root-relative from the repo root,
    relative from the page's folder, and a folder to its index.html."""
    base = repo_root if ref.startswith("/") else page.parent
    target = base / ref.lstrip("/")
    if ref.endswith("/") or target.is_dir():
        target = target / "index.html"
    return target


def check_page(path: Path, repo_root: Path, *, require_head: bool = True) -> list[str]:
    """Return a list of human-readable problems for one page (empty when it passes)."""
    scan = scan_html(path.read_text(encoding="utf-8"))
    name = path.relative_to(repo_root).as_posix()
    problems: list[str] = []

    problems += [f"{name}: placeholder still on the page: {t}" for t in scan.todos]
    problems += [f"{name}: placeholder text still on the page: {p}" for p in scan.placeholders]
    problems += [f"{name}: link to #{f} has no matching id" for f in scan.fragment_links if f not in scan.ids]
    problems += [f"{name}: image has no alt text: {s}" for s in scan.images_without_alt]
    for ref in scan.local_refs:
        if not resolve_ref(ref, path, repo_root).is_file():
            problems.append(f"{name}: local file not found: {ref}")

    if not scan.title.strip():
        problems.append(f"{name}: missing <title>")
    if require_head:
        problems += [f"{name}: missing meta {m}" for m in REQUIRED_META if not scan.meta.get(m)]
        problems += [f'{name}: missing <link rel="{r}">' for r in REQUIRED_LINKS if not scan.link_rels.get(r)]
        if not scan.json_ld:
            problems.append(f"{name}: missing JSON-LD structured data")
    for block in scan.json_ld:
        try:
            json.loads(block)
        except json.JSONDecodeError as err:
            problems.append(f"{name}: JSON-LD is not valid JSON ({err.msg}, line {err.lineno})")
    return problems


PAGES = (
    ("index.html", True),
    ("404.html", False),
    ("drum-machine.html", True),
    ("lab/index.html", True),
    ("work/site-analytics/index.html", True),
)


SITE_ORIGIN = "https://consult-rah.com"
LOC_RE = re.compile(r"<loc>\s*([^<\s]+)\s*</loc>")


def check_sitemap(repo_root: Path, canonicals: dict[str, str]) -> list[str]:
    """Every indexable page's canonical address is in sitemap.xml, and every address
    in sitemap.xml is a file in the repo. ``canonicals`` maps page name to canonical URL."""
    sitemap = repo_root / "sitemap.xml"
    if not sitemap.is_file():
        return ["sitemap.xml: file not found"]
    locs = LOC_RE.findall(sitemap.read_text(encoding="utf-8"))
    problems = [f"sitemap.xml: {name} ({url}) is not listed" for name, url in canonicals.items() if url not in locs]
    for loc in locs:
        if not loc.startswith(SITE_ORIGIN + "/"):
            problems.append(f"sitemap.xml: address outside the site: {loc}")
        elif not resolve_ref(loc[len(SITE_ORIGIN):], repo_root / "sitemap.xml", repo_root).is_file():
            problems.append(f"sitemap.xml: no file for {loc}")
    return problems


def run(repo_root: Path) -> list[str]:
    problems: list[str] = []
    canonicals: dict[str, str] = {}
    for page, require_head in PAGES:
        path = repo_root / page
        if not path.is_file():
            problems.append(f"{page}: file not found")
            continue
        problems += check_page(path, repo_root, require_head=require_head)
        if require_head:
            canonical = scan_html(path.read_text(encoding="utf-8")).link_rels.get("canonical")
            if canonical:
                canonicals[page] = canonical
    problems += check_sitemap(repo_root, canonicals)
    return problems


def main(repo_root: Path | None = None) -> int:
    repo_root = repo_root or Path(__file__).resolve().parent.parent
    problems = run(repo_root)
    if problems:
        print(f"{len(problems)} problem(s) to fix before publishing:")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("Site checks passed.")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
