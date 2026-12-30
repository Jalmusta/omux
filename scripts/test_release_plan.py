import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from release_plan import merged_pr, next_version, plan, skip_requested


class ReleaseTests(unittest.TestCase):
    def test_release_examples_in_long_fences(self):
        example = "## Release\n- [x] `skip-release`"
        for marker in ("`", "~"):
            start = marker * 4 + "markdown\n" + marker * 3 + "\n" + example
            self.assertFalse(skip_requested(start))
            self.assertFalse(skip_requested(start + "\n" + marker * 4))
            self.assertFalse(skip_requested(start + "\n" + marker * 3 + "\n" + example))
            self.assertFalse(skip_requested(start + "\n" + ("~" if marker == "`" else "`") * 5 + "\n" + example))
            self.assertTrue(skip_requested(start + "\n  " + marker * 5 + "\n" + example))

    def test_release_checkbox(self):
        template = (Path(__file__).resolve().parents[1] / ".github/pull_request_template.md").read_text()
        self.assertFalse(skip_requested(template))
        self.assertFalse(skip_requested(None))
        checked = template.replace("[ ] `skip-release`", "[X] `skip-release`")
        self.assertTrue(skip_requested(checked.replace("\n", "\r\n")))
        for body in ("<!--\n" + checked + "\n-->", "```\n" + checked + "\n```",
                     "## Release\n## Changes\n- [x] `skip-release`"):
            self.assertFalse(skip_requested(body))

    @patch("release_plan.api_pages")
    @patch("release_plan.output", return_value="abc")
    def test_checkbox_overrides_bump_before_packaging(self, output, api):
        for label in ("breaking-change", "enhancement", "performance", "type: testing"):
            api.return_value = [dict(base={"ref": "main"}, merged_at="today", merge_commit_sha="abc",
                                     labels=[{"name": label}], body="## Release\n- [x] `skip-release`")]
            with patch.dict(os.environ, GITHUB_SHA="abc", GITHUB_REF="refs/heads/main"):
                plan()
            api.assert_called_once_with("commits/abc/pulls")
            api.reset_mock()

    def test_merge_only(self):
        pr = dict(base={"ref": "main"}, merged_at="today", merge_commit_sha="abc")
        self.assertEqual(merged_pr([pr], "abc"), pr)
        for change in (dict(merged_at=None), dict(base={"ref": "other"}), dict(merge_commit_sha="def")):
            self.assertIsNone(merged_pr([pr | change], "abc"))
        self.assertIsNone(merged_pr([], "abc"))

    def test_precedence_and_numeric_order(self):
        def bump(*labels):
            return next_version("0.2.1", ["v0.2.9", "v0.2.10", "v3.0.0-rc1"], set(labels), ["src/app"])
        self.assertEqual(bump(), "0.2.11")
        self.assertEqual(bump("bug"), "0.2.11")
        self.assertEqual(bump("feature", "fix"), "0.3.0")
        self.assertEqual(bump("enhancement", "breaking-change"), "1.0.0")
        self.assertIsNone(bump("skip-release", "breaking-change"))

    def test_docs_and_mixed_changes(self):
        files = ["README.md", "docs/image.png"]
        self.assertIsNone(next_version("0.2.1", [], set(), files))
        self.assertEqual(next_version("0.2.1", ["v0.1.5"], set(), files + ["src/a"]), "0.2.2")

    @patch("release_plan.api_pages")
    @patch("release_plan.output")
    def test_skip_old_merge_and_release_once(self, output, api):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "output"
            package = Path(folder) / "package.json"
            package.write_text('{"version":"0.2.1"}')
            pr = dict(number=17, labels=[{"name": "Feature"}], base={"ref": "main"},
                      merged_at="today", merge_commit_sha="abc")
            api.side_effect = [[pr], [pr], [{"filename": "src/feature"}]]
            output.side_effect = ["abc", "v0.3.0", "abc", "", "v0.2.3"]
            with patch.dict(os.environ, GITHUB_SHA="abc", GITHUB_REF="refs/heads/main",
                            GITHUB_OUTPUT=str(target)), patch("release_plan.PACKAGE", package):
                plan()
                self.assertFalse(target.exists())
                plan()
                self.assertEqual(target.read_text(), "version=0.3.0\n")
