import ExcelJS from 'exceljs';
import type { TokenMetricsResponse } from '@edumenai/shared';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function sanitizeSpreadsheetText(value: string): string {
  return FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const safe = sanitizeSpreadsheetText(String(value));
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvCell).join(',');
}

export function buildMetricsCsv(metrics: TokenMetricsResponse): string {
  const lines: string[] = [];
  const { summary } = metrics;

  lines.push(csvRow(['Accountant Summary', 'Value']));
  lines.push(csvRow(['Period', `${metrics.periodDays} days`]));
  lines.push(csvRow(['Model Filter', metrics.modelFilter || 'All Models']));
  lines.push(csvRow(['Total Runs', summary.totalEvaluations]));
  lines.push(csvRow(['Prompt Tokens', summary.totalPromptTokens]));
  lines.push(csvRow(['Completion Tokens', summary.totalCompletionTokens]));
  lines.push(csvRow(['Total Tokens', summary.totalTokens]));
  lines.push(csvRow(['API Cost (USD)', summary.totalEstimatedCostUsd.toFixed(6)]));
  lines.push(csvRow(['Credits Deducted', summary.totalCreditsDeducted]));
  lines.push(csvRow(['Billed Revenue (USD)', summary.totalBilledValueUsd.toFixed(6)]));
  lines.push(csvRow(['Net Profit (USD)', summary.estimatedNetProfitUsd.toFixed(6)]));
  lines.push(csvRow(['Margin (%)', `${summary.estimatedMarginPercent.toFixed(2)}%`]));
  lines.push(csvRow(['VAT Reference', `${summary.vatReferencePercent}%`]));
  lines.push('');

  lines.push(csvRow(['Provider & Model P&L Breakdown']));
  lines.push(
    csvRow([
      'Provider',
      'Model',
      'Runs',
      'Prompt Tokens',
      'Completion Tokens',
      'Total Tokens',
      'Input Rate ($/1M)',
      'Output Rate ($/1M)',
      'API Cost (USD)',
      'Credits Charged',
      'Billed Revenue (USD)',
      'Net Profit (USD)',
      'Margin (%)',
      'Avg Latency (ms)'
    ])
  );

  for (const pm of metrics.byProviderModel) {
    const marginPct =
      pm.billedValueUsd > 0 ? (pm.netProfitUsd / pm.billedValueUsd) * 100 : 0;
    lines.push(
      csvRow([
        pm.provider,
        pm.model,
        pm.evaluations,
        pm.promptTokens,
        pm.completionTokens,
        pm.totalTokens,
        pm.inputPricePerMillion !== null ? pm.inputPricePerMillion.toFixed(4) : '',
        pm.outputPricePerMillion !== null ? pm.outputPricePerMillion.toFixed(4) : '',
        pm.estimatedCostUsd.toFixed(6),
        pm.creditsDeducted,
        pm.billedValueUsd.toFixed(6),
        pm.netProfitUsd.toFixed(6),
        `${marginPct.toFixed(2)}%`,
        pm.avgLatencyMs
      ])
    );
  }
  lines.push('');

  lines.push(csvRow(['Daily Ledger']));
  lines.push(
    csvRow([
      'Date',
      'Runs',
      'Prompt Tokens',
      'Completion Tokens',
      'Total Tokens',
      'API Cost (USD)',
      'Credits Deducted',
      'Billed Revenue (USD)',
      'Net Profit (USD)'
    ])
  );

  for (const day of metrics.daily) {
    lines.push(
      csvRow([
        day.date,
        day.evaluations,
        day.promptTokens,
        day.completionTokens,
        day.totalTokens,
        day.estimatedCostUsd.toFixed(6),
        day.creditsDeducted,
        day.billedValueUsd.toFixed(6),
        day.netProfitUsd.toFixed(6)
      ])
    );
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const CURRENCY_FORMAT = '$#,##0.0000';
const INTEGER_FORMAT = '#,##0';
const PERCENT_FORMAT = '0.0%';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0F172A' }
};

const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' }
};

const HEADER_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: 'FFFFFFFF' },
  size: 11
};

const TOTAL_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: 'FF0F172A' },
  size: 11
};

function styleHeaderRow(sheet: ExcelJS.Worksheet, rowNumber = 1): void {
  const row = sheet.getRow(rowNumber);
  row.height = 24;
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  sheet.views = [{ state: 'frozen', ySplit: rowNumber }];
}

function autoSizeColumns(sheet: ExcelJS.Worksheet, minWidth = 12, maxWidth = 42): void {
  sheet.columns.forEach((column) => {
    let maxLen = minWidth;
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const raw = cell.value;
      let text = '';
      if (raw !== null && raw !== undefined) {
        if (typeof raw === 'object' && 'formula' in raw) {
          text = '123,456.0000';
        } else {
          text = String(raw);
        }
      }
      if (text.length + 3 > maxLen) {
        maxLen = text.length + 3;
      }
    });
    column.width = Math.min(maxLen, maxWidth);
  });
}

