export async function jpegImage(file, label, maxSide = 420) {
  if (file.size > 8000000) throw new Error('Choisis ' + label + ' de moins de 8 Mo.');
  const image = await createImageBitmap(file).catch(() => { throw new Error('Le fichier image ne peut pas être ouvert.'); });
  try {
    const scale = Math.min(1, maxSide / Math.max(image.height,image.width));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(image.width * scale));
    canvas.height = Math.max(1,Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.82);
  } finally { image.close(); }
}
