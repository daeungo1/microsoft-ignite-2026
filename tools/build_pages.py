#!/usr/bin/env python3
"""Generate catalog views and site indexes from catalog/sessions.json + catalog/triage.yml + note frontmatter.

Outputs (all generated — never edit by hand):
  catalog/SESSIONS.md        GitHub-browsable list of every session, grouped by session type
  docs/catalog/sessions.json compact data for the site's session explorer
  docs/sessions/index.md     written notes as cards (what each note covers), grouped by keynote / customer story / topic
  docs/sessions/notes.json   per-note facts for the note page: meta card, Related sessions teaser cards (small; avoids loading sessions.json)
  docs/index.md              per-pillar catalog topic links between <!-- gen:pillar-* --> markers
  docs/llms.txt              site map for AI engines/agents (llms.txt format) — GEO
  docs/llms-full.txt         every note as clean text with URL, session and sources — GEO

`--check` exits non-zero when any output is stale (used in CI).
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from catalog_lib import (  # noqa: E402
    CATALOG_DIR, DOCS_DIR, NOTES_DIR, ROOT, fence_step, load_catalog, load_speakers, load_triage, note_code, note_files, parse_note,
)

TYPE_ORDER = ["Keynote", "Breakout", "Theater", "Lightning Talk", "Table Talk", "Lab", "Digital Lab",
              "Pre-recorded", "Broadcast Stage", "Innovation Session"]
PROGRESS = {  # key: (emoji, label)
    "done": ("✅", "완료"), "review": ("🔍", "검토 중"), "draft": ("✍️", "작성 중"),
    "hold": ("⏸️", "보류"), "skip": ("➖", "제외"), "todo": ("·", "미검토"),
}


CUSTOMER_STORY_TAG = "customer-story"
CUSTOMER_STORY_GROUP = "고객 사례"
LEADING_GROUPS = ["Keynote", CUSTOMER_STORY_GROUP]


def group_of(s: dict) -> str:
    """Nav/index group: keynotes, then notes tagged customer-story, everything else by its first catalog topic."""
    if s["type"] == "Keynote":
        return "Keynote"
    if CUSTOMER_STORY_TAG in (s.get("note_fm") or {}).get("tags", []):
        return CUSTOMER_STORY_GROUP
    return (s["topics"] or ["Other"])[0]


def group_order(group: str) -> tuple[int, str]:
    return (LEADING_GROUPS.index(group) if group in LEADING_GROUPS else len(LEADING_GROUPS), group)


def cell(text: str) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def collect():
    sessions = load_catalog()
    by_code = {s["code"]: s for s in sessions}
    triage = load_triage()
    notes = {}
    for path in note_files():
        code = note_code(path, by_code)
        if code:
            fm, body = parse_note(path)
            notes[code] = {"path": path, "fm": fm, "body": body}
    for s in sessions:
        n = notes.get(s["code"])
        t = triage.get(s["code"], {})
        if n and n["fm"].get("status") in ("draft", "review", "done"):
            s["progress"] = n["fm"]["status"]
        else:
            s["progress"] = t.get("status") if t.get("status") in ("hold", "skip") else "todo"
        s["triage_note"] = t.get("note", "") or ""
        s["note_path"] = n["path"] if n else None
        s["note_fm"] = n["fm"] if n else {}
        s["note_body"] = n["body"] if n else ""
    return sessions


# Home overview (docs/index.md): the catalog topics listed under each pillar of the keynote.
PILLARS = {
    "ambition": ["Copilot", "Agentic Business Applications"],
    "intelligence": ["Microsoft IQ", "Agent Platform"],
    "trust": ["Security", "Windows"],
    "infra": ["Cloud & AI", "Data"],
}
HIGHLIGHT_SECTIONS = ["Top highlights", "Session summary", "Customer scenarios", "Demo highlights"]

_IMG_RE = re.compile(r"!\[[^\]]*\]\(([^)\s]+)")
_TLDR_RE = re.compile(r"^## TL;DR[^\n]*\n+((?:>[^\n]*\n?)+)", re.M)


def inline_text(md: str) -> str:
    """Inline markdown (links, emphasis, attr lists) → plain text."""
    md = re.sub(r"\{\s*[.#:][^}\n]*\}", "", md)
    md = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", md)
    md = re.sub(r"[*`]+", "", md)
    return re.sub(r"(?<!\w)_+|_+(?!\w)", "", md).strip()  # emphasis underscores only: keep snake_case names


def note_preview(body: str, limit: int = 160) -> tuple[str, str]:
    """(first local image path relative to the note file, plain-text TL;DR excerpt) for note cards."""
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)  # template guidance comments carry example images
    thumb = next((m.group(1) for m in _IMG_RE.finditer(body) if not re.match(r"[a-z]+:", m.group(1))), "")
    m = _TLDR_RE.search(body)
    text = inline_text(" ".join(line.lstrip("> ").strip() for line in m.group(1).splitlines())) if m else ""
    if len(text) > limit:
        text = text[:limit].rstrip() + "…"
    return thumb, text


def note_highlights(body: str, limit: int = 3) -> list[str]:
    """What a note covers, for note cards: the h3 headings of the first of these sections that has any."""
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)
    for section in HIGHLIGHT_SECTIONS:
        m = re.search(rf"^## {re.escape(section)}[^\n]*\n(.*?)(?=^## |\Z)", body, re.M | re.S)
        heads = re.findall(r"^### (.+)$", m.group(1), re.M) if m else []
        if heads:
            return [re.sub(r"^\d+\.\s*", "", inline_text(h)) for h in heads[:limit]]
    return []


_RELATED_RE = re.compile(r"^## Related sessions[^\n]*\n(.*?)(?=^## |\Z)", re.M | re.S)
_RELATED_LINK_RE = re.compile(r"\]\((?:[^)\s]*/)?([A-Z]+[0-9]+[A-Z0-9]*)(?=[-)#/?]|\.md\b)")
_STORY_RE = re.compile(r"^- \*\*(.+?)\*\*\s*(.*?)\s*\[[^\]]*\]\(sessions/([^)#\s]+)\.md(?:#[^)]*)?\)\s*$", re.M)


def related_codes(body: str) -> list[str]:
    """Session codes linked from the list under `## Related sessions` (note link or session page), in order."""
    m = _RELATED_RE.search(re.sub(r"<!--.*?-->", "", body, flags=re.S))
    codes: list[str] = []
    for line in m.group(1).splitlines() if m else []:
        link = _RELATED_LINK_RE.search(line) if line.lstrip().startswith(("- ", "* ")) else None
        if link and link.group(1) not in codes:
            codes.append(link.group(1))
    return codes


def home_hooks(home: str) -> dict[str, dict]:
    """Note file stem → the first home story that links to it ({"t": headline, "x": text}), for teaser cards."""
    hooks: dict[str, dict] = {}
    for m in _STORY_RE.finditer(home):
        hooks.setdefault(m.group(3), {"t": inline_text(m.group(1)), "x": inline_text(m.group(2))})
    return hooks


def note_card(s: dict, base: str = "", *, covers: tuple[str, ...] | list[str] = ()) -> str:
    """One written note as a linked row. `base` is the path from the page to docs/sessions/; `covers` lists what to read there."""
    esc = html.escape
    emoji, label = PROGRESS[s["progress"]]
    thumb, excerpt = note_preview(s["note_body"])
    hook = str(s["note_fm"].get("description") or "").strip() or excerpt
    meta = [f"<code>{s['code']}</code>", f"<span>{esc(s['type'])}</span>"]
    if s["duration_min"]:
        meta.append(f"<span>{s['duration_min']}분</span>")
    if s["progress"] != "done":
        meta.append(f"<span>{emoji} {label}</span>")
    speakers = ", ".join(s["speakers"][:2]) + (f" 외 {len(s['speakers']) - 2}명" if len(s["speakers"]) > 2 else "")
    foot = [x for x in (speakers, " · ".join(s["topics"][:3])) if x]
    return (
        f'<a class="dg-note-card dg-note-card--{s["progress"]}" href="{base}{s["note_path"].stem}/">'
        + (f'<span class="dg-note-thumb"><img src="{base}{esc(thumb)}" alt="" loading="lazy"></span>' if thumb else "")
        + f'<span class="dg-note-body"><span class="dg-note-meta">{"".join(meta)}</span>'
        f'<strong>{esc(s["title"])}</strong>'
        + (f'<span class="dg-note-excerpt">{esc(hook)}</span>' if hook else "")
        + (f'<span class="dg-note-points">{"".join(f"<span>{esc(c)}</span>" for c in covers)}</span>' if covers else "")
        + (f'<span class="dg-note-foot">{"".join(f"<span>{esc(x)}</span>" for x in foot)}</span>' if foot else "")
        + "</span></a>"
    )


def media(s: dict) -> str:
    parts = []
    if s["video"]:
        parts.append(f"[▶]({s['video']})")
    if s["slides"]:
        parts.append(f"[🖼]({s['slides']})")
    if s["transcript"]:
        parts.append("📝")
    return " ".join(parts)


def sessions_md(all_sessions: list[dict]) -> str:
    sessions = [s for s in all_sessions if s["online"]]
    offline = [s for s in all_sessions if not s["online"]]
    groups = defaultdict(list)
    for s in sessions:
        groups[s["type"] or "(none)"].append(s)
    order = [t for t in TYPE_ORDER if t in groups] + sorted(t for t in groups if t not in TYPE_ORDER)
    progress = Counter(s["progress"] for s in sessions)  # online sessions only
    meta = json.loads((CATALOG_DIR / "meta.json").read_text())

    out = [
        "# Microsoft Ignite 2026 — 전체 세션 목록",
        "",
        "<!-- generated by tools/build_pages.py — 직접 수정하지 말 것 -->",
        "",
        f"공식 세션 카탈로그(`{meta['source']}`) 스냅샷 · 수집 {meta['fetched_at']} · "
        f"전체 {meta['sessions']}개 세션 (반복 회차 포함 {meta['raw_instances']}개 인스턴스"
        + (f", 목록 API 누락분 개별 API로 보충: {', '.join(meta['supplemented'])}" if meta.get("supplemented") else "")
        + ") 중 "
        f"**온라인으로 볼 수 있는 {len(sessions)}개**를 아래에 나열합니다.",
        "",
        "온라인으로 볼 수 있음 = 온라인 송출 · 온디맨드 영상 있음 · 녹화 예정 중 하나. "
        f"현장 전용이면서 녹화하지 않는 {len(offline)}개는 원문 자료가 없어 정리 대상이 아니므로 맨 아래에 접어 둡니다.",
        "",
        "진행: " + " · ".join(f"{PROGRESS[k][0]} {PROGRESS[k][1]} {progress.get(k, 0)}" for k in PROGRESS),
        "",
        "미디어: ▶ 온디맨드 영상 · 🖼 슬라이드 · 📝 트랜스크립트 (`tools/fetch_sources.py <CODE>` 로 받기)",
        "",
        "> 원본 공유 제안·점유(assignee) 현황은 [상위 저장소 Issues](https://github.com/caldova-kr/microsoft-ignite-2026/issues?q=is%3Aissue+label%3Asession)에서 봅니다. "
        "포크 게시 주소는 [사이트 설정](../README.md#독립-사이트-설정), 기여 방법은 [CONTRIBUTING.md](../CONTRIBUTING.md)를 참고하세요.",
        "",
        "| 세션 타입 | 개수 |",
        "|---|---:|",
        *[f"| [{t}](#{re.sub(r'[^a-z0-9]+', '-', t.lower()).strip('-')}) | {len(groups[t])} |" for t in order],
        "",
    ]
    for t in order:
        out += [f"## {t}", "", "| 진행 | Code | Title | Topic | Level | Tags | Media |", "|:-:|---|---|---|:-:|---|---|"]
        for s in groups[t]:
            title = cell(s["title"])
            if s["note_path"]:
                title = f"[{title}](../{s['note_path'].relative_to(ROOT).as_posix()})"
            tags = ", ".join(s["tags"][:4]) + (" …" if len(s["tags"]) > 4 else "")
            out.append(
                f"| {PROGRESS[s['progress']][0]} | [{s['code']}]({s['url']}) | {title} | {cell(', '.join(s['topics']))} "
                f"| {s['level'] or ''} | {cell(tags)} | {media(s)} |"
            )
        out.append("")
    out += [
        f"## 오프라인 전용 ({len(offline)})", "",
        "<details><summary>현장 전용 · 녹화 없음 — 정리 대상 아님</summary>", "",
        "| Code | Title | Type |", "|---|---|---|",
        *[f"| [{s['code']}]({s['url']}) | {cell(s['title'])} | {s['type']} |" for s in offline],
        "", "</details>", "",
    ]
    return "\n".join(out)


def explorer_json(sessions: list[dict]) -> str:
    rows = []
    for s in sessions:
        rows.append({
            "c": s["code"], "t": s["title"], "y": s["type"], "p": s["topics"], "g": s["tags"],
            "l": s["level"], "s": s["speakers"], "d": s["duration_min"],
            "at": s["slots"][0]["start"] if s["slots"] else "", "u": s["url"], "v": s["video"],
            "k": s["slides"], "tr": bool(s["transcript"]), "o": s["online"], "x": s["description"], "pr": s["progress"],
            "i": s["industries"], "a": s["audiences"],
            "n": f"sessions/{s['note_path'].stem}/" if s["note_path"] else "",
        })
    return json.dumps(rows, ensure_ascii=False, separators=(",", ":")) + "\n"


def notes_json(sessions: list[dict], home: str = "", speakers: dict[str, dict] | None = None) -> str:
    """Per-note facts for the note page: the meta card, and the teaser cards under Related sessions.

    t/n/im/h/hk describe the note itself, so another note can tease it; rel carries the catalog facts of
    the related sessions that have no note yet; sp the title, company and official profile of the speakers
    who get a tooltip (catalog_lib.load_speakers: C-level titles, plus the hand-kept additions).
    """
    by_code = {s["code"]: s for s in sessions}
    hooks = home_hooks(home)
    speakers = speakers or {}
    meta = {}
    for s in sessions:
        if not s["note_path"]:
            continue
        entry = meta[s["code"]] = {
            "y": s["type"], "p": s["topics"], "l": s["level"], "s": s["speakers"], "d": s["duration_min"], "u": s["url"],
            "v": s["video"], "k": s["slides"], "pr": s["progress"], "sb": s["note_fm"].get("source_basis") or [],
            "up": str(s["note_fm"].get("last_updated", "")), "ds": str(s["note_fm"].get("description") or ""),
            "t": s["title"], "n": s["note_path"].stem, "im": note_preview(s["note_body"])[0],
            "h": note_highlights(s["note_body"]),
        }
        if s["note_path"].stem in hooks:
            entry["hk"] = hooks[s["note_path"].stem]
        rel = {c: {"y": by_code[c]["type"], "d": by_code[c]["duration_min"]}
               for c in related_codes(s["note_body"]) if c in by_code and not by_code[c]["note_path"]}
        if rel:
            entry["rel"] = rel
        sp = {n: {k: speakers[n][src] for k, src in (("j", "title"), ("c", "company"), ("u", "profile")) if speakers[n].get(src)}
              for n in s["speakers"] if n in speakers}
        if sp:
            entry["sp"] = sp
    return json.dumps(meta, ensure_ascii=False, indent=1, sort_keys=True) + "\n"


def notes_index(sessions: list[dict]) -> str:
    written = [s for s in sessions if s["note_path"]]
    out = [
        "---", "title: 세션 노트", "hide:", "  - toc", "---", "",
        "<!-- generated by tools/build_pages.py — 직접 수정하지 말 것 -->", "",
        '<div class="dg-page-heading" markdown="1">', "",
        '<p class="dg-eyebrow">SESSION NOTES</p>', "", "# 세션 노트", "",
        "세션 노트는 Ignite 2026 세션을 정리한 글입니다. "
        "세션 영상 · 트랜스크립트 · 슬라이드로 확인한 내용만 담았고, 계속 추가하고 있습니다. "
        "아직 노트가 없는 세션은 [세션 카탈로그](../catalog/index.md)에서 찾을 수 있습니다.", "", "</div>", "",
    ]
    if not written:
        out += ["아직 작성된 노트가 없습니다. [기여 가이드](../contributing.md)를 참고해 첫 노트를 추가하세요.", ""]
        return "\n".join(out)
    groups = defaultdict(list)
    for s in written:
        groups[group_of(s)].append(s)
    for topic in sorted(groups, key=group_order):
        out += [f"## {topic}", "", '<div class="dg-note-list" markdown="0">']
        out += [note_card(s, covers=note_highlights(s["note_body"]))
                for s in sorted(groups[topic], key=lambda x: x["code"])]
        out += ["</div>", ""]
    return "\n".join(out)


def home_blocks(sessions: list[dict], text: str) -> str:
    """Home overview: under each pillar, its catalog topics with online session counts, linking to the filtered catalog."""
    count = Counter(t for s in sessions if s["online"] for t in s["topics"])
    for pillar, topics in PILLARS.items():
        pattern = re.compile(rf"(<!-- gen:pillar-{pillar} -->\n).*?(<!-- /gen:pillar-{pillar} -->)", re.S)
        if not pattern.search(text):
            raise SystemExit(f"docs/index.md is missing <!-- gen:pillar-{pillar} --> markers")
        chips = "".join(f'<a href="catalog/?topic={quote(t)}">{html.escape(t)}<small>{count[t]:,}</small></a>' for t in topics)
        body = f'<p class="dg-pillar-topics"><span>이 영역의 세션</span>{chips}</p>'
        text = pattern.sub(lambda m, body=body: m.group(1) + body + "\n" + m.group(2), text)
    return text


def mkdocs_nav(sessions: list[dict], text: str) -> str:
    written = [s for s in sessions if s["note_path"]]
    lines = [
        "# gen:nav — generated by tools/build_pages.py (keynotes, customer stories, then sessions by first catalog topic)",
        "nav:",
        "  - 홈: index.md",
        "  - 세션 노트:",
        "      - sessions/index.md",
    ]
    groups = defaultdict(list)
    for s in written:
        groups[group_of(s)].append(s)
    for topic in sorted(groups, key=group_order):
        lines.append(f"      - {json.dumps(topic, ensure_ascii=False)}:")
        for s in sorted(groups[topic], key=lambda x: x["code"]):
            label = json.dumps(f"{s['code']} — {s['title']}", ensure_ascii=False)
            lines.append(f"          - {label}: sessions/{s['note_path'].name}")
    # Pages about the site itself (not Ignite content) live under one menu. Themes stay reachable by link only.
    lines += [
        "  - 세션 카탈로그: catalog/index.md",
        "  - 숫자로 보기: numbers.md",
        "  - 사이트 안내:",
        "      - 사이트 기술: site.md",
        "      - Agent 구조: agent.md",
        "      - 기여하기: contributing.md",
        "# /gen:nav",
    ]
    pattern = re.compile(r"# gen:nav.*?# /gen:nav", re.S)
    if not pattern.search(text):
        raise SystemExit("mkdocs.yml is missing the '# gen:nav' ... '# /gen:nav' block")
    return pattern.sub(lambda _: "\n".join(lines), text)


# ---------- GEO: llms.txt / llms-full.txt ----------

def site_meta(mkdocs_text: str) -> dict:
    def field(name: str) -> str:
        m = re.search(rf"^{name}:\s*(.+)$", mkdocs_text, re.M)
        return m.group(1).strip() if m else ""
    return {"url": field("site_url").rstrip("/") + "/", "name": field("site_name"), "description": field("site_description")}


def page_url(site: str, path: Path) -> str:
    return f"{site}{path.relative_to(DOCS_DIR).with_suffix('').as_posix()}/"


def plain(md: str) -> str:
    md = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", md)
    md = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", md)
    md = re.sub(r"(\*\*|__|`)", "", md)
    return re.sub(r"\s+", " ", md).strip()


def tldr(body: str) -> str:
    """The note's own TL;DR blockquote as plain text, untruncated."""
    return note_preview(body, limit=10**6)[1]


