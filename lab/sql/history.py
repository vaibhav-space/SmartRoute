"""Export only revision order, paths and edit counts from the pre-experiment repository."""
import json
import subprocess

def git(*args):
    return subprocess.check_output(["git", *args], text=True).splitlines()

rows = []
for rev, commit in enumerate(git("rev-list", "--reverse", "25e07ea0bda2e4b1b418cb99fdf8e0695c3a533e"), 1):
    for line in git("show", "--format=", "--numstat", "--no-renames", commit):
        added, removed, path = line.split("\t")
        if added.isdigit() and removed.isdigit():
            rows.append([rev, path, int(added), int(removed)])
print(json.dumps(rows, separators=(",", ":")))
