// Pictures players bring are shrunk to small JPEGs on the device before
// they're saved or sent to the table.

function loadImage(file) {
  const url = URL.createObjectURL(file);
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error('That file is not a picture this browser can open.'));
    img.src = url;
  }).finally(() => setTimeout(() => URL.revokeObjectURL(url), 1000));
}

const toBlob = (canvas, q) => new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', q));

async function smallest(canvas, maxBytes, qualities) {
  for (const q of qualities) {
    const blob = await toBlob(canvas, q);
    if (blob && blob.size <= maxBytes) return blob;
  }
  return null;
}

// A playmat picture: the long side at most 1600px, under ~360 KB.
export async function shrinkPlaymat(file) {
  const img = await loadImage(file);
  let side = 1600;
  for (let tries = 0; tries < 8; tries++) {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await smallest(c, 360 * 1024, [0.84, 0.74, 0.64]);
    if (blob) return blob;
    side = Math.round(side * 0.8);
  }
  throw new Error('That picture is too big to use.');
}

// A picture cropped to fill a card (63:88) at Scryfall's card size.
async function cardCanvas(file) {
  const img = await loadImage(file);
  const W = 488, H = 680;
  const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const sw = W / k, sh = H / k;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; // see-through pictures get a black edge rather than JPEG white
  g.fillRect(0, 0, W, H);
  g.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, H);
  return c;
}

export async function shrinkCardPicture(file, maxBytes = 150 * 1024) {
  const blob = await smallest(await cardCanvas(file), maxBytes, [0.88, 0.8, 0.7, 0.6, 0.5, 0.4]);
  if (!blob) throw new Error('That picture is too big to use.');
  return blob;
}

export const blobToDataUrl = (blob) => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => fail(r.error);
  r.readAsDataURL(blob);
});

export async function dataUrlToBlob(data) {
  return (await fetch(data)).blob();
}

// Opens the system file picker for one or more pictures.
export function pickFiles({ multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}