_ADMONITION = re.compile(r'^( *)(?:!!!|\?\?\?\+?)\s+([\w-]+)(?:\s+"([^"]*)")?\s*$')
_TAB = re.compile(r'^( *)===\+?\s+"([^"]*)"\s*$')


def unwrap_containers(body: str) -> str:
    """Content tabs and admonitions → a bold title followed by their body, dedented.

    Containers are tracked as one stack, so a marker counts only at its container's body indent (+3); deeper indented
    code and fenced code keep their markers and relative indent as content.
    """
    out, stack, fence = [], [], ""  # body indents of the open containers, innermost last
    for line in body.splitlines():
        while stack and line.strip() and not line.startswith(stack[-1]):
            stack.pop()
        base = len(stack[-1]) if stack else 0
        was, fence = fence, fence_step(line, fence, base)
        indent = len(line) - len(line.lstrip(" "))
        m = None
        if not was and not fence and line.strip() and indent - base <= 3:
            m = _TAB.match(line) or _ADMONITION.match(line)
        if m:
            title = m.group(2) if m.re is _TAB else (m.group(3) or m.group(2))
            out.append(f"**{title}**")
            stack.append(" " * (indent + 4))
            continue
        out.append(line[base:] if line.startswith(" " * base) else line.strip())
    return "\n".join(out)


