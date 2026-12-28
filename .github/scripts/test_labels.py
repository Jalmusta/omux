from pathlib import Path
import unittest
from unittest.mock import call, patch

import labels
from pr_event import current_pr, refresh, targets


TEMPLATE = (Path(__file__).resolve().parents[1] / "pull_request_template.md").read_text()


def choose(name):
    return TEMPLATE.replace(f"[ ] `{name}`", f"[x] `{name}`")


class LabelTests(unittest.TestCase):
    def test_metadata_requires_matching_open_pr(self):
        run = dict(event="pull_request", conclusion="success", path=".github/workflows/pr-metadata.yml",
                   display_title="PR 260 edited", head_repository={"id": 42}, head_branch="work", head_sha="abc")
        pr = dict(number=260, state="open", head=dict(repo={"id": 42}, ref="work", sha="abc"))
        self.assertEqual(current_pr(run, lambda n: pr), {"pull_request": pr, "action": "edited"})
        for change in (dict(head_sha="old"), dict(head_branch="other"), dict(head_repository={"id": 9}),
                       dict(display_title="PR 1 opened"), dict(display_title="PR 260; echo"), dict(event="push"),
                       dict(conclusion="failure"), dict(path="other.yml")):
            self.assertIsNone(current_pr(run | change, lambda n: pr))
        self.assertIsNone(current_pr(run, lambda n: pr | {"state": "closed"}))

    def test_metadata_recovery_and_serialized_refresh(self):
        pr = dict(number=260, head={"sha": "new"}, state="open", base={"ref": "main"},
                  updated_at="2026-12-29T02:00:00Z", body=choose("performance"))
        status = dict(context=labels.CONTEXT, created_at="2026-12-29T01:00:00Z")
        def api(path):
            return [pr] if path.startswith("pulls?") else [status]
        self.assertEqual(targets("schedule", {}, api), [260])
        status["created_at"] = pr["updated_at"]
        self.assertEqual(targets("schedule", {}, api), [])
        self.assertEqual(targets("workflow_dispatch", {"inputs": {"pr": "260"}}, api), [260])
        with self.assertRaises(ValueError):
            targets("workflow_dispatch", {"inputs": {"pr": "260,261"}}, api)
        seen = []
        refresh(260, lambda path: pr, lambda payload: seen.append(payload["action"]),
                lambda n, live: seen.append((n, live["head"]["sha"], labels.pr_type(live["body"]))))
        self.assertEqual(seen, ["reconcile", (260, "new", "performance")])

    def test_long_fenced_examples_cannot_change_the_label(self):
        for fence in ("````", "~~~~"):
            example = fence + "md\n## Change type\n- [x] `bug`\n" + fence + fence[0]
            self.assertEqual(labels.pr_type(example + "\n" + choose("performance")), "performance")

    def test_template_choices(self):
        self.assertIsNone(labels.pr_type(TEMPLATE))
        for name in labels.TYPES:
            both = choose(name).replace("[ ] `skip-release`", "[x] `skip-release`")
            self.assertEqual(labels.pr_type(both), name)
            self.assertEqual(labels.pr_type(choose(name).replace("\n", "\r\n")), name)
        self.assertIsNone(labels.pr_type(TEMPLATE.replace("[ ]", "[X]")))

    def test_verification_is_independent_of_change_type(self):
        tasks = """  - [x] macOS build passed
  - [x] Four standalone sign-in tests passed
  - [x] Isolated window routing test passed
  - [x] Live Google account authentication"""
        checklist = "- [x] `bug` Fix incorrect behavior\n- [ ] `enhancement` Add a feature\n"
        for prefix in ("", "## Change type\n", "  ## Change type\n"):
            for divider in ("", "## Changes\n  ## Verification\n"):
                body = prefix + checklist + divider + tasks
                self.assertEqual(labels.pr_type(body.replace("\n", "\r\n")), "bug")
                self.assertEqual(labels.pr_type(body + "\n- [x] `skip-release` Skip release"), "bug")
        self.assertEqual(labels.pr_type(checklist + "  ## Verification\n- [x] `performance` checked"), "bug")
        self.assertIsNone(labels.pr_type("## Change type\n" + tasks))
        self.assertIsNone(labels.pr_type(checklist.replace("[ ]", "[x]") + tasks))
        self.assertIsNone(labels.pr_type("## Verification\n- [x] `bug`"))

    def test_reject_non_choices(self):
        for name in ("breaking-change", "skip-release", "priority: P1", "unrecognized"):
            self.assertIsNone(labels.pr_type(f"## Change type\n- [x] `{name}`"))
        for body in ("", f"<!-- {choose('bug')} -->", f"```\n{choose('bug')}\n```",
                     "## Other\n- [x] `bug`", choose("bug") + choose("refactor")):
            self.assertIsNone(labels.pr_type(body))

    def test_issue_forms_and_platform(self):
        self.assertEqual(labels.issue_labels("Android pairing", "### Steps to reproduce\n", set()),
                         {"bug", "platform: Android", "area: control"})
        self.assertEqual(labels.issue_labels("A suggestion", "## What would help?\n", set()),
                         {"enhancement"})
        self.assertEqual(labels.issue_labels("[Bug] Regression", "", set()), {"bug"})
        self.assertEqual(labels.issue_labels("New report", "", set()), {"needs-triage"})

    def test_respect_existing_classification(self):
        for kind in ("accessibility", "type: tracking", "documentation"):
            self.assertEqual(labels.issue_labels("Report", "## Steps to reproduce", {kind}), set())

    def test_shared_desktop_and_platform_specific_files(self):
        def classify(path):
            return labels.file_labels([{"filename": path}])
        self.assertEqual(classify("Windows/src/terminal.cjs"),
                         {"platform: Linux", "platform: Windows", "area: terminal"})
        self.assertEqual(classify("Windows/scripts/check-linux.sh"), {"platform: Linux"})
        self.assertEqual(classify("Windows/scripts/test.ps1"), {"platform: Windows"})
        self.assertEqual(classify("src-tauri/gen/android/app/Pairing.java"),
                         {"platform: Android", "area: control"})
        self.assertEqual(classify(".github/workflows/build.yml"), {"area: ci"})

    @patch("labels.api")
    def test_sync_missing_only(self, api):
        api.return_value = [{"name": "BUG", "color": "000000"}]
        labels.ensure_labels({"bug", "enhancement"})
        self.assertEqual(api.call_count, 2)
        self.assertEqual(api.call_args.kwargs["method"], "POST")
        self.assertEqual(api.call_args.kwargs["data"]["name"], "enhancement")

    @patch("labels.status")
    @patch("labels.api")
    def test_missing_choice_fails_without_label_mutations(self, api, status):
        api.return_value = {"state": "open", "head": {"sha": "fork-head"}, "body": TEMPLATE}
        with self.assertRaises(SystemExit):
            labels.label_pr(7)
        api.assert_called_once_with("pulls/7")
        self.assertEqual(status.call_args.args[:2], ("fork-head", "failure"))

    @patch("labels.status")
    @patch("labels.api")
    def test_change_selection_preserves_maintainer_labels(self, api, status):
        pr = dict(state="open", head={"sha": "fork-head"}, body=choose("bug"),
                  labels=[{"name": "type: testing"}, {"name": "skip-release"}, {"name": "other"}])
        api.side_effect = [pr, [], [{"name": "bug"}], [], [], [{"name": "bug"}]]
        labels.label_pr(42)
        self.assertEqual(api.call_args_list[3:5], [
            call("issues/42/labels", method="POST", data={"labels": ["bug"]}),
            call("issues/42/labels/type%3A%20testing", method="DELETE"),
        ])
        self.assertEqual(status.call_args.args[:2], ("fork-head", "success"))

    @patch("labels.status")
    @patch("labels.api")
    def test_failed_label_update_never_passes(self, api, status):
        pr = dict(state="open", head={"sha": "head"}, body=choose("bug"), labels=[])
        api.side_effect = [pr, [], [{"name": "bug"}], [], []]
        with self.assertRaises(RuntimeError):
            labels.label_pr(12)
        self.assertEqual(status.call_args.args[:2], ("head", "error"))

    @patch("labels.api")
    def test_catalog_second_run_is_read_only(self, api):
        api.return_value = [{"name": name} for name in labels.CATALOG]
        labels.ensure_labels(labels.CATALOG)
        api.assert_called_once_with("labels?per_page=100", pages=True)

    @patch("labels.api")
    def test_access_denied_stops_creation(self, api):
        denied = labels.subprocess.CalledProcessError(1, "gh", output='{"status":403}')
        api.side_effect = [[], denied]
        with self.assertRaises(labels.subprocess.CalledProcessError):
            labels.ensure_labels(labels.CATALOG)
        self.assertEqual(api.call_count, 2)

    @patch("labels.status")
    @patch("labels.api")
    def test_existing_selection_needs_no_label_writes(self, api, status):
        existing = [{"name": name} for name in ("priority: P1", "breaking-change", "enhancement")]
        pr = dict(state="open", head={"sha": "new-head"}, body=choose("enhancement"), labels=existing)
        api.side_effect = [pr, [], existing]
        labels.label_pr(5)
        self.assertTrue(all(c.kwargs.get("method", "GET") == "GET" for c in api.call_args_list))
        self.assertEqual(status.call_args.args[:2], ("new-head", "success"))
