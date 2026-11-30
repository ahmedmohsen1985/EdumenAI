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
  const { summary, byRole } = metrics;

  lines.push(csvRow(['Accountant Summary', 'Value']));
  lines.push(csvRow(['Period', `${metrics.periodDays} days`]));
  lines.push(csvRow(['Model Filter', metrics.modelFilter || 'All Models']));
  lines.push(csvRow(['Total AI Operations', summary.totalOperations]));
  lines.push(csvRow(['Evaluation Runs', summary.totalEvaluations]));
  lines.push(csvRow(['OCR Runs', summary.totalOcrRuns]));
  lines.push(csvRow(['Academic Integrity Runs (Instructor)', summary.totalIntegrityRuns]));
  lines.push(
    csvRow([
      'Self-Study Integrity Runs (Platform Absorbed)',
      summary.totalSelfStudyIntegrityRuns
    ])
  );
  lines.push(csvRow(['Prompt Tokens', summary.totalPromptTokens]));
  lines.push(csvRow(['Completion Tokens', summary.totalCompletionTokens]));
  lines.push(csvRow(['Total Tokens', summary.totalTokens]));
  lines.push(csvRow(['Total API Cost (USD)', summary.totalEstimatedCostUsd.toFixed(6)]));
  lines.push(
    csvRow([
      'Self-Study Absorbed Cost (USD)',
      summary.selfStudyAbsorbedCostUsd.toFixed(6)
    ])
  );
  lines.push(csvRow(['Credits Deducted (Total)', summary.totalCreditsDeducted]));
  lines.push(csvRow(['Student Credits Deducted', summary.totalStudentCreditsDeducted]));
  lines.push(csvRow(['Instructor Credits Deducted', summary.totalInstructorCreditsDeducted]));
  lines.push(csvRow(['Billed Revenue (USD)', summary.totalBilledValueUsd.toFixed(6)]));
  lines.push(csvRow(['Net Profit (USD)', summary.estimatedNetProfitUsd.toFixed(6)]));
  lines.push(csvRow(['Margin (%)', `${summary.estimatedMarginPercent.toFixed(2)}%`]));
  lines.push(csvRow(['Student Net Profit (USD)', byRole.student.netProfitUsd.toFixed(6)]));
  lines.push(
    csvRow(['Instructor Net Profit (USD)', byRole.instructor.netProfitUsd.toFixed(6)])
  );
  lines.push(csvRow(['VAT Reference', `${summary.vatReferencePercent}%`]));
  lines.push('');

  lines.push(csvRow(['Operations Breakdown (Evaluation / OCR / Academic Integrity / Self-Study)']));
  lines.push(
    csvRow([
      'Operation',
      'Billing Scope',
      'Runs',
      'Prompt Tokens',
      'Completion Tokens',
      'Total Tokens',
      'API Cost (USD)',
      'Credits Billed',
      'Billed Revenue (USD)',
      'Net Profit (USD)',
      'Margin (%)'
    ])
  );

  for (const op of metrics.byOperation) {
    lines.push(
      csvRow([
        op.label,
        op.billingLabel,
        op.runs,
        op.promptTokens,
        op.completionTokens,
        op.totalTokens,
        op.estimatedCostUsd.toFixed(6),
        op.creditsDeducted,
        op.billedValueUsd.toFixed(6),
        op.netProfitUsd.toFixed(6),
        `${op.marginPercent.toFixed(2)}%`
      ])
    );
  }
  lines.push('');

  lines.push(csvRow(['User Consumption & Profitability (Students & Instructors)']));
  lines.push(
    csvRow([
      'User Name',
      'Email',
      'Role',
      'Current Balance',
      'Total Runs',
      'Eval Credits',
      'OCR Credits',
      'Integrity Credits',
      'Total Credits',
      'Total Tokens',
      'API Cost (USD)',
      'Billed Revenue (USD)',
      'Net Profit (USD)',
      'Margin (%)'
    ])
  );

  for (const u of metrics.byUser) {
    lines.push(
      csvRow([
        u.name,
        u.email || '',
        u.role,
        u.creditBalance,
        u.totalRuns,
        u.evaluationCredits,
        u.ocrCredits,
        u.integrityCredits,
        u.totalCreditsDeducted,
        u.totalTokens,
        u.estimatedCostUsd.toFixed(6),
        u.billedValueUsd.toFixed(6),
        u.netProfitUsd.toFixed(6),
        `${u.marginPercent.toFixed(2)}%`
      ])
    );
  }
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

  const { summary, byRole } = metrics;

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
    { label: 'Total AI Operations (Eval + OCR + Integrity)', value: summary.totalOperations, numFmt: INTEGER_FORMAT },
    { label: 'Evaluation Runs', value: summary.totalEvaluations, numFmt: INTEGER_FORMAT },
    { label: 'Handwriting OCR Runs', value: summary.totalOcrRuns, numFmt: INTEGER_FORMAT },
    { label: 'Academic Integrity Runs (Instructor-Billed)', value: summary.totalIntegrityRuns, numFmt: INTEGER_FORMAT },
    { label: 'Self-Study Integrity Runs (Platform-Absorbed)', value: summary.totalSelfStudyIntegrityRuns, numFmt: INTEGER_FORMAT },
    { label: 'Prompt Tokens', value: summary.totalPromptTokens, numFmt: INTEGER_FORMAT },
    { label: 'Completion Tokens', value: summary.totalCompletionTokens, numFmt: INTEGER_FORMAT },
    { label: 'Total Tokens', value: summary.totalTokens, numFmt: INTEGER_FORMAT },
    {
      label: 'Total Actual API Cost (USD)',
      value: summary.totalEstimatedCostUsd,
      numFmt: CURRENCY_FORMAT
    },
    {
      label: 'Self-Study Platform-Absorbed Cost (USD)',
      value: summary.selfStudyAbsorbedCostUsd,
      numFmt: CURRENCY_FORMAT
    },
    { label: 'Credits Charged (Total)', value: summary.totalCreditsDeducted, numFmt: INTEGER_FORMAT },
    { label: 'Student Credits Deducted', value: summary.totalStudentCreditsDeducted, numFmt: INTEGER_FORMAT },
    { label: 'Instructor Credits Deducted', value: summary.totalInstructorCreditsDeducted, numFmt: INTEGER_FORMAT },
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
      label: 'Student Net Profit (USD)',
      value: byRole.student.netProfitUsd,
      numFmt: CURRENCY_FORMAT
    },
    {
      label: 'Instructor Net Profit (USD)',
      value: byRole.instructor.netProfitUsd,
      numFmt: CURRENCY_FORMAT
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
  autoSizeColumns(summarySheet, 20, 48);

  // 2. By Operation (Evaluation / OCR / Academic Integrity / Self-Study)
  const opSheet = workbook.addWorksheet('By Operation (Eval-OCR-Int)');
  opSheet.addRow([
    'Operation',
    'Billing Scope',
    'Runs',
    'Prompt Tokens',
    'Completion Tokens',
    'Total Tokens',
    'API Cost (USD)',
    'Credits Billed',
    'Billed Revenue (USD)',
    'Net Profit (USD)',
    'Margin %'
  ]);
  styleHeaderRow(opSheet);

  const opStartRow = 2;
  for (const op of metrics.byOperation) {
    const marginRatio = op.billedValueUsd > 0 ? op.netProfitUsd / op.billedValueUsd : 0;
    const row = opSheet.addRow([
      sanitizeSpreadsheetText(op.label),
      sanitizeSpreadsheetText(op.billingLabel),
      op.runs,
      op.promptTokens,
      op.completionTokens,
      op.totalTokens,
      op.estimatedCostUsd,
      op.creditsDeducted,
      op.billedValueUsd,
      op.netProfitUsd,
      marginRatio
    ]);
    [3, 4, 5, 6, 8].forEach((c) => {
      row.getCell(c).numFmt = INTEGER_FORMAT;
    });
    [7, 9, 10].forEach((c) => {
      row.getCell(c).numFmt = CURRENCY_FORMAT;
    });
    row.getCell(11).numFmt = PERCENT_FORMAT;
  }

  const opEndRow = opStartRow + metrics.byOperation.length - 1;
  const opTotalRow = opSheet.addRow([
    'TOTAL',
    '',
    sumFormulaOrZero('C', opStartRow, opEndRow),
    sumFormulaOrZero('D', opStartRow, opEndRow),
    sumFormulaOrZero('E', opStartRow, opEndRow),
    sumFormulaOrZero('F', opStartRow, opEndRow),
    sumFormulaOrZero('G', opStartRow, opEndRow),
    sumFormulaOrZero('H', opStartRow, opEndRow),
    sumFormulaOrZero('I', opStartRow, opEndRow),
    sumFormulaOrZero('J', opStartRow, opEndRow),
    opEndRow >= opStartRow
      ? { formula: `IF(I${opEndRow + 1}>0,J${opEndRow + 1}/I${opEndRow + 1},0)` }
      : 0
  ]);
  opTotalRow.eachCell((cell) => {
    cell.fill = TOTAL_FILL;
    cell.font = TOTAL_FONT;
  });
  [3, 4, 5, 6, 8].forEach((c) => {
    opTotalRow.getCell(c).numFmt = INTEGER_FORMAT;
  });
  [7, 9, 10].forEach((c) => {
    opTotalRow.getCell(c).numFmt = CURRENCY_FORMAT;
  });
  opTotalRow.getCell(11).numFmt = PERCENT_FORMAT;
  autoSizeColumns(opSheet);

  // 3. By User (Cost & Profit)
  const userSheet = workbook.addWorksheet('By User (Cost & Profit)');
  userSheet.addRow([
    'User Name',
    'Email',
    'Role',
    'Current Balance',
    'Total Runs',
    'Eval Credits',
    'OCR Credits',
    'Integrity Credits',
    'Total Credits',
    'Total Tokens',
    'API Cost (USD)',
    'Billed Revenue (USD)',
    'Net Profit (USD)',
    'Margin %'
  ]);
  styleHeaderRow(userSheet);

  const userStartRow = 2;
  for (const u of metrics.byUser) {
    const marginRatio = u.billedValueUsd > 0 ? u.netProfitUsd / u.billedValueUsd : 0;
    const row = userSheet.addRow([
      sanitizeSpreadsheetText(u.name),
      sanitizeSpreadsheetText(u.email || ''),
      sanitizeSpreadsheetText(u.role),
      u.creditBalance,
      u.totalRuns,
      u.evaluationCredits,
      u.ocrCredits,
      u.integrityCredits,
      u.totalCreditsDeducted,
      u.totalTokens,
      u.estimatedCostUsd,
      u.billedValueUsd,
      u.netProfitUsd,
      marginRatio
    ]);
    [4, 5, 6, 7, 8, 9, 10].forEach((c) => {
      row.getCell(c).numFmt = INTEGER_FORMAT;
    });
    [11, 12, 13].forEach((c) => {
      row.getCell(c).numFmt = CURRENCY_FORMAT;
    });
    row.getCell(14).numFmt = PERCENT_FORMAT;
  }

  const userEndRow = userStartRow + metrics.byUser.length - 1;
  const userTotalRow = userSheet.addRow([
    'TOTAL',
    '',
    '',
    null,
    sumFormulaOrZero('E', userStartRow, userEndRow),
    sumFormulaOrZero('F', userStartRow, userEndRow),
    sumFormulaOrZero('G', userStartRow, userEndRow),
    sumFormulaOrZero('H', userStartRow, userEndRow),
    sumFormulaOrZero('I', userStartRow, userEndRow),
    sumFormulaOrZero('J', userStartRow, userEndRow),
    sumFormulaOrZero('K', userStartRow, userEndRow),
    sumFormulaOrZero('L', userStartRow, userEndRow),
    sumFormulaOrZero('M', userStartRow, userEndRow),
    userEndRow >= userStartRow
      ? { formula: `IF(L${userEndRow + 1}>0,M${userEndRow + 1}/L${userEndRow + 1},0)` }
      : 0
  ]);
  userTotalRow.eachCell((cell) => {
    cell.fill = TOTAL_FILL;
    cell.font = TOTAL_FONT;
  });
  [5, 6, 7, 8, 9, 10].forEach((c) => {
    userTotalRow.getCell(c).numFmt = INTEGER_FORMAT;
  });
  [11, 12, 13].forEach((c) => {
    userTotalRow.getCell(c).numFmt = CURRENCY_FORMAT;
  });
  userTotalRow.getCell(14).numFmt = PERCENT_FORMAT;
  autoSizeColumns(userSheet);

  // 4. By Provider & Model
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

  // 5. By Exercise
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

  // 6. Daily Ledger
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
