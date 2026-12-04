from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from importlib.resources import files
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

TOKEN_PATTERN = re.compile(r"[a-z0-9][a-z0-9._-]*", re.IGNORECASE)

DOCUMENT_TYPES = ("runbook", "past_incident", "technical_doc")
BUILTIN_CORPUS = "checked-in-synthetic-fault-lab-v1"
MARKDOWN_SUFFIXES = {".md", ".markdown"}
MAX_FILES = 2000
MAX_FILE_BYTES = 256 * 1024
MAX_DOCUMENTS = 10000
TYPE_ALIASES = {
    "runbook": "runbook",
    "playbook": "runbook",
    "past_incident": "past_incident",
    "incident": "past_incident",
    "postmortem": "past_incident",
    "post-mortem": "past_incident",
    "technical_doc": "technical_doc",
    "doc": "technical_doc",
    "docs": "technical_doc",
}
URI_SCHEMES = {
    "runbook": "runbook",
    "past_incident": "incident",
    "technical_doc": "doc",
}
NAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._/-]{0,62}$")


@dataclass(frozen=True)
class KnowledgeDocument:
    uri: str
    document_type: str
    title: str
    section: str
    content: str
    services: tuple[str, ...]
    tags: tuple[str, ...]
    updated_at: str

    @property
    def searchable_text(self) -> str:
        return " ".join(
            [
                self.title,
                self.section,
                self.content,
                *self.services,
                *self.tags,
            ]
        )


@dataclass
class DirectoryLoad:
    """What a knowledge directory produced, including the files it skipped."""

    root: Path
    documents: list[KnowledgeDocument] = field(default_factory=list)
    files: int = 0
    skipped: list[tuple[str, str]] = field(default_factory=list)

    @property
    def corpus(self) -> str:
        digest = hashlib.sha256()
        for document in self.documents:
            digest.update(document.uri.encode("utf-8"))
            digest.update(b"\0")
            digest.update(document.section.encode("utf-8"))
            digest.update(b"\0")
            digest.update(document.content.encode("utf-8"))
            digest.update(b"\0")
        return f"knowledge-dir-{digest.hexdigest()[:12]}"


class KnowledgeLoadError(ValueError):
    pass


class KnowledgeIndex:
    """Small deterministic BM25 index over runbooks, past incidents and docs."""

    def __init__(
        self,
        documents: list[KnowledgeDocument],
        corpus: str = BUILTIN_CORPUS,
    ) -> None:
        if not documents:
            raise ValueError("Knowledge corpus must contain at least one document.")
        self.documents = documents
        self.corpus = corpus
        self._tokens = [self._tokenize(item.searchable_text) for item in documents]
        self._lengths = [len(item) for item in self._tokens]
        self._average_length = sum(self._lengths) / len(self._lengths)
        self._document_frequency: dict[str, int] = {}
        for tokens in self._tokens:
            for token in set(tokens):
                self._document_frequency[token] = (
                    self._document_frequency.get(token, 0) + 1
                )

    @classmethod
    def load_default(cls) -> KnowledgeIndex:
        return cls(builtin_documents())

    @classmethod
    def from_directory(
        cls, root: str | Path, *, include_builtin: bool = False
    ) -> tuple[KnowledgeIndex, DirectoryLoad]:
        load = load_directory(root)
        if not load.documents:
            reasons = "; ".join(f"{path}: {reason}" for path, reason in load.skipped[:5])
            raise KnowledgeLoadError(
                f"No Markdown documents were loaded from {load.root}"
                + (f" ({reasons})" if reasons else "")
            )
        documents = list(load.documents)
        corpus = load.corpus
        if include_builtin:
            documents = [*builtin_documents(), *documents]
            corpus = f"{BUILTIN_CORPUS}+{corpus}"
        return cls(documents, corpus=corpus), load

    @classmethod
    def from_environment(
        cls, environ: dict[str, str] | None = None
    ) -> tuple[KnowledgeIndex, DirectoryLoad | None]:
        values = os.environ if environ is None else environ
        directory = values.get("KNOWLEDGE_DIR", "").strip()
        if not directory:
            return cls.load_default(), None
        include_builtin = (
            values.get("KNOWLEDGE_INCLUDE_BUILTIN", "false").strip().lower() == "true"
        )
        return cls.from_directory(directory, include_builtin=include_builtin)

    def search(
        self,
        *,
        service: str,
        query: str,
        content_types: set[str],
        limit: int,
    ) -> list[dict[str, Any]]:
        query_tokens = self._tokenize(f"{service} {query}")
        scored: list[tuple[float, KnowledgeDocument, list[str]]] = []
        for document, tokens, length in zip(
            self.documents,
            self._tokens,
            self._lengths,
            strict=True,
        ):
            if document.document_type not in content_types:
                continue
            matched = sorted(set(query_tokens) & set(tokens))
            lexical_score = sum(
                self._bm25(token, tokens, length) for token in query_tokens
            )
            service_boost = 2.5 if service in document.services else 0.0
            score = lexical_score + service_boost
            if score <= 0:
                continue
            scored.append((score, document, matched))
        scored.sort(key=lambda item: (-item[0], item[1].uri, item[1].section))
        maximum = scored[0][0] if scored else 1.0
        return [
            {
                "title": document.title,
                "uri": document.uri,
                "document_type": document.document_type,
                "section": document.section,
                "score": round(score / maximum, 4),
                "excerpt": self._excerpt(document.content, matched),
                "services": list(document.services),
                "tags": list(document.tags),
                "updated_at": document.updated_at,
                "matched_terms": matched,
                "content_hash": hashlib.sha256(
                    document.content.encode("utf-8")
                ).hexdigest(),
            }
            for score, document, matched in scored[:limit]
        ]

    def _bm25(self, token: str, document_tokens: list[str], length: int) -> float:
        frequency = document_tokens.count(token)
        if frequency == 0:
            return 0.0
        document_count = len(self.documents)
        containing = self._document_frequency[token]
        inverse_frequency = math.log(
            1 + (document_count - containing + 0.5) / (containing + 0.5)
        )
        k1 = 1.5
        b = 0.75
        denominator = frequency + k1 * (
            1 - b + b * length / self._average_length
        )
        return inverse_frequency * frequency * (k1 + 1) / denominator

    @staticmethod
    def _tokenize(value: str) -> list[str]:
        tokens: list[str] = []
        for item in TOKEN_PATTERN.findall(value):
            normalized = item.lower()
            tokens.append(normalized)
            parts = [part for part in re.split(r"[._-]+", normalized) if part]
            if len(parts) > 1:
                tokens.extend(parts)
        return tokens

    @staticmethod
    def _excerpt(content: str, matched_terms: list[str]) -> str:
        sentences = re.split(r"(?<=[.!?])\s+|\n+", content.strip())
        for sentence in sentences:
            lowered = sentence.lower()
            if any(term in lowered for term in matched_terms):
                return sentence[:320]
        return content[:320]


