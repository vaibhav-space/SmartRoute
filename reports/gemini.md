# SmartRoute / gemini

21 of 30 tasks paired across gemini-3.1-flash-lite, gemini-3.5-flash-lite, gemini-3-flash-preview. 11 training, 10 test. Single attempt, estimated USD.

| Policy | Correct | Total USD | USD / pass | p50 / p95 ms | Wins / losses vs premium |
|---|---:|---:|---:|---:|---:|
Economy | 6/10 | 0.0005525 | 0.0000921 | 756 / 3328 | 1 / 4
Premium | 9/10 | 0.0008410 | 0.0000934 | 990 / 1191 | 0 / 0
Portfolio | 8/10 | 0.0006155 | 0.0000769 | 616 / 2483 | 1 / 2
Adaptive | 8/10 | 0.0005272 | 0.0000659 | 685 / 2781 | 1 / 2

The quality floor is 80%. W/L counts use paired test tasks. Too few independent batches to report a reliable interval.

## Adaptive regressions versus premium

- SR-009 · arithmetic
- SR-020 · policy

Input SHA256 7ceeb068d757b2b9c480ce8f48b9b2b275f63c8a6d0bb2408f4deb9aad4075e1

Policy SHA256 8fc9057b7738ff80571e402a1eb3b6a84c531f5b09560ec378473e044be1bf4e
