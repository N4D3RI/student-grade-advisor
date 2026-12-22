# Experiment comparison

Experiment `student-grade-risk`, 5 runs ranked by `mae`.

| run_name                  | model_type        |    mae |   rmse |     r2 |   pass_accuracy | threshold_check   |
|:--------------------------|:------------------|-------:|-------:|-------:|----------------:|:------------------|
| baseline_random_forest    | random_forest     | 1.8889 | 2.5464 | 0.3273 |          0.8538 | pass              |
| ridge_regression          | ridge             | 1.9798 | 2.6853 | 0.2519 |          0.8231 | pass              |
| gradient_boosting_shallow | gradient_boosting | 2.0484 | 2.7228 | 0.2308 |          0.8462 | pass              |
| counselor_lite_subset     | random_forest     | 2.0517 | 2.6879 | 0.2504 |          0.8231 | pass              |
| neural_network_small      | neural_network    | 2.073  | 2.7501 | 0.2153 |          0.8308 | pass              |

Best run: **baseline_random_forest** (mae 1.8889, gate pass).
