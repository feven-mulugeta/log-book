import { jsPDF } from 'jspdf';
import {
  TraineeInformation,
  DetailedActivityLogSheet,
  FinalCompetencySignoff,
} from '../types/nursing';
import { NCEP_SESSIONS_DEFINITIONS } from '../data/ncepData';
import {
  resolvePreceptorWard,
  buildPreceptorSignatureStampDataUrl,
} from './storage';

export interface PdfLogbookExportInput {
  traineeInfo: TraineeInformation;
  detailedLogs: DetailedActivityLogSheet[];
  finalSignoff: FinalCompetencySignoff;
}

function sanitizePdfText(input?: string | number | null): string {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/\u00B7/g, '|')
    .replace(/\u2026/g, '...')
    .replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, ' ');
}

async function rasterizeDataUrlToPng(
  dataUrl: string,
  maxWidthPx = 700,
  maxHeightPx = 320
): Promise<{ pngDataUrl: string; width: number; height: number } | null> {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return null;
  }

  return await new Promise((resolve) => {
    let settled = false;
    const done = (val: { pngDataUrl: string; width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const timer = setTimeout(() => done(null), 2500);
    try {
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        try {
          const naturalW = img.naturalWidth || img.width || 300;
          const naturalH = img.naturalHeight || img.height || 100;
          const scale = Math.min(1, maxWidthPx / naturalW, maxHeightPx / naturalH);
          const targetW = Math.max(1, Math.round(naturalW * scale));
          const targetH = Math.max(1, Math.round(naturalH * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            done(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          done({
            pngDataUrl: canvas.toDataURL('image/png'),
            width: targetW,
            height: targetH,
          });
        } catch {
          done(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        done(null);
      };
      img.src = dataUrl;
    } catch {
      clearTimeout(timer);
      done(null);
    }
  });
}

export async function generateCompleteNcepPdfBlob({
  traineeInfo,
  detailedLogs,
  finalSignoff,
}: PdfLogbookExportInput): Promise<Blob> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210
  const pageHeight = doc.internal.pageSize.getHeight(); // 297
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182
  const maxBodyY = pageHeight - 20; // leave room for footer

  const sortedLogs = [...(detailedLogs || [])].sort(
    (a, b) => (a.sessionNumber || 0) - (b.sessionNumber || 0)
  );
  const getLogForSession = (sessionNum: number) =>
    sortedLogs.find((l) => l.sessionNumber === sessionNum);

  const drawFooter = (rightLabel: string) => {
    doc.setDrawColor(180, 180, 180);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 14, pageWidth - marginX, pageHeight - 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(95, 95, 95);
    doc.text(
      'NCEP | Core Competency 1: Clinical Judgment and Prioritization | Logbook',
      marginX,
      pageHeight - 9.5
    );
    doc.text(sanitizePdfText(rightLabel), pageWidth - marginX, pageHeight - 9.5, {
      align: 'right',
    });
    doc.setTextColor(0, 0, 0);
  };

  // ---------------------------------------------------------------------------
  // PAGE 1: COVER, TRAINEE INFORMATION & INSTRUCTIONS FOR USE
  // ---------------------------------------------------------------------------
  let y = 18;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('NURSING COMPETENCY ENHANCEMENT PROGRAM (NCEP)', pageWidth / 2, y, {
    align: 'center',
  });
  y += 6.5;

  doc.setFont('times', 'bold');
  doc.setFontSize(13.5);
  doc.text('CORE COMPETENCY 1: CLINICAL JUDGMENT AND PRIORITIZATION', pageWidth / 2, y, {
    align: 'center',
  });
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('CLINICAL TRAINING & PRACTICE LOGBOOK', pageWidth / 2, y, {
    align: 'center',
  });
  y += 4;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.6);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 10;

  // Trainee Info Section
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('TRAINEE INFORMATION', marginX, y);
  y += 7;

  const infoRows: [string, string][] = [
    ['Trainee Name:', sanitizePdfText(traineeInfo?.traineeName || '-')],
    ['Trainee ID:', sanitizePdfText(traineeInfo?.traineeId || '-')],
    [
      'Clinical Department / Ward:',
      sanitizePdfText(traineeInfo?.clinicalDepartmentWard || '-'),
    ],
    [
      'Assigned Clinical Preceptor / Mentor:',
      sanitizePdfText(traineeInfo?.assignedClinicalPreceptor || '-'),
    ],
    [
      'Training Period:',
      `From ${sanitizePdfText(traineeInfo?.trainingPeriodFrom || '____-__-__')}   To ${sanitizePdfText(
        traineeInfo?.trainingPeriodTo || '____-__-__'
      )}`,
    ],
  ];

  doc.setFontSize(9.5);
  for (const [label, value] of infoRows) {
    doc.setFont('helvetica', 'bold');
    doc.text(`- ${label}`, marginX + 3, y);
    const labelW = doc.getTextWidth(`- ${label} `);
    doc.setFont('helvetica', 'normal');
    const wrappedVal = doc.splitTextToSize(value, contentWidth - labelW - 6);
    doc.text(wrappedVal, marginX + 3 + labelW + 1, y);
    y += Math.max(6.5, wrappedVal.length * 4.5 + 2);
  }

  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('INSTRUCTIONS FOR USE', marginX, y);
  y += 7;

  const instructions: [string, string][] = [
    [
      '1. Purpose:',
      'This logbook tracks your clinical application, practical competencies, and formative assessments for Core Competency 1: Clinical Judgment and Prioritization.',
    ],
    [
      '2. Recording:',
      'Complete the respective entries following each session, simulation, or supervised clinical practice assignment, and attach the expected learning evidence for that session (e.g., assessment forms, care plans, chart audits, EWS sheets, SBAR notes, reflective entries).',
    ],
    [
      '3. Sign-Off:',
      'Every practical task and clinical assignment must be verified and signed by your designated clinical preceptor, mentor, or educator.',
    ],
    [
      '4. Portfolio Integration:',
      'Store completed pages in your professional nursing training portfolio for final evaluation.',
    ],
  ];

  doc.setFontSize(9.5);
  for (const [title, body] of instructions) {
    doc.setFont('helvetica', 'bold');
    doc.text(title, marginX, y);
    y += 4.5;
    doc.setFont('times', 'normal');
    const lines = doc.splitTextToSize(body, contentWidth);
    doc.text(lines, marginX, y);
    y += lines.length * 4.5 + 4;
  }

  drawFooter('Page 1 | Trainee Information');

  // ---------------------------------------------------------------------------
  // PART I: COMPETENCY TRACKING MATRIX (ALL 18 SESSIONS)
  // ---------------------------------------------------------------------------
  doc.addPage();
  y = 16;

  const subCompetencies = [
    {
      title: 'Sub-Competency 1: Perform Patient Assessment',
      sessions: NCEP_SESSIONS_DEFINITIONS.filter((s) => s.subCompetencyId === 'sub_comp_1'),
    },
    {
      title: 'Sub-Competency 2: Develop / Construct Nursing Diagnosis',
      sessions: NCEP_SESSIONS_DEFINITIONS.filter((s) => s.subCompetencyId === 'sub_comp_2'),
    },
    {
      title: 'Sub-Competency 3: Design Prioritized Care Interventions',
      sessions: NCEP_SESSIONS_DEFINITIONS.filter((s) => s.subCompetencyId === 'sub_comp_3'),
    },
    {
      title: 'Sub-Competency 4: Prevent, Detect and Respond to Complications',
      sessions: NCEP_SESSIONS_DEFINITIONS.filter((s) => s.subCompetencyId === 'sub_comp_4'),
    },
    {
      title: 'Sub-Competency 5: Execute Nursing Interventions',
      sessions: NCEP_SESSIONS_DEFINITIONS.filter((s) => s.subCompetencyId === 'sub_comp_5'),
    },
    {
      title: 'Sub-Competency 6: Monitor and Evaluate Continuous Patient Conditions',
      sessions: NCEP_SESSIONS_DEFINITIONS.filter((s) => s.subCompetencyId === 'sub_comp_6'),
    },
  ];

  const colW = [46, 66, 22, 16, 32]; // sum = 182
  const drawMatrixHeader = (topY: number) => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    doc.rect(marginX, topY, contentWidth, 9, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    let cx = marginX;
    const headers = [
      'Sub-Competency & Session',
      'Required Clinical Activity',
      'Date',
      'Status',
      'Preceptor Signed',
    ];
    headers.forEach((h, i) => {
      if (i > 0) doc.line(cx, topY, cx, topY + 9);
      doc.text(h, cx + 1.5, topY + 5.8);
      cx += colW[i];
    });
    return topY + 9;
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('PART I: COMPETENCY TRACKING MATRIX (ALL 18 SESSIONS)', marginX, y);
  y += 5;
  y = drawMatrixHeader(y);

  for (const sub of subCompetencies) {
    if (y + 18 > maxBodyY) {
      drawFooter('Part I: Tracking Matrix');
      doc.addPage();
      y = 16;
      y = drawMatrixHeader(y);
    }

    doc.setFillColor(226, 232, 240);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.25);
    doc.rect(marginX, y, contentWidth, 6.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(sanitizePdfText(sub.title.toUpperCase()), marginX + 2, y + 4.4);
    y += 6.5;

    for (const s of sub.sessions) {
      const log = getLogForSession(s.sessionNumber);
      const isVerifiedSignoff = Boolean(
        log?.preceptorSignoff?.isSigned ||
          (log?.status === 'Met' && log?.preceptorSignoff?.dateSigned)
      );
      const preceptorWard = log?.preceptorSignoff?.preceptorName
        ? resolvePreceptorWard(
            log.preceptorSignoff.preceptorName,
            log.preceptorSignoff.preceptorInitials,
            log.preceptorSignoff.preceptorWard
          )
        : log?.preceptorSignoff?.preceptorWard || '';
      const preceptorLabel = log?.preceptorSignoff?.preceptorName
        ? [
            sanitizePdfText(log.preceptorSignoff.preceptorName),
            log.preceptorSignoff.preceptorInitials
              ? `(${sanitizePdfText(log.preceptorSignoff.preceptorInitials)})`
              : '',
            preceptorWard ? `Ward: ${sanitizePdfText(preceptorWard)}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : sanitizePdfText(log?.preceptorSignoff?.preceptorInitials) ||
          (isVerifiedSignoff ? 'Signed' : '');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const c1 = doc.splitTextToSize(
        `Session ${s.sessionNumber}: ${sanitizePdfText(s.sessionTitle)}`,
        colW[0] - 3
      );
      const c2 = doc.splitTextToSize(sanitizePdfText(s.requiredActivity), colW[1] - 3);
      const c3 = doc.splitTextToSize(sanitizePdfText(log?.dateOfActivity || ''), colW[2] - 2);
      const c4 = [log?.status === 'Met' ? 'Met' : 'Pending'];
      const c5 = doc.splitTextToSize(preceptorLabel, colW[4] - 3);

      const lineCount = Math.max(c1.length, c2.length, c3.length, c4.length, c5.length, 1);
      const rowH = lineCount * 3.6 + 3.4;

      if (y + rowH > maxBodyY) {
        drawFooter('Part I: Tracking Matrix');
        doc.addPage();
        y = 16;
        y = drawMatrixHeader(y);
      }

      doc.setDrawColor(120, 120, 120);
      doc.setLineWidth(0.2);
      doc.rect(marginX, y, contentWidth, rowH);
      let cx = marginX;
      [c1, c2, c3, c4, c5].forEach((lines, idx) => {
        if (idx > 0) doc.line(cx, y, cx, y + rowH);
        doc.setFont('helvetica', idx === 0 || idx === 3 ? 'bold' : 'normal');
        doc.text(lines, cx + 1.5, y + 4);
        cx += colW[idx];
      });

      y += rowH;
    }
  }

  drawFooter('Part I: Tracking Matrix (All 18 Sessions)');

  // ---------------------------------------------------------------------------
  // PART II: ALL 18 SESSIONS DETAILED CLINICAL ACTIVITY LOG SHEETS
  // ---------------------------------------------------------------------------
  const drawPartIIPageHeader = (
    sessionDef: (typeof NCEP_SESSIONS_DEFINITIONS)[number],
    statusLabel: string,
    isContinuation = false
  ) => {
    let py = 15;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(
      isContinuation
        ? `PART II: DETAILED CLINICAL ACTIVITY LOG SHEETS (Session ${sessionDef.sessionNumber} Cont.)`
        : 'PART II: DETAILED CLINICAL ACTIVITY LOG SHEETS',
      marginX,
      py
    );

    doc.setFontSize(8.5);
    const badgeText = `Status: ${statusLabel}`;
    const badgeW = doc.getTextWidth(badgeText) + 5;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    doc.rect(pageWidth - marginX - badgeW, py - 4.2, badgeW, 5.5);
    doc.text(badgeText, pageWidth - marginX - badgeW / 2, py - 0.5, { align: 'center' });

    py += 4.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(65, 65, 65);
    doc.text(
      `${sanitizePdfText(sessionDef.subCompetencyTitle)} -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`,
      marginX,
      py
    );
    doc.setTextColor(0, 0, 0);
    py += 3;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.4);
    doc.line(marginX, py, pageWidth - marginX, py);
    return py + 5;
  };

  const drawWrappedTextBox = (
    sessionDef: (typeof NCEP_SESSIONS_DEFINITIONS)[number],
    statusLabel: string,
    heading: string,
    subtitle: string,
    bodyText: string,
    minHeightMm: number,
    italicBody = false
  ) => {
    const startBlockOnNewPageIfNeeded = (neededHeight: number) => {
      if (y + neededHeight > maxBodyY) {
        drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
        doc.addPage();
        y = drawPartIIPageHeader(sessionDef, statusLabel, true);
      }
    };

    startBlockOnNewPageIfNeeded(24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(sanitizePdfText(heading), marginX, y);
    y += 4;

    if (subtitle) {
      doc.setFont('times', 'italic');
      doc.setFontSize(7.8);
      doc.setTextColor(80, 80, 80);
      const subLines = doc.splitTextToSize(sanitizePdfText(subtitle), contentWidth);
      doc.text(subLines, marginX, y);
      doc.setTextColor(0, 0, 0);
      y += subLines.length * 3.4 + 1.5;
    }

    doc.setFont('times', italicBody ? 'italic' : 'normal');
    doc.setFontSize(9);
    const cleanedBody = sanitizePdfText(bodyText) || ' ';
    const allLines: string[] = doc.splitTextToSize(cleanedBody, contentWidth - 5);
    const lineH = 4.2;

    let lineIdx = 0;
    let firstChunk = true;
    while (lineIdx < allLines.length || firstChunk) {
      const availableH = maxBodyY - y - 4;
      const maxLinesHere = Math.max(1, Math.floor((availableH - 4) / lineH));
      const chunkLines = allLines.slice(lineIdx, lineIdx + maxLinesHere);
      const rawBoxH = chunkLines.length * lineH + 4;
      const boxH = firstChunk && allLines.length <= maxLinesHere ? Math.max(minHeightMm, rawBoxH) : rawBoxH;

      if (y + boxH > maxBodyY && !firstChunk) {
        drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
        doc.addPage();
        y = drawPartIIPageHeader(sessionDef, statusLabel, true);
        continue;
      }

      doc.setDrawColor(140, 140, 140);
      doc.setLineWidth(0.25);
      doc.rect(marginX, y, contentWidth, boxH);
      if (chunkLines.length > 0 && chunkLines.some((l) => l.trim().length > 0)) {
        doc.text(chunkLines, marginX + 2.5, y + 4.5);
      }

      y += boxH + 4;
      lineIdx += chunkLines.length;
      firstChunk = false;

      if (lineIdx < allLines.length) {
        drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
        doc.addPage();
        y = drawPartIIPageHeader(sessionDef, statusLabel, true);
      } else {
        break;
      }
    }
  };

  for (let i = 0; i < NCEP_SESSIONS_DEFINITIONS.length; i++) {
    const sessionDef = NCEP_SESSIONS_DEFINITIONS[i];
    const log = getLogForSession(sessionDef.sessionNumber);
    const statusLabel = log?.status === 'Met' ? 'Met' : 'Pending';

    doc.addPage();
    y = drawPartIIPageHeader(sessionDef, statusLabel, false);

    // Session Metadata Block
    doc.setFontSize(8.8);
    doc.setFont('helvetica', 'bold');
    const titleLines = doc.splitTextToSize(
      `Session Number & Title: Session ${sessionDef.sessionNumber}: ${sanitizePdfText(
        log?.sessionTitle || sessionDef.sessionTitle
      )}`,
      contentWidth
    );
    doc.text(titleLines, marginX, y);
    y += titleLines.length * 4.1 + 1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(55, 55, 55);
    const reqLines = doc.splitTextToSize(
      `Required Clinical Activity: ${sanitizePdfText(sessionDef.requiredActivity)}`,
      contentWidth
    );
    doc.text(reqLines, marginX, y);
    doc.setTextColor(0, 0, 0);
    y += reqLines.length * 3.8 + 1.5;

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.text('Date of Activity:', marginX, y);
    doc.setFont('helvetica', 'normal');
    doc.text(sanitizePdfText(log?.dateOfActivity || '________________'), marginX + 28, y);

    doc.setFont('helvetica', 'bold');
    doc.text('Duration (Hours):', marginX + 95, y);
    doc.setFont('helvetica', 'normal');
    doc.text(
      log?.durationHours ? `${log.durationHours} Hours` : '________',
      marginX + 126,
      y
    );
    y += 5;

    doc.setFont('helvetica', 'bold');
    doc.text('Clinical Setting / Ward:', marginX, y);
    doc.setFont('helvetica', 'normal');
    doc.text(
      sanitizePdfText(
        log?.clinicalSettingWard || traineeInfo?.clinicalDepartmentWard || '________________________________'
      ),
      marginX + 38,
      y
    );
    y += 3.5;

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.35);
    doc.line(marginX, y, pageWidth - marginX, y);
    y += 5;

    // 1. Description of Activity Performed
    drawWrappedTextBox(
      sessionDef,
      statusLabel,
      '1. Description of Activity Performed:',
      '(Summarize the assessment, diagnosis, prioritization, care planning, escalation, intervention, delegation, or evaluation task undertaken, and the patient context without identifiers.)',
      log?.activityDescription || '',
      28
    );

    // 2. Reflective Notes & Lessons Learned
    drawWrappedTextBox(
      sessionDef,
      statusLabel,
      '2. Reflective Notes & Lessons Learned:',
      '(What went well? What challenges did you encounter regarding data accuracy, prioritization, early recognition of deterioration, escalation, documentation, or patient status? How would you handle it differently next time?)',
      log?.reflectiveNotesLessonsLearned || '',
      28
    );

    // 3. Preceptor / Mentor Feedback & Formative Evaluation
    const commentsText = sanitizePdfText(log?.preceptorSignoff?.comments || '');
    const commentLines = doc.splitTextToSize(commentsText || ' ', contentWidth - 10);
    const commentBoxH = Math.max(14, commentLines.length * 4 + 4);
    const feedbackBlockH = 44 + commentBoxH;

    if (y + feedbackBlockH > maxBodyY) {
      drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
      doc.addPage();
      y = drawPartIIPageHeader(sessionDef, statusLabel, true);
    }

    const fbStartY = y;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.35);
    doc.rect(marginX, fbStartY, contentWidth, feedbackBlockH);

    let fy = fbStartY + 5.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('3. Preceptor / Mentor Feedback & Formative Evaluation:', marginX + 3, fy);
    fy += 5.5;

    doc.setFontSize(8.2);
    doc.text('- Competency Demonstrated:', marginX + 3, fy);
    fy += 4.5;

    doc.setFont('helvetica', 'normal');
    const rating = log?.preceptorSignoff?.competencyDemonstrated;
    doc.text(
      `[${rating === 'Satisfactory' ? 'X' : ' '}] Satisfactory     [${
        rating === 'Needs Improvement' ? 'X' : ' '
      }] Needs Improvement     [${rating === 'Unsatisfactory' ? 'X' : ' '}] Unsatisfactory`,
      marginX + 5,
      fy
    );
    fy += 5.5;

    doc.setFont('helvetica', 'bold');
    doc.text('- Specific Preceptor / Mentor Comments / Actionable Advice:', marginX + 3, fy);
    fy += 2.5;

    doc.setDrawColor(160, 160, 160);
    doc.setLineWidth(0.2);
    doc.rect(marginX + 3, fy, contentWidth - 6, commentBoxH);
    doc.setFont('times', 'italic');
    doc.setFontSize(8.5);
    if (commentsText) {
      doc.text(commentLines, marginX + 5, fy + 4.2);
    }
    fy += commentBoxH + 4.5;

    // Preceptor Name/Ward | Signature | Date Signed
    const evaluatorWard = log?.preceptorSignoff?.preceptorName
      ? resolvePreceptorWard(
          log.preceptorSignoff.preceptorName,
          log.preceptorSignoff.preceptorInitials,
          log.preceptorSignoff.preceptorWard
        )
      : log?.preceptorSignoff?.preceptorWard || '';

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('- Preceptor / Mentor Name & Ward:', marginX + 3, fy);
    doc.text('- Signature:', marginX + 74, fy);
    doc.text('- Date Signed:', marginX + 136, fy);
    fy += 4.2;

    doc.setFont('helvetica', 'normal');
    const nameStr = sanitizePdfText(log?.preceptorSignoff?.preceptorName || '');
    const wardStr = evaluatorWard ? `Ward: ${sanitizePdfText(evaluatorWard)}` : '';
    const nameLines = doc.splitTextToSize(
      [nameStr, wardStr].filter(Boolean).join('\n') || '______________________',
      66
    );
    doc.text(nameLines, marginX + 3, fy);

    const hasVerifiedSignoff = Boolean(
      log?.preceptorSignoff?.isSigned ||
        (log?.status === 'Met' && log?.preceptorSignoff?.dateSigned)
    );
    const sigSourceUrl = log?.preceptorSignoff?.signatureDataUrl?.trim()
      ? log.preceptorSignoff.signatureDataUrl
      : hasVerifiedSignoff
        ? buildPreceptorSignatureStampDataUrl(
            log?.preceptorSignoff?.preceptorName,
            log?.preceptorSignoff?.preceptorInitials,
            log?.preceptorSignoff?.preceptorWard
          )
        : '';

    if (sigSourceUrl) {
      const pngSig = await rasterizeDataUrlToPng(sigSourceUrl, 450, 140);
      if (pngSig) {
        const aspect = pngSig.width / pngSig.height;
        const sigH = 10;
        const sigW = Math.min(50, Math.max(16, sigH * aspect));
        doc.addImage(pngSig.pngDataUrl, 'PNG', marginX + 74, fy - 2, sigW, sigH);
      } else {
        doc.text('[Verified Digital Signature]', marginX + 74, fy + 2);
      }
    } else {
      doc.setDrawColor(0, 0, 0);
      doc.line(marginX + 74, fy + 5, marginX + 124, fy + 5);
    }

    doc.text(
      sanitizePdfText(log?.preceptorSignoff?.dateSigned || '______________'),
      marginX + 136,
      fy + 1
    );

    y = fbStartY + feedbackBlockH + 4;

    // 4. Supporting Learning Evidence Attached (if any)
    if (Array.isArray(log?.attachments) && log.attachments.length > 0) {
      if (y + 24 > maxBodyY) {
        drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
        doc.addPage();
        y = drawPartIIPageHeader(sessionDef, statusLabel, true);
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.text(
        `4. Supporting Learning Evidence Attached (${log.attachments.length}):`,
        marginX,
        y
      );
      y += 4;

      for (const att of log.attachments) {
        const pngAtt =
          typeof att.dataUrl === 'string' && att.dataUrl.startsWith('data:image/')
            ? await rasterizeDataUrlToPng(att.dataUrl, 500, 240)
            : null;
        const imgBoxH = pngAtt ? 24 : 0;
        const noteLines = att.notes
          ? doc.splitTextToSize(`Note: ${sanitizePdfText(att.notes)}`, contentWidth - 6)
          : [];
        const cardH = 11 + noteLines.length * 3.6 + (pngAtt ? imgBoxH + 3 : 0);

        if (y + cardH > maxBodyY) {
          drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
          doc.addPage();
          y = drawPartIIPageHeader(sessionDef, statusLabel, true);
        }

        doc.setDrawColor(160, 160, 160);
        doc.setLineWidth(0.2);
        doc.rect(marginX, y, contentWidth, cardH);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.text(sanitizePdfText(att.name || 'Evidence File'), marginX + 2.5, y + 4.5);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(80, 80, 80);
        doc.text(
          `${sanitizePdfText(String(att.type || 'evidence').replace(/_/g, ' ').toUpperCase())}${
            att.uploadedAt ? ` | ${sanitizePdfText(att.uploadedAt.slice(0, 10))}` : ''
          }`,
          marginX + 2.5,
          y + 8.5
        );
        doc.setTextColor(0, 0, 0);

        let curAttY = y + 12;
        if (noteLines.length > 0) {
          doc.setFont('times', 'italic');
          doc.setFontSize(7.8);
          doc.text(noteLines, marginX + 2.5, curAttY);
          curAttY += noteLines.length * 3.6 + 1;
        }

        if (pngAtt) {
          const aspect = pngAtt.width / pngAtt.height;
          const drawH = 22;
          const drawW = Math.min(75, Math.max(18, drawH * aspect));
          doc.addImage(pngAtt.pngDataUrl, 'PNG', marginX + 2.5, curAttY, drawW, drawH);
        }

        y += cardH + 2.5;
      }
    }

    drawFooter(`Part II -- Session ${sessionDef.sessionNumber} of ${NCEP_SESSIONS_DEFINITIONS.length}`);
  }

  // ---------------------------------------------------------------------------
  // FINAL PAGE: PART III: FINAL COMPETENCY SIGN-OFF
  // ---------------------------------------------------------------------------
  doc.addPage();
  y = 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('PART III: FINAL COMPETENCY SIGN-OFF', pageWidth / 2, y, { align: 'center' });
  y += 5;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  doc.setFontSize(9.5);
  doc.setTextColor(70, 70, 70);
  doc.text('CORE COMPETENCY 1: CLINICAL JUDGMENT AND PRIORITIZATION', pageWidth / 2, y, {
    align: 'center',
  });
  doc.setTextColor(0, 0, 0);
  y += 12;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.rect(marginX, y, contentWidth, 28);
  doc.setFont('times', 'normal');
  doc.setFontSize(11);
  const certText = doc.splitTextToSize(
    'This is to certify that the trainee has successfully completed all required sessions, practical assignments, and formative assessments outlined in Core Competency 1: Clinical Judgment and Prioritization.',
    contentWidth - 14
  );
  doc.text(certText, pageWidth / 2, y + 10, { align: 'center' });
  y += 42;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('- Lead Clinical Educator / Coordinator Name:', marginX, y);
  doc.setFont('helvetica', 'normal');
  doc.text(
    sanitizePdfText(finalSignoff?.leadEducatorName || '____________________________________'),
    marginX + 75,
    y
  );
  y += 14;

  doc.setFont('helvetica', 'bold');
  doc.text('- Signature:', marginX, y);
  doc.text('- Date:', marginX + 105, y);
  y += 6;

  if (finalSignoff?.signatureDataUrl) {
    const pngFinalSig = await rasterizeDataUrlToPng(finalSignoff.signatureDataUrl, 450, 140);
    if (pngFinalSig) {
      const aspect = pngFinalSig.width / pngFinalSig.height;
      const sigH = 14;
      const sigW = Math.min(60, Math.max(20, sigH * aspect));
      doc.addImage(pngFinalSig.pngDataUrl, 'PNG', marginX, y - 2, sigW, sigH);
    } else {
      doc.line(marginX, y + 10, marginX + 70, y + 10);
    }
  } else {
    doc.line(marginX, y + 10, marginX + 70, y + 10);
  }

  doc.setFont('helvetica', 'normal');
  doc.text(
    sanitizePdfText(finalSignoff?.dateSigned || '____________________'),
    marginX + 105,
    y + 6
  );
  y += 28;

  if (finalSignoff?.verificationHash) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(75, 75, 75);
    doc.text(
      `SECURE RECORD TOKEN: ${sanitizePdfText(finalSignoff.verificationHash)}`,
      pageWidth / 2,
      y,
      { align: 'center' }
    );
    doc.setTextColor(0, 0, 0);
  }

  drawFooter('Part III: Final Competency Sign-Off');

  return doc.output('blob');
}

export async function downloadCompleteNcepPdf(
  input: PdfLogbookExportInput
): Promise<string> {
  const blob = await generateCompleteNcepPdfBlob(input);
  const safeId = (
    input.traineeInfo?.traineeId ||
    input.traineeInfo?.traineeName ||
    'RECORD'
  )
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
  const filename = `NCEP_LOGBOOK_ALL_18_SESSIONS_${safeId || 'RECORD'}_${new Date()
    .toISOString()
    .slice(0, 10)}.pdf`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, 15000);

  return filename;
}