def builtin_documents() -> list[KnowledgeDocument]:
    resource = files("incident_mcp").joinpath("knowledge_corpus.json")
    raw = json.loads(resource.read_text(encoding="utf-8"))
    return [
        KnowledgeDocument(
            uri=item["uri"],
            document_type=item["document_type"],
            title=item["title"],
            section=item["section"],
            content=item["content"],
            services=tuple(item["services"]),
            tags=tuple(item["tags"]),
            updated_at=item["updated_at"],
        )
        for item in raw
    ]


def load_directory(root: str | Path) -> DirectoryLoad:
    """Load Markdown runbooks, postmortems and docs from a directory tree.

    Each `## ` section becomes one searchable document. Optional front matter
    sets the type, services, tags, update time and a link back to the
    original page. Hidden entries are skipped, which also skips the `..data`
    indirection of a mounted Kubernetes ConfigMap, and no path may resolve
    outside the directory.
    """

    given = Path(root)
    try:
        resolved_root = given.resolve(strict=True)
    except (FileNotFoundError, RuntimeError) as error:
        raise KnowledgeLoadError(f"Knowledge directory {given} does not exist") from error
    if not resolved_root.is_dir():
        raise KnowledgeLoadError(f"Knowledge path {given} is not a directory")
    load = DirectoryLoad(root=given)
    candidates: list[tuple[str, Path]] = []
    for directory, subdirectories, filenames in os.walk(resolved_root):
        subdirectories[:] = sorted(
            name for name in subdirectories if not name.startswith(".")
        )
        for name in filenames:
            if name.startswith(".") or Path(name).suffix.lower() not in MARKDOWN_SUFFIXES:
                continue
            path = Path(directory) / name
            candidates.append((path.relative_to(resolved_root).as_posix(), path))
    candidates.sort()
    for relative, path in candidates:
        if load.files >= MAX_FILES:
            load.skipped.append((relative, f"more than {MAX_FILES} files; the rest were not read"))
            break
        try:
            target = path.resolve(strict=True)
        except (OSError, RuntimeError):
            load.skipped.append((relative, "broken link"))
            continue
        if not target.is_relative_to(resolved_root) or not target.is_file():
            load.skipped.append((relative, "resolves outside the knowledge directory"))
            continue
        size = target.stat().st_size
        if size > MAX_FILE_BYTES:
            load.skipped.append((relative, f"larger than {MAX_FILE_BYTES // 1024} KiB"))
            continue
        try:
            text = target.read_bytes().decode("utf-8-sig")
        except UnicodeDecodeError:
            load.skipped.append((relative, "not UTF-8 text"))
            continue
        try:
            documents = parse_markdown(
                relative,
                text,
                modified=datetime.fromtimestamp(target.stat().st_mtime, UTC),
            )
        except KnowledgeLoadError as error:
            load.skipped.append((relative, str(error)))
            continue
        if not documents:
            load.skipped.append((relative, "no text"))
            continue
        if len(load.documents) + len(documents) > MAX_DOCUMENTS:
            load.skipped.append((relative, f"more than {MAX_DOCUMENTS} sections in total"))
            break
        load.files += 1
        load.documents.extend(documents)
    return load


