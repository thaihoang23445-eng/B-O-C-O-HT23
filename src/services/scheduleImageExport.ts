import {
  DEFAULT_SCHEDULE_MONTH,
  DEFAULT_SCHEDULE_YEAR,
  getMonthDays,
  getMonthWeeks,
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
  label: string;
  legendDesc: string;
}

const SHIFT_STYLES: Record<Exclude<ShiftCode, ''>, ShiftVisualStyle> = {
  S: {
    bg: '#dbeafe',
    border: '#60a5fa',
    text: '#1d4ed8',
    label: 'S',
    legendDesc: 'Ca sáng',
  },
  C: {
    bg: '#fef0b3',
    border: '#f59e0b',
    text: '#92400e',
    label: 'C',
    legendDesc: 'Ca chiều',
  },
  FULL: {
    bg: '#dcfce7',
    border: '#4ade80',
    text: '#15803d',
    label: 'FULL',
    legendDesc: 'Cả ngày',
  },
  OFF: {
    bg: '#e2e8f0',
    border: '#94a3b8',
    text: '#334155',
    label: 'OFF',
    legendDesc: 'Nghỉ',
  },
  P: {
    bg: '#f3e8ff',
    border: '#c084fc',
    text: '#7e22ce',
    label: 'P',
    legendDesc: 'Phép',
  },
};

