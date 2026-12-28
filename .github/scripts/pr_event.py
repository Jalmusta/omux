"""Validate a read-only notification against the live PR before doing any work."""

import re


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