def parse_markdown(
    relative_path: str, text: str, *, modified: datetime
) -> list[KnowledgeDocument]:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    metadata, body = _split_front_matter(text)
    document_type = _document_type(metadata.get("type"), relative_path)
    services = _names(metadata.get("services", metadata.get("service")), "services")
    tags = _names(metadata.get("tags"), "tags")
    updated_at = _timestamp(metadata.get("updated", metadata.get("updated_at", metadata.get("date"))), modified)
    link = _link(metadata.get("url"))

    title = _scalar(metadata.get("title"), "title")
    sections: list[tuple[str, list[str]]] = [("", [])]
    in_fence = False
    seen_heading = False
    for line in body.split("\n"):
        stripped = line.strip()
        if stripped.startswith(("```", "~~~")):
            in_fence = not in_fence
            sections[-1][1].append(line)
            continue
        if not in_fence and not seen_heading and re.match(r"^#\s+\S", line):
            seen_heading = True
            title = title or line.lstrip("#").strip()
            continue
        if not in_fence and re.match(r"^##\s+\S", line):
            sections.append((line.lstrip("#").strip(), []))
            continue
        sections[-1][1].append(line)
    if not title:
        title = Path(relative_path).stem.replace("-", " ").replace("_", " ").strip().capitalize()

    base_uri = link or f"{URI_SCHEMES[document_type]}://{_uri_path(relative_path)}"
    documents: list[KnowledgeDocument] = []
    used_slugs: dict[str, int] = {}
    for heading, lines in sections:
        content = _plain_text(lines)
        if not content:
            continue
        section = heading or "Overview"
        if link:
            uri = base_uri
        else:
            slug = _slug(section)
            used_slugs[slug] = used_slugs.get(slug, 0) + 1
            if used_slugs[slug] > 1:
                slug = f"{slug}-{used_slugs[slug]}"
            uri = f"{base_uri}#{slug}"
        documents.append(
            KnowledgeDocument(
                uri=uri,
                document_type=document_type,
                title=title[:200],
                section=section[:200],
                content=content,
                services=services,
                tags=tags,
                updated_at=updated_at,
            )
        )
    return documents


def _split_front_matter(text: str) -> tuple[dict[str, str | list[str]], str]:
    if not text.startswith("---\n"):
        return {}, text
    end = text.find("\n---", 3)
    while end != -1 and text[end + 4 : end + 5] not in ("", "\n"):
        end = text.find("\n---", end + 4)
    if end == -1:
        raise KnowledgeLoadError("front matter has no closing ---")
    metadata: dict[str, str | list[str]] = {}
    current: str | None = None
    for raw in text[4:end].split("\n"):
        line = raw.rstrip()
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        item = re.match(r"^\s+-\s*(.*)$", line)
        if item and current is not None:
            existing = metadata.get(current)
            values = existing if isinstance(existing, list) else []
            values.append(_unquote(item.group(1)))
            metadata[current] = values
            continue
        pair = re.match(r"^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$", line)
        if pair is None:
            raise KnowledgeLoadError(f"front matter line is not `key: value`: {line[:60]!r}")
        key, value = pair.group(1).lower(), pair.group(2).strip()
        current = key
        if value.startswith("[") and value.endswith("]"):
            metadata[key] = [_unquote(part) for part in value[1:-1].split(",") if part.strip()]
        elif value:
            metadata[key] = _unquote(value)
        else:
            metadata[key] = []
    return metadata, text[end + 4 :].lstrip("\n")


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def _scalar(value: str | list[str] | None, key: str) -> str:
    if value is None or value == []:
        return ""
    if isinstance(value, list):
        raise KnowledgeLoadError(f"front matter `{key}` must be a single value")
    return value.strip()


