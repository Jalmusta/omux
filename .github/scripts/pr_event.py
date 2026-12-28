"""Validate a read-only notification against the live PR before doing any work."""

import json
import os
from pathlib import Path
import re
import sys

import labels


def current_pr(run, get_pr):
    if (run.get("event") != "pull_request" or run.get("conclusion") != "success"
            or run.get("path") != ".github/workflows/pr-metadata.yml"):
        return None
    # The display title is a hint only, including for fork PRs with empty pull_requests.
    match = re.fullmatch(r"PR ([1-9][0-9]{0,9}) (opened|reopened|edited|synchronize|ready_for_review|labeled|unlabeled)",
                         run.get("display_title", ""))
    if not match:
        return None
    number = int(match[1])
    pr = get_pr(number)
    head = pr["head"]
    source = (run.get("head_repository") or {}).get("id")
    if (not source or source != (head.get("repo") or {}).get("id")
            or head["ref"] != run["head_branch"] or head["sha"] != run["head_sha"]
            or pr["number"] != number or pr["state"] != "open"):
        return None
    return {"action": match[2], "pull_request": pr}

def needs_refresh(pr, statuses):
    # GitHub returns the latest status first. A changed PR body can keep the same SHA.
    latest = next((s for s in statuses if s["context"] == labels.CONTEXT), None)
    return not latest or latest["created_at"] < pr["updated_at"]


def targets(event, payload, api):
    if event == "workflow_dispatch":
        value = payload["inputs"]["pr"].strip()
        if not re.fullmatch(r"[1-9][0-9]{0,9}", value):
            raise ValueError("Enter a positive PR number")
        return [int(value)]
    if event == "workflow_run":
        verified = current_pr(payload["workflow_run"], lambda n: api(f"pulls/{n}"))
        return [verified["pull_request"]["number"]] if verified else []
    if event != "schedule":
        return []
    # Bound each recovery pass and skip PRs with a current label decision.
    pulls = api("pulls?state=open&sort=updated&direction=desc&per_page=50")
    return [pr["number"] for pr in pulls
            if needs_refresh(pr, api(f"commits/{pr['head']['sha']}/statuses?per_page=100"))]


def refresh(number, api, review, classify):
    # This read runs inside the PR-number lock, after any earlier label writer.
    pr = api(f"pulls/{number}")
    if pr["state"] != "open" or pr["number"] != number:
        return
    if pr["base"]["ref"] == "main":
        review({"action": "reconcile", "pull_request": pr})
    classify(number, pr)


if __name__ == "__main__":
    if sys.argv[1:] == ["refresh"]:
        import insights
        refresh(int(os.environ["PR_NUMBER"]), labels.api, insights.event, labels.label_pr)
    else:
        payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        numbers = targets(os.environ["GITHUB_EVENT_NAME"], payload, labels.api)
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print("numbers=" + json.dumps(numbers), file=out)
