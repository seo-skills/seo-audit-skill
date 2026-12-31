/**
 * The chart parts (DESIGN.md, "Charts"). Each file starts with how it is used.
 * Numbers are always written, null is never drawn as 0, and every colour is a
 * token.
 *
 * | The question                             | The part                        |
 * |------------------------------------------|---------------------------------|
 * | What is this whole made of?              | `Distribution`                  |
 * | How is a number spread; what is largest? | `Bars` ranges, ranking          |
 * | How many of them have it?                | `Bars` coverage, `Meter` in a cell |
 * | The same parts, for each depth           | `StackedRows`                   |
 * | The score over time                      | `TrendLine`, `Spark` in a cell  |
 * | One number, crawl by crawl               | `Columns`                       |
 * | What got better and what got worse       | `TwoWay`                        |
 * | More, on request                         | `ClosedRow` in `ClosedRows`     |
 * | There is nothing, or nobody looked       | `Nothing`, `NotMeasured`        |
 */

export { Bars, type BarPart } from './Bars.js';
export { ClosedRow, ClosedRows, openRow } from './ClosedRow.js';
export { Columns, type Column } from './Columns.js';
export { Distribution } from './Distribution.js';
export { Meter } from './Meter.js';
export { Nothing, NotMeasured } from './NotMeasured.js';
export { Spark } from './Spark.js';
export { StackedRows, type StackedRow } from './StackedRows.js';
export { TrendLine, type TrendPoint } from './TrendLine.js';
export { TwoWay, type TwoWayRow } from './TwoWay.js';
export { ChangeMark, Mark, Tone, useRove } from './parts.js';
export { PAGES, amount, number, partFills, shareText, tip, type ChartChange, type ChartPart, type ChartTone, type ChartUnit } from './model.js';