_MD_LINK = re.compile(r"\]\(([^)\s]+)\)")  # links and images


def absolute_links(body: str, path: Path, site: str) -> str:
    """Point fragment and relative links at the deployed page, so they still work once the text leaves the site."""
    base = page_url(site, path)

    def fix(m: re.Match) -> str:
        target = m.group(1)
        if re.match(r"[a-z][a-z0-9+.-]*:|/", target, re.I):
            return m.group(0)
        if target.startswith("#"):
            return f"]({base}{target})"
        ref, _, frag = target.partition("#")
        dest = (path.parent / ref).resolve()
        try:
            rel = dest.relative_to(DOCS_DIR.resolve()).as_posix()
        except ValueError:
            return m.group(0)
        if rel.endswith(".md"):
            rel = rel[: -len("index.md")] if rel.endswith("index.md") else rel[:-3] + "/"
        return f"]({site}{rel}{'#' + frag if frag else ''})"

    return _MD_LINK.sub(fix, body)


def llm_text(body: str) -> str:
    """Note markdown → plain markdown for language models: no comments, figures, attr lists or admonition syntax."""
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)

    def figure(m: re.Match) -> str:
        alt = re.search(r"!\[([^\]]*)\]", m.group(0))
        cap = re.search(r"<figcaption(?:\s[^>]*)?>(.*?)</figcaption>", m.group(0), re.S)
        bits = [b for b in ((alt.group(1) if alt else ""), (plain(cap.group(1)) if cap else "")) if b]
        return f"(이미지: {' — '.join(bits)})" if bits else ""

    body = re.sub(r"<figure.*?</figure>", figure, body, flags=re.S)
    text = unwrap_containers(re.sub(r"\{\s*[.#:][^}\n]*\}", "", body))
    start = text.find("\n## ")
    text = text[start + 1:] if start >= 0 else text
    return re.sub(r"\n{3,}", "\n\n", text).strip() + "\n"


