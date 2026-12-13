import { PAPERS, type Paper } from './papers.js';
import { computeSize, type SizeOptions } from './size.js';

let maxMb = 20;

const formatBytes = (bytes: number) =>
  bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`;

const find = <T extends Element = HTMLElement>(root: ParentNode, selector: string): T => {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`missing element ${selector}`);
  return element;
};

function setupTabs(): void {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const select = (chosen: HTMLButtonElement) => {
    for (const tab of tabs) {
      const active = tab === chosen;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      find(document, `#${tab.getAttribute('aria-controls')}`).hidden = !active;
    }
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const next = tabs[(index + 1) % tabs.length];
      next.focus();
      select(next);
    });
  });
}

function restrict(input: HTMLInputElement): void {
  const pattern = 'decimal' in input.dataset ? /^\d{0,4}(\.\d{0,2})?$/ : /^\d{0,5}$/;
  input.addEventListener('beforeinput', (event) => {
    const added = event.data ?? event.dataTransfer?.getData('text/plain');
    if (added == null) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    if (!pattern.test(input.value.slice(0, start) + added + input.value.slice(end))) event.preventDefault();
  });
}

function setup(bench: HTMLElement): void {
  const kind = bench.dataset.kind as 'image' | 'pdf';
  const form = find<HTMLFormElement>(bench, 'form');
  const mat = find(bench, '.mat');
  const fileInput = find<HTMLInputElement>(bench, 'input[type="file"]');
  const stage = find(bench, '.stage');
  const caption = find(bench, '.caption');
  const errorBox = find(form, '.error');
  const resultBox = find(form, '.result');
  const button = find<HTMLButtonElement>(form, '.primary');
  const image = bench.querySelector<HTMLImageElement>('.sheet img');
  let file: File | null = null;
  let imageUrl: string | null = null;
  let resultUrl: string | null = null;
  let version = 0;

  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | RadioNodeList | null;
  const input = (name: string) => field(name) as HTMLInputElement;
  const value = (name: string): string => {
    const element = field(name)!;
    if (element instanceof HTMLInputElement && element.type === 'checkbox') return String(element.checked);
    return element.value;
  };

  const clearResult = () => {
    version += 1;
    resultBox.hidden = true;
    resultBox.replaceChildren();
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = null;
    errorBox.textContent = '';
    form.querySelectorAll('[aria-invalid]').forEach((element) => element.removeAttribute('aria-invalid'));
  };

  const showError = (message: string, name?: string) => {
    errorBox.textContent = message;
    const element = name ? field(name) : null;
    if (element instanceof HTMLElement) {
      element.setAttribute('aria-invalid', 'true');
      element.focus();
    }
  };

  function drawImage(): void {
    if (!file || !image?.naturalWidth) return;
    const { naturalWidth: width, naturalHeight: height } = image;
    const byFile = value('mode') === 'filesize';
    const options: SizeOptions = {
      mode: byFile ? 'dimensions' : (value('mode') as SizeOptions['mode']),
      targetWidth: Number(value('width')),
      targetHeight: Number(value('height')),
      percent: Number(value('percent')),
      keepAspect: input('keepAspect').checked,
      allowUpscale: input('allowUpscale').checked,
    };
    const ready = !byFile && (options.mode === 'percent' ? options.percent : options.targetWidth || options.targetHeight);
    const target = ready ? computeSize(width, height, options) : { width, height };
    const fit = Math.min(stage.clientWidth / Math.max(width, target.width), stage.clientHeight / Math.max(height, target.height));
    const sheet = find(bench, '.sheet');
    const cut = find(bench, '.cut');
    sheet.style.width = `${width * fit}px`;
    sheet.style.height = `${height * fit}px`;
    cut.style.width = `${target.width * fit}px`;
    cut.style.height = `${target.height * fit}px`;
    find(cut, '.dim-w').textContent = `${target.width} px`;
    find(cut, '.dim-h').textContent = `${target.height} px`;
    const outcome = byFile ? `target ${value('targetKb') || '?'} KB` : `jadi ${target.width} × ${target.height} px`;
    caption.textContent = `${file.name}: asli ${width} × ${height} px (${formatBytes(file.size)}), ${outcome}`;
  }

  function drawPdf(): void {
    if (!file) return;
    const size = value('size');
    const paper: number[] | undefined =
      size === 'custom' ? [Number(value('widthMm')), Number(value('heightMm'))] : PAPERS[size as Paper];
    const page = find(bench, '.page');
    const shown = !!paper && paper[0] > 0 && paper[1] > 0;
    const [width, height] = shown ? paper : PAPERS.a4;
    const fit = Math.min(stage.clientWidth / width, stage.clientHeight / height);
    page.style.width = `${width * fit}px`;
    page.style.height = `${height * fit}px`;
    find(page, '.dim-w').textContent = shown ? `${width} mm` : '';
    find(page, '.dim-h').textContent = shown ? `${height} mm` : '';
    let note = 'Orientasi mengikuti tiap halaman.';
    if (size === 'scale') note = `Tiap halaman menjadi ${value('scale') || '?'}% dari aslinya.`;
    if (size === 'keep') note = 'Ukuran halaman tidak diubah.';
    caption.textContent = `${file.name} (${formatBytes(file.size)}). ${note}`;
  }

  const draw = kind === 'image' ? drawImage : drawPdf;

  function sync(): void {
    for (const element of form.querySelectorAll<HTMLElement>('[data-show]')) {
      element.hidden = !element.dataset.show!.split(';').every((rule) => {
        const [name, allowed] = rule.split(':');
        return allowed.split(',').includes(value(name));
      });
    }
    for (const preset of form.querySelectorAll<HTMLButtonElement>('[data-kb]')) {
      preset.setAttribute('aria-pressed', String(preset.dataset.kb === value('targetKb')));
    }
    const quality = input('quality');
    find(quality.closest('label')!, 'output').textContent = quality.value;
    draw();
  }

  function pick(chosen: File | undefined): void {
    if (!chosen) return;
    clearResult();
    if (chosen.size > maxMb * 1024 * 1024) return showError(`File terlalu besar. Maksimal ${maxMb} MB.`);
    const isRight = kind === 'image' ? /^image\/(jpeg|png|webp)$/.test(chosen.type) : chosen.type === 'application/pdf';
    if (!isRight) return showError(kind === 'image' ? 'Hanya gambar JPG, PNG, atau WebP.' : 'Hanya file PDF.');
    file = chosen;
    stage.hidden = false;
    if (kind === 'image' && image) {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = URL.createObjectURL(file);
      image.src = imageUrl;
      input('format').value = chosen.type === 'image/jpeg' ? 'jpg' : chosen.type.split('/')[1];
    }
    sync();
  }

  function validate(): [string, string?] | null {
    if (!file) return ['Pilih satu file dulu.'];
    for (const element of form.querySelectorAll<HTMLInputElement>('input[data-min]')) {
      if (element.closest('[hidden]') || element.value === '') continue;
      const parsed = Number(element.value);
      const { min, max } = element.dataset;
      if (!(parsed >= Number(min) && parsed <= Number(max))) return [`Isi angka ${min} sampai ${max}.`, element.name];
    }
    if (kind === 'image') {
      if (value('mode') === 'dimensions' && !value('width') && !value('height')) return ['Isi lebar atau tinggi.', 'width'];
      if (value('mode') === 'percent' && !value('percent')) return ['Isi persen.', 'percent'];
      if (value('mode') === 'filesize' && !value('targetKb')) return ['Isi ukuran file maksimal.', 'targetKb'];
    } else {
      if (value('size') === 'custom' && !value('widthMm')) return ['Isi lebar halaman.', 'widthMm'];
      if (value('size') === 'custom' && !value('heightMm')) return ['Isi tinggi halaman.', 'heightMm'];
      if (value('size') === 'scale' && !value('scale')) return ['Isi skala.', 'scale'];
      if (input('limit').checked && !value('targetKb')) return ['Isi ukuran file maksimal.', 'targetKb'];
      if (value('size') === 'keep' && !input('compress').checked && !input('limit').checked) {
        return ['Pilih ukuran baru, perkecil foto, atau batasi ukuran file.', 'size'];
      }
    }
    return null;
  }

  function showResult(blob: Blob, original: number, pixels: string): void {
    const change = Math.round(((blob.size - original) / original) * 100);
    const bigger = blob.size > original;
    const line = (className: string, text: string) => {
      const paragraph = document.createElement('p');
      paragraph.className = className;
      paragraph.textContent = text;
      resultBox.append(paragraph);
    };
    line('score', `${change > 0 ? '+' : ''}${change}%`);
    let mood = 'Mantap, jadi lebih enteng!';
    if (bigger) mood = 'Yah, hasilnya malah lebih gede dari aslinya.';
    else if (blob.size === original) mood = 'Ukurannya sudah pas, tidak ada yang diubah.';
    line('', mood);
    line('', `${formatBytes(original)} → ${formatBytes(blob.size)}${pixels}`);
    resultUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.className = 'download';
    link.href = resultUrl;
    const extensions: Record<string, string> = {
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
    };
    link.download = `hasil.${extensions[blob.type] ?? 'bin'}`;
    link.textContent = 'Download hasilnya';
    resultBox.append(link);
    resultBox.classList.toggle('bigger', bigger);
    resultBox.hidden = false;
    resultBox.scrollIntoView({ block: 'nearest' });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearResult();
    const problem = validate();
    if (problem) return showError(...problem);
    const chosen = file!;

    const body = new FormData();
    const sizing: Record<string, string[]> = { dimensions: ['width', 'height'], percent: ['percent'], filesize: ['targetKb'] };
    const names = kind === 'image'
      ? ['mode', 'format', 'quality', 'keepAspect', 'allowUpscale', ...sizing[value('mode')]]
      : [
          'size', 'compress', 'quality',
          ...(input('limit').checked ? ['targetKb'] : []),
          ...(value('size') === 'custom' ? ['widthMm', 'heightMm'] : []),
          ...(value('size') === 'scale' ? ['scale'] : []),
        ];
    for (const name of names) if (value(name) !== '') body.append(name, value(name));
    body.append('file', chosen);

    const sent = version;
    button.disabled = true;
    button.textContent = 'Lagi diperas…';
    bench.classList.add('busy');
    try {
      const response = await fetch(`/api/${kind}`, { method: 'POST', body });
      if (!response.ok) {
        const { error } = await response.json();
        if (sent === version) showError(error.message, error.field);
        return;
      }
      const blob = await response.blob();
      let pixels = '';
      if (kind === 'image') {
        const bitmap = await createImageBitmap(blob);
        pixels = `, ${bitmap.width} × ${bitmap.height} px`;
        bitmap.close();
      }
      if (sent === version) showResult(blob, chosen.size, pixels);
    } catch (error) {
      console.error('request_failed', error instanceof Error ? error.name : 'unknown');
      if (sent === version) showError('Server tidak bisa dihubungi. Pastikan aplikasi masih berjalan.');
    } finally {
      button.disabled = false;
      button.textContent = 'Gas, proses!';
      bench.classList.remove('busy');
    }
  });

  form.querySelectorAll<HTMLInputElement>('input[data-min]').forEach(restrict);
  for (const preset of form.querySelectorAll<HTMLButtonElement>('[data-kb]')) {
    preset.addEventListener('click', () => {
      input('targetKb').value = preset.dataset.kb!;
      form.dispatchEvent(new Event('input'));
    });
  }
  form.addEventListener('input', () => {
    clearResult();
    sync();
  });
  fileInput.addEventListener('change', () => pick(fileInput.files?.[0]));
  mat.addEventListener('dragover', (event) => {
    event.preventDefault();
    mat.classList.add('over');
  });
  mat.addEventListener('dragleave', () => mat.classList.remove('over'));
  mat.addEventListener('drop', (event) => {
    event.preventDefault();
    mat.classList.remove('over');
    const files = event.dataTransfer?.files;
    if (files && files.length > 1) return showError('Pilih satu file saja.');
    pick(files?.[0]);
  });
  image?.addEventListener('load', draw);
  image?.addEventListener('error', () => {
    if (!file) return;
    file = null;
    stage.hidden = true;
    caption.textContent = '';
    showError('Gambar rusak atau tidak bisa dibaca.');
  });
  new ResizeObserver(draw).observe(stage);
  sync();
}

for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault());

setupTabs();
document.querySelectorAll<HTMLElement>('.bench').forEach(setup);

fetch('/api/config')
  .then((response) => response.json())
  .then((config: { maxUploadMb: number }) => {
    maxMb = config.maxUploadMb;
    document.querySelectorAll('[data-max]').forEach((element) => { element.textContent = String(maxMb); });
  })
  .catch((error: Error) => console.error('config_failed', error.name));
