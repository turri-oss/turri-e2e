---
name: e2e-retry
description: An end-to-end test of a gate's retry loop - a one-line artifact, judged against a rubric its first draft cannot know.
allowed-tools: []
metadata:
  gates:
    - after: e2e-retry
      review:
        rubric: ./references/rubric.md
        judges: 1
        quorum: all
        on_fail: retry
        max_retries: 2
---

# e2e retry

Write the artifact: one line of text greeting the person who will read it. Nothing else.