def written_pages(sessions: list[dict]) -> tuple[list[dict], list[Path]]:
    notes = sorted((s for s in sessions if s["note_path"]), key=lambda s: s["code"])
    themes = sorted(p for p in (DOCS_DIR / "themes").glob("*.md") if not p.name.startswith(("_", "index")))
    return notes, themes


def page_title(path: Path) -> str:
    m = re.search(r"^# (.+)$", path.read_text(encoding="utf-8"), re.M)
    return m.group(1).strip() if m else path.stem


GROUNDING = ("모든 노트는 해당 세션의 영상·트랜스크립트·슬라이드로 추적 가능한 내용만 담습니다. "
             "인용할 때는 노트 URL 을 함께 쓰고, 노트가 없는 세션은 카탈로그 정보(제목·발표자·세션 페이지)만 쓰세요. "
             "카탈로그 초록은 세션에서 다룰 예정이라고 소개된 내용이지 발표 내용이 아닙니다.")


def llms_txt(sessions: list[dict], meta: dict) -> str:
    site = meta["url"]
    notes, themes = written_pages(sessions)
    online = sum(1 for s in sessions if s.get("online"))
    lines = [f"# {meta['name']}", "", f"> {meta['description']}. 비공식 커뮤니티 노트입니다.", "", GROUNDING, "", "## Notes", ""]
    for s in notes:
        fm = s["note_fm"]
        _, body = parse_note(s["note_path"])
        info = " · ".join(x for x in (s["type"], f"status {fm.get('status', '')}",
                                      "근거 " + ", ".join(fm.get("source_basis") or []), str(fm.get("last_updated", ""))) if x)
        summary = str(fm.get("description") or "").strip() or tldr(body)
        lines.append(f"- [{s['code']} — {s['title']}]({page_url(site, s['note_path'])}): {summary} ({info})")
    if not notes:
        lines.append("- (아직 작성된 노트가 없습니다)")
    if themes:
        lines += ["", "## Themes", ""] + [f"- [{page_title(p)}]({page_url(site, p)})" for p in themes]
    lines += [
        "", "## Catalog", "",
        f"- [세션 카탈로그]({site}catalog/): Ignite 2026 공식 카탈로그 스냅샷 — {len(sessions):,}개 세션, 온라인 {online:,}개. 필터를 URL 로 지정 가능 (예: `catalog/?type=Keynote&topic=Security`)",
        f"- [sessions.json]({site}catalog/sessions.json): 카탈로그 데이터 (JSON, 세션별 노트 경로 `n` 포함)",
        "", "## Optional", "",
        f"- [llms-full.txt]({site}llms-full.txt): 모든 노트 전문",
        f"- [작성 규약]({site}contributing/): 근거 등급과 노트 구조",
    ]
    return "\n".join(lines) + "\n"


