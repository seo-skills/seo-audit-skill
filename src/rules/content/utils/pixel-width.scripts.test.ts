import { describe, expect, it } from 'vitest';
import { estimatePixelWidth } from './pixel-width.js';

// Widths a browser draws in Arial at 20px
describe('estimatePixelWidth by script', () => {
  it.each([
    ['Arabic', 'مرحبا بكم في متجرنا، هنا تجدون مجموعة واسعة من المنتجات عالية الجودة للمنزل والحديقة بأسعار مناسبة وتوصيل سريع', 779],
    ['Hebrew', 'שלום עולם. ברוכים הבאים לחנות שלנו, כאן תמצאו מגוון רחב של מוצרים איכותיים לבית ולגן במחירים נוחים ומשלוח מהיר לכל הארץ', 1008],
  ])('is within 5%% of what is drawn in %s', (_, text, drawn) => {
    expect(Math.abs(estimatePixelWidth(text, 20) - drawn) / drawn).toBeLessThan(0.05);
  });
});
