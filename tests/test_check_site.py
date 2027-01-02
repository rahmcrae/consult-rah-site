"""Tests for scripts/check_site.py."""
from __future__ import annotations

from pathlib import Path

import pytest

from scripts import check_site

GOOD_HEAD = """
<title>Consult Rah</title>
<meta name="description" content="d">
<meta property="og:title" content="t">
<meta property="og:description" content="d">
<meta property="og:image" content="https://example.com/i.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="https://consult-rah.com/">
<link rel="icon" href="/favicon.ico">
<script type="application/ld+json">{"@type": "ProfessionalService"}</script>
"""


def page(body: str, head: str = GOOD_HEAD) -> str:
    return f"<!doctype html><html><head>{head}</head><body>{body}</body></html>"


@pytest.fixture
def site(tmp_path: Path) -> Path:
    (tmp_path / "favicon.ico").write_bytes(b"x")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "logo.svg").write_text("<svg/>")
    (tmp_path / "index.html").write_text(page('<a href="#top">x</a><div id="top"></div><img src="/assets/logo.svg" alt="Logo"/>'))
    (tmp_path / "404.html").write_text("<html><head><title>Not found</title></head><body><a href='/'>Home</a></body></html>")
    (tmp_path / "drum-machine.html").write_text(page("<a href='/'>Consult Rah</a>", GOOD_HEAD.replace("consult-rah.com/", "consult-rah.com/drum-machine.html")))
    for sub, up in (("lab", "../"), ("lab/beat", "../../"), ("work/site-analytics", "../../")):
        (tmp_path / sub).mkdir(parents=True, exist_ok=True)
        head = GOOD_HEAD.replace("consult-rah.com/", f"consult-rah.com/{sub}/")
        (tmp_path / sub / "index.html").write_text(page(f'<a href="{up}">Home</a><img src="{up}assets/logo.svg" alt="Logo">', head))
    locs = ["", "drum-machine.html", "lab/", "work/site-analytics/"]
    (tmp_path / "sitemap.xml").write_text(
        "<urlset>" + "".join(f"<url><loc>https://consult-rah.com/{loc}</loc></url>" for loc in locs) + "</urlset>"
    )
    return tmp_path


