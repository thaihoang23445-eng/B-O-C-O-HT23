import {
  DECEMBER_2026_DAYS,
  SCHEDULE_WEEKS,
  type ScheduleDayInfo,
  type ScheduleStaffMember,
  type ShiftCode,
  type WeekTabId,
  type WorkScheduleStore,
} from '../data/workScheduleData';

export interface WeeklyScheduleImageResult {
  dataUrl: string;
  blob: Blob;
  fileName: string;
  weekLabel: string;
}

interface ShiftVisualStyle {
  bg: string;
  border: string;
  text: string;
  subText: string;
  label: string;
  shortDesc: string;
}

const SHIFT_STYLES: Record<Exclude<ShiftCode, ''>, ShiftVisualStyle> = {
  S: {
    bg: '#dbeafe',
    border: '#93c5fd',
    text: '#1d4ed8',
    subText: '#2563eb',
    label: 'S',
    shortDesc: 'Ca sáng',
  },
  C: {
    bg: '#fef0bd',
    border: '#fcd34d',
    text: '#92400e',
    subText: '#b45309',
    label: 'C',
    shortDesc: 'Ca chiều',
  },
  FULL: {
    bg: '#dcfce7',
    border: '#86efac',
    text: '#15803d',
    subText: '#166534',
    label: 'FULL',
    shortDesc: 'Cả ngày',
  },
  OFF: {
    bg: '#e5e7eb',
    border: '#cbd5e1',
    text: '#334155',
    subText: '#64748b',
    label: 'OFF',
    shortDesc: 'Nghỉ',
  },
  P: {
    bg: '#f3e8ff',
    border: '#d8b4fe',
    text: '#7e22ce',
    subText: '#9333ea',
    label: 'P',
    shortDesc: 'Phép',
  },
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}…`;
}

function formatNowTimestampVN(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${hh}:${mm} · ${dd}/${mo}/${yyyy}`;
}

function getStaffWeekStats(
  member: ScheduleStaffMember,
  days: ScheduleDayInfo[],
  shifts: Record<string, ShiftCode>
) {
  let sCount = 0;
  let cCount = 0;
  let fullCount = 0;
  let offCount = 0;
  let pCount = 0;

  for (const d of days) {
    const code = shifts[`${member.id}__${d.key}`] || '';
    if (code === 'S') sCount += 1;
    else if (code === 'C') cCount += 1;
    else if (code === 'FULL') fullCount += 1;
    else if (code === 'OFF') offCount += 1;
    else if (code === 'P') pCount += 1;
  }

  const workDays = sCount + cCount + fullCount;
  const parts: string[] = [];
  if (sCount > 0) parts.push(`${sCount}S`);
  if (cCount > 0) parts.push(`${cCount}C`);
  if (fullCount > 0) parts.push(`${fullCount}F`);
  if (offCount > 0) parts.push(`${offCount} OFF`);
  if (pCount > 0) parts.push(`${pCount}P`);

  return {
    workDays,
    detail: parts.join(' · ') || 'Chưa phân ca',
  };
}

/**
 * Renders a crisp 2x Retina PNG infographic of the weekly work schedule
 * using pure Canvas 2D so it works reliably across desktop & mobile browsers.
 */
