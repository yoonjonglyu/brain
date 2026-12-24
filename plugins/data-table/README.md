# `@ryuislabs/brain-plugin-data-table`

Zero-dependency CSV/TSV/JSONL table parser and group-by aggregator for Brain.

## Tools (`data_table`)
- `summarizeTableAsync({ filePath?, text?, format?, sampleRows? })`: Inspect headers, row count, and sample rows.
- `groupByAggregateAsync({ filePath?, text?, format?, groupBy, metricColumn? })`: Group by a column and compute count/sum/avg/min/max.
