import qrcode from 'qrcode-generator';

/** The QR code for a piece of text, as rows of dark (true) and light (false) squares. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}

/** One SVG path that draws every dark square, each one unit wide, shifted in by `margin` units. */
export function qrPath(matrix: boolean[][], margin: number): string {
  let d = '';
  matrix.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) d += `M${x + margin} ${y + margin}h1v1h-1z`;
  }));
  return d;
}
