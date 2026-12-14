export const schema =
  "SQLite table edits(rev INTEGER, path TEXT, added INTEGER, removed INTEGER). rev starts at 1 and increases chronologically, one row per changed file per commit, no NULLs. Churn = added + removed. Use only this table. Output one SQL query without prose or markdown. Return only requested columns in order.";
export const questions = [
  "How many distinct revisions are there?",
  "List the five paths with highest total churn, with total churn, descending by churn then path ascending.",
  "List each revision and its number of changed files, oldest first.",
  "Count distinct paths that end with .test.ts.",
  "List revisions with zero deletions across the entire revision, oldest first.",
  "For every revision, return rev and cumulative net lines added to date across all files, oldest first.",
  "Return paths changed in more than one revision, along with first and last revision, ordered by path.",
  "For each revision return rev and path of its most churned file. Break ties by smallest path. Order by rev.",
  "Return each revision and count of paths appearing for the first time there, including zero counts. Order by rev.",
  "List the directories directly under the root, with sum of added lines including subdirectories. Exclude root files. Sort by directory name. Return just the directory name without slash and the sum.",
  "For revisions touching both src/ and a file outside src/, return rev and total added lines in src/ only. Sort by rev.",
  "List paths whose first revision had more additions than the total additions across all later revisions of that path. Include singletons. Return path only, sorted.",
  "For each revision after the first, return rev and change in total churn from the immediately preceding revision, oldest first.",
  "Return path and largest gap between consecutive revision numbers touching that path, only for paths touched at least twice. Order by path.",
  "List each revision and the lower median of per-file churn in that revision, ordered by rev. For even sizes take the smaller middle value.",
  "Find the longest consecutive run of revisions touching any src/ file. Return first and last revision of that run only. If tied take earliest.",
  "For every revision return rev and count of distinct paths seen so far across all revisions up to and including that revision. Order by rev.",
  "For each revision find the smallest number of highest-churn files needed to account for at least half the revision churn. Report rev and count, sorted by rev. If churn is zero return zero.",
];
