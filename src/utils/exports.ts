import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { ComputedLedgerRow } from '../types';
import { formatDateDisplay, formatINRExact, round2 } from './format';

export interface ExportMeta {
  workspaceName: string;
  periodLabel: string;
  openingBalance: number;
  generatedBy: string;
}

/**
 * Exports ledger entries to Excel (.xlsx) preserving the exact multi-row header layout
 * with "DETAILS OF BILL" spanning "BILL NO.", "BASIC COST", and "GST".
 */
export function exportLedgerToExcel(rows: ComputedLedgerRow[], meta: ExportMeta): void {
  const wb = XLSX.utils.book_new();

  const totalReceived = round2(rows.reduce((s, r) => s + (r.amountReceived || 0), 0));
  const totalExpenditure = round2(rows.reduce((s, r) => s + (r.expenditureAmount || 0), 0));
  const totalBasic = round2(rows.reduce((s, r) => s + (r.basicCost || 0), 0));
  const totalGst = round2(rows.reduce((s, r) => s + (r.gst || 0), 0));
  const closingBalance = rows.length > 0 ? rows[rows.length - 1].availableBalance : meta.openingBalance;

  const sheetData: (string | number)[][] = [
    [`${meta.workspaceName} — Cash Book & Expenditure Ledger`],
    [`Period: ${meta.periodLabel}`, '', '', '', `Opening Balance: ₹${formatINRExact(meta.openingBalance)}`, '', '', '', `Exported By: ${meta.generatedBy}`, '', '', '', '', '', `Generated: ${new Date().toLocaleString('en-IN')}`],
    [],
    // Header Row 1 (matches user's exact spreadsheet layout)
    [
      'DATE',
      'AMOUNT RECEIVED',
      'TOTAL CASH AVAILABLE',
      'MODE OF PAYMENT RECEIVED',
      'AMOUNT RECEIVED BY WHOM',
      'HEAD OF EXPENDITURE',
      'PAID BY WHOM',
      'DETAILS OF EXPENDITURE',
      'EXPENDITURE AMOUNT',
      'MODE OF EXPENDITURE',
      'TYPE OF BILL',
      'DETAILS OF BILL',
      '',
      '',
      'AVAILABLE BALANCE',
      'BILL / RECEIPT',
      'VERIFIED',
    ],
    // Header Row 2 (sub-columns under DETAILS OF BILL)
    [
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      'BILL NO.',
      'BASIC COST',
      'GST',
      '',
      '',
      '',
    ],
  ];

  for (const r of rows) {
    sheetData.push([
      formatDateDisplay(r.date),
      r.amountReceived || 0,
      r.totalCashAvailable || 0,
      r.modeOfPaymentReceived || '',
      r.amountReceivedByWhom || '',
      r.headOfExpenditure || '',
      r.paidByWhom || '',
      r.detailsOfExpenditure || '',
      r.expenditureAmount || 0,
      r.modeOfExpenditure || '',
      r.typeOfBill || '',
      r.billNo || '',
      r.basicCost || 0,
      r.gst || 0,
      r.availableBalance || 0,
      r.receiptName ? `Attached (${r.receiptName})` : 'No',
      r.verified ? `Yes (${r.verifiedBy || 'Admin'})` : 'Pending',
    ]);
  }

  // Totals row
  sheetData.push([
    'TOTAL',
    totalReceived,
    '',
    '',
    '',
    '',
    '',
    '',
    totalExpenditure,
    '',
    '',
    '',
    totalBasic,
    totalGst,
    closingBalance,
    `${rows.filter((r) => !!r.receiptId).length} Attached`,
    `${rows.filter((r) => r.verified).length}/${rows.length} Verified`,
  ]);

  const ws = XLSX.utils.aoa_to_sheet(sheetData);

  // Merge title row and grouped headers
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 16 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } },
    { s: { r: 1, c: 4 }, e: { r: 1, c: 7 } },
    { s: { r: 1, c: 8 }, e: { r: 1, c: 13 } },
    { s: { r: 1, c: 14 }, e: { r: 1, c: 16 } },
    // Grouped header row merges
    { s: { r: 3, c: 0 }, e: { r: 4, c: 0 } },
    { s: { r: 3, c: 1 }, e: { r: 4, c: 1 } },
    { s: { r: 3, c: 2 }, e: { r: 4, c: 2 } },
    { s: { r: 3, c: 3 }, e: { r: 4, c: 3 } },
    { s: { r: 3, c: 4 }, e: { r: 4, c: 4 } },
    { s: { r: 3, c: 5 }, e: { r: 4, c: 5 } },
    { s: { r: 3, c: 6 }, e: { r: 4, c: 6 } },
    { s: { r: 3, c: 7 }, e: { r: 4, c: 7 } },
    { s: { r: 3, c: 8 }, e: { r: 4, c: 8 } },
    { s: { r: 3, c: 9 }, e: { r: 4, c: 9 } },
    { s: { r: 3, c: 10 }, e: { r: 4, c: 10 } },
    { s: { r: 3, c: 11 }, e: { r: 3, c: 13 } }, // DETAILS OF BILL
    { s: { r: 3, c: 14 }, e: { r: 4, c: 14 } },
    { s: { r: 3, c: 15 }, e: { r: 4, c: 15 } },
    { s: { r: 3, c: 16 }, e: { r: 4, c: 16 } },
  ];

  ws['!cols'] = [
    { wch: 13 },
    { wch: 14 },
    { wch: 15 },
    { wch: 16 },
    { wch: 18 },
    { wch: 20 },
    { wch: 16 },
    { wch: 30 },
    { wch: 15 },
    { wch: 15 },
    { wch: 15 },
    { wch: 14 },
    { wch: 13 },
    { wch: 11 },
    { wch: 15 },
    { wch: 20 },
    { wch: 16 },
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'SKG CashBook Ledger');

  // Second sheet: Head of Expenditure summary
  const headTotals = new Map<string, { count: number; basic: number; gst: number; total: number }>();
  for (const r of rows) {
    if (!r.expenditureAmount) continue;
    const head = r.headOfExpenditure || 'Uncategorized';
    const prev = headTotals.get(head) || { count: 0, basic: 0, gst: 0, total: 0 };
    headTotals.set(head, {
      count: prev.count + 1,
      basic: round2(prev.basic + (r.basicCost || 0)),
      gst: round2(prev.gst + (r.gst || 0)),
      total: round2(prev.total + (r.expenditureAmount || 0)),
    });
  }

  const summaryRows: (string | number)[][] = [
    [`Expense Summary by Head — ${meta.periodLabel}`],
    [],
    ['HEAD OF EXPENDITURE', 'ENTRIES', 'BASIC COST (₹)', 'GST (₹)', 'TOTAL EXPENDITURE (₹)', 'SHARE (%)'],
  ];

  Array.from(headTotals.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .forEach(([head, stats]) => {
      const share = totalExpenditure > 0 ? round2((stats.total / totalExpenditure) * 100) : 0;
      summaryRows.push([head, stats.count, stats.basic, stats.gst, stats.total, share]);
    });

  summaryRows.push(['TOTAL', rows.filter((r) => r.expenditureAmount > 0).length, totalBasic, totalGst, totalExpenditure, 100]);

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 26 }, { wch: 10 }, { wch: 16 }, { wch: 14 }, { wch: 20 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Head Summary');

  const safePeriod = meta.periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `CashBook_Ledger_${safePeriod}.xlsx`);
}

