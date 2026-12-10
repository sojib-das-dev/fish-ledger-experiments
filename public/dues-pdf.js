const page = { width: 595, height: 842, margin: 40 };
const font = '"Nirmala UI", "Noto Sans Bengali", sans-serif';
const figures = new Intl.NumberFormat('bn-BD', { maximumFractionDigits: 2 });
const dateLabel = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'long', timeZone: 'UTC' });
const textBytes = new TextEncoder();
const money = (paisa) => '৳' + figures.format(paisa / 100);

function wrappedName(context, value, width) {
  const lines = [];
  let line = '';
  for (const { segment } of new Intl.Segmenter('bn').segment(value)) {
    if (line && context.measureText(line + segment).width > width) {
      lines.push(line.trimEnd());
      line = '';
    }
    if (line || segment.trim()) line += segment;
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}

function createPage(heading, day, total, count, business) {
  const canvas = document.createElement('canvas');
  const scale = 2;
  const { width, height, margin } = page;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  context.scale(scale, scale);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#102a3d';
  context.font = 'bold 25px ' + font;
  context.fillText(business, margin, 63, width - margin * 2);
  context.font = '16px ' + font;
  context.fillText(heading + ' · ' + dateLabel.format(new Date(day)), margin, 93);
  context.fillStyle = '#e4f4f1';
  context.fillRect(margin, 113, width - margin * 2, 42);
  context.fillStyle = '#07685e';
  context.fillText(figures.format(count) + ' জন পাইকার', margin + 12, 139);
  context.textAlign = 'right';
  context.fillText('মোট পাওনা ' + money(total), width - margin - 12, 139);
  context.fillStyle = '#102a3d';
  context.font = 'bold 14px ' + font;
  context.fillText('পাওনা', width - margin - 10, 180);
  context.textAlign = 'left';
  context.fillText('পাইকার ও বাজার', margin + 10, 180);
  context.font = '15px ' + font;
  return { canvas, context };
}

function drawRows(rows, day, heading, business) {
  const total = rows.reduce((sum, row) => sum + row.balance, 0);
  const nextPage = () => createPage(heading, day, total, rows.length, business);
  const canvases = [];
  let { canvas, context } = nextPage();
  let y = 192;
  const { width, margin } = page;
  for (const row of rows) {
    const lines = wrappedName(context, row.name, width - margin * 2 - 160);
    const height = Math.max(27, 9 + lines.length * 18);
    if (y + height > 785) {
      canvases.push(canvas);
      ({ canvas, context } = nextPage());
      y = 192;
    }
    context.fillStyle = '#e1e9ee';
    context.fillRect(margin, y, width - margin * 2, 1);
    context.fillStyle = '#102a3d';
    for (const [index, line] of lines.entries()) context.fillText(line, margin + 10, y + 19 + index * 18);
    context.textAlign = 'right';
    context.fillText(money(row.balance), width - margin - 10, y + 19);
    context.textAlign = 'left';
    y += height;
  }
  if (!rows.length) context.fillText('এই তালিকায় কোনো বকেয়া নেই।', margin, y + 20);
  canvases.push(canvas);
  for (const [index, item] of canvases.entries()) {
    const footer = item.getContext('2d');
    footer.font = '13px ' + font;
    footer.fillStyle = '#526779';
    footer.textAlign = 'right';
    footer.fillText('পৃষ্ঠা ' + figures.format(index + 1) + ' / ' + figures.format(canvases.length), width - margin, 810);
  }
  return canvases;
}

function encodePdf(images) {
  const parts = [];
  const offsets = [0];
  let position = 0;
  const append = (part) => {
    const bytes = typeof part === 'string' ? textBytes.encode(part) : part;
    parts.push(bytes);
    position += bytes.byteLength;
  };
  const object = (id, ...contents) => {
    offsets[id] = position;
    append(id + ' 0 obj\n');
    for (const content of contents) append(content);
    append('\nendobj\n');
  };
  append('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Count ' + images.length + ' /Kids [' +
    images.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
  for (const [index, image] of images.entries()) {
    const id = 3 + index * 3;
    const graphics = 'q 595 0 0 842 0 0 cm /Image Do Q\n';
    object(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ' +
      (id + 1) + ' 0 R /Resources << /XObject << /Image ' + (id + 2) + ' 0 R >> >> >>');
    object(id + 1, '<< /Length ' + graphics.length + ' >>\nstream\n', graphics, 'endstream');
    object(id + 2, '<< /Type /XObject /Subtype /Image /Width ' + image.width + ' /Height ' + image.height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + image.bytes.byteLength +
      ' >>\nstream\n', image.bytes, '\nendstream');
  }
  const xref = position;
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) append(String(offset).padStart(10, '0') + ' 00000 n \n');
  append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}

export async function downloadDuesPdf(rows, { day, todayOnly, business = 'জনসেবা মৎস্য আড়ৎ' }) {
  const heading = todayOnly ? 'আজকের বাকি তালিকা' : 'সমস্ত বাকির তালিকা';
  const images = [];
  for (const canvas of drawRows(rows, day, heading, business)) {
    const image = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .93));
    if (!image) throw new Error('PDF তৈরি করা যায়নি। আবার চেষ্টা করুন।');
    images.push({ width: canvas.width, height: canvas.height, bytes: await image.arrayBuffer() });
  }
  const url = URL.createObjectURL(encodePdf(images));
  const link = document.createElement('a');
  link.href = url;
  link.download = (todayOnly ? 'ajker-baki-' : 'somosto-baki-') + day + '.pdf';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
