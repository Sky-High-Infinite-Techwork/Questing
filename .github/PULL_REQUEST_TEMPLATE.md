<!-- Start with the issue and Handoff note link. Add Fixes #N on its own line with the real issue number.
Include Builder seat, Builder provider, Builder model, Risky (yes or no), Design note and Test files changed near the top.
Write each as a separate "Label: value" line outside this comment. Keep the plan and preflight proof required by START-HERE.md and QUALITY.md.
Leave out secrets and private details. -->

## Big or risky changes

<!-- Complete this section for any big or risky PR, including changes to shared code, data storage, payments, authentication, settings or many files. Otherwise remove this section. -->

### What could break?

Which users or other features could be affected, and how would we notice?

### How can we undo it?

Give the rollback steps. For high risk, use a feature flag or small reversible steps. Make data changes reversible or back up the data first.

### Decision note

- What did we choose and why?
- What alternatives did we consider?
- What evidence supports the choice?
- What is the current status?

Include the impact and rollback steps above as part of the decision. During the existing other-company review, check that the reason matches the code.