/**
 * Exports ledger entries to a crisp Landscape A3 PDF with exact grouped columns
 * matching the user's attached table image.
 */
export function exportLedgerToPDF(rows: ComputedLedgerRow[], meta: ExportMeta): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a3',
  });

  const totalReceived = round2(rows.reduce((s, r) => s + (r.amountReceived || 0), 0));
  const totalExpenditure = round2(rows.reduce((s, r) => s + (r.expenditureAmount || 0), 0));
  const totalBasic = round2(rows.reduce((s, r) => s + (r.basicCost || 0), 0));
  const totalGst = round2(rows.reduce((s, r) => s + (r.gst || 0), 0));
  const closingBalance = rows.length > 0 ? rows[rows.length - 1].availableBalance : meta.openingBalance;

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(`${meta.workspaceName} — Cash Book & Expenditure Ledger`, 32, 34);

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Period: ${meta.periodLabel}   |   Opening Balance: Rs. ${formatINRExact(meta.openingBalance)}   |   Total Received: Rs. ${formatINRExact(totalReceived)}   |   Total Expenditure: Rs. ${formatINRExact(totalExpenditure)}   |   Closing Balance: Rs. ${formatINRExact(closingBalance)}`,
    32,
    50
  );
  doc.text(
    `Exported by: ${meta.generatedBy}   |   Generated: ${new Date().toLocaleString('en-IN')}   |   Entries: ${rows.length}`,
    32,
    63
  );

  const body = rows.map((r) => [
    formatDateDisplay(r.date),
    r.amountReceived ? formatINRExact(r.amountReceived) : '-',
    formatINRExact(r.totalCashAvailable),
    r.modeOfPaymentReceived || '-',
    r.amountReceivedByWhom || '-',
    r.headOfExpenditure || '-',
    r.paidByWhom || '-',
    r.detailsOfExpenditure || '-',
    r.expenditureAmount ? formatINRExact(r.expenditureAmount) : '-',
    r.modeOfExpenditure || '-',
    r.typeOfBill || '-',
    r.billNo || '-',
    r.basicCost ? formatINRExact(r.basicCost) : '-',
    r.gst ? formatINRExact(r.gst) : '-',
    formatINRExact(r.availableBalance),
  ]);

  body.push([
    'TOTAL',
    formatINRExact(totalReceived),
    '-',
    '-',
    '-',
    '-',
    '-',
    '-',
    formatINRExact(totalExpenditure),
    '-',
    '-',
    '-',
    formatINRExact(totalBasic),
    formatINRExact(totalGst),
    formatINRExact(closingBalance),
  ]);

  autoTable(doc, {
    startY: 76,
    margin: { left: 32, right: 32, bottom: 32 },
    head: [
      [
        { content: 'DATE', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'AMOUNT\nRECEIVED', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'TOTAL CASH\nAVAILABLE', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'MODE OF\nPAYMENT\nRECEIVED', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'AMOUNT\nRECEIVED\nBY WHOM', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'HEAD OF\nEXPENDITURE', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'PAID BY\nWHOM', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'DETAILS OF EXPENDITURE', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'EXPENDITURE\nAMOUNT', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'MODE OF\nEXPENDITURE', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'TYPE OF BILL', rowSpan: 2, styles: { valign: 'middle' } },
        { content: 'DETAILS OF BILL', colSpan: 3, styles: { halign: 'center' } },
        { content: 'AVAILABLE\nBALANCE', rowSpan: 2, styles: { valign: 'middle' } },
      ],
      [
        { content: 'BILL NO.', styles: { halign: 'center' } },
        { content: 'BASIC COST', styles: { halign: 'center' } },
        { content: 'GST', styles: { halign: 'center' } },
      ],
    ],
    body,
    theme: 'grid',
    styles: {
      fontSize: 7.2,
      cellPadding: 4,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.5,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
      halign: 'center',
      lineColor: [17, 94, 89],
    },
    columnStyles: {
      0: { cellWidth: 62 },
      1: { halign: 'right', cellWidth: 66 },
      2: { halign: 'right', cellWidth: 68 },
      3: { cellWidth: 62 },
      4: { cellWidth: 74 },
      5: { cellWidth: 82 },
      6: { cellWidth: 70 },
      7: { cellWidth: 165 },
      8: { halign: 'right', cellWidth: 68 },
      9: { cellWidth: 62 },
      10: { cellWidth: 66 },
      11: { cellWidth: 62 },
      12: { halign: 'right', cellWidth: 62 },
      13: { halign: 'right', cellWidth: 50 },
      14: { halign: 'right', cellWidth: 70, fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.row.index === body.length - 1 && data.section === 'body') {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Page ${data.pageNumber} of ${pageCount}`,
        doc.internal.pageSize.getWidth() - 80,
        doc.internal.pageSize.getHeight() - 16
      );
    },
  });

  const safePeriod = meta.periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`CashBook_Ledger_${safePeriod}.pdf`);
}
