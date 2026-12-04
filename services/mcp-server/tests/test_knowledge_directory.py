import asyncio
import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path

from incident_mcp.knowledge import (
    BUILTIN_CORPUS,
    KnowledgeIndex,
    KnowledgeLoadError,
    load_directory,
    main,
)
from incident_mcp.security import ApprovalReceiptVerifier, Principal
from incident_mcp.tools import ToolRegistry

EXAMPLE = Path(__file__).resolve().parents[3] / "deploy" / "knowledge-example"
ALL_TYPES = {"runbook", "past_incident", "technical_doc"}


class KnowledgeDirectoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        self.root = Path(self._temporary.name) / "knowledge"
        self.root.mkdir()

    def tearDown(self) -> None:
        self._temporary.cleanup()

    def write(self, relative: str, text: str | bytes) -> Path:
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(text, bytes):
            path.write_bytes(text)
        else:
            path.write_text(text, encoding="utf-8")
        return path

    def test_example_directory_is_indexed_and_cited(self) -> None:
        index, load = KnowledgeIndex.from_directory(EXAMPLE)
        self.assertEqual(load.files, 2)
        self.assertEqual(load.skipped, [])
        self.assertTrue(index.corpus.startswith("knowledge-dir-"))
        results = index.search(
            service="payment-service",
            query="connection pool timeouts after deploy",
            content_types=ALL_TYPES,
            limit=5,
        )
        self.assertEqual(results[0]["uri"], "https://wiki.example.com/runbooks/payment-db-pool")
        self.assertEqual(results[0]["document_type"], "runbook")
        self.assertEqual(results[0]["updated_at"], "2026-10-02T00:00:00Z")
        postmortems = index.search(
            service="checkout-api",
            query="retry budget card gateway",
            content_types={"past_incident"},
            limit=5,
        )
        self.assertTrue(postmortems)
        self.assertTrue(all(item["uri"].startswith(
            "incident://postmortems/2026-09-checkout-gateway-timeouts#") for item in postmortems))
        self.assertTrue(all(item["services"] == ["checkout-api", "payment-service"] for item in postmortems))

    def test_sections_front_matter_and_types(self) -> None:
        self.write("ops/cache.md", "\n".join([
            "---",
            "type: playbook",
            "services:",
            "  - Catalog-Service",
            "  - 'search-api'",
            "tags: [cache, \"redis\"]",
            "updated: 2026-11-03T08:15:00+08:00",
            "---",
            "# Cache stampede",
            "",
            "Intro paragraph.",
            "",
            "## Checks",
            "- [ ] Compare `cache_hit_ratio` with last week.",
            "```bash",
            "## not a heading inside a fence",
            "redis-cli info stats",
            "```",
            "## Checks",
            "Second section with the same heading.",
            "### Detail",
            "Nested headings stay in their section.",
        ]))
        self.write("Post-Mortems/2026/q3.md", "# Q3 outage\n\nDatabase failover took 9 minutes.\n")
        self.write("docs/architecture.md", "Payments call the ledger synchronously.\n")
        self.write("runbooks/notes.txt", "not markdown")
        self.write(".github/hidden.md", "# hidden\n\nhidden text")
        load = load_directory(self.root)
        self.assertEqual(load.files, 3)
        by_uri = {document.uri: document for document in load.documents}
        self.assertEqual(sorted(by_uri), [
            "doc://docs/architecture#overview",
            "incident://post-mortems/2026/q3#overview",
            "runbook://ops/cache#checks",
            "runbook://ops/cache#checks-2",
            "runbook://ops/cache#overview",
        ])
        checks = by_uri["runbook://ops/cache#checks"]
        self.assertEqual(checks.title, "Cache stampede")
        self.assertEqual(checks.services, ("catalog-service", "search-api"))
        self.assertEqual(checks.tags, ("cache", "redis"))
        self.assertEqual(checks.updated_at, "2026-11-03T00:15:00Z")
        self.assertIn("## not a heading inside a fence", checks.content)
        self.assertTrue(checks.content.startswith("Compare `cache_hit_ratio`"))
        self.assertIn("Nested headings stay in their section.", by_uri["runbook://ops/cache#checks-2"].content)
        self.assertEqual(by_uri["incident://post-mortems/2026/q3#overview"].document_type, "past_incident")
        self.assertEqual(by_uri["doc://docs/architecture#overview"].title, "Architecture")

    def test_invalid_files_are_skipped_with_a_reason(self) -> None:
        self.write("good.md", "# Good\n\nPool checks.\n")
        self.write("bad-type.md", "---\ntype: wiki\n---\ntext\n")
        self.write("bad-url.md", "---\nurl: javascript:alert(1)\n---\ntext\n")
        self.write("credentials.md", "---\nurl: https://user:secret@wiki.example.com/x\n---\ntext\n")
        self.write("bad-date.md", "---\nupdated: yesterday\n---\ntext\n")
        self.write("bad-service.md", "---\nservices: [\"payments <script>\"]\n---\ntext\n")
        self.write("unclosed.md", "---\ntype: runbook\ntext\n")
        self.write("latin1.md", "caf\xe9".encode("latin-1"))
        self.write("empty.md", "---\ntype: runbook\n---\n\n# Only a title\n")
        self.write("large.md", "x" * (256 * 1024 + 1))
        load = load_directory(self.root)
        self.assertEqual(load.files, 1)
        reasons = dict(load.skipped)
        self.assertIn("must be runbook, postmortem or doc", reasons["bad-type.md"])
        self.assertIn("http(s) link without credentials", reasons["bad-url.md"])
        self.assertIn("http(s) link without credentials", reasons["credentials.md"])
        self.assertIn("not an ISO date", reasons["bad-date.md"])
        self.assertIn("not a plain name", reasons["bad-service.md"])
        self.assertIn("no closing ---", reasons["unclosed.md"])
        self.assertEqual(reasons["latin1.md"], "not UTF-8 text")
        self.assertEqual(reasons["empty.md"], "no text")
        self.assertEqual(reasons["large.md"], "larger than 256 KiB")
        self.assertNotIn("secret", repr(load.skipped))

    def test_links_may_not_leave_the_directory(self) -> None:
        outside = Path(self._temporary.name) / "outside.md"
        outside.write_text("# Secret\n\nprivate text\n", encoding="utf-8")
        self.write("inside.md", "# Inside\n\nvisible text\n")
        os.symlink(outside, self.root / "escape.md")
        os.symlink(self.root / "missing.md", self.root / "broken.md")
        load = load_directory(self.root)
        self.assertEqual([document.uri for document in load.documents], ["runbook://inside#overview"])
        self.assertEqual(dict(load.skipped), {
            "broken.md": "broken link",
            "escape.md": "resolves outside the knowledge directory",
        })

    def test_mounted_configmap_layout_loads_each_file_once(self) -> None:
        version = self.root / "..2026_12_04_10_00_00.123"
        version.mkdir()
        (version / "pool.md").write_text("# Pool\n\nCheck the pool.\n", encoding="utf-8")
        os.symlink(version.name, self.root / "..data")
        os.symlink("..data/pool.md", self.root / "pool.md")
        load = load_directory(self.root)
        self.assertEqual([document.uri for document in load.documents], ["runbook://pool#overview"])
        self.assertEqual(load.skipped, [])

    def test_empty_or_missing_directory_fails_loudly(self) -> None:
        with self.assertRaisesRegex(KnowledgeLoadError, "No Markdown documents"):
            KnowledgeIndex.from_directory(self.root)
        with self.assertRaisesRegex(KnowledgeLoadError, "does not exist"):
            KnowledgeIndex.from_directory(self.root / "missing")

    def test_environment_selects_the_corpus(self) -> None:
        self.write("pool.md", "# Pool\n\nCheck the pool.\n")
        builtin, load = KnowledgeIndex.from_environment({})
        self.assertIsNone(load)
        self.assertEqual(builtin.corpus, BUILTIN_CORPUS)
        own, load = KnowledgeIndex.from_environment({"KNOWLEDGE_DIR": str(self.root)})
        self.assertEqual(len(own.documents), 1)
        self.assertEqual(own.corpus, load.corpus)
        both, _ = KnowledgeIndex.from_environment(
            {"KNOWLEDGE_DIR": str(self.root), "KNOWLEDGE_INCLUDE_BUILTIN": "true"})
        self.assertEqual(len(both.documents), len(builtin.documents) + 1)
        self.assertEqual(both.corpus, f"{BUILTIN_CORPUS}+{load.corpus}")
        self.write("pool.md", "# Pool\n\nCheck the pool twice.\n")
        changed, _ = KnowledgeIndex.from_environment({"KNOWLEDGE_DIR": str(self.root)})
        self.assertNotEqual(changed.corpus, own.corpus)

    def test_excerpt_uses_the_matching_line(self) -> None:
        self.write("pool.md", "## Checks\n- Look at CPU first\n- Then hikaricp pending connections\n")
        index, _ = KnowledgeIndex.from_directory(self.root)
        result, = index.search(service="payments", query="hikaricp pending", content_types=ALL_TYPES, limit=1)
        self.assertEqual(result["excerpt"], "Then hikaricp pending connections")

    def test_registry_reports_the_loaded_corpus(self) -> None:
        self.write("pool.md", "# Pool\n\nCheck the payment pool.\n")
        index, load = KnowledgeIndex.from_directory(self.root)
        registry = ToolRegistry(ApprovalReceiptVerifier("test-secret"), knowledge_index=index)
        reader = Principal("agent", frozenset({"telemetry:read", "runbook:read"}))
        output = asyncio.run(registry.call(
            "search_incident_knowledge",
            {"service": "payment-service", "query": "payment pool"},
            reader,
        ))
        self.assertEqual(output["corpus"], load.corpus)
        self.assertEqual(output["results"][0]["uri"], "runbook://pool#overview")

    def test_check_command(self) -> None:
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = main(["check", str(EXAMPLE), "--service", "payment-service", "--query", "pool"])
        self.assertEqual(code, 0)
        self.assertIn("files: 2 loaded, 0 skipped", output.getvalue())
        self.assertIn("https://wiki.example.com/runbooks/payment-db-pool", output.getvalue())
        errors = io.StringIO()
        with contextlib.redirect_stderr(errors):
            code = main(["check", str(self.root)])
        self.assertEqual(code, 1)
        self.assertIn("No Markdown documents", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
