import {
  formatOfCount,
  formatRangePct,
  type DashboardReport,
} from '../../analysis/dashboard.ts';
import type { SightlineProject } from '../../analysis/types.ts';
import type { PromptVarianceRow, RealityCheckReport } from '../../analysis/variance.ts';

interface ExportReportPdfParams {
  project: SightlineProject;
  report: DashboardReport;
  varianceRows: PromptVarianceRow[];
  realityCheck: RealityCheckReport;
  filename: string;
}

interface JsPdfWithAutoTable {
  lastAutoTable?: { finalY: number };
}

function sanitizePdfText(text: string): string {
  // Replace typographic characters outside standard WinAnsi Helvetica range so PDF glyphs stay crisp
  return text
    .replace(/\u2013|\u2014/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00B7/g, ' | ');
}

/**
 * Generates and downloads a clean, publication-formatted A4 PDF report using
 * existing deterministic SiteSeeing analysis outputs. Dynamically imports jsPDF
 * so the main app bundle stays lightweight until requested.
 */
export async function exportVisibilityReportPdf({
  project,
  report,
  varianceRows,
  realityCheck,
  filename,
}: ExportReportPdfParams): Promise<void> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;

  const INK: [number, number, number] = [18, 20, 23];
  const SECONDARY: [number, number, number] = [71, 78, 89];
  const MUTED: [number, number, number] = [107, 114, 128];
  const AMBER: [number, number, number] = [180, 98, 10];
  const AMBER_LIGHT: [number, number, number] = [253, 246, 236];
  const SURFACE: [number, number, number] = [248, 249, 250];
  const BORDER: [number, number, number] = [226, 229, 234];

  const ensureSpace = (neededPt: number, currentY: number): number => {
    if (currentY + neededPt > pageHeight - 54) {
      doc.addPage();
      return 48;
    }
    return currentY;
  };

  // --- Editorial Masthead ---
  doc.setFillColor(17, 18, 20);
  doc.rect(0, 0, pageWidth, 92, 'F');
  doc.setFillColor(229, 154, 60);
  doc.rect(0, 89, pageWidth, 3, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(229, 154, 60);
  doc.text('SITESEEING  |  AI VISIBILITY ANALYSIS REPORT', marginX, 30);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(243, 244, 246);
  doc.text(sanitizePdfText(project.brand.name || 'Brand Report'), marginX, 55);

  const generatedDate = new Date().toISOString().slice(0, 10);
  const metaBits = [
    project.brand.domain ? `Domain: ${project.brand.domain}` : null,
    `Generated: ${generatedDate}`,
    `Answers analyzed: ${report.totalAnswers}`,
    report.modesPresent.length > 0 ? `Modes: ${report.modesPresent.join(', ')}` : null,
  ].filter(Boolean);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(180, 188, 199);
  doc.text(sanitizePdfText(metaBits.join('   |   ')), marginX, 74);

  let y = 114;

  // --- Top KPI Summary Row (3 cards) ---
  const cardGap = 10;
  const cardW = (contentWidth - cardGap * 2) / 3;
  const cardH = 66;

  const kpis = [
    {
      label: 'OVERALL BRAND MENTIONED',
      value: formatOfCount(report.overallMentionRate.successes, report.overallMentionRate.total),
      sub: `95% range: ${formatRangePct(report.overallMentionWilson)}`,
    },
    {
      label: 'OWN DOMAIN CITED',
      value: formatOfCount(report.overallCitedRate.successes, report.overallCitedRate.total),
      sub: `95% range: ${formatRangePct(report.overallCitedWilson)}`,
    },
    {
      label: 'AVERAGE FIRST POSITION',
      value:
        report.overallAvgFirstPosition !== null
          ? `#${report.overallAvgFirstPosition.toFixed(1)}`
          : '-',
      sub:
        report.overallPositionSampleCount > 0
          ? `Across ${report.overallPositionSampleCount} ${
              report.overallPositionSampleCount === 1 ? 'mention' : 'mentions'
            } (#1 = first)`
          : 'No brand mentions recorded',
    },
  ];

  kpis.forEach((kpi, idx) => {
    const x = marginX + idx * (cardW + cardGap);
    doc.setFillColor(...SURFACE);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.75);
    doc.roundedRect(x, y, cardW, cardH, 4, 4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(kpi.label, x + 10, y + 16);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(...INK);
    doc.text(sanitizePdfText(kpi.value), x + 10, y + 38);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...SECONDARY);
    doc.text(sanitizePdfText(kpi.sub), x + 10, y + 54);
  });

  y += cardH + 22;

  // --- Section 1: Plain-English Executive Summary ---
  const drawSectionTitle = (num: string, title: string, startY: number): number => {
    const nextY = ensureSpace(46, startY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...AMBER);
    doc.text(num, marginX, nextY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...INK);
    doc.text(sanitizePdfText(title), marginX + 20, nextY);

    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.6);
    doc.line(marginX, nextY + 6, pageWidth - marginX, nextY + 6);
    return nextY + 18;
  };

  y = drawSectionTitle('01', 'Executive Summary', y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...SECONDARY);

  for (const sentence of report.summarySentences) {
    const wrapped = doc.splitTextToSize(sanitizePdfText(`- ${sentence}`), contentWidth);
    y = ensureSpace(wrapped.length * 14 + 6, y);
    doc.text(wrapped, marginX, y);
    y += wrapped.length * 14 + 4;
  }

  y += 10;

  // --- Section 2: Per-Engine Mention Rates ---
  y = drawSectionTitle('02', 'Per-Engine Mention Rates', y);
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Engine', 'Brand Named', '95% Range (Margin of Error)', 'Domain Cited', 'Modes']],
    body: report.byEngine.map((row) => [
      sanitizePdfText(row.engineLabel),
      sanitizePdfText(formatOfCount(row.mentionRate.successes, row.mentionRate.total)),
      sanitizePdfText(formatRangePct(row.mentionWilson)),
      sanitizePdfText(formatOfCount(row.citedRate.successes, row.citedRate.total)),
      sanitizePdfText(row.modesPresent.join(', ')),
    ]),
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 6,
      textColor: INK,
      lineColor: BORDER,
      lineWidth: 0.4,
    },
    headStyles: {
      fillColor: [24, 27, 32],
      textColor: [243, 244, 246],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: SURFACE,
    },
  });
  y = ((doc as unknown as JsPdfWithAutoTable).lastAutoTable?.finalY ?? y) + 22;

  // --- Section 3: Competitor Comparison ---
  y = drawSectionTitle('03', 'Competitor Comparison', y);
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Brand', 'Mentioned', '95% Range', 'Avg First Position', 'Domain Cited']],
    body: report.competitors.map((c) => [
      sanitizePdfText(`${c.name}${c.isOwnBrand ? ' (You)' : ''}`),
      sanitizePdfText(formatOfCount(c.mentionRate.successes, c.mentionRate.total)),
      sanitizePdfText(formatRangePct(c.mentionWilson)),
      c.avgFirstPosition !== null ? `#${c.avgFirstPosition.toFixed(1)}` : '-',
      sanitizePdfText(formatOfCount(c.domainCitedRate.successes, c.domainCitedRate.total)),
    ]),
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 6,
      textColor: INK,
      lineColor: BORDER,
      lineWidth: 0.4,
    },
    headStyles: {
      fillColor: [24, 27, 32],
      textColor: [243, 244, 246],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body') {
        const comp = report.competitors[hookData.row.index];
        if (comp?.isOwnBrand) {
          hookData.cell.styles.fillColor = AMBER_LIGHT;
          hookData.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });
  y = ((doc as unknown as JsPdfWithAutoTable).lastAutoTable?.finalY ?? y) + 22;

  // --- Section 4: Prompt Stability & Key Facts ---
  y = drawSectionTitle('04', 'Prompt Stability & Key Facts Covered', y);
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [['Prompt', 'Mentioned', '95% Range', 'Stability', 'Key Facts']],
    body: report.byPrompt.map((p) => {
      const vRow = varianceRows.find((r) => r.promptId === p.promptId);
      return [
        sanitizePdfText(p.promptText),
        sanitizePdfText(formatOfCount(p.mentionRate.successes, p.mentionRate.total)),
        sanitizePdfText(formatRangePct(p.mentionWilson)),
        sanitizePdfText(vRow ? vRow.stabilityDisplay : p.stability),
        `${p.coveredFacts.length} of ${p.totalKeyFacts}`,
      ];
    }),
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 6,
      textColor: INK,
      lineColor: BORDER,
      lineWidth: 0.4,
    },
    columnStyles: {
      0: { cellWidth: 215 },
    },
    headStyles: {
      fillColor: [24, 27, 32],
      textColor: [243, 244, 246],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    alternateRowStyles: {
      fillColor: SURFACE,
    },
  });
  y = ((doc as unknown as JsPdfWithAutoTable).lastAutoTable?.finalY ?? y) + 22;

  // --- Section 5: Reality Check (only when live + pasted exist for >=1 prompt) ---
  if (realityCheck.eligibleCount > 0) {
    y = drawSectionTitle('05', 'Reality Check (Live Runs vs. Real Chat Answers)', y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    const driftLines = doc.splitTextToSize(sanitizePdfText(realityCheck.driftStatement), contentWidth);
    doc.text(driftLines, marginX, y);
    y += driftLines.length * 13 + 8;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['Prompt', 'Live Run', 'Pasted Chat', 'Agreement']],
      body: realityCheck.rows.map((r) => [
        sanitizePdfText(r.promptText),
        sanitizePdfText(formatOfCount(r.liveRate.successes, r.liveRate.total)),
        sanitizePdfText(formatOfCount(r.pastedRate.successes, r.pastedRate.total)),
        r.agrees ? 'Agreed' : 'Drifted',
      ]),
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: 6,
        textColor: INK,
        lineColor: BORDER,
        lineWidth: 0.4,
      },
      columnStyles: {
        0: { cellWidth: 250 },
      },
      headStyles: {
        fillColor: [24, 27, 32],
        textColor: [243, 244, 246],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      alternateRowStyles: {
        fillColor: SURFACE,
      },
    });
    y = ((doc as unknown as JsPdfWithAutoTable).lastAutoTable?.finalY ?? y) + 20;
  }

  // --- Honest Limits Callout ---
  const limitsText =
    'Honest limits: Small sample sizes (under 10 answers) carry wide statistical uncertainty - always read raw counts alongside the 95% margin-of-error range. Automated API answers can differ from consumer chat apps because consumer apps apply hidden system instructions, live search heuristics, and memory.';
  const wrappedLimits = doc.splitTextToSize(limitsText, contentWidth - 20);
  const boxHeight = wrappedLimits.length * 12 + 24;
  y = ensureSpace(boxHeight + 12, y);

  doc.setFillColor(...SURFACE);
  doc.setDrawColor(...BORDER);
  doc.roundedRect(marginX, y, contentWidth, boxHeight, 4, 4, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...AMBER);
  doc.text('METHODOLOGY & HONEST LIMITS', marginX + 10, y + 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...SECONDARY);
  doc.text(wrappedLimits, marginX + 10, y + 28);

  // --- Running Page Footers ---
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(
      sanitizePdfText(`SiteSeeing  |  ${project.brand.name} Visibility Report  |  ${generatedDate}`),
      marginX,
      pageHeight - 22
    );
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - marginX, pageHeight - 22, {
      align: 'right',
    });
  }

  doc.save(filename);
}
