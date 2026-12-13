# SmartRoute / gemini

30 of 30 tasks paired across gemini-3.1-flash-lite, gemini-3.5-flash-lite. 15 training, 15 test. Single attempt, estimated USD.

| Policy | Correct | Total USD | USD / pass | p50 / p95 ms | Wins / losses vs premium |
|---|---:|---:|---:|---:|---:|
Economy | 9/15 | 0.0008377 | 0.0000931 | 1083 / 7866 | 1 / 4
Premium | 12/15 | 0.0010198 | 0.0000850 | 622 / 2744 | 0 / 0
Portfolio | 12/15 | 0.0008822 | 0.0000735 | 719 / 7866 | 1 / 1
Adaptive | 12/15 | 0.0007835 | 0.0000653 | 796 / 7866 | 1 / 1

The quality floor is 80%. W/L counts use paired test tasks. Too few independent batches to report a reliable interval.

## Adaptive regressions versus premium

- SR-020 · policy

Input SHA256 7ceeb068d757b2b9c480ce8f48b9b2b275f63c8a6d0bb2408f4deb9aad4075e1

Policy SHA256 c97ebc1fad02cc5d9727b8d7a22a822a69bcea8571a63a590c1e50bfee3667b2