export async function generateWeeklyScheduleImage(
  store: WorkScheduleStore,
  weekId: Exclude<WeekTabId, 'all'>
): Promise<WeeklyScheduleImageResult> {
  // Ensure web fonts are ready before drawing
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // continue with fallback sans-serif fonts
    }
  }

  const weekDef = SCHEDULE_WEEKS.find((w) => w.id === weekId) || SCHEDULE_WEEKS[1];
  const days = DECEMBER_2026_DAYS.filter(
    (d) => d.day >= weekDef.startDay && d.day <= weekDef.endDay
  );
  const staffList = store.staff;

  const fontStack =
    '"Plus Jakarta Sans", "Be Vietnam Pro", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  // Layout geometry (logical pixels, scaled 2x for sharp Retina rendering)
  const outerPad = 32;
  const staffColW = 240;
  const summaryColW = 148;
  const dayColW = days.length <= 5 ? 154 : days.length === 6 ? 136 : 124;
  const cardW = staffColW + days.length * dayColW + summaryColW;
  const canvasW = cardW + outerPad * 2;

  const bannerH = 116;
  const legendH = 54;
  const tableHeaderH = 82;
  const rowH = 74;
  const coverageFooterH = 76;
  const bottomCaptionH = 44;

  const cardH =
    bannerH +
    legendH +
    tableHeaderH +
    Math.max(1, staffList.length) * rowH +
    coverageFooterH +
    bottomCaptionH;
  const canvasH = cardH + outerPad * 2;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvasW * dpr;
  canvas.height = canvasH * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ tạo hình ảnh Canvas.');
  }

  ctx.scale(dpr, dpr);
  ctx.textBaseline = 'middle';

  // 1. Soft Page Background
  ctx.fillStyle = '#eef3f9';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // 2. Main Elevated Card
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.10)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 24);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Clip interior to card rounded corners
  ctx.save();
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 24);
  ctx.clip();

  const cardX = outerPad;
  const cardY = outerPad;

  // 3. Top Navy Banner
  const bannerGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + bannerH);
  bannerGrad.addColorStop(0, '#1b2d59');
  bannerGrad.addColorStop(0.55, '#243b70');
  bannerGrad.addColorStop(1, '#2d4b8e');
  ctx.fillStyle = bannerGrad;
  ctx.fillRect(cardX, cardY, cardW, bannerH);

  // Subtle decorative glow in banner right corner
  const glowGrad = ctx.createRadialGradient(
    cardX + cardW - 110,
    cardY + 20,
    10,
    cardX + cardW - 110,
    cardY + 20,
    240
  );
  glowGrad.addColorStop(0, 'rgba(212, 168, 83, 0.22)');
  glowGrad.addColorStop(1, 'rgba(212, 168, 83, 0)');
  ctx.fillStyle = glowGrad;
  ctx.fillRect(cardX, cardY, cardW, bannerH);

  // Gold bottom accent hairline on banner
  ctx.fillStyle = '#d4a853';
  ctx.fillRect(cardX, cardY + bannerH - 4, cardW, 4);

  // Banner Eyebrow
  ctx.font = `700 12px ${fontStack}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'left';
  ctx.fillText(
    'HUY THANH JEWELRY  ·  CỬA HÀNG HT23  ·  102 QUANG TRUNG',
    cardX + 30,
    cardY + 34
  );

  // Banner Main Title
  ctx.font = `800 28px ${fontStack}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(
    `LỊCH LÀM VIỆC ${weekDef.label.toUpperCase()}`,
    cardX + 30,
    cardY + 72
  );

  // Right Info Pill in Banner
  const pillText = `${staffList.length} NHÂN SỰ  ·  THÁNG 12/2026`;
  ctx.font = `700 13px ${fontStack}`;
  const pillTextW = ctx.measureText(pillText).width;
  const pillW = pillTextW + 34;
  const pillH = 38;
  const pillX = cardX + cardW - 30 - pillW;
  const pillY = cardY + (bannerH - 4 - pillH) / 2;

  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 19);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

  // 4. Legend Bar
  const legendY = cardY + bannerH;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cardX, legendY, cardW, legendH);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(cardX, legendY + legendH - 1, cardW, 1);

  let lx = cardX + 30;
  const lyCenter = legendY + legendH / 2;
  ctx.font = `700 13px ${fontStack}`;
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'left';
  ctx.fillText('KÝ HIỆU CA:', lx, lyCenter);
  lx += ctx.measureText('KÝ HIỆU CA:').width + 16;

  const legendItems: Array<Exclude<ShiftCode, ''>> = ['S', 'C', 'FULL', 'OFF', 'P'];
  for (const code of legendItems) {
    const style = SHIFT_STYLES[code];
    const chipLabel = `${style.label}  ${style.shortDesc}`;
    ctx.font = `700 12.5px ${fontStack}`;
    const chipW = ctx.measureText(chipLabel).width + 24;
    const chipH = 28;

    drawRoundedRect(ctx, lx, lyCenter - chipH / 2, chipW, chipH, 8);
    ctx.fillStyle = style.bg;
    ctx.fill();
    ctx.strokeStyle = style.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = style.text;
    ctx.textAlign = 'center';
    ctx.fillText(chipLabel, lx + chipW / 2, lyCenter + 0.5);
    lx += chipW + 10;
  }

  // Right note on Legend bar
  ctx.font = `600 12px ${fontStack}`;
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'right';
  ctx.fillText('Ô nền vàng nhạt = Cuối tuần (T7 / CN)', cardX + cardW - 30, lyCenter);

  // 5. Table Header Row
  const headerY = legendY + legendH;
  ctx.fillStyle = '#fcfdff';
  ctx.fillRect(cardX, headerY, cardW, tableHeaderH);

  // Staff Header Column
  ctx.font = `800 12.5px ${fontStack}`;
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'left';
  ctx.fillText('NHÂN VIÊN', cardX + 30, headerY + tableHeaderH / 2);

  // Precompute daily morning/afternoon counts
  const dayStats = days.map((d) => {
    let s = 0;
    let c = 0;
    for (const member of staffList) {
      const code = store.shifts[`${member.id}__${d.key}`] || '';
      if (code === 'S' || code === 'FULL') s += 1;
      if (code === 'C' || code === 'FULL') c += 1;
    }
    return { s, c };
  });

  // Day Columns Headers
  days.forEach((day, idx) => {
    const colX = cardX + staffColW + idx * dayColW;
    if (day.isWeekend) {
      ctx.fillStyle = '#fef9e7';
      ctx.fillRect(colX, headerY, dayColW, tableHeaderH);
    }

    // Vertical divider
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(colX, headerY, 1, tableHeaderH);

    const cx = colX + dayColW / 2;

    // Weekday label
    ctx.font = `700 12.5px ${fontStack}`;
    ctx.fillStyle = day.isWeekend ? '#b45309' : '#64748b';
    ctx.textAlign = 'center';
    ctx.fillText(day.weekdayLabel.toUpperCase(), cx, headerY + 23);

    // Date bold
    ctx.font = `800 18px ${fontStack}`;
    ctx.fillStyle = day.isWeekend ? '#92400e' : '#0f172a';
    ctx.fillText(day.key.replace('-', '/'), cx, headerY + 46);

    // S / C mini counts
    const st = dayStats[idx];
    ctx.font = `700 11.5px ${fontStack}`;
    ctx.fillStyle = '#475569';
    ctx.fillText(`S: ${st.s}  ·  C: ${st.c}`, cx, headerY + 67);
  });

  // Summary Header Column
  const summaryX = cardX + staffColW + days.length * dayColW;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(summaryX, headerY, summaryColW, tableHeaderH);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(summaryX, headerY, 1, tableHeaderH);

  ctx.font = `800 12.5px ${fontStack}`;
  ctx.fillStyle = '#243b70';
  ctx.textAlign = 'center';
  ctx.fillText('TỔNG TUẦN', summaryX + summaryColW / 2, headerY + tableHeaderH / 2);

  // Header bottom border
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(cardX, headerY + tableHeaderH - 1.5, cardW, 1.5);

  // 6. Staff Rows
  const bodyStartY = headerY + tableHeaderH;
  staffList.forEach((member, rowIdx) => {
    const ry = bodyStartY + rowIdx * rowH;
    const isAlt = rowIdx % 2 === 1;

    // Row base fill
    ctx.fillStyle = isAlt ? '#fafcff' : '#ffffff';
    ctx.fillRect(cardX, ry, cardW, rowH);

    // Staff Info Column (Left)
    // Avatar circle with initials
    const parts = member.name.trim().split(/\s+/);
    const initial = parts[parts.length - 1]?.charAt(0).toUpperCase() || 'N';
    const avatarX = cardX + 30;
    const avatarY = ry + rowH / 2;
    ctx.beginPath();
    ctx.arc(avatarX + 16, avatarY, 16, 0, Math.PI * 2);
    ctx.fillStyle = '#e8effb';
    ctx.fill();
    ctx.font = `800 13.5px ${fontStack}`;
    ctx.fillStyle = '#243b70';
    ctx.textAlign = 'center';
    ctx.fillText(initial, avatarX + 16, avatarY + 0.5);

    // Staff Name + Code
    ctx.textAlign = 'left';
    ctx.font = `700 15px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    const fittedName = fitText(ctx, member.name, staffColW - 82);
    ctx.fillText(fittedName, avatarX + 42, ry + rowH / 2 - 9);

    ctx.font = `600 11.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(member.code, avatarX + 42, ry + rowH / 2 + 12);

    // Shift Pills across Days
    days.forEach((day, colIdx) => {
      const colX = cardX + staffColW + colIdx * dayColW;

      if (day.isWeekend) {
        ctx.fillStyle = isAlt ? '#fdf7e3' : '#fefcf2';
        ctx.fillRect(colX, ry, dayColW, rowH);
      }

      // Vertical column line
      ctx.fillStyle = '#eef2f6';
      ctx.fillRect(colX, ry, 1, rowH);

      const code = store.shifts[`${member.id}__${day.key}`] || '';
      const cellPadX = 11;
      const cellPadY = 12;
      const boxX = colX + cellPadX;
      const boxY = ry + cellPadY;
      const boxW = dayColW - cellPadX * 2;
      const boxH = rowH - cellPadY * 2;

      if (code && code in SHIFT_STYLES) {
        const st = SHIFT_STYLES[code];
        drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 12);
        ctx.fillStyle = st.bg;
        ctx.fill();
        ctx.strokeStyle = st.border;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Big Shift Code
        ctx.textAlign = 'center';
        ctx.font = `800 ${code === 'FULL' ? '15.5px' : '18px'} ${fontStack}`;
        ctx.fillStyle = st.text;
        ctx.fillText(st.label, boxX + boxW / 2, boxY + boxH / 2 - 7);

        // Friendly Vietnamese Sublabel
        ctx.font = `600 10.5px ${fontStack}`;
        ctx.fillStyle = st.subText;
        ctx.fillText(st.shortDesc, boxX + boxW / 2, boxY + boxH / 2 + 11);
      } else {
        drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 12);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.font = `600 14px ${fontStack}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('—', boxX + boxW / 2, boxY + boxH / 2);
      }
    });

    // Right Weekly Summary Column
    ctx.fillStyle = isAlt ? '#f4f7fc' : '#f8fafc';
    ctx.fillRect(summaryX, ry, summaryColW, rowH);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(summaryX, ry, 1, rowH);

    const stats = getStaffWeekStats(member, days, store.shifts);
    ctx.textAlign = 'center';
    ctx.font = `800 15px ${fontStack}`;
    ctx.fillStyle = '#243b70';
    ctx.fillText(
      `${stats.workDays} buổi làm`,
      summaryX + summaryColW / 2,
      ry + rowH / 2 - 9
    );
    ctx.font = `600 11.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(
      fitText(ctx, stats.detail, summaryColW - 18),
      summaryX + summaryColW / 2,
      ry + rowH / 2 + 11
    );

    // Row bottom hairline
    ctx.fillStyle = '#e8eef5';
    ctx.fillRect(cardX, ry + rowH - 1, cardW, 1);
  });

  // 7. Daily Coverage Summary Footer Row
  const footerY = bodyStartY + Math.max(1, staffList.length) * rowH;
  ctx.fillStyle = '#f1f5fb';
  ctx.fillRect(cardX, footerY, cardW, coverageFooterH);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(cardX, footerY, cardW, 1.5);

  ctx.textAlign = 'left';
  ctx.font = `800 12.5px ${fontStack}`;
  ctx.fillStyle = '#243b70';
  ctx.fillText('QUÂN SỐ TRỰC / NGÀY', cardX + 30, footerY + coverageFooterH / 2 - 8);
  ctx.font = `600 11px ${fontStack}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText('(Đã tính cả ca FULL)', cardX + 30, footerY + coverageFooterH / 2 + 11);

  days.forEach((day, colIdx) => {
    const colX = cardX + staffColW + colIdx * dayColW;
    ctx.fillStyle = '#dbe4f0';
    ctx.fillRect(colX, footerY, 1, coverageFooterH);

    const st = dayStats[colIdx];
    const chipW = dayColW - 22;
    const chipH = 24;
    const chipX = colX + 11;

    // Morning coverage pill
    drawRoundedRect(ctx, chipX, footerY + 11, chipW, chipH, 7);
    ctx.fillStyle = '#dbeafe';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.font = `700 11.5px ${fontStack}`;
    ctx.fillStyle = '#1d4ed8';
    ctx.fillText(`Sáng: ${st.s} NV`, colX + dayColW / 2, footerY + 11 + chipH / 2 + 0.5);

    // Afternoon coverage pill
    drawRoundedRect(ctx, chipX, footerY + 41, chipW, chipH, 7);
    ctx.fillStyle = '#fef0bd';
    ctx.fill();
    ctx.font = `700 11.5px ${fontStack}`;
    ctx.fillStyle = '#92400e';
    ctx.fillText(`Chiều: ${st.c} NV`, colX + dayColW / 2, footerY + 41 + chipH / 2 + 0.5);
  });

  // Total weekly shifts cell on right footer
  ctx.fillStyle = '#dbe4f0';
  ctx.fillRect(summaryX, footerY, 1, coverageFooterH);
  const totalShiftsWeek = dayStats.reduce((sum, d) => sum + d.s + d.c, 0);
  ctx.textAlign = 'center';
  ctx.font = `800 14.5px ${fontStack}`;
  ctx.fillStyle = '#243b70';
  ctx.fillText(`${totalShiftsWeek} lượt ca`, summaryX + summaryColW / 2, footerY + coverageFooterH / 2 - 8);
  ctx.font = `600 11px ${fontStack}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText('Tổng toàn tuần', summaryX + summaryColW / 2, footerY + coverageFooterH / 2 + 11);

  // 8. Bottom Caption Strip
  const captionY = footerY + coverageFooterH;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cardX, captionY, cardW, bottomCaptionH);
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(cardX, captionY, cardW, 1);

  ctx.textAlign = 'left';
  ctx.font = `600 11.5px ${fontStack}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText(
    'Huy Thanh Jewelry HT23 · 102 Quang Trung · Lịch phân ca chính thức',
    cardX + 30,
    captionY + bottomCaptionH / 2
  );

  ctx.textAlign = 'right';
  ctx.fillText(
    `Xuất ảnh lúc ${formatNowTimestampVN()}`,
    cardX + cardW - 30,
    captionY + bottomCaptionH / 2
  );

  // End card clip & draw crisp outer border
  ctx.restore();
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 24);
  ctx.strokeStyle = '#d8e2ef';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const dataUrl = canvas.toDataURL('image/png', 1.0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Không thể xuất file ảnh PNG.'))),
      'image/png',
      1.0
    );
  });

  const weekNum = weekDef.id.replace('w', '');
  const fileName = `Lich-lam-viec-Tuan-${weekNum}-HT23.png`;

  return {
    dataUrl,
    blob,
    fileName,
    weekLabel: weekDef.label,
  };
}
