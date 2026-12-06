const scripts = new Map();
function loadScript(path) {
  if (!scripts.has(path)) scripts.set(path, new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = path;
    script.onload = resolve;
    script.onerror = () => { scripts.delete(path); script.remove(); reject(new Error('The local image reader failed to load.')); };
    document.head.append(script);
  }));
  return scripts.get(path);
}
async function decodeImage(file, max = 2600) {
  if (!file?.type?.startsWith('image/') || file.size > 18 * 1024 * 1024) throw new Error('Choose an image under 18 MB.');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This image could not be opened. Use a JPEG or PNG.'); });
  try {
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { bitmap.close(); }
}
export async function extractPhoto(file, status) {
  const image = await decodeImage(file);
  await loadScript('/vendor/ocr/tesseract.min.js');
  let worker;
  try {
    worker = await window.Tesseract.createWorker('eng', 1, {
      workerPath: location.origin + '/vendor/ocr/worker.min.js',
      langPath: location.origin + '/vendor/ocr/language',
      corePath: location.origin + '/vendor/ocr/core',
      workerBlobURL: false,
      logger: value => { if (value.status === 'recognizing text') status(Math.round(value.progress * 100)); },
    });
    const { data } = await worker.recognize(image);
    if (!data.text?.trim()) throw new Error('No readable text found. Try another photo or enter it manually.');
    return data.text;
  } finally {
    if (worker) await worker.terminate();
    image.width = image.height = 1;
  }
}
export async function scanBarcode(file) {
  const image = await decodeImage(file, 1800);
  try {
    if ('BarcodeDetector' in window) {
      try {
        const matches = await new window.BarcodeDetector().detect(image);
        const code = matches.find(result => /^(ean|upc)/.test(result.format))?.rawValue;
        if (code) return code;
      } catch {}
    }
    await loadScript('/vendor/barcode.js');
    const zxing = window.ZXing;
    const hints = new Map([[zxing.DecodeHintType.POSSIBLE_FORMATS,
      [zxing.BarcodeFormat.UPC_A, zxing.BarcodeFormat.EAN_8, zxing.BarcodeFormat.EAN_13, zxing.BarcodeFormat.ITF]]]);
    const reader = new zxing.MultiFormatReader();
    const pixels = image.getContext('2d').getImageData(0, 0, image.width, image.height);
    const grayscale = new Uint8ClampedArray(image.width * image.height);
    for (let i = 0; i < grayscale.length; i++) grayscale[i] = (pixels.data[i * 4] + 2 * pixels.data[i * 4 + 1] + pixels.data[i * 4 + 2]) >> 2;
    const source = new zxing.RGBLuminanceSource(grayscale, image.width, image.height);
    try {
      return reader.decode(new zxing.BinaryBitmap(new zxing.HybridBinarizer(source)), hints).getText();
    } catch { throw new Error('No readable product barcode. Try a closer photo or enter the number.'); }
  } finally { image.width = image.height = 1; }
}
