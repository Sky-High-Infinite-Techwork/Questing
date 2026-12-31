<!-- Start with the issue and Handoff note link. Keep the builder and test evidence required by START-HERE.md and QUALITY.md. -->

## Big or risky changes

<!-- Fill this in for shared code, data storage, payments, authentication, settings or changes across many files. Otherwise remove this section. -->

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