def _document_type(value: str | list[str] | None, relative_path: str) -> str:
    given = _scalar(value, "type").lower()
    if given:
        if given not in TYPE_ALIASES:
            raise KnowledgeLoadError(
                f"front matter type {given!r} must be runbook, postmortem or doc"
            )
        return TYPE_ALIASES[given]
    folders = [part.lower() for part in Path(relative_path).parts[:-1]]
    if any("postmortem" in part or "post-mortem" in part or "incident" in part for part in folders):
        return "past_incident"
    if any(part.startswith("doc") for part in folders):
        return "technical_doc"
    return "runbook"


def _names(value: str | list[str] | None, key: str) -> tuple[str, ...]:
    if value is None:
        return ()
    items = value if isinstance(value, list) else value.split(",")
    names: list[str] = []
    for item in items:
        name = item.strip().lower()
        if not name:
            continue
        if not NAME_PATTERN.match(name):
            raise KnowledgeLoadError(f"front matter {key} entry {item.strip()[:60]!r} is not a plain name")
        if name not in names:
            names.append(name)
    return tuple(names[:32])


def _timestamp(value: str | list[str] | None, modified: datetime) -> str:
    given = _scalar(value, "updated")
    if not given:
        moment = modified
    else:
        try:
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", given):
                moment = datetime.combine(date.fromisoformat(given), datetime.min.time(), UTC)
            else:
                moment = datetime.fromisoformat(given.replace("Z", "+00:00"))
        except ValueError as error:
            raise KnowledgeLoadError(f"front matter updated {given[:40]!r} is not an ISO date") from error
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _link(value: str | list[str] | None) -> str | None:
    given = _scalar(value, "url")
    if not given:
        return None
    parts = urlsplit(given)
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password:
        raise KnowledgeLoadError("front matter url must be an http(s) link without credentials")
    if len(given) > 2000:
        raise KnowledgeLoadError("front matter url is longer than 2000 characters")
    return given


def _uri_path(relative_path: str) -> str:
    stem = relative_path.rsplit(".", 1)[0]
    return "/".join(_slug(part) for part in stem.split("/"))


def _slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:80] or "section"


def _plain_text(lines: Sequence[str]) -> str:
    kept: list[str] = []
    in_fence = False
    for line in lines:
        if line.strip().startswith(("```", "~~~")):
            in_fence = not in_fence
            continue
        if in_fence:
            if line.strip():
                kept.append(line.strip())
            continue
        text = re.sub(r"^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)", "", line)
        text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
        text = text.replace("**", "").replace("__", "").strip()
        if text and not re.fullmatch(r"[`~|:\- ]+", text):
            kept.append(text)
    return "\n".join(kept)


def _print_check(index: KnowledgeIndex, load: DirectoryLoad | None, service: str, query: str) -> None:
    if load is None:
        print(f"corpus: {index.corpus} (built-in demo documents; set KNOWLEDGE_DIR to use yours)")
    else:
        print(f"corpus: {index.corpus}")
        print(f"directory: {load.root}")
        print(f"files: {load.files} loaded, {len(load.skipped)} skipped")
        print(f"sections: {len(load.documents)}")
        counts = {kind: 0 for kind in DOCUMENT_TYPES}
        for document in load.documents:
            counts[document.document_type] += 1
        print("types: " + ", ".join(f"{kind} {count}" for kind, count in counts.items()))
        for path, reason in load.skipped:
            print(f"  skipped {path}: {reason}")
    if query:
        print(f"\nsearch: service={service or '-'} query={query!r}")
        results = index.search(
            service=service,
            query=query,
            content_types=set(DOCUMENT_TYPES),
            limit=5,
        )
        if not results:
            print("  no matches")
        for item in results:
            print(f"  {item['score']:.2f}  {item['document_type']:<13} {item['uri']}  ({item['section']})")
            print(f"        {item['excerpt'][:160]}")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m incident_mcp.knowledge",
        description="Check which runbooks, postmortems and docs OpsPilot will cite.",
    )
    subcommands = parser.add_subparsers(dest="command", required=True)
    check = subcommands.add_parser("check", help="load a knowledge directory and report what was indexed")
    check.add_argument("directory", nargs="?", default=os.environ.get("KNOWLEDGE_DIR", ""))
    check.add_argument("--include-builtin", action="store_true",
                       default=os.environ.get("KNOWLEDGE_INCLUDE_BUILTIN", "false").lower() == "true")
    check.add_argument("--service", default="")
    check.add_argument("--query", default="")
    arguments = parser.parse_args(argv)
    try:
        if arguments.directory:
            index, load = KnowledgeIndex.from_directory(
                arguments.directory, include_builtin=arguments.include_builtin
            )
        else:
            index, load = KnowledgeIndex.load_default(), None
    except KnowledgeLoadError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    _print_check(index, load, arguments.service.strip().lower(), arguments.query.strip())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
