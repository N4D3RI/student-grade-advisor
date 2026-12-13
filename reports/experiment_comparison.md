# Experiment comparison

Experiment `student-grade-risk`, 5 runs ranked by `mae`.

| run_name                  | model_type        |    mae |   rmse |     r2 |   pass_accuracy | threshold_check   |
|:--------------------------|:------------------|-------:|-------:|-------:|----------------:|:------------------|
| baseline_random_forest    | random_forest     | 1.8527 | 2.4824 | 0.3607 |          0.8692 | pass              |
| ridge_regression          | ridge             | 1.8695 | 2.6015 | 0.2978 |          0.8615 | pass              |
| gradient_boosting_shallow | gradient_boosting | 1.9619 | 2.5632 | 0.3184 |          0.8231 | pass              |
| counselor_lite_subset     | random_forest     | 2.0241 | 2.6139 | 0.2911 |          0.8308 | pass              |
| neural_network_small      | neural_network    | 2.0561 | 2.7328 | 0.2251 |          0.8231 | pass              |

Best run: **baseline_random_forest** (mae 1.8527, gate pass).
