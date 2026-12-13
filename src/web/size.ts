export interface SizeOptions {
  mode: 'dimensions' | 'percent';
  targetWidth?: number;
  targetHeight?: number;
  percent?: number;
  keepAspect?: boolean;
  allowUpscale?: boolean;
}

export function computeSize(width: number, height: number, options: SizeOptions): { width: number; height: number } {
  const { mode, targetWidth, targetHeight, percent = 100, keepAspect = true, allowUpscale = false } = options;
  const cap = (scale: number) => (allowUpscale ? scale : Math.min(scale, 1));
  const px = (value: number) => Math.max(1, Math.round(value));

  if (mode === 'percent') {
    const scale = cap(percent / 100);
    return { width: px(width * scale), height: px(height * scale) };
  }
  if (keepAspect) {
    const scales: number[] = [];
    if (targetWidth) scales.push(targetWidth / width);
    if (targetHeight) scales.push(targetHeight / height);
    const scale = cap(Math.min(...scales));
    return { width: px(width * scale), height: px(height * scale) };
  }
  const side = (target: number | undefined, original: number) => {
    const value = target || original;
    return allowUpscale ? value : Math.min(value, original);
  };
  return { width: side(targetWidth, width), height: side(targetHeight, height) };
}