function sumFormulaOrZero(col: string, startRow: number, endRow: number): ExcelJS.CellValue {
  if (endRow < startRow) return 0;
  return { formula: `SUM(${col}${startRow}:${col}${endRow})` };
}

export async function buildMetricsWorkbookBuffer(
  metrics: TokenMetricsResponse
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'EdumenAI Finance & P&L';
  workbook.created = new Date();

  const { summary } = metrics;

  // 1. P&L Executive Summary
  const summarySheet = workbook.addWorksheet('P&L Executive Summary');
  summarySheet.addRow(['Metric', 'Value']);
  styleHeaderRow(summarySheet);

  const summaryRows: Array<{ label: string; value: string | number; numFmt?: string }> = [
    { label: 'Period', value: `${metrics.periodDays} days` },
    {
      label: 'Model Filter',
      value: sanitizeSpreadsheetText(metrics.modelFilter || 'All Models')
    },
    { label: 'Evaluations', value: summary.totalEvaluations, numFmt: INTEGER_FORMAT },
    { label: 'Prompt Tokens', value: summary.totalPromptTokens, numFmt: INTEGER_FORMAT },
    {
      label: 'Completion Tokens',
      value: summary.totalCompletionTokens,
      numFmt: INTEGER_FORMAT
    },
    { label: 'Total Tokens', value: summary.totalTokens, numFmt: INTEGER_FORMAT },
    {
      label: 'Actual API Cost (USD)',
      value: summary.totalEstimatedCostUsd,
      numFmt: CURRENCY_FORMAT
    },
    { label: 'Credits Charged', value: summary.totalCreditsDeducted, numFmt: INTEGER_FORMAT },
    {
      label: 'Gross Billed Revenue (USD)',
      value: summary.totalBilledValueUsd,
      numFmt: CURRENCY_FORMAT
    },
    {
      label: 'Net Profit/Loss (USD)',
      value: summary.estimatedNetProfitUsd,
      numFmt: CURRENCY_FORMAT
    },
    {
      label: 'Gross Margin %',
      value: summary.estimatedMarginPercent / 100,
      numFmt: PERCENT_FORMAT
    },
    {
      label: 'VAT Reference (14%)',
      value: summary.vatReferencePercent / 100,
      numFmt: PERCENT_FORMAT
    },
    {
      label: 'Credit Value Snapshot ($ per credit)',
      value: summary.creditUsdValue,
      numFmt: CURRENCY_FORMAT
    },
    {
      label: 'Platform Markup %',
      value: summary.markupPercent / 100,
      numFmt: PERCENT_FORMAT
    }
  ];

  for (const item of summaryRows) {
    const row = summarySheet.addRow([item.label, item.value]);
    if (item.numFmt) {
      row.getCell(2).numFmt = item.numFmt;
    }
  }
  autoSizeColumns(summarySheet, 18, 44);

  // 2. By Provider & Model
  const pmSheet = workbook.addWorksheet('By Provider & Model');
  pmSheet.addRow([
    'Provider',
    'Model',
    'Runs',
    'Prompt Tokens',
    'Completion Tokens',
    'Total Tokens',
    'Input Rate ($/1M)',
    'Output Rate ($/1M)',
    'API Cost (USD)',
    'Credits Charged',
    'Billed Revenue (USD)',
    'Net Profit (USD)',
    'Margin %',
    'Avg Latency (ms)'
  ]);
  styleHeaderRow(pmSheet);

  const pmStartRow = 2;
  for (const pm of metrics.byProviderModel) {
    const marginRatio = pm.billedValueUsd > 0 ? pm.netProfitUsd / pm.billedValueUsd : 0;
    const row = pmSheet.addRow([
      sanitizeSpreadsheetText(pm.provider),
      sanitizeSpreadsheetText(pm.model),
      pm.evaluations,
      pm.promptTokens,
      pm.completionTokens,
      pm.totalTokens,
      pm.inputPricePerMillion,
      pm.outputPricePerMillion,
      pm.estimatedCostUsd,
      pm.creditsDeducted,
      pm.billedValueUsd,
      pm.netProfitUsd,
      marginRatio,
      pm.avgLatencyMs
    ]);
    [3, 4, 5, 6, 10, 14].forEach((c) => {
      row.getCell(c).numFmt = INTEGER_FORMAT;
    });
    [7, 8, 9, 11, 12].forEach((c) => {
      row.getCell(c).numFmt = CURRENCY_FORMAT;
    });
    row.getCell(13).numFmt = PERCENT_FORMAT;
  }

  const pmEndRow = pmStartRow + metrics.byProviderModel.length - 1;
  const pmTotalRow = pmSheet.addRow([
    'TOTAL',
    '',
    sumFormulaOrZero('C', pmStartRow, pmEndRow),
    sumFormulaOrZero('D', pmStartRow, pmEndRow),
    sumFormulaOrZero('E', pmStartRow, pmEndRow),
    sumFormulaOrZero('F', pmStartRow, pmEndRow),
    null,
    null,
    sumFormulaOrZero('I', pmStartRow, pmEndRow),
    sumFormulaOrZero('J', pmStartRow, pmEndRow),
    sumFormulaOrZero('K', pmStartRow, pmEndRow),
    sumFormulaOrZero('L', pmStartRow, pmEndRow),
    pmEndRow >= pmStartRow
      ? {
          formula: `IF(K${pmEndRow + 1}>0,L${pmEndRow + 1}/K${pmEndRow + 1},0)`
        }
      : 0,
    null
  ]);
  pmTotalRow.eachCell((cell) => {
    cell.fill = TOTAL_FILL;
    cell.font = TOTAL_FONT;
  });
  [3, 4, 5, 6, 10].forEach((c) => {
    pmTotalRow.getCell(c).numFmt = INTEGER_FORMAT;
  });
  [9, 11, 12].forEach((c) => {
    pmTotalRow.getCell(c).numFmt = CURRENCY_FORMAT;
  });
  pmTotalRow.getCell(13).numFmt = PERCENT_FORMAT;
  autoSizeColumns(pmSheet);

  // 3. By Exercise
  const exSheet = workbook.addWorksheet('By Exercise');
  exSheet.addRow([
    'Exercise Code',
    'Exercise Title',
    'Runs',
    'Total Tokens',
    'Est. API Cost (USD)'
  ]);
  styleHeaderRow(exSheet);

  const exStartRow = 2;
  for (const ex of metrics.byExercise) {
    const row = exSheet.addRow([
      sanitizeSpreadsheetText(ex.exerciseCode),
      sanitizeSpreadsheetText(ex.exerciseTitle),
      ex.evaluations,
      ex.totalTokens,
      ex.estimatedCostUsd
    ]);
    row.getCell(3).numFmt = INTEGER_FORMAT;
    row.getCell(4).numFmt = INTEGER_FORMAT;
    row.getCell(5).numFmt = CURRENCY_FORMAT;
  }

  const exEndRow = exStartRow + metrics.byExercise.length - 1;
  const exTotalRow = exSheet.addRow([
    'TOTAL',
    '',
    sumFormulaOrZero('C', exStartRow, exEndRow),
    sumFormulaOrZero('D', exStartRow, exEndRow),
    sumFormulaOrZero('E', exStartRow, exEndRow)
  ]);
  exTotalRow.eachCell((cell) => {
    cell.fill = TOTAL_FILL;
    cell.font = TOTAL_FONT;
  });
  exTotalRow.getCell(3).numFmt = INTEGER_FORMAT;
  exTotalRow.getCell(4).numFmt = INTEGER_FORMAT;
  exTotalRow.getCell(5).numFmt = CURRENCY_FORMAT;
  autoSizeColumns(exSheet);

  // 4. Daily Ledger
  const dailySheet = workbook.addWorksheet('Daily Ledger');
  dailySheet.addRow([
    'Date',
    'Runs',
    'Prompt Tokens',
    'Completion Tokens',
    'Total Tokens',
    'API Cost (USD)',
    'Credits Deducted',
    'Billed Revenue (USD)',
    'Net Profit (USD)'
  ]);
  styleHeaderRow(dailySheet);

  const dailyStartRow = 2;
  for (const day of metrics.daily) {
    const row = dailySheet.addRow([
      sanitizeSpreadsheetText(day.date),
      day.evaluations,
      day.promptTokens,
      day.completionTokens,
      day.totalTokens,
      day.estimatedCostUsd,
      day.creditsDeducted,
      day.billedValueUsd,
      day.netProfitUsd
    ]);
    [2, 3, 4, 5, 7].forEach((c) => {
      row.getCell(c).numFmt = INTEGER_FORMAT;
    });
    [6, 8, 9].forEach((c) => {
      row.getCell(c).numFmt = CURRENCY_FORMAT;
    });
  }

  const dailyEndRow = dailyStartRow + metrics.daily.length - 1;
  const dailyTotalRow = dailySheet.addRow([
    'TOTAL',
    sumFormulaOrZero('B', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('C', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('D', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('E', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('F', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('G', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('H', dailyStartRow, dailyEndRow),
    sumFormulaOrZero('I', dailyStartRow, dailyEndRow)
  ]);
  dailyTotalRow.eachCell((cell) => {
    cell.fill = TOTAL_FILL;
    cell.font = TOTAL_FONT;
  });
  [2, 3, 4, 5, 7].forEach((c) => {
    dailyTotalRow.getCell(c).numFmt = INTEGER_FORMAT;
  });
  [6, 8, 9].forEach((c) => {
    dailyTotalRow.getCell(c).numFmt = CURRENCY_FORMAT;
  });
  autoSizeColumns(dailySheet);

  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}
