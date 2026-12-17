import { formatDateTime } from './catalog';
import {
  computeReceiptFinancials,
  extractLineItemDetails,
  formatReceiptPaymentMethod,
  formatReceiptPaymentStatus,
  getReceiptAddressSummary,
  getReceiptCustomerName,
  getReceiptCustomerPhone,
  getReceiptDeliveryLocationText,
  RECEIPT_BUSINESS_INFO,
} from './receipts';
import type { Order, OrderReceipt, ReceiptPaperSize } from '../types';

interface PdfTextLine {
  text: string;
  size: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  rightText?: string;
  rightBold?: boolean;
  muted?: boolean;
  accent?: boolean;
  divider?: 'solid' | 'dashed';
  spaceBefore?: number;
  spaceAfter?: number;
  indent?: number;
}

const MM_TO_PT = 72 / 25.4;

function toAsciiPdfSafe(input: string): string {
  return String(input || '')
    .replace(/₱/g, 'PHP ')
    .replace(/×/g, 'x')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, '*')
    .replace(/·/g, '|')
    .replace(/ñ/g, 'n')
    .replace(/Ñ/g, 'N')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePdfLiteral(str: string): string {
  return toAsciiPdfSafe(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatPhpAscii(amount: number): string {
  const num = Number(amount || 0);
  const formatted = (Number.isFinite(num) ? num : 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `PHP ${formatted}`;
}

function estimateTextWidthPt(text: string, fontSize: number, bold = false): number {
  const avgFactor = bold ? 0.56 : 0.52;
  return toAsciiPdfSafe(text).length * fontSize * avgFactor;
}

function wrapTextToWidth(text: string, maxWidthPt: number, fontSize: number, bold = false): string[] {
  const clean = toAsciiPdfSafe(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (estimateTextWidthPt(candidate, fontSize, bold) <= maxWidthPt) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (estimateTextWidthPt(word, fontSize, bold) <= maxWidthPt) {
        current = word;
      } else {
        // Hard-break unusually long tokens (e.g., long URLs/IDs) so nothing overflows
        let chunk = '';
        for (const ch of word) {
          if (estimateTextWidthPt(chunk + ch, fontSize, bold) > maxWidthPt && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildReceiptLines(
  order: Order,
  receipt: OrderReceipt,
  paperSize: ReceiptPaperSize
): PdfTextLine[] {
  const isNarrow = paperSize === '58mm';
  const isThermal = paperSize !== 'a4';
  const titleSize = isNarrow ? 11 : isThermal ? 13 : 18;
  const subTitleSize = isNarrow ? 7.5 : isThermal ? 8.5 : 10.5;
  const sectionSize = isNarrow ? 7.5 : isThermal ? 8.5 : 10.5;
  const bodySize = isNarrow ? 7.2 : isThermal ? 8.2 : 9.8;
  const detailSize = isNarrow ? 6.6 : isThermal ? 7.5 : 8.8;
  const totalSize = isNarrow ? 9.5 : isThermal ? 11 : 13;

  const financials = computeReceiptFinancials(order);
  const customerName = getReceiptCustomerName(order);
  const customerPhone = getReceiptCustomerPhone(order);
  const deliveryAddress = getReceiptAddressSummary(order);
  const deliveryLocation = getReceiptDeliveryLocationText(order);
  const orderDateText = formatDateTime(order.createdAt);

  const lines: PdfTextLine[] = [
    { text: RECEIPT_BUSINESS_INFO.name, size: titleSize, bold: true, align: 'center', accent: true, spaceAfter: 2 },
    { text: RECEIPT_BUSINESS_INFO.tagline, size: subTitleSize, align: 'center', muted: true, spaceAfter: 1 },
    { text: RECEIPT_BUSINESS_INFO.location, size: detailSize, align: 'center', muted: true, spaceAfter: 4 },
    { text: '', size: bodySize, divider: 'solid', spaceAfter: 4 },
    { text: 'OFFICIAL CUSTOMER RECEIPT', size: sectionSize, bold: true, align: 'center', spaceAfter: 4 },
    { text: 'Receipt No:', rightText: receipt.receiptNumber, size: bodySize, bold: true, rightBold: true },
    { text: 'Order No:', rightText: order.orderNumber || order.id, size: bodySize },
    { text: 'Order Date:', rightText: orderDateText, size: detailSize, muted: true },
    { text: 'Payment:', rightText: formatReceiptPaymentMethod(order.paymentMethod), size: detailSize },
    {
      text: 'Status:',
      rightText: formatReceiptPaymentStatus(order.paymentStatus),
      size: detailSize,
      rightBold: true,
    },
    { text: '', size: bodySize, divider: 'dashed', spaceBefore: 3, spaceAfter: 4 },
    { text: 'CUSTOMER & DELIVERY DETAILS', size: sectionSize, bold: true, spaceAfter: 2 },
    { text: `Customer: ${customerName}`, size: bodySize, bold: true },
  ];

  if (customerPhone) {
    lines.push({ text: `Contact: ${customerPhone}`, size: detailSize });
  }
  if (deliveryAddress) {
    lines.push({ text: `Address: ${deliveryAddress}`, size: detailSize });
  }
  if (deliveryLocation) {
    lines.push({ text: `Location: ${deliveryLocation}`, size: detailSize, muted: true });
  }
  if (order.riderName) {
    lines.push({ text: `Rider: ${order.riderName}`, size: detailSize, muted: true });
  }

  lines.push({ text: '', size: bodySize, divider: 'dashed', spaceBefore: 4, spaceAfter: 4 });
  lines.push({
    text: 'ORDER ITEMS',
    rightText: 'SUBTOTAL',
    size: sectionSize,
    bold: true,
    rightBold: true,
    spaceAfter: 3,
  });

  const items = Array.isArray(order.items) ? order.items : [];
  for (const item of items) {
    const details = extractLineItemDetails(item);
    const dishTitle = `${item.quantity}x ${item.productName || item.name}`;
    lines.push({
      text: dishTitle,
      rightText: formatPhpAscii(details.lineTotal),
      size: bodySize,
      bold: true,
      rightBold: true,
      spaceBefore: 2,
    });

    const unitSummary =
      details.addOnUnitTotal > 0
        ? `Unit: ${formatPhpAscii(details.baseUnitPrice)} + Add-ons ${formatPhpAscii(details.addOnUnitTotal)} = ${formatPhpAscii(details.effectiveUnitPrice)} ea`
        : `Unit: ${formatPhpAscii(details.effectiveUnitPrice)} ea`;
    lines.push({ text: unitSummary, size: detailSize, muted: true, indent: 6 });

    for (const grp of details.groupedAll) {
      const optList = grp.items
        .map((opt) => {
          const qtyPrefix = opt.quantity > 1 ? `${opt.quantity}x ` : '';
          const priceSuffix =
            opt.totalPrice > 0 ? ` (+${formatPhpAscii(opt.totalPrice)})` : ' (Included)';
          return `${qtyPrefix}${opt.optionName}${priceSuffix}`;
        })
        .join(', ');
      lines.push({
        text: `${grp.groupName}: ${optList}`,
        size: detailSize,
        indent: 6,
      });
    }

    if (details.legacyAddOns.length > 0) {
      lines.push({
        text: `Add-ons: ${details.legacyAddOns.join(', ')}`,
        size: detailSize,
        indent: 6,
      });
    }

    if (details.specialInstructions) {
      lines.push({
        text: `Special Instructions: ${details.specialInstructions}`,
        size: detailSize,
        indent: 6,
        muted: true,
      });
    }
  }

  lines.push({ text: '', size: bodySize, divider: 'dashed', spaceBefore: 5, spaceAfter: 4 });
  lines.push({ text: 'PAYMENT SUMMARY', size: sectionSize, bold: true, spaceAfter: 2 });

  if (financials.addOnCharges > 0) {
    lines.push({
      text: 'Items Base Subtotal:',
      rightText: formatPhpAscii(financials.itemsBaseSubtotal),
      size: bodySize,
    });
    lines.push({
      text: 'Add-on Charges:',
      rightText: formatPhpAscii(financials.addOnCharges),
      size: bodySize,
    });
    lines.push({
      text: 'Order Subtotal:',
      rightText: formatPhpAscii(financials.subtotal),
      size: bodySize,
      bold: true,
      rightBold: true,
    });
  } else {
    lines.push({
      text: 'Subtotal:',
      rightText: formatPhpAscii(financials.subtotal),
      size: bodySize,
    });
    lines.push({
      text: 'Add-on Charges:',
      rightText: formatPhpAscii(0),
      size: bodySize,
      muted: true,
    });
  }

  lines.push({
    text: 'Delivery Fee:',
    rightText: formatPhpAscii(financials.deliveryFee),
    size: bodySize,
  });

  if (financials.discountAmount > 0) {
    lines.push({
      text: 'Discounts:',
      rightText: `-${formatPhpAscii(financials.discountAmount)}`,
      size: bodySize,
    });
  }

  if (financials.otherCharges > 0) {
    lines.push({
      text: 'Other Charges:',
      rightText: formatPhpAscii(financials.otherCharges),
      size: bodySize,
    });
  }

  lines.push({ text: '', size: bodySize, divider: 'solid', spaceBefore: 3, spaceAfter: 4 });
  lines.push({
    text: 'TOTAL AMOUNT',
    rightText: formatPhpAscii(financials.totalAmount),
    size: totalSize,
    bold: true,
    rightBold: true,
    accent: true,
    spaceAfter: 5,
  });
  lines.push({ text: '', size: bodySize, divider: 'dashed', spaceAfter: 5 });

  lines.push({
    text: RECEIPT_BUSINESS_INFO.footerPrimary,
    size: bodySize,
    bold: true,
    align: 'center',
    spaceAfter: 2,
  });
  lines.push({
    text: RECEIPT_BUSINESS_INFO.footerSecondary,
    size: detailSize,
    align: 'center',
    muted: true,
    spaceAfter: 3,
  });
  lines.push({
    text: `${RECEIPT_BUSINESS_INFO.facebookPage} | ${RECEIPT_BUSINESS_INFO.supportNote}`,
    size: detailSize,
    align: 'center',
    muted: true,
  });

  return lines;
}

interface PositionedOp {
  pageIndex: number;
  cmd: string;
}

/**
 * Generates a valid, standards-compliant PDF 1.4 binary document with crisp vector text
 * sized accurately to A4 (210mm), 80mm thermal, or 58mm thermal paper width.
 */
export function generateReceiptPdfBlob(
  order: Order,
  receipt: OrderReceipt,
  options: { paperSize: ReceiptPaperSize; blackAndWhite: boolean }
): Blob {
  const { paperSize, blackAndWhite } = options;
  const pageWidthPt =
    paperSize === '58mm'
      ? 58 * MM_TO_PT
      : paperSize === '80mm'
        ? 80 * MM_TO_PT
        : 210 * MM_TO_PT;
  const marginX = paperSize === '58mm' ? 8 : paperSize === '80mm' ? 12 : 42;
  const marginY = paperSize === '58mm' ? 12 : paperSize === '80mm' ? 14 : 42;
  const contentWidth = pageWidthPt - marginX * 2;
  const isThermal = paperSize !== 'a4';
  const a4PageHeightPt = 297 * MM_TO_PT;

  const lines = buildReceiptLines(order, receipt, paperSize);

  const inkColor = (line: PdfTextLine): string => {
    if (blackAndWhite) return '0 0 0 rg';
    if (line.accent) return '0.6 0.106 0.106 rg'; // #991B1B BUHKARI crimson
    if (line.muted) return '0.38 0.38 0.42 rg';
    return '0.09 0.09 0.11 rg';
  };

  // First pass: lay out logical elements and measure total vertical height
  type LayoutItem =
    | { kind: 'divider'; style: 'solid' | 'dashed'; yFromTop: number }
    | {
        kind: 'text';
        text: string;
        x: number;
        yFromTop: number;
        size: number;
        bold: boolean;
        colorCmd: string;
      };

  const rawItems: Array<{ pageIndex: number; item: LayoutItem }> = [];
  let cursorY = marginY;
  let pageIndex = 0;

  const ensurePageSpace = (neededHeight: number) => {
    if (!isThermal && cursorY + neededHeight > a4PageHeightPt - marginY) {
      pageIndex += 1;
      cursorY = marginY;
    }
  };

  for (const line of lines) {
    cursorY += line.spaceBefore || 0;

    if (line.divider) {
      ensurePageSpace(6);
      rawItems.push({
        pageIndex,
        item: { kind: 'divider', style: line.divider, yFromTop: cursorY + 2 },
      });
      cursorY += 5 + (line.spaceAfter || 0);
      continue;
    }

    const lineHeight = line.size * 1.38;
    const indent = line.indent || 0;
    const colorCmd = inkColor(line);

    if (line.rightText) {
      const rightWidth = estimateTextWidthPt(line.rightText, line.size, Boolean(line.rightBold));
      const leftMaxWidth = Math.max(40, contentWidth - indent - rightWidth - 8);
      const wrappedLeft = wrapTextToWidth(line.text, leftMaxWidth, line.size, Boolean(line.bold));
      const blockHeight = Math.max(1, wrappedLeft.length) * lineHeight;
      ensurePageSpace(blockHeight);

      wrappedLeft.forEach((segment, idx) => {
        const y = cursorY + line.size + idx * lineHeight;
        rawItems.push({
          pageIndex,
          item: {
            kind: 'text',
            text: segment,
            x: marginX + indent,
            yFromTop: y,
            size: line.size,
            bold: Boolean(line.bold),
            colorCmd,
          },
        });
        if (idx === 0) {
          const rightX = Math.max(
            marginX + indent + 20,
            pageWidthPt - marginX - estimateTextWidthPt(line.rightText!, line.size, Boolean(line.rightBold))
          );
          rawItems.push({
            pageIndex,
            item: {
              kind: 'text',
              text: line.rightText!,
              x: rightX,
              yFromTop: y,
              size: line.size,
              bold: Boolean(line.rightBold),
              colorCmd,
            },
          });
        }
      });

      cursorY += blockHeight + (line.spaceAfter || 0);
    } else {
      const wrapped = wrapTextToWidth(line.text, contentWidth - indent, line.size, Boolean(line.bold));
      for (const segment of wrapped) {
        ensurePageSpace(lineHeight);
        const segWidth = estimateTextWidthPt(segment, line.size, Boolean(line.bold));
        let x = marginX + indent;
        if (line.align === 'center') {
          x = Math.max(marginX, (pageWidthPt - segWidth) / 2);
        } else if (line.align === 'right') {
          x = Math.max(marginX, pageWidthPt - marginX - segWidth);
        }
        rawItems.push({
          pageIndex,
          item: {
            kind: 'text',
            text: segment,
            x,
            yFromTop: cursorY + line.size,
            size: line.size,
            bold: Boolean(line.bold),
            colorCmd,
          },
        });
        cursorY += lineHeight;
      }
      cursorY += line.spaceAfter || 0;
    }
  }

  const pageCount = pageIndex + 1;
  const pageHeightPt = isThermal ? Math.max(220, cursorY + marginY + 8) : a4PageHeightPt;

  const pageStreams: string[][] = Array.from({ length: pageCount }, () => []);
  for (const entry of rawItems) {
    const stream = pageStreams[entry.pageIndex];
    const it = entry.item;
    if (it.kind === 'divider') {
      const yPdf = (pageHeightPt - it.yFromTop).toFixed(2);
      const strokeColor = blackAndWhite ? '0 0 0 RG' : '0.78 0.78 0.82 RG';
      const dashCmd = it.style === 'dashed' ? '[3 2] 0 d' : '[] 0 d';
      stream.push(
        `q ${strokeColor} 0.7 w ${dashCmd} ${marginX.toFixed(2)} ${yPdf} m ${(pageWidthPt - marginX).toFixed(2)} ${yPdf} l S Q`
      );
    } else {
      const yPdf = (pageHeightPt - it.yFromTop).toFixed(2);
      const fontRef = it.bold ? '/F2' : '/F1';
      stream.push(
        `BT ${it.colorCmd} ${fontRef} ${it.size.toFixed(2)} Tf ${it.x.toFixed(2)} ${yPdf} Td (${escapePdfLiteral(it.text)}) Tj ET`
      );
    }
  }

  // Assemble PDF 1.4 object table
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');

  const pageObjectIds: number[] = [];
  const nextObjStart = 5;
  for (let p = 0; p < pageCount; p++) {
    pageObjectIds.push(nextObjStart + p * 2);
  }

  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj');

  for (let p = 0; p < pageCount; p++) {
    const pageId = nextObjStart + p * 2;
    const contentId = pageId + 1;
    const contentBody = pageStreams[p].join('\n');
    const contentLength = new TextEncoder().encode(contentBody).length;

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${contentLength} >>\nstream\n${contentBody}\nendstream\nendobj`
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  const encoder = new TextEncoder();

  for (const obj of objects) {
    offsets.push(encoder.encode(pdf).length);
    pdf += `${obj}\n`;
  }

  const xrefOffset = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

export async function downloadReceiptPdf(
  order: Order,
  receipt: OrderReceipt,
  options: { paperSize: ReceiptPaperSize; blackAndWhite: boolean }
): Promise<'downloaded' | 'shared'> {
  const blob = generateReceiptPdfBlob(order, receipt, options);
  const fileName = `Bailen-Food-Hub-Receipt-${receipt.receiptNumber}.pdf`;

  // On Android APK / mobile browsers that support native file sharing, offer direct PDF share/save
  const isAndroidUa =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  if (isAndroidUa && typeof navigator !== 'undefined' && typeof File !== 'undefined') {
    try {
      const pdfFile = new File([blob], fileName, { type: 'application/pdf' });
      const navWithShare = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (navWithShare.canShare?.({ files: [pdfFile] }) && typeof navigator.share === 'function') {
        await navigator.share({
          title: `Bailen Food Hub Receipt ${receipt.receiptNumber}`,
          text: `Receipt ${receipt.receiptNumber} for Order ${order.orderNumber}`,
          files: [pdfFile],
        });
        return 'shared';
      }
    } catch (shareErr) {
      // If user dismissed share sheet or share failed, fall back cleanly to standard download
      if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
