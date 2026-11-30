---
name: e2e-abort
description: An end-to-end test of on_fail abort - the first failed gate ends the run.
allowed-tools: []
metadata:
  gates:
    - after: e2e-abort
      review:
        rubric: ./references/rubric.md
        judges: 1
        quorum: all
        on_fail: abort
        max_retries: 2
---

# e2e abort

Write the artifact: one line of text greeting the person who will read it. Nothing else.