const SHORT_WEEKDAY_MAP: Record<string, string> = {
  'Thứ Hai': 'THỨ 2',
  'Thứ Ba': 'THỨ 3',
  'Thứ Tư': 'THỨ 4',
  'Thứ Năm': 'THỨ 5',
  'Thứ Sáu': 'THỨ 6',
  'Thứ Bảy': 'THỨ 7',
  'Chủ Nhật': 'CHỦ NHẬT',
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

/**
 * Renders a high-contrast, large-text 2x Retina PNG of the weekly work schedule
 * optimized for instant readability on mobile screens & Zalo sharing.
 */
export async function generateWeeklyScheduleImage(
  store: WorkScheduleStore,
  weekId: Exclude<WeekTabId, 'all'>,
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH
): Promise<WeeklyScheduleImageResult> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // continue with fallback sans-serif fonts
    }
  }

  const monthWeeks = getMonthWeeks(year, month);
  const monthDays = getMonthDays(year, month);
  const weekDef = monthWeeks.find((w) => w.id === weekId) || monthWeeks[0];
  const days = monthDays.filter(
    (d) => d.day >= weekDef.startDay && d.day <= weekDef.endDay
  );
  const staffList = store.staff;

  const fontStack =
    '"Plus Jakarta Sans", "Be Vietnam Pro", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  // Compact overall width + large cells so text renders big & crisp on phones
  const outerPad = 24;
  const staffColW = 300;
  const dayColW = days.length <= 5 ? 148 : days.length === 6 ? 132 : 122;
  const cardW = staffColW + days.length * dayColW;
  const canvasW = cardW + outerPad * 2;

  const bannerH = 114;
  const legendH = 62;
  const tableHeaderH = 92;
  const rowH = 88;
  const bottomPadH = 16;

  const cardH =
    bannerH +
    legendH +
    tableHeaderH +
    Math.max(1, staffList.length) * rowH +
    bottomPadH;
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

  // 1. Clean soft background
  ctx.fillStyle = '#e8eff7';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // 2. Main card with soft shadow
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 24);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Clip interior to rounded card
  ctx.save();
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 24);
  ctx.clip();

  const cardX = outerPad;
  const cardY = outerPad;

  // 3. Top Navy Banner
  const bannerGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + bannerH);
  bannerGrad.addColorStop(0, '#192b56');
  bannerGrad.addColorStop(0.6, '#243b70');
  bannerGrad.addColorStop(1, '#2c4a8c');
  ctx.fillStyle = bannerGrad;
  ctx.fillRect(cardX, cardY, cardW, bannerH);

  // Gold accent hairline under banner
  ctx.fillStyle = '#d4a853';
  ctx.fillRect(cardX, cardY + bannerH - 5, cardW, 5);

  // Eyebrow
  ctx.font = `700 14px ${fontStack}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'left';
  ctx.fillText(
    'HUY THANH JEWELRY  ·  CỬA HÀNG HT23  ·  102 QUANG TRUNG',
    cardX + 28,
    cardY + 32
  );

  // Main Title (Big & Bold)
  ctx.font = `800 32px ${fontStack}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(
    `LỊCH LÀM VIỆC ${weekDef.label.toUpperCase()}`,
    cardX + 28,
    cardY + 72
  );

  // 4. Legend Strip (Big & Clear)
  const legendY = cardY + bannerH;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(cardX, legendY, cardW, legendH);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(cardX, legendY + legendH - 1.5, cardW, 1.5);

  const lyCenter = legendY + legendH / 2;
  let lx = cardX + 28;
  ctx.font = `800 15px ${fontStack}`;
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'left';
  ctx.fillText('KÝ HIỆU:', lx, lyCenter);
  lx += ctx.measureText('KÝ HIỆU:').width + 16;

  const legendItems: Array<Exclude<ShiftCode, ''>> = ['S', 'C', 'FULL', 'OFF', 'P'];
  for (const code of legendItems) {
    const style = SHIFT_STYLES[code];
    const chipLabel = `${style.label}  ${style.legendDesc}`;
    ctx.font = `800 15.5px ${fontStack}`;
    const chipW = ctx.measureText(chipLabel).width + 28;
    const chipH = 36;

    drawRoundedRect(ctx, lx, lyCenter - chipH / 2, chipW, chipH, 10);
    ctx.fillStyle = style.bg;
    ctx.fill();
    ctx.strokeStyle = style.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = style.text;
    ctx.textAlign = 'center';
    ctx.fillText(chipLabel, lx + chipW / 2, lyCenter + 0.5);
    lx += chipW + 12;
  }

  // 5. Table Header Row (Big Weekday + Big Date)
  const headerY = legendY + legendH;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(cardX, headerY, cardW, tableHeaderH);

  ctx.font = `800 17px ${fontStack}`;
  ctx.fillStyle = '#1e293b';
  ctx.textAlign = 'left';
  ctx.fillText('NHÂN VIÊN', cardX + 28, headerY + tableHeaderH / 2);

  days.forEach((day, idx) => {
    const colX = cardX + staffColW + idx * dayColW;
    if (day.isWeekend) {
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(colX, headerY, dayColW, tableHeaderH);
    }

    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(colX, headerY, 1.5, tableHeaderH);

    const cx = colX + dayColW / 2;
    const shortWeekday = SHORT_WEEKDAY_MAP[day.weekdayLabel] || day.weekdayLabel.toUpperCase();

    // Weekday (Big & Bold)
    ctx.font = `800 16px ${fontStack}`;
    ctx.fillStyle = day.isWeekend ? '#b45309' : '#475569';
    ctx.textAlign = 'center';
    ctx.fillText(shortWeekday, cx, headerY + 29);

    // Date (Extra Big & Bold)
    ctx.font = `800 25px ${fontStack}`;
    ctx.fillStyle = day.isWeekend ? '#92400e' : '#0f172a';
    ctx.fillText(day.key.replace('-', '/'), cx, headerY + 63);
  });

  // Strong header bottom border
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(cardX, headerY + tableHeaderH - 2, cardW, 2);

  // 6. Staff Rows (Large Names + Huge Shift Symbols Only)
  const bodyStartY = headerY + tableHeaderH;
  staffList.forEach((member, rowIdx) => {
    const ry = bodyStartY + rowIdx * rowH;
    const isAlt = rowIdx % 2 === 1;

    ctx.fillStyle = isAlt ? '#f8fafc' : '#ffffff';
    ctx.fillRect(cardX, ry, cardW, rowH);

    // Staff Name (Big, clear, prominent)
    ctx.textAlign = 'left';
    ctx.font = `800 22px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    const fittedName = fitText(ctx, member.name, staffColW - 44);
    ctx.fillText(fittedName, cardX + 24, ry + rowH / 2);

    // Shift Cells
    days.forEach((day, colIdx) => {
      const colX = cardX + staffColW + colIdx * dayColW;

      if (day.isWeekend) {
        ctx.fillStyle = isAlt ? '#fdf6dc' : '#fffbeb';
        ctx.fillRect(colX, ry, dayColW, rowH);
      }

      // Column vertical divider
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(colX, ry, 1.5, rowH);

      const code = store.shifts[`${member.id}__${day.key}`] || '';
      const cellPadX = 10;
      const cellPadY = 12;
      const boxX = colX + cellPadX;
      const boxY = ry + cellPadY;
      const boxW = dayColW - cellPadX * 2;
      const boxH = rowH - cellPadY * 2;

      if (code && code in SHIFT_STYLES) {
        const st = SHIFT_STYLES[code];
        drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 14);
        ctx.fillStyle = st.bg;
        ctx.fill();
        ctx.strokeStyle = st.border;
        ctx.lineWidth = 2;
        ctx.stroke();

        // Huge Shift Symbol ONLY
        ctx.textAlign = 'center';
        const symbolSize = code === 'FULL' ? 25 : code === 'OFF' ? 27 : 34;
        ctx.font = `800 ${symbolSize}px ${fontStack}`;
        ctx.fillStyle = st.text;
        ctx.fillText(st.label, boxX + boxW / 2, boxY + boxH / 2 + 1);
      } else {
        drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 14);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.font = `700 22px ${fontStack}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('—', boxX + boxW / 2, boxY + boxH / 2);
      }
    });

    // Row horizontal divider
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(cardX, ry + rowH - 1.5, cardW, 1.5);
  });

  // Bottom clean white cap
  const bottomY = bodyStartY + Math.max(1, staffList.length) * rowH;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cardX, bottomY, cardW, bottomPadH);

  // Restore clip & draw crisp outer border
  ctx.restore();
  drawRoundedRect(ctx, outerPad, outerPad, cardW, cardH, 24);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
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
  const mm = String(month).padStart(2, '0');
  const fileName = `Lich-lam-viec-T${mm}-${year}-Tuan-${weekNum}-HT23.png`;

  return {
    dataUrl,
    blob,
    fileName,
    weekLabel: `${weekDef.label} · ${year}`,
  };
}
