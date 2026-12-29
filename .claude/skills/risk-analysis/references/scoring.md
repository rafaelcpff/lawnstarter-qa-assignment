# Scoring guide
Likelihood: 1 stable/unchanged code, 3 moderate churn or third-party dependency, 5 new/complex/known-flaky.
Impact: 1 cosmetic, 2 degraded UX with workaround, 3 feature unusable for subset, 4 revenue loss / data wrong for many, 5 cannot sign up/pay/book or silent money/legal error.
Modifiers: +1 impact if failure is silent (no error shown), +1 if irreversible (charge, notification sent), -1 if covered by lower-level automated tests.
Score >= 15 critical, 8-14 high, 4-7 medium, <4 low.
