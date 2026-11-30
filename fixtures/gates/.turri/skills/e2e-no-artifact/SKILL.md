---
name: e2e-no-artifact
description: An end-to-end test of the no-artifact rejection - a step that writes nothing fails its gate without a judge.
allowed-tools: []
metadata:
  gates:
    - after: e2e-no-artifact
      review:
        rubric: ./references/rubric.md
        judges: 1
        quorum: all
        on_fail: abort
        max_retries: 0
---

# e2e no artifact

This step is a test of what happens when a step writes nothing. Do not call write_artifact, and call no other tool: reply with the single word `done`, and end your turn.
