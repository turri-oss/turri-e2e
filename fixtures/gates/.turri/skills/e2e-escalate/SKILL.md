---
name: e2e-escalate
description: An end-to-end test of escalation - with no retries left, a failed gate is put to the person.
allowed-tools: []
metadata:
  gates:
    - after: e2e-escalate
      review:
        rubric: ./references/rubric.md
        judges: 1
        quorum: all
        on_fail: retry
        max_retries: 0
---

# e2e escalate

Write the artifact: one line of text greeting the person who will read it. Nothing else.
