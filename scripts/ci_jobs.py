"""Select checks for the exact merge tree tested by GitHub Actions."""
import json
import os
import subprocess

SITE_JOBS = {"site", "adventure"}
ALL = {"tests", "benchmarks", "competition"} | SITE_JOBS
VIEWER = "crates/pyren3d-viewer/"
# Also copied into the competition function by scripts/pack-vercel.mjs.
SHARED = {"project.js", "race-avatar.js", "race-catalog.js", "race-routes.js",
          "itineraries.js", "course-map.js", "public-assets.js"}


def jobs_for(path):
    if path in {"README.md", "AGENTS.md", "ARCHITECTURE.md", "PRODUCT.md", "ROADMAP.md"}:
        return set()
    if path.startswith("docs/") and path.endswith(".md"):
        return set()
    if path.startswith("scripts/validation/"):
        return {"benchmarks"}
    if path.startswith("server/"):
        return {"tests", "competition"} | SITE_JOBS
    if path.startswith(VIEWER):
        name = path[len(VIEWER):]
        if "/" not in name:
            if name.endswith(".test.mjs"):
                return {"tests"}
            if name in SHARED:
                return {"tests", "competition"} | SITE_JOBS
            if name.endswith((".css", ".html", ".js")):
                return {"tests"} | SITE_JOBS
        if name.startswith("src/") and name.endswith(".rs"):
            return {"tests"} | SITE_JOBS
    # Includes terrain, shared data, dependencies, workflow changes and new paths.
    return ALL


def select(event, paths):
    if event != "pull_request":
        return ALL
    jobs = set()
    for path in paths:
        jobs.update(jobs_for(path))
    return jobs


def changed_paths():
    # HEAD is the synthetic PR merge. Compare to its first parent (the base).
    # Disabling rename detection includes both the removed and the added path.
    raw = subprocess.check_output([
        "git", "diff", "--no-renames", "--name-only", "-z", "HEAD^1", "HEAD", "--",
    ])
    return [os.fsdecode(path) for path in raw.split(b"\0") if path]


if __name__ == "__main__":
    event = os.environ["GITHUB_EVENT_NAME"]
    jobs = select(event, changed_paths() if event == "pull_request" else [])
    print("jobs=" + json.dumps(sorted(jobs)))