def test_clean_site_passes(site: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert check_site.run(site) == []
    assert check_site.main(site) == 0
    assert "passed" in capsys.readouterr().out


def test_data_todo_and_bracket_placeholders_fail(site: Path) -> None:
    (site / "index.html").write_text(page('<span data-todo="Set price">$[set price]</span><a data-todo href="/">x</a>'))
    problems = check_site.run(site)
    assert "index.html: placeholder still on the page: Set price" in problems
    assert "index.html: placeholder still on the page: <a> placeholder" in problems
    assert "index.html: placeholder text still on the page: $[set price]" in problems


def test_templates_are_ignored(site: Path) -> None:
    body = '<template><span data-todo="x">[add quote]</span><a href="#nowhere">x</a><img src="/missing.png"></template><p>ok</p>'
    (site / "index.html").write_text(page(body))
    assert check_site.run(site) == []


def test_broken_fragment_missing_file_and_alt(site: Path) -> None:
    body = '<a href="#nowhere">x</a><img src="/assets/missing.png?v=1"><link rel="stylesheet" href="//cdn.example.com/x.css"><a href="#">top</a><a href="mailto:a@b.co">m</a><a href="/">home</a><img src="assets/logo.svg" alt="ok">'
    (site / "index.html").write_text(page(body))
    problems = check_site.run(site)
    assert "index.html: link to #nowhere has no matching id" in problems
    assert "index.html: local file not found: /assets/missing.png" in problems
    assert "index.html: image has no alt text: /assets/missing.png?v=1" in problems
    assert len(problems) == 3


def test_subfolder_pages_resolve_paths_from_their_own_folder(site: Path) -> None:
    body = (
        '<a href="beat/">ok</a><a href="../">home</a><img src="/assets/logo.svg" alt="ok">'
        '<a href="../assets/logo.svg#x">ok</a>'
        '<img src="assets/logo.svg" alt="wrong folder"><a href="../nowhere/">missing folder</a>'
    )
    (site / "lab" / "index.html").write_text(page(body))
    problems = check_site.run(site)
    assert problems == [
        "lab/index.html: local file not found: assets/logo.svg",
        "lab/index.html: local file not found: ../nowhere/",
    ]


def test_folder_link_without_trailing_slash_needs_index(site: Path) -> None:
    (site / "drafts").mkdir()
    (site / "index.html").write_text(page('<a href="lab">ok</a><a href="drafts">no index</a>'))
    assert check_site.run(site) == ["index.html: local file not found: drafts"]


def test_missing_head_tags(site: Path) -> None:
    (site / "index.html").write_text(page("<p>hi</p>", head=""))
    problems = check_site.run(site)
    assert "index.html: missing <title>" in problems
    assert "index.html: missing meta og:image" in problems
    assert 'index.html: missing <link rel="canonical">' in problems
    assert "index.html: missing JSON-LD structured data" in problems


def test_invalid_json_ld(site: Path) -> None:
    head = GOOD_HEAD.replace('{"@type": "ProfessionalService"}', '{"@type": }')
    (site / "index.html").write_text(page("<p>hi</p>", head=head))
    problems = check_site.run(site)
    assert len(problems) == 1
    assert problems[0].startswith("index.html: JSON-LD is not valid JSON")


def test_missing_page_and_main_exit_code(site: Path, capsys: pytest.CaptureFixture[str]) -> None:
    (site / "404.html").unlink()
    assert check_site.run(site) == ["404.html: file not found"]
    assert check_site.main(site) == 1
    out = capsys.readouterr().out
    assert "1 problem(s)" in out and "404.html: file not found" in out


def test_meta_without_name_and_link_without_rel_are_skipped() -> None:
    scan = check_site.scan_html('<meta charset="utf-8"><link href="/x"><img src="/a.png" alt=""><div/><br/>')
    assert scan.meta == {}
    assert scan.link_rels == {}
    assert scan.images_without_alt == []


def test_unbalanced_template_close_is_safe() -> None:
    scan = check_site.scan_html("</template><p>[set price]</p>")
    assert scan.placeholders == ["[set price]"]


def test_main_uses_repo_root_by_default(monkeypatch: pytest.MonkeyPatch, site: Path) -> None:
    monkeypatch.setattr(check_site, "__file__", str(site / "scripts" / "check_site.py"))
    assert check_site.main() == 0


def test_real_repo_pages_parse() -> None:
    """The repo's own pages scan without errors (placeholders may remain until Rah fills them)."""
    root = Path(__file__).resolve().parent.parent
    problems = check_site.run(root)
    allowed = ("placeholder", "#todo-")
    assert all(any(a in p for a in allowed) for p in problems), problems


def test_sitemap_must_list_every_page(site: Path) -> None:
    sitemap = site / "sitemap.xml"
    sitemap.write_text(sitemap.read_text().replace("<url><loc>https://consult-rah.com/lab/</loc></url>", ""))
    problems = check_site.run(site)
    assert problems == ["sitemap.xml: lab/index.html (https://consult-rah.com/lab/) is not listed"]


def test_sitemap_entries_need_files_and_the_site_origin(site: Path) -> None:
    sitemap = site / "sitemap.xml"
    sitemap.write_text(sitemap.read_text().replace(
        "</urlset>",
        "<url><loc>https://consult-rah.com/gone/</loc></url><url><loc>https://example.com/</loc></url></urlset>",
    ))
    problems = check_site.run(site)
    assert "sitemap.xml: no file for https://consult-rah.com/gone/" in problems
    assert "sitemap.xml: address outside the site: https://example.com/" in problems


def test_missing_sitemap(site: Path) -> None:
    (site / "sitemap.xml").unlink()
    assert check_site.run(site) == ["sitemap.xml: file not found"]