def llms_full_txt(sessions: list[dict], meta: dict) -> str:
    site = meta["url"]
    notes, themes = written_pages(sessions)
    parts = [f"# {meta['name']} — 노트 전문", "", f"> {meta['description']}. 비공식 커뮤니티 노트입니다.", "", GROUNDING, "",
             f"사이트 지도: {site}llms.txt", ""]
    for s in notes:
        fm, body = parse_note(s["note_path"])
        parts += [
            "---", "", f"# [{s['code']}] {s['title']}", "",
            f"- URL: {page_url(site, s['note_path'])}",
            f"- Session: {s['code']} · {s['type']} · {', '.join(s['speakers'])} · {s['url']}",
            f"- Status: {fm.get('status', '')} · Sources: {', '.join(fm.get('source_basis') or [])} · Updated: {fm.get('last_updated', '')}",
            "", llm_text(absolute_links(body, s["note_path"], site)),
        ]
    for p in themes:
        _, body = parse_note(p)
        parts += ["---", "", f"# {page_title(p)}", "", f"- URL: {page_url(site, p)}", "", llm_text(absolute_links(body, p, site))]
    return "\n".join(parts).rstrip() + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="fail if generated files are out of date")
    args = ap.parse_args()

    sessions = collect()
    home = DOCS_DIR / "index.md"
    home_text = home.read_text(encoding="utf-8")
    mkdocs_yml = ROOT / "mkdocs.yml"
    outputs = {
        CATALOG_DIR / "SESSIONS.md": sessions_md(sessions),
        DOCS_DIR / "catalog" / "sessions.json": explorer_json(sessions),
        NOTES_DIR / "index.md": notes_index(sessions),
        NOTES_DIR / "notes.json": notes_json(sessions, home_text, load_speakers()),
        home: home_blocks(sessions, home_text),
        mkdocs_yml: mkdocs_nav(sessions, mkdocs_yml.read_text(encoding="utf-8")),
    }
    meta = site_meta(mkdocs_yml.read_text(encoding="utf-8"))
    outputs[DOCS_DIR / "llms.txt"] = llms_txt(sessions, meta)
    outputs[DOCS_DIR / "llms-full.txt"] = llms_full_txt(sessions, meta)
    stale = [p for p, body in outputs.items() if not p.exists() or p.read_text(encoding="utf-8") != body]
    if args.check:
        if stale:
            print("stale generated files (run `python tools/build_pages.py`):", *[f"  {p.relative_to(ROOT)}" for p in stale], sep="\n")
            raise SystemExit(1)
        print("generated files are up to date")
        return
    for p in stale:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(outputs[p], encoding="utf-8")
        print(f"wrote {p.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
